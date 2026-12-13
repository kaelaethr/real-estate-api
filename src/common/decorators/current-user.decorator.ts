import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from '../../auth/jwt-payload.js';

// Gives a controller method the logged-in user, as reloaded by JwtAuthGuard:
//   me(@CurrentUser() user: PublicUser)
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
