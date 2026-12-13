import { SetMetadata } from '@nestjs/common';
import type { Role } from '../../generated/prisma/client.js';

export const ROLES_KEY = 'roles';

// Limits a route (or a whole controller) to these roles, checked by
// RolesGuard. A route without @Roles() is open to any logged-in user.
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
