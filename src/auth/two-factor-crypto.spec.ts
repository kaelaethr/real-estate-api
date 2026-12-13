import { decryptSecret, encryptSecret } from './two-factor-crypto.js';

const KEY = 'ab'.repeat(32);
const OTHER_KEY = 'cd'.repeat(32);
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

describe('two-factor secret encryption', () => {
  it('decrypts back to the original secret', () => {
    expect(decryptSecret(encryptSecret(SECRET, KEY), KEY)).toBe(SECRET);
  });

  it("doesn't contain the secret in readable form", () => {
    const stored = encryptSecret(SECRET, KEY);
    expect(stored).toMatch(/^v1:/);
    expect(stored).not.toContain(SECRET);
  });

  it('encrypts the same secret differently each time (random IV)', () => {
    expect(encryptSecret(SECRET, KEY)).not.toBe(encryptSecret(SECRET, KEY));
  });

  it('fails with the wrong key', () => {
    expect(() =>
      decryptSecret(encryptSecret(SECRET, KEY), OTHER_KEY),
    ).toThrow();
  });

  it('fails if the stored value was altered', () => {
    const [version, iv, tag, ciphertext] = encryptSecret(SECRET, KEY).split(
      ':',
    );
    const bytes = Buffer.from(ciphertext, 'base64');
    bytes[0] ^= 1; // flip one bit
    const tampered = [version, iv, tag, bytes.toString('base64')].join(':');
    expect(() => decryptSecret(tampered, KEY)).toThrow();
  });

  it('rejects an unknown format', () => {
    expect(() => decryptSecret(SECRET, KEY)).toThrow(
      'Unrecognised encrypted secret format',
    );
  });
});
