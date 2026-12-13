import type { Request } from 'express';
import type { PublicUser } from '../users/public-user.js';

// What a token carries. Kept minimal: the guard reloads the user from the
// database on every request, so role and account status are always current
// and never read from a token that may be up to 24 hours old.
//   typ "access": a normal login token, accepted by every protected route
//   typ "2fa":    an admin's short-lived token, only for the 2FA step (step 6)
export type TokenType = 'access' | '2fa';
export interface JwtPayload {
  sub: number; // user id
  typ: TokenType;
}

// Only HS256, so a token can't choose a weaker algorithm (or "none") itself
export const JWT_ALGORITHM = 'HS256';

// A request that passed JwtAuthGuard
export interface AuthenticatedRequest extends Request {
  user: PublicUser;
}
