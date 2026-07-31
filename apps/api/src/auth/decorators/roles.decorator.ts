import { SetMetadata } from '@nestjs/common';
import { Role } from '@netlens/db';

export const ROLES_KEY = 'roles';

/**
 * Restrict a route to callers whose Membership.role in the resolved
 * organization is at least one of the listed roles (see ROLE_RANK hierarchy).
 *
 *   @Roles(Role.ADMIN)
 *   @Delete(':id')
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
