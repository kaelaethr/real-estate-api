// Rate limits (handoff decision 5, plus 2FA verify agreed on 2026-12-13).
// Use with @Throttle(...) on a route. Going over answers 429 with a
// Retry-After header.

const MINUTE = 60_000;

// Every route not listed below: a generous limit against floods and scripts
export const DEFAULT_LIMIT = { ttl: MINUTE, limit: 100 };

const perMinute = (limit: number) => ({ default: { ttl: MINUTE, limit } });

export const RATE_LIMITS = {
  login: perMinute(5),
  verifyEmail: perMinute(5),
  resendOtp: perMinute(1), // each one sends an email
  twoFactorCode: perMinute(5), // 2FA enable and verify: both check a code
};
