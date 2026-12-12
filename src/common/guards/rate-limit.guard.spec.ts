import { Reflector } from '@nestjs/core';
import type { JwtService } from '@nestjs/jwt';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { RateLimitGuard } from './rate-limit.guard.js';

// Only getTracker is tested here (who a request counts against); the limits
// themselves are tested end to end in test/auth-rate-limits.e2e-spec.ts
describe('RateLimitGuard tracker', () => {
  const jwt = { verifyAsync: vi.fn() };
  const guard = new RateLimitGuard(
    { throttlers: [{ ttl: 60_000, limit: 5 }] },
    {} as ThrottlerStorage,
    new Reflector(),
    jwt as unknown as JwtService,
  );
  const trackerFor = (authorization?: string) =>
    (
      guard as unknown as { getTracker(req: object): Promise<string> }
    ).getTracker({
      ip: '203.0.113.9',
      headers: { authorization },
    });

  // Braces matter: a function returned from beforeEach runs as a teardown
  beforeEach(() => {
    jwt.verifyAsync.mockReset();
  });

  it('counts requests without a token by IP', async () => {
    expect(await trackerFor(undefined)).toBe('203.0.113.9');
  });

  it('counts a valid 2FA token against the admin, not the IP', async () => {
    jwt.verifyAsync.mockResolvedValue({ sub: 42, typ: '2fa' });
    expect(await trackerFor('Bearer two.factor.token')).toBe('admin:42');
  });

  it('counts a normal access token by IP', async () => {
    jwt.verifyAsync.mockResolvedValue({ sub: 42, typ: 'access' });
    expect(await trackerFor('Bearer access.token.here')).toBe('203.0.113.9');
  });

  it("counts a forged token by IP, so it can't use up an admin's limit", async () => {
    jwt.verifyAsync.mockRejectedValue(new Error('invalid signature'));
    expect(await trackerFor('Bearer forged.token.here')).toBe('203.0.113.9');
  });
});
