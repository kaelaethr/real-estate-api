import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { MailService } from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// The only e2e file that keeps the real RateLimitGuard. Each request below
// comes from the same test IP, and counts are kept per app instance.
// Unique per test file and run: files run in parallel, and two of them
// starting in the same millisecond must not share (and delete) accounts
const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `e2e-${RUN}-${name}@example.test`;

describe('Rate limits (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;

  const http = () => request(app.getHttpServer());
  // Sends the same request n times, one after another; returns the statuses
  const repeat = async (n: number, send: () => request.Test) => {
    const statuses: number[] = [];
    for (let i = 0; i < n; i++) statuses.push((await send()).status);
    return statuses;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ sendOtpEmail: async () => {} })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { startsWith: `e2e-${RUN}-` } },
    });
    await app.close();
  });

  it('login: 5 per minute, failed attempts included, then 429', async () => {
    const attempt = () =>
      http()
        .post('/api/auth/login')
        .send({ email: email('nobody'), password: 'wrong-password' });
    expect(await repeat(5, attempt)).toEqual([401, 401, 401, 401, 401]);

    const blocked = await attempt().expect(429);
    expect(blocked.body.message).toBe(
      'Too many requests. Please wait a minute and try again.',
    );
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts each route separately', async () => {
    // Login is used up above, but verify-email still has its own 5
    await http()
      .post('/api/auth/verify-email')
      .send({ email: email('nobody'), code: '123456' })
      .expect(400);
  });

  it('verify-email: 5 per minute, then 429', async () => {
    const attempt = () =>
      http()
        .post('/api/auth/verify-email')
        .send({ email: email('nobody'), code: '123456' });
    // One was already used in the previous test
    expect(await repeat(4, attempt)).toEqual([400, 400, 400, 400]);
    await attempt().expect(429);
  });

  it('resend-otp: 1 per minute, then 429', async () => {
    const attempt = () =>
      http()
        .post('/api/auth/resend-otp')
        .send({ email: email('nobody') });
    await attempt().expect(200);
    await attempt().expect(429);
  });

  describe('2FA verify: 5 per minute per admin, whatever the IP', () => {
    const createAdmin = (name: string) =>
      prisma.user.create({
        data: {
          fullName: 'Test Admin',
          email: email(name),
          passwordHash: 'x',
          role: 'ADMIN',
          emailVerifiedAt: new Date(),
        },
      });
    const twoFactorToken = async (name: string) =>
      jwt.signAsync({ sub: (await createAdmin(name)).id, typ: '2fa' });
    const verify = (token: string) =>
      http()
        .post('/api/auth/2fa/verify')
        .set('Authorization', `Bearer ${token}`)
        .send({ code: '123456' });

    it('blocks the 6th code for one admin, but not another admin from the same IP', async () => {
      const tokenA = await twoFactorToken('admin-a');
      const tokenB = await twoFactorToken('admin-b');

      // Not set up yet, so each attempt is a 400; what matters is that the 6th isn't let through
      expect(await repeat(5, () => verify(tokenA))).toEqual([
        400, 400, 400, 400, 400,
      ]);
      await verify(tokenA).expect(429);

      // Counted per admin, so admin B still gets their own 5
      expect((await verify(tokenB)).status).not.toBe(429);
    });

    it("can't use up an admin's limit with a forged token", async () => {
      const victim = await createAdmin('admin-c');
      const forged = await jwt.signAsync(
        { sub: victim.id, typ: '2fa' },
        { secret: 'x'.repeat(64) },
      );
      // Forged tokens are counted by IP (and rejected with 401), not against the admin
      await repeat(3, () => verify(forged));
      const realToken = await jwt.signAsync({ sub: victim.id, typ: '2fa' });
      expect((await verify(realToken)).status).toBe(400);
    });
  });

  it('every other route: 100 per minute, then 429', async () => {
    const statuses = await repeat(101, () => http().get('/api'));
    expect(statuses.slice(0, 100).every((s) => s === 200)).toBe(true);
    expect(statuses[100]).toBe(429);
  });
});
