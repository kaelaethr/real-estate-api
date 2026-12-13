import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  // "Up" means the app answers AND can reach the database. Render restarts
  // or holds back a deploy while this answers anything other than 2xx.
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      // No error details: this route is public
      throw new ServiceUnavailableException('The database is not reachable.');
    }
    return { status: 'ok', database: 'up' };
  }
}
