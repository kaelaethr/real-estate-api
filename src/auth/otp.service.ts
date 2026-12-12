import { Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import bcrypt from 'bcrypt';
import type { Prisma } from '../generated/prisma/client.js';
import {
  BCRYPT_ROUNDS,
  OTP_LENGTH,
  OTP_TTL_MINUTES,
} from './auth.constants.js';

// Email verification codes. Only a bcrypt hash of each code is stored, so a
// leaked database doesn't hand out working codes.
@Injectable()
export class OtpService {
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
}
