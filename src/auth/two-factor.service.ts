import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import bcrypt from 'bcrypt';
import { generateSecret, generateURI, verify } from 'otplib';
import QRCode from 'qrcode';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  BACKUP_CODE_BCRYPT_ROUNDS,
  BACKUP_CODE_COUNT,
  TOTP_CLOCK_TOLERANCE_SECONDS,
  TOTP_ISSUER,
} from './auth.constants.js';
import { decryptSecret, encryptSecret } from './two-factor-crypto.js';

// No 0/O or 1/I/L, so a code read off paper can't be mistyped that way
const BACKUP_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const BACKUP_CODE_LENGTH = 10; // shown as XXXXX-XXXXX, about 49 bits of randomness

const INVALID_CODE = 'Invalid code.';

export interface TwoFactorSetup {
  otpauthUrl: string; // what the QR code contains
  qrCodeDataUrl: string; // a PNG the frontend can show directly as <img src>
  secret: string; // for typing into the app by hand if the QR can't be scanned
}

// Admin TOTP 2FA (authenticator app) with one-time backup codes
@Injectable()
export class TwoFactorService {
  private readonly key = process.env.TWO_FACTOR_ENCRYPTION_KEY!;

  // The last 30-second window each admin used a code from. A code is refused
  // if its window isn't newer, so a code seen over someone's shoulder can't
  // be used again in the same half minute. Kept in memory: enough for one
  // server instance; a restart only reopens that half-minute window once.
  private readonly lastUsedStep = new Map<number, number>();

  constructor(private readonly prisma: PrismaService) {}

  async isEnabled(userId: number): Promise<boolean> {
    const row = await this.prisma.adminTwoFactor.findUnique({
      where: { userId },
    });
    return Boolean(row?.enabledAt);
  }

  // Step 1 of first-time setup: create a secret and show it as a QR code.
  // Calling it again before enabling replaces the unconfirmed secret.
  async setup(userId: number, email: string): Promise<TwoFactorSetup> {
    if (await this.isEnabled(userId)) {
      throw new ConflictException(
        'Two-factor authentication is already set up.',
      );
    }
    const secret = generateSecret(); // 20 random bytes, Base32-encoded
    const secretEncrypted = encryptSecret(secret, this.key);
    await this.prisma.adminTwoFactor.upsert({
      where: { userId },
      update: { secretEncrypted, enabledAt: null },
      create: { userId, secretEncrypted },
    });

    const otpauthUrl = generateURI({
      issuer: TOTP_ISSUER,
      label: email,
      secret,
    });
    return {
      otpauthUrl,
      qrCodeDataUrl: await QRCode.toDataURL(otpauthUrl),
      secret,
    };
  }

  // Step 2 of first-time setup: the admin proves the app works by entering a
  // code. Only then is 2FA switched on, and the backup codes are created.
  // Returns the backup codes in plain text: the only time they are ever shown.
  async enable(userId: number, code: string): Promise<string[]> {
    const row = await this.prisma.adminTwoFactor.findUnique({
      where: { userId },
    });
    if (!row) {
      throw new BadRequestException('Start with POST /api/auth/2fa/setup.');
    }
    if (row.enabledAt) {
      throw new ConflictException(
        'Two-factor authentication is already set up.',
      );
    }
    if (!(await this.checkTotp(userId, row.secretEncrypted, code))) {
      throw new UnauthorizedException(INVALID_CODE);
    }

    const backupCodes = Array.from({ length: BACKUP_CODE_COUNT }, () =>
      this.newBackupCode(),
    );
    const hashes = await Promise.all(
      backupCodes.map((c) =>
        bcrypt.hash(this.normalize(c), BACKUP_CODE_BCRYPT_ROUNDS),
      ),
    );
    await this.prisma.$transaction([
      this.prisma.adminTwoFactor.update({
        where: { userId },
        data: { enabledAt: new Date() },
      }),
      this.prisma.backupCode.deleteMany({ where: { userId } }),
      this.prisma.backupCode.createMany({
        data: hashes.map((codeHash) => ({ userId, codeHash })),
      }),
    ]);
    return backupCodes;
  }

  // Every later admin login: a 6-digit authenticator code, or a backup code
  // if the phone is lost. Returns how many unused backup codes are left.
  async verify(
    userId: number,
    code: string,
  ): Promise<{ method: 'totp' | 'backup-code'; backupCodesLeft: number }> {
    const row = await this.prisma.adminTwoFactor.findUnique({
      where: { userId },
    });
    if (!row?.enabledAt) {
      throw new BadRequestException(
        'Two-factor authentication is not set up yet. Start with POST /api/auth/2fa/setup.',
      );
    }

    const isTotp = /^\d{6}$/.test(code);
    const ok = isTotp
      ? await this.checkTotp(userId, row.secretEncrypted, code)
      : await this.useBackupCode(userId, code);
    if (!ok) throw new UnauthorizedException(INVALID_CODE);

    const backupCodesLeft = await this.prisma.backupCode.count({
      where: { userId, usedAt: null },
    });
    return { method: isTotp ? 'totp' : 'backup-code', backupCodesLeft };
  }

  private async checkTotp(
    userId: number,
    secretEncrypted: string,
    code: string,
  ): Promise<boolean> {
    if (!/^\d{6}$/.test(code)) return false;
    const result = await verify({
      secret: decryptSecret(secretEncrypted, this.key),
      token: code,
      epochTolerance: TOTP_CLOCK_TOLERANCE_SECONDS,
      afterTimeStep: this.lastUsedStep.get(userId),
    });
    // The result type also covers counter-based codes (HOTP), which have no
    // time window; a TOTP check always reports one
    if (!result.valid || !('timeStep' in result)) return false;
    this.lastUsedStep.set(userId, result.timeStep);
    return true;
  }

  // Each backup code works once: it is marked used in the same conditional
  // UPDATE that checks it's still unused, so two requests can't both use it
  private async useBackupCode(userId: number, input: string): Promise<boolean> {
    const code = this.normalize(input);
    if (code.length !== BACKUP_CODE_LENGTH) return false;

    const unused = await this.prisma.backupCode.findMany({
      where: { userId, usedAt: null },
    });
    for (const candidate of unused) {
      if (await bcrypt.compare(code, candidate.codeHash)) {
        const { count } = await this.prisma.backupCode.updateMany({
          where: { id: candidate.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        return count === 1;
      }
    }
    return false;
  }

  private newBackupCode(): string {
    const chars = Array.from(
      { length: BACKUP_CODE_LENGTH },
      () => BACKUP_CODE_ALPHABET[randomInt(BACKUP_CODE_ALPHABET.length)],
    ).join('');
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  }

  // "abcde-fghjk", "ABCDE FGHJK" and "ABCDEFGHJK" are the same code
  private normalize(code: string): string {
    return code.replace(/[\s-]/g, '').toUpperCase();
  }
}
