import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  paginate,
  type PaginationQueryDto,
} from '../common/dto/pagination.dto.js';
import type { Prisma, StrikeReason } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  BOOKING_BAN_DAYS,
  consequenceFor,
  consequenceMessage,
  DAY_MS,
  PRO_SUSPENSION_DAYS,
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
const activeStrikes = (userId: number) =>
  ({
    userId,
    waivedAt: null,
    expiresAt: { gt: new Date() },
  }) satisfies Prisma.StrikeWhereInput;

// What a user sees of their own strikes: no admin ids (who issued or waived)
const ownStrikeSelect = {
  id: true,
  viewingId: true,
  reason: true,
  points: true,
  issuedAt: true,
  expiresAt: true,
  waivedAt: true,
  waiveReason: true,
  disputeReason: true,
  disputedAt: true,
} satisfies Prisma.StrikeSelect;

@Injectable()
export class StrikesService {
  private readonly logger = new Logger(StrikesService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Issues a strike and applies what the new total leads to. Takes the
  // transaction to run in, so a cancellation and its strike are saved together.
  async issue(db: Db, strike: NewStrike) {
    await this.lockUser(db, strike.userId);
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

  // Strikes for one user are handled one at a time: two strikes saved at the
  // same moment would otherwise each count the total without the other, and
  // could both miss a threshold (e.g. 1 + 1 + 1 seen as 2 twice)
  private async lockUser(db: Db, userId: number) {
    await db.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  }

  private async applyConsequences(db: Db, userId: number) {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        role: true,
        accountStatus: true,
        bookingBannedUntil: true,
        suspendedUntil: true,
        professionalProfile: { select: { verificationStatus: true } },
      },
    });
    const points = await this.activePoints(db, userId);
    const consequence = consequenceFor(user.role, points);
    const later = (current: Date | null, days: number) => {
      const until = new Date(Date.now() + days * DAY_MS);
      return !current || current < until ? until : current;
    };

    // A new strike while banned or suspended starts the 30 days again
    if (consequence === 'booking-ban')
      await db.user.update({
        where: { id: userId },
        data: {
          bookingBannedUntil: later(user.bookingBannedUntil, BOOKING_BAN_DAYS),
        },
      });

    if (consequence === 'suspended' || consequence === 'verification-removed') {
      // An admin's open-ended suspension (no end date) or a DISABLED
      // account is left as it is
      const adminHold =
        user.accountStatus === 'DISABLED' ||
        (user.accountStatus === 'SUSPENDED' && !user.suspendedUntil);
      if (!adminHold)
        await db.user.update({
          where: { id: userId },
          data: {
            accountStatus: 'SUSPENDED',
            suspendedUntil: later(user.suspendedUntil, PRO_SUSPENSION_DAYS),
          },
        });
    }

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
  // A professional's suspension ends on its date, or an admin lifts it.
  async waive(adminId: number, strikeId: number, reason: string) {
    return this.prisma.$transaction(async (db) => {
      const strike = await db.strike.findUnique({ where: { id: strikeId } });
      if (!strike) throw new NotFoundException('Strike not found.');
      await this.lockUser(db, strike.userId);
      // Conditional update: two waives at once can't both succeed
      const { count } = await db.strike.updateMany({
        where: { id: strikeId, waivedAt: null },
        data: {
          waivedAt: new Date(),
          waivedById: adminId,
          waiveReason: reason,
        },
      });
      if (count === 0)
        throw new ConflictException('This strike is already waived.');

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
      return {
        strike: await db.strike.findUniqueOrThrow({ where: { id: strikeId } }),
        activePoints: points,
      };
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
    const { count } = await this.prisma.strike.updateMany({
      where: { id: strikeId, disputedAt: null },
      data: { disputeReason: reason, disputedAt: new Date() },
    });
    if (count === 0)
      throw new ConflictException('This strike is already disputed.');
    return this.prisma.strike.findUniqueOrThrow({
      where: { id: strikeId },
      select: ownStrikeSelect,
    });
  }

  // The user's own strikes, plus their standing: active points, what they
  // lead to (the 3-point warning included) and any ban or suspension date
  async mine(userId: number, query: PaginationQueryDto) {
    const where = { userId };
    const [page, standing] = await Promise.all([
      paginate(
        query,
        (args) =>
          this.prisma.strike.findMany({
            where,
            orderBy: { issuedAt: 'desc' },
            select: ownStrikeSelect,
            ...args,
          }),
        () => this.prisma.strike.count({ where }),
      ),
      this.standing(userId),
    ]);
    return { ...page, standing };
  }

  async standing(userId: number) {
    const [user, activePoints] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { role: true, bookingBannedUntil: true, suspendedUntil: true },
      }),
      this.activePoints(this.prisma, userId),
    ]);
    const consequence = consequenceFor(user.role, activePoints);
    const now = new Date();
    return {
      activePoints,
      consequence,
      message: consequenceMessage(consequence),
      bookingBannedUntil:
        user.bookingBannedUntil && user.bookingBannedUntil > now
          ? user.bookingBannedUntil
          : null,
      suspendedUntil:
        user.suspendedUntil && user.suspendedUntil > now
          ? user.suspendedUntil
          : null,
    };
  }

  list(query: PaginationQueryDto & { userId?: number; disputed?: boolean }) {
    const where: Prisma.StrikeWhereInput = {
      ...(query.userId && { userId: query.userId }),
      ...(query.disputed && { disputedAt: { not: null }, waivedAt: null }),
    };
    return paginate(
      query,
      (args) =>
        this.prisma.strike.findMany({
          where,
          orderBy: { issuedAt: 'desc' },
          include: {
            user: {
              select: { id: true, fullName: true, email: true, role: true },
            },
          },
          ...args,
        }),
      () => this.prisma.strike.count({ where }),
    );
  }
}
