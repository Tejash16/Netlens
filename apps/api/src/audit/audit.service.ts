import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditEntry {
  organizationId: string;
  userId?: string | null;
  action: string; // "rule.create", "session.export", ...
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
}

/**
 * Thin, fire-and-forget-friendly audit writer. Every mutating action in the
 * app funnels a record through here so the enterprise audit trail (AuditLog
 * table, indexed by org + time) stays complete. Failures are logged but never
 * bubble up — an audit write must not fail the user's actual operation.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async writeLog(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          organizationId: entry.organizationId,
          userId: entry.userId ?? null,
          action: entry.action,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          metadata: (entry.metadata ?? undefined) as never,
          ip: entry.ip ?? null,
        },
      });
    } catch (err) {
      this.logger.error(
        `failed to write audit log action=${entry.action} org=${entry.organizationId}: ${
          (err as Error).message
        }`,
      );
    }
  }
}
