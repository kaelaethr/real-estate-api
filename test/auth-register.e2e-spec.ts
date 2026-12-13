import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { RateLimitGuard } from './../src/common/guards/rate-limit.guard.js';
import { MailService } from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// Every test account uses this domain, so cleanup can't touch real data
// Unique per test file and run: files run in parallel, and two of them
// starting in the same millisecond must not share (and delete) accounts
const RUN = randomUUID().slice(0, 8);
const email = (name: string) => `e2e-${RUN}-${name}@example.test`;
const license = (name: string) => `E2E-${RUN}-${name}`;

// Instead of emailing, remember the last code sent to each address.
// Addresses containing "mailfail" behave like a provider outage.
const sentCodes = new Map<string, string>();
const fakeMail = {
  async sendOtpEmail(to: string, code: string) {
    if (to.includes('mailfail')) {
      throw new ServiceUnavailableException('The email could not be sent.');
    }
    sentCodes.set(to, code);
  },
};

describe('POST /api/auth/register (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const consumer = (overrides: Record<string, unknown> = {}) => ({
    role: 'CONSUMER',
    fullName: 'Juan Dela Cruz',
    email: email('consumer'),
    password: 'correct-horse-1',
    ...overrides,
  });
  const professional = (overrides: Record<string, unknown> = {}) => ({
    role: 'PROFESSIONAL',
    fullName: 'Maria Santos',
    email: email('pro'),
    password: 'correct-horse-2',
    phone: '09171234567',
    licenseNumber: license('pro'),
    agencyName: 'Caraga Realty',
    ...overrides,
  });
  const register = (body: object) =>
    request(app.getHttpServer()).post('/api/auth/register').send(body);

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
    const testUsers = { email: { startsWith: `e2e-${RUN}-` } };
    await prisma.professionalProfile.deleteMany({ where: { user: testUsers } });
    await prisma.user.deleteMany({ where: testUsers }); // codes cascade
    await app.close();
  });

  it('registers a consumer and emails a code', async () => {
    const res = await register(
      consumer({ email: `  ${email('consumer').toUpperCase()} ` }),
    ).expect(201);

    expect(res.body.user).toMatchObject({
      email: email('consumer'), // trimmed and lowercased
      role: 'CONSUMER',
      accountStatus: 'ACTIVE',
      emailVerifiedAt: null,
      phone: null,
      professionalProfile: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);

    const saved = await prisma.user.findUniqueOrThrow({
      where: { email: email('consumer') },
      include: { emailVerifications: true },
    });
    expect(await bcrypt.compare('correct-horse-1', saved.passwordHash)).toBe(
      true,
    );

    // One code, stored only as a hash of what was emailed, expiring in ~10 minutes
    const code = sentCodes.get(email('consumer'))!;
    expect(code).toMatch(/^\d{6}$/);
    expect(saved.emailVerifications).toHaveLength(1);
    const otp = saved.emailVerifications[0];
    expect(otp.codeHash).not.toContain(code);
    expect(await bcrypt.compare(code, otp.codeHash)).toBe(true);
    const minutesLeft = (otp.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutesLeft).toBeGreaterThan(9);
    expect(minutesLeft).toBeLessThanOrEqual(10);
  });

  it('registers a professional with a PENDING profile', async () => {
    const res = await register(professional()).expect(201);
    expect(res.body.user).toMatchObject({
      role: 'PROFESSIONAL',
      phone: '09171234567',
      professionalProfile: {
        licenseNumber: license('pro'),
        agencyName: 'Caraga Realty',
        phone: '09171234567',
        verificationStatus: 'PENDING',
      },
    });
  });

  it('accepts an optional phone for consumers', async () => {
    const res = await register(
      consumer({ email: email('withphone'), phone: '+639181234567' }),
    ).expect(201);
    expect(res.body.user.phone).toBe('+639181234567');
  });

  describe('rejects with 400', () => {
    it.each([
      ['an ADMIN sign-up', consumer({ email: email('admin'), role: 'ADMIN' })],
      ['a missing role', consumer({ email: email('norole'), role: undefined })],
      ['an invalid email', consumer({ email: 'not-an-email' })],
      [
        'a password under 8 characters',
        consumer({ email: email('short'), password: 'short1' }),
      ],
      [
        'a password over 72 bytes',
        consumer({ email: email('long'), password: 'ñ'.repeat(40) }),
      ],
      [
        'a non-PH phone number',
        consumer({ email: email('badphone'), phone: '12345' }),
      ],
      [
        'a professional without a license',
        professional({ email: email('nolic'), licenseNumber: undefined }),
      ],
      [
        'a professional without a phone',
        professional({ email: email('nophone'), phone: undefined }),
      ],
      [
        'a consumer with a license number',
        consumer({ email: email('conslic'), licenseNumber: 'X-1' }),
      ],
      [
        'an unknown field',
        consumer({ email: email('extra'), accountStatus: 'ACTIVE' }),
      ],
    ])('%s', async (_case, body) => {
      await register(body).expect(400);
    });

    it('and saves nothing', async () => {
      expect(
        await prisma.user.count({ where: { email: email('admin') } }),
      ).toBe(0);
    });
  });

  it('rejects a taken email with 409, whatever its case', async () => {
    const res = await register(
      consumer({ email: email('consumer').toUpperCase() }),
    ).expect(409);
    expect(res.body.message).toBe('An account with this email already exists.');
  });

  it('rejects a taken license number with 409', async () => {
    const res = await register(professional({ email: email('pro2') })).expect(
      409,
    );
    expect(res.body.message).toBe('This license number is already registered.');
  });

  it('saves nothing when the email cannot be sent (503)', async () => {
    await register(consumer({ email: email('mailfail') })).expect(503);
    expect(
      await prisma.user.count({ where: { email: email('mailfail') } }),
    ).toBe(0);
    // ...so the same person can simply try again later
    await register(consumer({ email: email('mailfail') })).expect(503);
  });
});
