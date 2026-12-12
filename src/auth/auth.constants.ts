// bcrypt cost factor for passwords and codes: each +1 doubles the time to hash
// (and to brute-force). Same value as the seed's admin password.
export const BCRYPT_ROUNDS = 12;

// Email verification codes (handoff 3.1)
export const OTP_LENGTH = 6;
export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5; // per code; a new code starts again at 0
