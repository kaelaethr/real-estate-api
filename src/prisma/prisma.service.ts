import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

// The one database client for the whole app. Prisma 7 talks to PostgreSQL
// through a driver adapter; PrismaPg wraps a `pg` connection pool.
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is not set. Add it to .env.');
    }
    super({ adapter: new PrismaPg({ connectionString }) });
  }

  // Run one query at startup so a wrong DATABASE_URL or a stopped database
  // stops the app at boot, instead of failing on the first request.
  async onModuleInit() {
    await this.$queryRaw`SELECT 1`;
  }

  // Close the pool on shutdown (needs app.enableShutdownHooks() in main.ts)
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
