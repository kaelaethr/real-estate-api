// Seed: reference data (lookup tables, PSGC locations) and the first admin account.
// Run with `npx prisma db seed`. Safe to run more than once: every row is upserted
// on its natural key (code, PSGC code, email), so a second run creates no duplicates.
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import bcrypt from 'bcrypt';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Role } from '../src/generated/prisma/client.js';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Add it to .env before seeding.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

// bcrypt cost factor: each +1 doubles the time to hash, and to brute-force
const BCRYPT_ROUNDS = 12;

// ---------- Lookup tables ----------

// The requires_* flags drive the submit-for-review checklist (Phase 3).
// "Required" means the field must be filled; 0 bedrooms is valid (a studio).
const PROPERTY_TYPES = [
  {
    code: 'HOUSE',
    name: 'House',
    requiresFloorArea: true,
    requiresLotArea: true,
    requiresRooms: true,
  },
  {
    code: 'CONDO',
    name: 'Condominium',
    requiresFloorArea: true,
    requiresLotArea: false,
    requiresRooms: true,
  },
  {
    code: 'APARTMENT',
    name: 'Apartment',
    requiresFloorArea: true,
    requiresLotArea: false,
    requiresRooms: true,
  },
  {
    code: 'LOT',
    name: 'Lot',
    requiresFloorArea: false,
    requiresLotArea: true,
    requiresRooms: false,
  },
];

const LISTING_TYPES = [
  { code: 'SALE', name: 'For Sale', priceUnit: 'total' },
  { code: 'RENT', name: 'For Rent', priceUnit: 'per month' },
];

// Only public statuses appear in search
const LISTING_STATUSES = [
  { code: 'DRAFT', name: 'Draft', isPublic: false },
  { code: 'PENDING_REVIEW', name: 'Pending review', isPublic: false },
  { code: 'ACTIVE', name: 'Active', isPublic: true },
  { code: 'REJECTED', name: 'Rejected', isPublic: false },
  { code: 'INACTIVE', name: 'Inactive', isPublic: false },
  { code: 'SOLD', name: 'Sold', isPublic: false },
  { code: 'RENTED', name: 'Rented', isPublic: false },
];

// The one status each listing type can never have
const FORBIDDEN_STATUS: Record<string, string> = {
  SALE: 'RENTED',
  RENT: 'SOLD',
};

async function seedLookupTables() {
  // Admins can edit property types (handoff decision 8), so an existing row is
  // left alone: re-running the seed must not undo an admin's changes.
  for (const type of PROPERTY_TYPES) {
    await prisma.propertyType.upsert({
      where: { code: type.code },
      update: {},
      create: type,
    });
  }

  // Listing types and statuses are read-only in the app, so the seed is their
  // source of truth and brings existing rows back in line with it.
  const listingTypes = [];
  for (const type of LISTING_TYPES) {
    listingTypes.push(
      await prisma.listingType.upsert({
        where: { code: type.code },
        update: type,
        create: type,
      }),
    );
  }
  const listingStatuses = [];
  for (const status of LISTING_STATUSES) {
    listingStatuses.push(
      await prisma.listingStatus.upsert({
        where: { code: status.code },
        update: status,
        create: status,
      }),
    );
  }

  // Allowed (type, status) pairs. properties references this table with a
  // composite foreign key, so the database itself rejects a RENT listing marked SOLD.
  for (const type of listingTypes) {
    for (const status of listingStatuses) {
      if (FORBIDDEN_STATUS[type.code] === status.code) continue;
      const pair = { listingTypeId: type.id, listingStatusId: status.id };
      await prisma.listingTypeStatus.upsert({
        where: { listingTypeId_listingStatusId: pair },
        update: {},
        create: pair,
      });
    }
  }
}

// ---------- PSGC locations ----------

type Place = { code: string; name: string };
type PsgcData = {
  region: Place;
  provinces: (Place & {
    citiesMunicipalities: (Place & { barangays: Place[] })[];
  })[];
};

// Locations are read-only reference data from the PSA, so names are updated on
// re-run in case the source file is refreshed. See the "source" field in the file.
async function seedLocations() {
  const data = JSON.parse(
    readFileSync(
      new URL('./seed-data/caraga-psgc.json', import.meta.url),
      'utf8',
    ),
  ) as PsgcData;

  const region = await prisma.region.upsert({
    where: { psgcCode: data.region.code },
    update: { name: data.region.name },
    create: { psgcCode: data.region.code, name: data.region.name },
  });

  for (const p of data.provinces) {
    const province = await prisma.province.upsert({
      where: { psgcCode: p.code },
      update: { name: p.name, regionId: region.id },
      create: { psgcCode: p.code, name: p.name, regionId: region.id },
    });

    for (const c of p.citiesMunicipalities) {
      const city = await prisma.cityMunicipality.upsert({
        where: { psgcCode: c.code },
        update: { name: c.name, provinceId: province.id },
        create: { psgcCode: c.code, name: c.name, provinceId: province.id },
      });

      // A city's barangays don't depend on each other, so they're sent in parallel
      await Promise.all(
        c.barangays.map((b) =>
          prisma.barangay.upsert({
            where: { psgcCode: b.code },
            update: { name: b.name, cityMunicipalityId: city.id },
            create: {
              psgcCode: b.code,
              name: b.name,
              cityMunicipalityId: city.id,
            },
          }),
        ),
      );
    }
  }
}

// ---------- First admin ----------

// Admins are only ever created here. No admin_two_factor row is made: with none,
// the first login forces 2FA setup (Phase 2).
async function seedAdmin() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error(
      'Set ADMIN_EMAIL and ADMIN_PASSWORD in .env before seeding.',
    );
  }
  if (password.length < 12) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
  }

  // An existing account is never changed, so re-running the seed can't reset
  // the admin's password (changing ADMIN_PASSWORD later has no effect).
  const admin = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      fullName: 'KayaHomes Admin',
      email,
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
      role: Role.ADMIN,
      // The email came from whoever runs the seed, so it needs no OTP check
      emailVerifiedAt: new Date(),
    },
  });

  if (admin.role !== Role.ADMIN) {
    throw new Error(
      'ADMIN_EMAIL belongs to an existing non-admin account. Use another email.',
    );
  }
}

// ---------- Run ----------

async function printCounts() {
  console.table({
    regions: await prisma.region.count(),
    provinces: await prisma.province.count(),
    cities_municipalities: await prisma.cityMunicipality.count(),
    barangays: await prisma.barangay.count(),
    property_types: await prisma.propertyType.count(),
    listing_types: await prisma.listingType.count(),
    listing_statuses: await prisma.listingStatus.count(),
    listing_type_statuses: await prisma.listingTypeStatus.count(),
    users: await prisma.user.count(),
    admin_two_factor: await prisma.adminTwoFactor.count(),
  });
}

try {
  await seedLookupTables();
  await seedLocations();
  await seedAdmin();
  console.log('Seed finished. Row counts:');
  await printCounts();
} catch (error) {
  console.error('Seed failed:', error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
