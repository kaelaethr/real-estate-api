import { Prisma } from '../generated/prisma/client.js';

// Prisma 7 with @prisma/adapter-pg passes the Postgres error code on here
// (some constraint errors, such as CHECK and partial unique indexes, only
// carry this code, not one of Prisma's own P20xx codes)
export function postgresCode(error: unknown): string | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return;
  const meta = error.meta as
    { driverAdapterError?: { cause?: { originalCode?: string } } } | undefined;
  return meta?.driverAdapterError?.cause?.originalCode;
}

// A unique index or constraint refused the write
export const isUniqueViolation = (error: unknown) =>
  (error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002') ||
  postgresCode(error) === '23505';
