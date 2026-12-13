import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service.js';
import { ProfessionalsService } from '../professionals/professionals.service.js';
import { ViewingsService } from '../viewings/viewings.service.js';

// Daily clean-up, at 3:00 AM Philippine time. Each task is safe to run
// twice, and a failing task doesn't stop the others.
@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger(MaintenanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly professionals: ProfessionalsService,
    private readonly viewings: ViewingsService,
  ) {}

  @Cron('0 3 * * *', { name: 'daily-maintenance', timeZone: 'Asia/Manila' })
  async runDaily() {
    const tasks = {
      // RA 10173: ID document files 30 days after the final decision
      deletedDocumentFiles: () =>
        this.professionals.deleteExpiredDocumentFiles(),
      // The no-show window (48 hours after a viewing) has closed
      completedViewings: () => this.viewings.completeStaleViewings(),
      // 30-day suspensions that have ended (also lifted at login), so the
      // professional's listings are public again
      liftedSuspensions: () => this.liftEndedSuspensions(),
    };
    const results: Record<string, number | 'failed'> = {};
    for (const [name, task] of Object.entries(tasks)) {
      try {
        results[name] = await task();
      } catch (error) {
        results[name] = 'failed';
        this.logger.error(`${name} failed`, (error as Error).stack);
      }
    }
    return results;
  }

  async liftEndedSuspensions() {
    const { count } = await this.prisma.user.updateMany({
      where: {
        accountStatus: 'SUSPENDED',
        suspendedUntil: { lte: new Date() },
      },
      data: { accountStatus: 'ACTIVE', suspendedUntil: null },
    });
    return count;
  }
}
