import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  pageArgs,
  pageResult,
  type PaginationQueryDto,
} from '../common/dto/pagination.dto.js';
import type { Prisma, StrikeReason } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  BOOKING_BAN_DAYS,
  consequenceFor,
  DAY_MS,
  STRIKE_EXPIRY_DAYS,
} from './strike-policy.js';

type Db = Prisma.TransactionClient;

export interface NewStrike {
  userId: number;
  reason: StrikeReason;
  points: 1 | 2;
  viewingId?: number;
  issuedById?: number; // empty = issued automatically by the system
}

// Only unexpired, unwaived strikes count
const activeStrikes = (userId: number, now = new Date()) =>
  ({
    userId,
    waivedAt: null,
    expiresAt: { gt: now },
  }) satisfies Prisma.StrikeWhereInput;

@Injectable()
export class StrikesService {
  private readonly logger = new Logger(StrikesService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Issues a strike and applies what the new total leads to. Takes the
  // transaction to run in, so a cancellation and its strike are saved together.
  async issue(db: Db, strike: NewStrike) {
    const created = await db.strike.create({
      data: {
        ...strike,
        expiresAt: new Date(Date.now() + STRIKE_EXPIRY_DAYS * DAY_MS),
      },
    });
    const result = await this.applyConsequences(db, strike.userId);
    return { strike: created, ...result };
  }

  async activePoints(db: Db, userId: number) {
    const { _sum } = await db.strike.aggregate({
      where: activeStrikes(userId),
      _sum: { points: true },
    });
    return _sum.points ?? 0;
  }

  private async applyConsequences(db: Db, userId: number) {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        role: true,
        accountStatus: true,
        bookingBannedUntil: true,
        professionalProfile: { select: { verificationStatus: true } },
      },
    });
    const points = await this.activePoints(db, userId);
    const consequence = consequenceFor(user.role, points);

    if (consequence === 'booking-ban') {
      const until = new Date(Date.now() + BOOKING_BAN_DAYS * DAY_MS);
      // A new strike while banned starts the 30 days again
      if (!user.bookingBannedUntil || user.bookingBannedUntil < until)
        await db.user.update({
          where: { id: userId },
          data: { bookingBannedUntil: until },
        });
    }
    if (
      (consequence === 'suspended' || consequence === 'verification-removed') &&
      user.accountStatus === 'ACTIVE'
    )
      await db.user.update({
        where: { id: userId },
        data: { accountStatus: 'SUSPENDED' },
      });
    if (
      consequence === 'verification-removed' &&
      user.professionalProfile?.verificationStatus === 'VERIFIED'
    )
      await db.professionalProfile.update({
        where: { userId },
        data: {
          verificationStatus: 'REJECTED',
          rejectionReason:
            'Verification removed: 7 or more active strike points.',
        },
      });
    if (consequence)
      this.logger.warn(`User ${userId} has ${points} points: ${consequence}`);
    return { activePoints: points, consequence };
  }

  // An admin waives a strike (emergency, or a disputed no-show they accept).
  // If a consumer drops below 3 points, their booking ban is lifted.
  // A professional's suspension is lifted by an admin, through account status.
  async waive(adminId: number, strikeId: number, reason: string) {
    return this.prisma.$transaction(async (db) => {
      const strike = await db.strike.findUnique({ where: { id: strikeId } });
      if (!strike) throw new NotFoundException('Strike not found.');
      if (strike.waivedAt)
        throw new ConflictException('This strike is already waived.');
      const waived = await db.strike.update({
        where: { id: strikeId },
        data: {
          waivedAt: new Date(),
          waivedById: adminId,
          waiveReason: reason,
        },
      });
      const points = await this.activePoints(db, strike.userId);
      const user = await db.user.findUniqueOrThrow({
        where: { id: strike.userId },
      });
      if (
        consequenceFor(user.role, points) !== 'booking-ban' &&
        user.bookingBannedUntil
      )
        await db.user.update({
          where: { id: user.id },
          data: { bookingBannedUntil: null },
        });
      return { strike: waived, activePoints: points };
    });
  }

  // The user's side of a no-show (decision 6). An admin then waives or keeps it.
  async dispute(userId: number, strikeId: number, reason: string) {
    const strike = await this.prisma.strike.findUnique({
      where: { id: strikeId },
    });
    if (!strike) throw new NotFoundException('Strike not found.');
    if (strike.userId !== userId)
      throw new ForbiddenException('This strike belongs to someone else.');
    if (strike.reason !== 'NO_SHOW')
      throw new BadRequestException('Only no-show strikes can be disputed.');
    if (strike.waivedAt || strike.expiresAt <= new Date())
      throw new BadRequestException('This strike no longer counts.');
    if (strike.disputedAt)
      throw new ConflictException('This strike is already disputed.');
    return this.prisma.strike.update({
      where: { id: strikeId },
      data: { disputeReason: reason, disputedAt: new Date() },
    });
  }

  async mine(userId: number, query: PaginationQueryDto) {
    const where = { userId };
    const [data, total, points] = await Promise.all([
      this.prisma.strike.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.strike.count({ where }),
      this.activePoints(this.prisma, userId),
    ]);
    return { ...pageResult(data, total, query), activePoints: points };
  }

  async list(
    query: PaginationQueryDto & { userId?: number; disputed?: boolean },
  ) {
    const where: Prisma.StrikeWhereInput = {
      ...(query.userId && { userId: query.userId }),
      ...(query.disputed && { disputedAt: { not: null }, waivedAt: null }),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.strike.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        include: {
          user: {
            select: { id: true, fullName: true, email: true, role: true },
          },
        },
        ...pageArgs(query),
      }),
      this.prisma.strike.count({ where }),
    ]);
    return pageResult(data, total, query);
  }
}
