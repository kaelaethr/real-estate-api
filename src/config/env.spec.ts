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

  it('never puts a secret value in the error message', () => {
    const secret = 'my-secret-value';
    try {
      validateEnv({ ...valid, JWT_SECRET: secret });
    } catch (error) {
      expect((error as Error).message).not.toContain(secret);
    }
  });
});
