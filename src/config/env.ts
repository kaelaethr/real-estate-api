import { parseOrigins } from './cors.js';

// Checks the required environment variables once, at startup, so a missing or
// malformed secret stops the app before it serves a single request.
// Error messages name the variable but never print its value.

const REQUIRED = [
  'DATABASE_URL',
  'JWT_SECRET',
  'TWO_FACTOR_ENCRYPTION_KEY',
] as const;

// In production, users can't sign up unless OTP emails really go out
const REQUIRED_IN_PRODUCTION = [
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'CLOUDINARY_URL',
] as const;

const GENERATE_HINT =
  "Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"";

export function validateEnv(env: NodeJS.ProcessEnv = process.env): void {
  const required: readonly string[] =
    env.NODE_ENV === 'production'
      ? [...REQUIRED, ...REQUIRED_IN_PRODUCTION]
      : REQUIRED;
  const missing = required.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `Missing environment variables: ${missing.join(', ')}. See .env.example.`,
    );
  }

  // A short JWT secret can be brute-forced offline from any token it signed
  if (env.JWT_SECRET!.length < 32) {
    throw new Error(
      `JWT_SECRET must be at least 32 characters. ${GENERATE_HINT}`,
    );
  }

  // AES-256 needs exactly 32 bytes, written as 64 hex characters
  if (!/^[0-9a-fA-F]{64}$/.test(env.TWO_FACTOR_ENCRYPTION_KEY!)) {
    throw new Error(
      `TWO_FACTOR_ENCRYPTION_KEY must be 64 hex characters (32 bytes). ${GENERATE_HINT}`,
    );
  }

  // Optional; a malformed origin would silently block the frontend
  parseOrigins(env.FRONTEND_URL);

  // Optional (default 24h), but a typo would otherwise only show up as a
  // failed login
  if (env.JWT_EXPIRES_IN && !/^\d+[smhd]$/.test(env.JWT_EXPIRES_IN)) {
    throw new Error(
      'JWT_EXPIRES_IN must be a number followed by s, m, h or d (for example 24h).',
    );
  }
}
