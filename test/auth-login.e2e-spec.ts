import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Controller, Get, INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { RateLimitGuard } from './../src/common/guards/rate-limit.guard.js';
import { Roles } from './../src/common/decorators/roles.decorator.js';
import { Role } from './../src/generated/prisma/client.js';
import { MailService } from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Every test account uses this prefix, so cleanup can't touch real data
// Unique per test file and run: files run in parallel, and two of them
// starting in the same millisecond must not share (and delete) accounts
const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `e2e-${RUN}-${name}@example.test`;
const PASSWORD = 'correct-horse-1';

const sent = new Map<string, string>();
const fakeMail = {
  async sendOtpEmail(to: string, code: string) {
    sent.set(to, code);
  },
};

// Throwaway routes, only in this test, to check the guards
@Controller('test-guards')
class GuardTestController {
  @Get('any-user') // no decorator: any logged-in user
  anyUser() {
    return { ok: true };
  }

  @Roles(Role.PROFESSIONAL)
  @Get('professionals-only')
  professionalsOnly() {
    return { ok: true };
  }
}

describe('Login, JWT and guards (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;

  const http = () => request(app.getHttpServer());
  const login = (name: string, password = PASSWORD) =>
    http()
      .post('/api/auth/login')
      .send({ email: email(name), password });
  const me = (token?: string) => {
    const req = http().get('/api/auth/me');
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  // Register and (optionally) verify an account through the real routes
  async function createAccount(name: string, role = 'CONSUMER', verify = true) {
    await http()
      .post('/api/auth/register')
      .send({
        role,
        fullName: 'Login Tester',
        email: email(name),
        password: PASSWORD,
        ...(role === 'PROFESSIONAL' && {
          phone: '09171234567',
          licenseNumber: `E2E-${RUN}-${name}`,
        }),
      })
      .expect(201);
    if (verify) {
      await http()
        .post('/api/auth/verify-email')
        .send({ email: email(name), code: sent.get(email(name)) })
        .expect(200);
    }
  }
  const tokenFor = async (name: string) =>
    (await login(name).expect(200)).body.accessToken as string;
  const userId = async (name: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { email: email(name) } })).id;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [GuardTestController],
    })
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
    jwt = app.get(JwtService);

    await createAccount('consumer');
    await createAccount('pro', 'PROFESSIONAL');
    await createAccount('unverified', 'CONSUMER', false);
  });

  afterAll(async () => {
    const testUsers = { email: { startsWith: `e2e-${RUN}-` } };
    await prisma.professionalProfile.deleteMany({ where: { user: testUsers } });
    await prisma.user.deleteMany({ where: testUsers });
    await app.close();
  });

  describe('POST /api/auth/login', () => {
    it('returns a Bearer token and the user, without the password hash', async () => {
      const res = await login('consumer').expect(200);
      expect(res.body).toMatchObject({
        tokenType: 'Bearer',
        expiresIn: process.env.JWT_EXPIRES_IN ?? '24h',
        user: { email: email('consumer'), role: 'CONSUMER' },
      });
      expect(res.body.accessToken.split('.')).toHaveLength(3);
      expect(JSON.stringify(res.body)).not.toMatch(
        /passwordHash|password_hash/,
      );

      // The token holds only the user id and its type, signed with HS256
      const header = JSON.parse(
        Buffer.from(res.body.accessToken.split('.')[0], 'base64url').toString(),
      );
      expect(header.alg).toBe('HS256');
      const payload = jwt.decode(res.body.accessToken);
      expect(Object.keys(payload).sort()).toEqual(['exp', 'iat', 'sub', 'typ']);
      expect(payload.typ).toBe('access');
    });

    it('matches the email whatever its case', async () => {
      await http()
        .post('/api/auth/login')
        .send({ email: email('consumer').toUpperCase(), password: PASSWORD })
        .expect(200);
    });

    it('gives a wrong password and an unknown email the same 401', async () => {
      const wrong = await login('consumer', 'wrong-password').expect(401);
      const unknown = await login('nobody').expect(401);
      expect(wrong.body.message).toBe('Invalid email or password.');
      expect(unknown.body.message).toBe(wrong.body.message);
    });

    it('refuses an unverified email with 403', async () => {
      const res = await login('unverified').expect(403);
      expect(res.body.message).toMatch(/^Verify your email before logging in/);
    });

    it("doesn't reveal an unverified account to a wrong password", async () => {
      await login('unverified', 'wrong-password').expect(401);
    });

    it('refuses a suspended account with 403', async () => {
      await createAccount('suspended');
      await prisma.user.update({
        where: { email: email('suspended') },
        data: { accountStatus: 'SUSPENDED' },
      });
      const res = await login('suspended').expect(403);
      expect(res.body.message).toBe('This account is suspended.');
    });

    it('never gives an admin an access token from the password alone', async () => {
      // A test admin (the seeded admin's password isn't known here). The
      // full 2FA flow is tested in auth-two-factor.e2e-spec.ts.
      await createAccount('admin-check');
      await prisma.user.update({
        where: { email: email('admin-check') },
        data: { role: 'ADMIN' },
      });
      const res = await login('admin-check').expect(200);
      expect(res.body).toMatchObject({
        requiresTwoFactor: true,
        setupRequired: true,
      });
      expect(res.body.accessToken).toBeUndefined();
    });

    it('rejects a malformed body with 400', async () => {
      await http()
        .post('/api/auth/login')
        .send({ email: 'not-an-email', password: PASSWORD })
        .expect(400);
      await http()
        .post('/api/auth/login')
        .send({ email: email('consumer') })
        .expect(400);
    });
  });

  describe('JwtAuthGuard (default deny)', () => {
    it('lets a valid token through and returns the current user', async () => {
      const res = await me(await tokenFor('consumer')).expect(200);
      expect(res.body).toMatchObject({
        email: email('consumer'),
        role: 'CONSUMER',
      });
      expect(JSON.stringify(res.body)).not.toMatch(
        /passwordHash|password_hash/,
      );
    });

    it('protects routes that are not @Public with 401', async () => {
      await me().expect(401);
      await http().get('/api/test-guards/any-user').expect(401);
      await http().get('/api').expect(200); // the one public route stays open
    });

    it.each([
      ['a malformed header', 'Token abc'],
      ['a garbage token', 'Bearer not.a.token'],
    ])('rejects %s with 401', async (_case, header) => {
      await http().get('/api/auth/me').set('Authorization', header).expect(401);
    });

    it('rejects an expired token with 401', async () => {
      const token = await jwt.signAsync(
        { sub: await userId('consumer'), typ: 'access' },
        { expiresIn: -10 },
      );
      await me(token).expect(401);
    });

    it('rejects a token signed with another secret with 401', async () => {
      const token = await jwt.signAsync(
        { sub: await userId('consumer'), typ: 'access' },
        { secret: 'x'.repeat(64) },
      );
      await me(token).expect(401);
    });

    it('rejects an unsigned ("alg: none") token with 401', async () => {
      const part = (o: object) =>
        Buffer.from(JSON.stringify(o)).toString('base64url');
      const token = `${part({ alg: 'none', typ: 'JWT' })}.${part({ sub: await userId('consumer'), typ: 'access' })}.`;
      await me(token).expect(401);
    });

    it('rejects a 2FA token on normal routes with 401', async () => {
      const token = await jwt.signAsync({
        sub: await userId('consumer'),
        typ: '2fa',
      });
      await me(token).expect(401);
    });

    it('blocks a suspended user at once, even with a token issued before', async () => {
      await createAccount('suspend-later');
      const token = await tokenFor('suspend-later');
      await me(token).expect(200);
      await prisma.user.update({
        where: { email: email('suspend-later') },
        data: { accountStatus: 'SUSPENDED' },
      });
      const res = await me(token).expect(403);
      expect(res.body.message).toBe('This account is suspended.');
    });

    it('rejects the token of a deleted user with 401', async () => {
      await createAccount('deleted');
      const token = await tokenFor('deleted');
      await prisma.user.delete({ where: { email: email('deleted') } });
      await me(token).expect(401);
    });
  });

  describe('RolesGuard', () => {
    // Get the token first: awaiting inside .set() would run a second request
    // while the first is still being built
    it('allows a route without @Roles() for any logged-in user', async () => {
      const token = await tokenFor('consumer');
      await http()
        .get('/api/test-guards/any-user')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    });

    it('answers 403 for a logged-in user with the wrong role', async () => {
      const token = await tokenFor('consumer');
      const res = await http()
        .get('/api/test-guards/professionals-only')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(res.body.message).toBe(
        "Your account doesn't have permission to do this.",
      );
    });

    it('allows the right role', async () => {
      const token = await tokenFor('pro');
      await http()
        .get('/api/test-guards/professionals-only')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    });

    it('answers 401 (not 403) when not logged in', async () => {
      await http().get('/api/test-guards/professionals-only').expect(401);
    });

    it('uses the role from the database, not one claimed in the token', async () => {
      const token = await tokenFor('consumer');
      // Even a token whose payload claimed a role couldn't help: the guard ignores it
      const forged = await jwt.signAsync({
        sub: await userId('consumer'),
        typ: 'access',
        role: 'PROFESSIONAL',
      });
      await http()
        .get('/api/test-guards/professionals-only')
        .set('Authorization', `Bearer ${forged}`)
        .expect(403);
      await http()
        .get('/api/test-guards/professionals-only')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    });
  });
});
