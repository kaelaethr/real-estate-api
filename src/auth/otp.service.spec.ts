import bcrypt from 'bcrypt';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { OTP_MAX_ATTEMPTS, OTP_TTL_MINUTES } from './auth.constants.js';
import { OtpService } from './otp.service.js';

// The database is replaced with mocks, so these tests check the service's own
// rules (order of steps, results) without needing Postgres.
describe('OtpService', () => {
  const USER_ID = 7;
  const CODE = '123456';
  // A low bcrypt cost keeps the tests fast; compare works the same at any cost
  let codeHash: string;

  let prisma: {
    emailVerification: {
      findFirst: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    user: { update: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: OtpService;

  const storedCode = (overrides: object = {}) => ({
    id: 99,
    userId: USER_ID,
    codeHash,
    attempts: 0,
    usedAt: null,
    expiresAt: new Date(Date.now() + 5 * 60_000),
    createdAt: new Date(),
    ...overrides,
  });

  beforeAll(async () => {
    codeHash = await bcrypt.hash(CODE, 4);
  });

  beforeEach(() => {
    prisma = {
      emailVerification: {
        findFirst: vi.fn().mockResolvedValue(storedCode()),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue({ attempts: 1 }),
        update: vi.fn(),
      },
      user: { update: vi.fn() },
      $transaction: vi.fn().mockResolvedValue([]),
    };
    service = new OtpService(prisma as unknown as PrismaService);
  });

  describe('createEmailCode', () => {
    it('makes a 6-digit code, deletes older unused codes and stores only a hash', async () => {
      const db = {
        emailVerification: { deleteMany: vi.fn(), create: vi.fn() },
      };
      const before = Date.now();

      const code = await service.createEmailCode(
        db as unknown as Prisma.TransactionClient,
        USER_ID,
      );

      expect(code).toMatch(/^\d{6}$/);
      expect(db.emailVerification.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER_ID, usedAt: null },
      });
      const { data } = db.emailVerification.create.mock.calls[0][0];
      expect(data.userId).toBe(USER_ID);
      // The plain code is never stored, but the hash matches it
      expect(data.codeHash).not.toContain(code);
      expect(await bcrypt.compare(code, data.codeHash)).toBe(true);
      // Expires about 10 minutes from now
      const ttl = data.expiresAt.getTime() - before;
      expect(ttl).toBeGreaterThanOrEqual(OTP_TTL_MINUTES * 60_000);
      expect(ttl).toBeLessThan(OTP_TTL_MINUTES * 60_000 + 5_000);
    });
  });

  describe('verifyEmailCode', () => {
    it('reports no-code when the user has no unused code', async () => {
      prisma.emailVerification.findFirst.mockResolvedValue(null);
      await expect(service.verifyEmailCode(USER_ID, CODE)).resolves.toEqual({
        ok: false,
        reason: 'no-code',
      });
    });

    it('reports expired without using up an attempt', async () => {
      prisma.emailVerification.findFirst.mockResolvedValue(
        storedCode({ expiresAt: new Date(Date.now() - 1000) }),
      );
      await expect(service.verifyEmailCode(USER_ID, CODE)).resolves.toEqual({
        ok: false,
        reason: 'expired',
      });
      expect(prisma.emailVerification.updateMany).not.toHaveBeenCalled();
    });

    it('reports too-many-attempts when no attempt can be reserved, even for the right code', async () => {
      prisma.emailVerification.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.verifyEmailCode(USER_ID, CODE)).resolves.toEqual({
        ok: false,
        reason: 'too-many-attempts',
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('reserves the attempt with a conditional update before comparing', async () => {
      await service.verifyEmailCode(USER_ID, '000000');
      expect(prisma.emailVerification.updateMany).toHaveBeenCalledWith({
        where: { id: 99, usedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
    });

    it('reports wrong-code with the attempts left', async () => {
      prisma.emailVerification.findUniqueOrThrow.mockResolvedValue({
        attempts: 3,
      });
      await expect(service.verifyEmailCode(USER_ID, '000000')).resolves.toEqual(
        { ok: false, reason: 'wrong-code', attemptsLeft: 2 },
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('on the right code, marks the code used and the email verified together', async () => {
      await expect(service.verifyEmailCode(USER_ID, CODE)).resolves.toEqual({
        ok: true,
      });
      expect(prisma.$transaction).toHaveBeenCalledOnce();
      expect(prisma.emailVerification.update).toHaveBeenCalledWith({
        where: { id: 99 },
        data: { usedAt: expect.any(Date) },
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: USER_ID },
        data: { emailVerifiedAt: expect.any(Date) },
      });
    });
  });
});
