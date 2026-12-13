import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import { generate } from 'otplib';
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
const PASSWORD = 'admin-test-password-1';

// The authenticator code for the 30-second window `steps` away from now
const totp = (secret: string, steps = 0) =>
  generate({ secret, epoch: Math.floor(Date.now() / 1000) + steps * 30 });

describe('Admin 2FA (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = (name: string) =>
    http()
      .post('/api/auth/login')
      .send({ email: email(name), password: PASSWORD });
  const twoFactorToken = async (name: string) =>
    (await login(name).expect(200)).body.twoFactorToken as string;
  const post2fa = (path: string, token: string, body: object = {}) =>
    http().post(`/api/auth/2fa/${path}`).set(bearer(token)).send(body);

  // Admins can't sign up, so test admins are created directly, like the seed does
  const createAdmin = async (name: string) =>
    prisma.user.create({
      data: {
        fullName: 'Test Admin',
        email: email(name),
        passwordHash: await bcrypt.hash(PASSWORD, 4),
        role: 'ADMIN',
        emailVerifiedAt: new Date(),
      },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue({ sendOtpEmail: async () => {} })
      // Rate limits are tested on their own in auth-rate-limits.e2e-spec.ts
      .overrideProvider(RateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    await createAdmin('admin');
  });

  afterAll(async () => {
    // admin_two_factor and backup_codes rows cascade with the user
    await prisma.user.deleteMany({
      where: { email: { startsWith: `e2e-${RUN}-` } },
    });
    await app.close();
  });

  // These run in order: they follow one admin from first login to later logins
  describe('first login: setup and enable', () => {
    let token: string;
    let secret: string;
    let backupCodes: string[];

    it('gives the password a 5-minute 2FA token, not an access token', async () => {
      const res = await login('admin').expect(200);
      expect(res.body).toMatchObject({
        requiresTwoFactor: true,
        setupRequired: true,
        tokenType: 'Bearer',
        expiresIn: '5m',
      });
      expect(res.body.accessToken).toBeUndefined();
      token = res.body.twoFactorToken;
      const payload = jwt.decode(token);
      expect(payload.typ).toBe('2fa');
      expect(payload.exp - payload.iat).toBe(300);
    });

    it("doesn't let the 2FA token open normal routes", async () => {
      await http().get('/api/auth/me').set(bearer(token)).expect(401);
    });

    it('asks for setup before enable or verify', async () => {
      await post2fa('enable', token, { code: '123456' }).expect(400);
      await post2fa('verify', token, { code: '123456' }).expect(400);
    });

    it('returns a QR code and stores the secret encrypted', async () => {
      const first = (await post2fa('setup', token).expect(200)).body;
      // Calling setup again before enabling replaces the unconfirmed secret
      const res = await post2fa('setup', token).expect(200);
      secret = res.body.secret;
      expect(secret).not.toBe(first.secret);
      expect(res.body.otpauthUrl).toMatch(
        /^otpauth:\/\/totp\/KayaHomes:.+issuer=KayaHomes/,
      );
      expect(res.body.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);

      const row = await prisma.adminTwoFactor.findFirstOrThrow({
        where: { user: { email: email('admin') } },
      });
      expect(row.enabledAt).toBeNull();
      expect(row.secretEncrypted).toMatch(/^v1:/);
      expect(row.secretEncrypted).not.toContain(secret);
    });

    it('refuses a wrong code', async () => {
      const wrong = (await totp(secret)) === '000000' ? '111111' : '000000';
      const res = await post2fa('enable', token, { code: wrong }).expect(401);
      expect(res.body.message).toBe('Invalid code.');
    });

    it('switches 2FA on with a right code, returning 10 backup codes and an access token', async () => {
      const res = await post2fa('enable', token, {
        code: await totp(secret),
      }).expect(200);
      backupCodes = res.body.backupCodes;
      expect(backupCodes).toHaveLength(10);
      expect(new Set(backupCodes).size).toBe(10);
      for (const code of backupCodes)
        expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);

      await http()
        .get('/api/auth/me')
        .set(bearer(res.body.accessToken))
        .expect(200);

      const user = await prisma.user.findUniqueOrThrow({
        where: { email: email('admin') },
        include: { adminTwoFactor: true, backupCodes: true },
      });
      expect(user.adminTwoFactor?.enabledAt).not.toBeNull();
      expect(user.backupCodes).toHaveLength(10);
      const stored = user.backupCodes.map((b) => b.codeHash).join();
      for (const code of backupCodes)
        expect(stored).not.toContain(code.replace('-', ''));
    });

    it("can't be set up or enabled a second time", async () => {
      await post2fa('setup', token).expect(409);
      await post2fa('enable', token, { code: await totp(secret, 1) }).expect(
        409,
      );
    });

    describe('later logins: verify', () => {
      let nextCode: string;

      it('tells the client setup is done', async () => {
        const res = await login('admin').expect(200);
        expect(res.body).toMatchObject({
          requiresTwoFactor: true,
          setupRequired: false,
        });
        token = res.body.twoFactorToken;
      });

      it('accepts an authenticator code', async () => {
        nextCode = await totp(secret, 1); // the next window: enable used the current one
        const res = await post2fa('verify', token, { code: nextCode }).expect(
          200,
        );
        expect(res.body).toMatchObject({
          requiresTwoFactor: false,
          tokenType: 'Bearer',
          backupCodesLeft: 10,
        });
        await http()
          .get('/api/auth/me')
          .set(bearer(res.body.accessToken))
          .expect(200);
      });

      it('refuses the same code twice (replay)', async () => {
        await post2fa('verify', token, { code: nextCode }).expect(401);
      });

      it('accepts a backup code once, however it is typed', async () => {
        const typed = backupCodes[0].replace('-', '').toLowerCase();
        const res = await post2fa('verify', token, { code: typed }).expect(200);
        expect(res.body.backupCodesLeft).toBe(9);
        await post2fa('verify', token, { code: backupCodes[0] }).expect(401);
      });

      it('refuses a made-up backup code', async () => {
        await post2fa('verify', token, { code: 'AAAAA-BBBBB' }).expect(401);
      });

      it('refuses a normal access token on the 2FA routes', async () => {
        const access = (
          await post2fa('verify', token, { code: backupCodes[1] }).expect(200)
        ).body.accessToken;
        await post2fa('verify', access, { code: backupCodes[2] }).expect(401);
      });

      it('refuses an expired 2FA token', async () => {
        const admin = await prisma.user.findUniqueOrThrow({
          where: { email: email('admin') },
        });
        const expired = await jwt.signAsync(
          { sub: admin.id, typ: '2fa' },
          { expiresIn: -10 },
        );
        await post2fa('verify', expired, { code: backupCodes[3] }).expect(401);
      });
    });
  });

  it('refuses a 2FA token for a non-admin with 403', async () => {
    const consumer = await prisma.user.create({
      data: {
        fullName: 'Not Admin',
        email: email('consumer'),
        passwordHash: 'x',
        emailVerifiedAt: new Date(),
      },
    });
    const forged = await jwt.signAsync({ sub: consumer.id, typ: '2fa' });
    await post2fa('setup', forged).expect(403);
  });

  it('refuses a suspended admin', async () => {
    await createAdmin('suspended');
    const token = await twoFactorToken('suspended');
    await prisma.user.update({
      where: { email: email('suspended') },
      data: { accountStatus: 'SUSPENDED' },
    });
    await post2fa('setup', token).expect(403);
  });
});
