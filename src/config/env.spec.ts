import { validateEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  JWT_SECRET: 'a'.repeat(64),
  TWO_FACTOR_ENCRYPTION_KEY: 'ab'.repeat(32),
};

describe('validateEnv', () => {
  it('accepts a complete environment', () => {
    expect(() => validateEnv(valid)).not.toThrow();
  });

  it('names every missing variable', () => {
    expect(() => validateEnv({ DATABASE_URL: valid.DATABASE_URL })).toThrow(
      'Missing environment variables: JWT_SECRET, TWO_FACTOR_ENCRYPTION_KEY',
    );
  });

  it('treats a blank value as missing', () => {
    expect(() => validateEnv({ ...valid, JWT_SECRET: '   ' })).toThrow(
      'Missing environment variables: JWT_SECRET',
    );
  });

  it('requires the email and file storage settings only in production', () => {
    expect(() =>
      validateEnv({ ...valid, NODE_ENV: 'development' }),
    ).not.toThrow();
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production' })).toThrow(
      'Missing environment variables: RESEND_API_KEY, EMAIL_FROM, CLOUDINARY_URL',
    );
    expect(() =>
      validateEnv({
        ...valid,
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_x',
        EMAIL_FROM: 'KayaHomes <no-reply@example.com>',
        CLOUDINARY_URL: 'cloudinary://key:secret@cloud',
      }),
    ).not.toThrow();
  });

  it('rejects a short JWT secret', () => {
    expect(() => validateEnv({ ...valid, JWT_SECRET: 'too-short' })).toThrow(
      'JWT_SECRET must be at least 32 characters',
    );
  });

  it('rejects an encryption key that is not 64 hex characters', () => {
    for (const key of ['ab'.repeat(16), 'zz'.repeat(32)]) {
      expect(() =>
        validateEnv({ ...valid, TWO_FACTOR_ENCRYPTION_KEY: key }),
      ).toThrow('TWO_FACTOR_ENCRYPTION_KEY must be 64 hex characters');
    }
  });

  it('checks the format of JWT_EXPIRES_IN when set', () => {
    for (const ok of ['24h', '30m', '7d', '3600s']) {
      expect(() => validateEnv({ ...valid, JWT_EXPIRES_IN: ok })).not.toThrow();
    }
    for (const bad of ['24 hours', '1w', 'h24', '-1h']) {
      expect(() => validateEnv({ ...valid, JWT_EXPIRES_IN: bad })).toThrow(
        'JWT_EXPIRES_IN must be',
      );
    }
  });

  it('stops at startup on a malformed FRONTEND_URL', () => {
    expect(() =>
      validateEnv({ ...valid, FRONTEND_URL: 'kayahomes.example.com' }),
    ).toThrow(/^FRONTEND_URL must be/);
    expect(() =>
      validateEnv({
        ...valid,
        FRONTEND_URL: 'https://a.example.com,http://localhost:5173',
      }),
    ).not.toThrow();
  });

  it('never puts a secret value in the error message', () => {
    const secret = 'my-secret-value';
    try {
      validateEnv({ ...valid, JWT_SECRET: secret });
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});
