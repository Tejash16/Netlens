import { Role } from '@netlens/db';

/** Shape of the JWT access-token payload we sign. */
export interface JwtAccessPayload {
  sub: string; // userId
  email: string;
  type: 'access';
}

export interface JwtRefreshPayload {
  sub: string;
  sid: string; // AuthSession id
  type: 'refresh';
}

/** What we attach to `req.user` after JwtAuthGuard passes. */
export interface AuthUser {
  userId: string;
  email: string;
}

/**
 * Role hierarchy used by RolesGuard. A higher rank satisfies any requirement
 * at or below it, so @Roles(Role.ADMIN) is satisfied by ADMIN and OWNER.
 */
export const ROLE_RANK: Record<Role, number> = {
  VIEWER: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};
