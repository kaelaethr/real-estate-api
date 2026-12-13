import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { RateLimitGuard } from './../src/common/guards/rate-limit.guard.js';
import { Role } from './../src/generated/prisma/client.js';
import { MailService } from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { StorageService } from './../src/storage/storage.service.js';

// Shared setup for the feature e2e tests (Phases 3-6): one app per file,
// fake email and file storage, no rate limits, and accounts that are
// cleaned up afterwards.

// Real file checks, fake uploads: nothing leaves the machine
class FakeStorage extends StorageService {
  override async uploadListingImage() {
    return `https://res.cloudinary.com/demo/image/upload/v1/kayahomes/listings/${randomUUID()}.jpg`;
  }
  override async uploadPrivateDocument() {
    return `kayahomes/documents/${randomUUID()}.pdf`;
  }
  override documentDownloadLink(reference: string) {
    return {
      url: `https://example.test/private/${reference}`,
      expiresAt: new Date(Date.now() + 300_000),
    };
  }
  override async deleteListingImage() {
    return true;
  }
  override async deleteDocument() {
    return true;
  }
}

// Smallest valid files, by their magic numbers
export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
export const PDF = Buffer.from('%PDF-1.4\n%fake\n');

export interface TestAccount {
  id: number;
  token: string;
  email: string;
}

export async function createTestApp() {
  const RUN = randomUUID().slice(0, 8);
  const sent = new Map<string, string>();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue({
      async sendOtpEmail(to: string, code: string) {
        sent.set(to, code);
      },
    })
    .overrideProvider(StorageService)
    .useClass(FakeStorage)
    .overrideProvider(RateLimitGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app: INestApplication = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  const jwt = app.get(JwtService);
  const http = () => request(app.getHttpServer());
  const emailOf = (name: string) => `e2e-${RUN}-${name}@example.test`;

  // Registers, verifies and logs in through the real routes
  async function account(
    name: string,
    role: 'CONSUMER' | 'PROFESSIONAL' = 'CONSUMER',
    extra: { phone?: string } = {},
  ): Promise<TestAccount> {
    const email = emailOf(name);
    await http()
      .post('/api/auth/register')
      .send({
        role,
        fullName: `Test ${name}`,
        email,
        password: 'correct-horse-1',
        ...extra,
        ...(role === 'PROFESSIONAL' && {
          phone: '09171234567',
          licenseNumber: `E2E-${RUN}-${name}`,
        }),
      })
      .expect(201);
    await http()
      .post('/api/auth/verify-email')
      .send({ email, code: sent.get(email) })
      .expect(200);
    const login = await http()
      .post('/api/auth/login')
      .send({ email, password: 'correct-horse-1' })
      .expect(200);
    return { id: login.body.user.id, token: login.body.accessToken, email };
  }

  // A professional the admins have already verified
  async function verifiedPro(name: string) {
    const pro = await account(name, 'PROFESSIONAL');
    await prisma.professionalProfile.update({
      where: { userId: pro.id },
      data: { verificationStatus: 'VERIFIED' },
    });
    return pro;
  }

  // Admins can't sign up, and their real login needs 2FA; for tests one is
  // created directly and given an access token signed with the app's key
  async function admin(name: string): Promise<TestAccount> {
    const email = emailOf(name);
    const user = await prisma.user.create({
      data: {
        fullName: `Admin ${name}`,
        email,
        passwordHash: 'not-used',
        role: Role.ADMIN,
        emailVerifiedAt: new Date(),
      },
    });
    const token = await jwt.signAsync({ sub: user.id, typ: 'access' });
    return { id: user.id, token, email };
  }

  // A listing with what the checklist needs (a house: areas and rooms)
  async function listingBody(listingTypeCode = 'SALE') {
    const [house, listingType, barangay] = await Promise.all([
      prisma.propertyType.findUniqueOrThrow({ where: { code: 'HOUSE' } }),
      prisma.listingType.findUniqueOrThrow({
        where: { code: listingTypeCode },
      }),
      prisma.barangay.findFirstOrThrow(),
    ]);
    return {
      title: 'Two-storey house near the river',
      description: 'A quiet family home with a small garden and parking.',
      price: '4500000.00',
      propertyTypeId: house.id,
      listingTypeId: listingType.id,
      barangayId: barangay.id,
      floorArea: '120.5',
      lotArea: 200,
      bedrooms: 3,
      bathrooms: 2,
    };
  }

  // An ACTIVE listing owned by the given (verified) professional
  async function activeListing(pro: TestAccount, listingTypeCode = 'SALE') {
    const created = await http()
      .post('/api/properties')
      .set('Authorization', `Bearer ${pro.token}`)
      .send(await listingBody(listingTypeCode))
      .expect(201);
    const active = await prisma.listingStatus.findUniqueOrThrow({
      where: { code: 'ACTIVE' },
    });
    await prisma.property.update({
      where: { id: created.body.id },
      data: { listingStatusId: active.id },
    });
    return created.body.id as number;
  }

  async function close() {
    const users = { email: { startsWith: `e2e-${RUN}-` } };
    const ofUsers = { user: users };
    const listings = { professional: ofUsers };
    await prisma.strike.deleteMany({ where: ofUsers });
    await prisma.viewing.deleteMany({
      where: { OR: [{ consumer: users }, { property: listings }] },
    });
    await prisma.inquiry.deleteMany({
      where: { OR: [ofUsers, { property: listings }] },
    });
    await prisma.favorite.deleteMany({
      where: { OR: [ofUsers, { property: listings }] },
    });
    await prisma.property.deleteMany({ where: listings });
    await prisma.verificationDocument.deleteMany({
      where: { professional: ofUsers },
    });
    await prisma.professionalProfile.deleteMany({ where: ofUsers });
    await prisma.user.deleteMany({ where: users });
    await app.close();
  }

  const auth = (account: TestAccount) => ({
    Authorization: `Bearer ${account.token}`,
  });

  return {
    app,
    prisma,
    http,
    account,
    verifiedPro,
    admin,
    listingBody,
    activeListing,
    auth,
    close,
  };
}
