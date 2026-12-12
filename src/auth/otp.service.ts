import { Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import bcrypt from 'bcrypt';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  BCRYPT_ROUNDS,
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MINUTES,
} from './auth.constants.js';

export type EmailCodeResult =
  | { ok: true }
  | { ok: false; reason: 'no-code' | 'expired' | 'too-many-attempts' }
  | { ok: false; reason: 'wrong-code'; attemptsLeft: number };

// Email verification codes. Only a bcrypt hash of each code is stored, so a
// leaked database doesn't hand out working codes.
@Injectable()
export class OtpService {
  constructor(private readonly prisma: PrismaService) {}

  // Creates a new code for the user and deletes their older unused ones, so
  // only the latest code works. Takes the transaction it should run in and
  // returns the plain code, which exists only long enough to be emailed.
  async createEmailCode(
    db: Prisma.TransactionClient,
    userId: number,
  ): Promise<string> {
    // randomInt uses the OS's secure random source; Math.random is guessable
    const code = randomInt(0, 10 ** OTP_LENGTH)
      .toString()
      .padStart(OTP_LENGTH, '0');

    await db.emailVerification.deleteMany({ where: { userId, usedAt: null } });
    await db.emailVerification.create({
      data: {
        userId,
        codeHash: await bcrypt.hash(code, BCRYPT_ROUNDS),
        expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
      },
    });
    return code;
  }

  // Checks a code against the user's latest unused one. On success the code
  // is marked used and the user's email marked verified, together.
  async verifyEmailCode(
    userId: number,
    code: string,
  ): Promise<EmailCodeResult> {
    const otp = await this.prisma.emailVerification.findFirst({
      where: { userId, usedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) return { ok: false, reason: 'no-code' };
    if (otp.expiresAt <= new Date()) return { ok: false, reason: 'expired' };

    // Use up one attempt BEFORE comparing, in a single conditional UPDATE.
    // Ten guesses sent at the same moment still get only the attempts left,
    // because the database applies the "attempts < 5" check row by row.
    const reserved = await this.prisma.emailVerification.updateMany({
      where: { id: otp.id, usedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (reserved.count === 0) return { ok: false, reason: 'too-many-attempts' };

    if (!(await bcrypt.compare(code, otp.codeHash))) {
      const { attempts } =
        await this.prisma.emailVerification.findUniqueOrThrow({
          where: { id: otp.id },
          select: { attempts: true },
        });
      return {
        ok: false,
        reason: 'wrong-code',
        attemptsLeft: Math.max(0, OTP_MAX_ATTEMPTS - attempts),
      };
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.emailVerification.update({
        where: { id: otp.id },
        data: { usedAt: now },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { emailVerifiedAt: now },
      }),
    ]);
    return { ok: true };
  }
}
