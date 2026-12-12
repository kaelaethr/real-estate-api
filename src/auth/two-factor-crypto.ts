import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Encrypts admin TOTP secrets before they go into admin_two_factor, with
// AES-256-GCM and the 32-byte TWO_FACTOR_ENCRYPTION_KEY.
//
// Why encrypt instead of hash: unlike a password, the server must read the
// secret back to check each 6-digit code. Encryption means a leaked database
// (or backup) alone doesn't let anyone generate codes; they'd also need the
// key, which lives only in the environment.
//
// GCM also authenticates: if the stored value is altered in any way,
// decryption fails instead of returning a wrong secret.
//
// Stored format: v1:<iv>:<auth tag>:<ciphertext>, each part base64.

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12; // the recommended IV size for GCM

export function encryptSecret(plain: string, keyHex: string): string {
  // A fresh random IV every time, so the same secret never encrypts the same way
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, Buffer.from(keyHex, 'hex'), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, 'utf8'),
    cipher.final(),
  ]);
  return [VERSION, iv, cipher.getAuthTag(), ciphertext]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64')))
    .join(':');
}

export function decryptSecret(stored: string, keyHex: string): string {
  const [version, iv, tag, ciphertext] = stored.split(':');
  if (version !== VERSION || !iv || !tag || !ciphertext) {
    throw new Error('Unrecognised encrypted secret format');
  }
  const decipher = createDecipheriv(
    ALGORITHM,
    Buffer.from(keyHex, 'hex'),
    Buffer.from(iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  // Throws if the key is wrong or the stored value was tampered with
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
