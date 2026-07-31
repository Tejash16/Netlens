import {
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  AuthResult,
  AuthTokens,
  LoginDto,
  RegisterDto,
} from './dto/auth.dto';
import type { JwtAccessPayload, JwtRefreshPayload } from './auth.types';

const BCRYPT_ROUNDS = 12;

/**
 * Email/password auth with short-lived JWT access tokens and rotating refresh
 * tokens. Refresh tokens are opaque-ish: we sign a JWT that carries the
 * AuthSession id, but we ALSO store a hash of the token server-side so a
 * refresh can be revoked (logout) and rotated (each refresh mints a new one and
 * invalidates the old session row).
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  async register(dto: RegisterDto, ctx: { ip?: string; userAgent?: string }): Promise<AuthResult> {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) throw new ConflictException('Email already registered');

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: dto.email,
          name: dto.name ?? null,
          passwordHash,
        },
      });

      // bootstrap an organization owned by the new user when requested
      if (dto.organizationName) {
        const org = await tx.organization.create({
          data: {
            name: dto.organizationName,
            slug: this.slugify(dto.organizationName),
          },
        });
        await tx.membership.create({
          data: { userId: created.id, organizationId: org.id, role: 'OWNER' },
        });
      }
      return created;
    });

    const tokens = await this.issueTokens(user.id, user.email, ctx);
    return { ...tokens, user: { id: user.id, email: user.email, name: user.name } };
  }

  async login(dto: LoginDto, ctx: { ip?: string; userAgent?: string }): Promise<AuthResult> {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid credentials');
    }
    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');

    const tokens = await this.issueTokens(user.id, user.email, ctx);
    return { ...tokens, user: { id: user.id, email: user.email, name: user.name } };
  }

  /**
   * Resolve the caller's default capture context: first org they belong to →
   * its first workspace → first project → most recent session. Used by the
   * dashboard to connect the live stream + load history without extra lookups.
   */
  async bootstrap(userId: string): Promise<{
    workspaceId: string | null;
    projectId: string | null;
    sessionId: string | null;
  }> {
    const empty = { workspaceId: null, projectId: null, sessionId: null };
    const membership = await this.prisma.membership.findFirst({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
    if (!membership) return empty;

    const workspace = await this.prisma.workspace.findFirst({
      where: { organizationId: membership.organizationId },
      orderBy: { createdAt: 'asc' },
    });
    if (!workspace) return empty;

    const project = await this.prisma.project.findFirst({
      where: { workspaceId: workspace.id },
      orderBy: { createdAt: 'asc' },
    });
    const session = project
      ? await this.prisma.session.findFirst({
          where: { projectId: project.id },
          orderBy: { startedAt: 'desc' },
        })
      : null;

    return {
      workspaceId: workspace.id,
      projectId: project?.id ?? null,
      sessionId: session?.id ?? null,
    };
  }

  /**
   * Rotate: validate the presented refresh token against its stored hash,
   * delete that session, and issue a fresh pair. Reuse of an already-rotated
   * token fails because the session row is gone.
   */
  async refresh(refreshToken: string, ctx: { ip?: string; userAgent?: string }): Promise<AuthTokens> {
    let payload: JwtRefreshPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtRefreshPayload>(refreshToken, {
        secret: this.config.get<string>('jwt.secret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (payload.type !== 'refresh') throw new UnauthorizedException('Wrong token type');

    const session = await this.prisma.authSession.findUnique({ where: { id: payload.sid } });
    if (!session || session.userId !== payload.sub) {
      throw new UnauthorizedException('Session not found');
    }
    if (session.expiresAt.getTime() < Date.now()) {
      await this.prisma.authSession.delete({ where: { id: session.id } }).catch(() => undefined);
      throw new UnauthorizedException('Session expired');
    }
    if (session.refreshHash !== this.hashToken(refreshToken)) {
      // token mismatch: likely reuse of a rotated token — revoke defensively
      await this.prisma.authSession.delete({ where: { id: session.id } }).catch(() => undefined);
      throw new UnauthorizedException('Refresh token reuse detected');
    }

    const user = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user) throw new UnauthorizedException('User gone');

    // rotate: drop old session, mint new
    await this.prisma.authSession.delete({ where: { id: session.id } });
    return this.issueTokens(user.id, user.email, ctx);
  }

  async logout(refreshToken: string): Promise<void> {
    const hash = this.hashToken(refreshToken);
    await this.prisma.authSession.deleteMany({ where: { refreshHash: hash } });
  }

  // --- helpers -------------------------------------------------------------

  private async issueTokens(
    userId: string,
    email: string,
    ctx: { ip?: string; userAgent?: string },
  ): Promise<AuthTokens> {
    const accessExpiresIn = this.config.get<string>('jwt.accessExpiresIn') ?? '15m';
    const refreshExpiresIn = this.config.get<string>('jwt.refreshExpiresIn') ?? '30d';
    const secret = this.config.get<string>('jwt.secret');

    const sid = randomUUID();

    const accessPayload: JwtAccessPayload = { sub: userId, email, type: 'access' };
    const refreshPayload: JwtRefreshPayload = { sub: userId, sid, type: 'refresh' };

    const accessToken = await this.jwt.signAsync(accessPayload, {
      secret,
      expiresIn: accessExpiresIn,
    });
    const refreshToken = await this.jwt.signAsync(refreshPayload, {
      secret,
      expiresIn: refreshExpiresIn,
    });

    await this.prisma.authSession.create({
      data: {
        id: sid,
        userId,
        refreshHash: this.hashToken(refreshToken),
        userAgent: ctx.userAgent ?? null,
        ip: ctx.ip ?? null,
        expiresAt: new Date(Date.now() + this.durationToMs(refreshExpiresIn)),
      },
    });

    return { accessToken, refreshToken, expiresIn: accessExpiresIn };
  }

  private slugify(name: string): string {
    const base = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    // add a short suffix to reduce slug collisions across orgs
    return `${base || 'org'}-${randomUUID().slice(0, 6)}`;
  }

  /** Parse "15m" / "30d" / "3600s" / "12h" into milliseconds. */
  private durationToMs(input: string): number {
    const match = /^(\d+)\s*(ms|s|m|h|d)?$/.exec(input.trim());
    if (!match) return 0;
    const value = parseInt(match[1] as string, 10);
    const unit = match[2] ?? 'ms';
    const factors: Record<string, number> = {
      ms: 1,
      s: 1000,
      m: 60_000,
      h: 3_600_000,
      d: 86_400_000,
    };
    return value * (factors[unit] ?? 1);
  }
}
