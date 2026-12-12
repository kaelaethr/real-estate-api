import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { RateLimitGuard } from './../src/common/guards/rate-limit.guard.js';
import { MailService } from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Every test account uses this prefix, so cleanup can't touch real data
// Unique per test file and run: files run in parallel, and two of them
// starting in the same millisecond must not share (and delete) accounts
const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `e2e-${RUN}-${name}@example.test`;

// Instead of emailing, remember every code sent. `failNext` makes the next
// send behave like a provider outage.
const sent: { to: string; code: string }[] = [];
const fakeMail = {
  failNext: false,
  async sendOtpEmail(to: string, code: string) {
    if (this.failNext) {
      this.failNext = false;
      throw new ServiceUnavailableException('The email could not be sent.');
    }
    sent.push({ to, code });
  },
};
const lastCode = (to: string) => sent.filter((s) => s.to === to).at(-1)!.code;
const sentCount = (to: string) => sent.filter((s) => s.to === to).length;
// A code that is certainly wrong: the real one with its first digit changed
const wrongCode = (code: string) =>
  `${(Number(code[0]) + 1) % 10}${code.slice(1)}`;

describe('Email OTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(`/api/auth/${path}`).send(body);
  const signUp = (name: string) =>
    post('register', {
      role: 'CONSUMER',
      fullName: 'OTP Tester',
      email: email(name),
      password: 'correct-horse-1',
    }).expect(201);
  const verify = (name: string, code: string) =>
    post('verify-email', { email: email(name), code });
  const latestOtp = (name: string) =>
    prisma.emailVerification.findFirstOrThrow({
      where: { user: { email: email(name) } },
      orderBy: { createdAt: 'desc' },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue(fakeMail)
      // Rate limits are tested on their own in auth-rate-limits.e2e-spec.ts
      .overrideProvider(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { startsWith: `e2e-${RUN}-` } },
    });
    await app.close();
  });

  describe('POST /api/auth/verify-email', () => {
    it('counts a wrong code, then verifies with the right one', async () => {
      await signUp('happy');
      const code = lastCode(email('happy'));

      const wrong = await verify('happy', wrongCode(code)).expect(400);
      expect(wrong.body.message).toBe('Wrong code. 4 attempt(s) left.');

      const ok = await verify('happy', code).expect(200);
      expect(ok.body.message).toBe('Email verified. You can now log in.');

      const user = await prisma.user.findUniqueOrThrow({
        where: { email: email('happy') },
      });
      expect(user.emailVerifiedAt).not.toBeNull();
      const otp = await latestOtp('happy');
      expect(otp.usedAt).not.toBeNull();
      expect(otp.attempts).toBe(2);
    });

    it('answers 409 once the email is verified', async () => {
      const res = await verify('happy', lastCode(email('happy'))).expect(409);
      expect(res.body.message).toBe(
        'This email is already verified. You can log in.',
      );
    });

    it('blocks the code after 5 tries, even the right one', async () => {
      await signUp('locked');
      const code = lastCode(email('locked'));
      for (const left of [4, 3, 2, 1]) {
        const res = await verify('locked', wrongCode(code)).expect(400);
        expect(res.body.message).toBe(`Wrong code. ${left} attempt(s) left.`);
      }
      const fifth = await verify('locked', wrongCode(code)).expect(400);
      expect(fifth.body.message).toBe(
        'Wrong code. No attempts left for this code; request a new one.',
      );

      const res = await verify('locked', code).expect(400);
      expect(res.body.message).toBe(
        'Too many wrong attempts for this code. Request a new one.',
      );
      expect((await latestOtp('locked')).attempts).toBe(5);
    });

    it('never allows more than 5 tries, even for parallel guesses', async () => {
      await signUp('parallel');
      const code = lastCode(email('parallel'));
      const results = await Promise.all(
        Array.from({ length: 10 }, () => verify('parallel', wrongCode(code))),
      );
      expect(results.every((r) => r.status === 400)).toBe(true);
      const tooMany = results.filter((r) =>
        r.body.message.startsWith('Too many'),
      );
      expect(tooMany).toHaveLength(5); // only 5 guesses were actually checked
      expect((await latestOtp('parallel')).attempts).toBe(5);
    });

    it('rejects an expired code', async () => {
      await signUp('expired');
      const otp = await latestOtp('expired');
      await prisma.emailVerification.update({
        where: { id: otp.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const res = await verify('expired', lastCode(email('expired'))).expect(
        400,
      );
      expect(res.body.message).toBe(
        'This code has expired. Request a new one.',
      );
    });

    it('gives an unknown email the same answer as a missing code', async () => {
      const res = await verify('nobody', '123456').expect(400);
      expect(res.body.message).toBe(
        'Invalid or expired code. Request a new one.',
      );
    });

    it.each([['12345'], ['1234567'], ['abcdef'], ['']])(
      'rejects code %j with 400',
      async (code) => {
        await verify('happy', code).expect(400);
      },
    );
  });

  describe('POST /api/auth/resend-otp', () => {
    const RESEND_MESSAGE =
      'If this email belongs to an account that still needs verification, we sent it a new code.';

    it('replaces the old code with a new one', async () => {
      await signUp('resend');
      const oldCode = lastCode(email('resend'));

      const res = await post('resend-otp', { email: email('resend') }).expect(
        200,
      );
      expect(res.body.message).toBe(RESEND_MESSAGE);
      const newCode = lastCode(email('resend'));
      expect(sentCount(email('resend'))).toBe(2);

      // Only the newest code exists; it starts with a fresh 5 attempts
      expect(
        await prisma.emailVerification.count({
          where: { user: { email: email('resend') } },
        }),
      ).toBe(1);
      if (oldCode !== newCode) await verify('resend', oldCode).expect(400);
      await verify('resend', newCode).expect(200);
    });

    it('gives the same answer for an unknown email and sends nothing', async () => {
      const res = await post('resend-otp', { email: email('nobody') }).expect(
        200,
      );
      expect(res.body.message).toBe(RESEND_MESSAGE);
      expect(sentCount(email('nobody'))).toBe(0);
    });

    it('gives the same answer for a verified email and sends nothing', async () => {
      const before = sentCount(email('happy'));
      const res = await post('resend-otp', { email: email('happy') }).expect(
        200,
      );
      expect(res.body.message).toBe(RESEND_MESSAGE);
      expect(sentCount(email('happy'))).toBe(before);
    });

    it('keeps the previous code working when the email fails', async () => {
      await signUp('mailfail');
      const code = lastCode(email('mailfail'));
      fakeMail.failNext = true;
      const res = await post('resend-otp', { email: email('mailfail') }).expect(
        200,
      );
      expect(res.body.message).toBe(RESEND_MESSAGE); // no 503: that would reveal the account
      await verify('mailfail', code).expect(200);
    });

    it('matches the email whatever its case', async () => {
      await signUp('case');
      await post('resend-otp', {
        email: `  ${email('case').toUpperCase()} `,
      }).expect(200);
      expect(sentCount(email('case'))).toBe(2);
    });
  });
});
