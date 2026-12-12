import { Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { JWT_ALGORITHM, type JwtPayload } from '../../auth/jwt-payload.js';

// Counts requests per IP address, except on the admin 2FA routes, where it
// counts per admin. There the attacker already has the password and a 2FA
// token, so the limit must follow the account: switching IP addresses must
// not buy more guesses at the 6-digit code.
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    private readonly jwt: JwtService,
  ) {
    super(options, storage, reflector);
  }

  protected override async getTracker(
    req: Record<string, any>,
  ): Promise<string> {
    const [scheme, token] =
      (req.headers?.authorization as string | undefined)?.split(' ') ?? [];
    if (scheme === 'Bearer' && token) {
      try {
        // Verified, not just decoded: a forged token naming an admin must not
        // be able to use up that admin's limit and lock them out
        const payload = await this.jwt.verifyAsync<JwtPayload>(token, {
          algorithms: [JWT_ALGORITHM],
        });
        if (payload.typ === '2fa') return `admin:${payload.sub}`;
      } catch {
        // Invalid token: count it by IP like any other request
      }
    }
    return super.getTracker(req);
  }
}
