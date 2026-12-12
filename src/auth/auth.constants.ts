// bcrypt cost factor for passwords and codes: each +1 doubles the time to hash
// (and to brute-force). Same value as the seed's admin password.
export const BCRYPT_ROUNDS = 12;

// Email verification codes (handoff 3.1)
export const OTP_LENGTH = 6;
export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5; // per code; a new code starts again at 0

// Admin 2FA (handoff 3.1): password -> short-lived 2FA token -> 6-digit code
export const TWO_FACTOR_TOKEN_TTL = '5m';
export const TOTP_ISSUER = 'KayaHomes'; // the name shown in the authenticator app
// Accept a code from the 30-second window just before or after "now", so a
// phone clock that is slightly off still works
export const TOTP_CLOCK_TOLERANCE_SECONDS = 30;
export const BACKUP_CODE_COUNT = 10;
// Backup codes are long random strings, not human-chosen passwords, so a
// lower bcrypt cost is still safe and keeps checking all ten fast
export const BACKUP_CODE_BCRYPT_ROUNDS = 10;
