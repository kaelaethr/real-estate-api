import { applyDecorators, SetMetadata } from '@nestjs/common';
import type { TokenType } from '../../auth/jwt-payload.js';
import { Role } from '../../generated/prisma/client.js';
import { Roles } from './roles.decorator.js';

export const TOKEN_TYPE_KEY = 'tokenType';

// Marks the admin 2FA routes. JwtAuthGuard then accepts ONLY the short-lived
// "2fa" token there (not a normal access token), and only for an admin.
// Every other protected route accepts only "access" tokens, so the two kinds
// can never be swapped.
export const TwoFactorStep = () =>
  applyDecorators(
    SetMetadata(TOKEN_TYPE_KEY, '2fa' satisfies TokenType),
    Roles(Role.ADMIN),
  );
