import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { isUniqueViolation } from '../common/db-errors.js';
import { paginate } from '../common/dto/pagination.dto.js';
import type { Prisma, ViewingStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicListing } from '../properties/listing-queries.js';
import { DAY_MS } from '../strikes/strike-policy.js';
import { StrikesService } from '../strikes/strikes.service.js';
import type { PublicUser } from '../users/public-user.js';
import {
  cancellationPenalty,
  HOUR_MS,
  MAX_BOOKING_AHEAD_DAYS,
  MIN_BOOKING_NOTICE_HOURS,
  NO_SHOW_POINTS,
  OUTCOME_WINDOW_HOURS,
} from './cancellation-policy.js';
import type { BookViewingDto, ViewingsQueryDto } from './dto/viewing.dto.js';

type Db = Prisma.TransactionClient;

const viewingSelect = {
  id: true,
  scheduledAt: true,
  status: true,
  consumerNote: true,
  confirmedAt: true,
  cancelledAt: true,
  cancelledById: true,
  cancellationReason: true,
  createdAt: true,
  property: {
    select: {
      id: true,
      title: true,
      professional: {
        select: {
          userId: true,
          phone: true,
          agencyName: true,
          user: { select: { fullName: true } },
        },
      },
    },
  },
  consumer: { select: { id: true, fullName: true, phone: true } },
} satisfies Prisma.ViewingSelect;

type ViewingRow = Prisma.ViewingGetPayload<{ select: typeof viewingSelect }>;

// Phone numbers are shared only once the professional has confirmed
// (handoff 3.1, privacy)
const CONTACT_STATUSES: ViewingStatus[] = ['CONFIRMED', 'COMPLETED'];
export const OPEN_STATUSES: ViewingStatus[] = ['REQUESTED', 'CONFIRMED'];

function present(viewing: ViewingRow) {
  const shareContact = CONTACT_STATUSES.includes(viewing.status);
  const { professional } = viewing.property;
  return {
    ...viewing,
    property: { id: viewing.property.id, title: viewing.property.title },
    professional: {
      fullName: professional.user.fullName,
      agencyName: professional.agencyName,
      phone: shareContact ? professional.phone : null,
    },
    consumer: {
      id: viewing.consumer.id,
      fullName: viewing.consumer.fullName,
      phone: shareContact ? viewing.consumer.phone : null,
    },
  };
}

@Injectable()
export class ViewingsService {
  private readonly logger = new Logger(ViewingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly strikes: StrikesService,
  ) {}

  // Consumers only. The extra verification layer for this risky action
  // (handoff 3.1) is a phone number on the account.
  async book(user: PublicUser, propertyId: number, dto: BookViewingDto) {
    if (!user.phone)
      throw new ForbiddenException(
        'Add a phone number to your account (PATCH /api/users/me) before booking a viewing.',
      );
    const account = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { bookingBannedUntil: true },
    });
    if (account.bookingBannedUntil && account.bookingBannedUntil > new Date())
      throw new ForbiddenException(
        `You can't book viewings until ${account.bookingBannedUntil.toISOString()} because of strike points.`,
      );

    const scheduledAt = new Date(dto.scheduledAt);
    // One clock: the same "now" is checked here and saved as created_at,
    // so the database's 3-hour CHECK can't disagree with this check
    const now = new Date();
    if (
      scheduledAt.getTime() <
      now.getTime() + MIN_BOOKING_NOTICE_HOURS * HOUR_MS
    )
      throw new BadRequestException(
        `A viewing must be booked at least ${MIN_BOOKING_NOTICE_HOURS} hours ahead.`,
      );
    if (scheduledAt.getTime() > now.getTime() + MAX_BOOKING_AHEAD_DAYS * DAY_MS)
      throw new BadRequestException(
        `A viewing can be booked at most ${MAX_BOOKING_AHEAD_DAYS} days ahead.`,
      );

    const listing = await this.prisma.property.findFirst({
      where: { id: propertyId, ...publicListing },
    });
    if (!listing) throw new NotFoundException('Listing not found.');

    // A partial unique index allows one open viewing per consumer and
    // listing, so two bookings sent at once can't both get through
    try {
      const viewing = await this.prisma.viewing.create({
        data: {
          propertyId,
          consumerId: user.id,
          scheduledAt,
          consumerNote: dto.note,
          createdAt: now,
        },
        select: viewingSelect,
      });
      return present(viewing);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(
          'You already have an open viewing for this listing.',
        );
      throw error;
    }
  }

  mine(consumerId: number, query: ViewingsQueryDto) {
    return this.list({ consumerId }, query);
  }

  received(professionalUserId: number, query: ViewingsQueryDto) {
    return this.list(
      { property: { professional: { userId: professionalUserId } } },
      query,
    );
  }

  // REQUESTED → CONFIRMED, by the listing's professional
  async confirm(userId: number, id: number) {
    const viewing = await this.forProfessional(userId, id, ['REQUESTED']);
    if (viewing.scheduledAt <= new Date())
      throw new BadRequestException('This viewing time has passed.');
    return this.prisma.$transaction((db) =>
      this.move(db, id, ['REQUESTED'], {
        status: 'CONFIRMED',
        confirmedAt: new Date(),
      }),
    );
  }

  // REQUESTED → DECLINED, by the listing's professional; no penalty
  async decline(userId: number, id: number, reason?: string) {
    await this.forProfessional(userId, id, ['REQUESTED']);
    return this.prisma.$transaction((db) =>
      this.move(db, id, ['REQUESTED'], {
        status: 'DECLINED',
        cancellationReason: reason,
      }),
    );
  }

  // CONFIRMED → COMPLETED or NO_SHOW, during the 48 hours after the viewing
  async complete(userId: number, id: number) {
    await this.forOutcome(userId, id);
    return this.prisma.$transaction((db) =>
      this.move(db, id, ['CONFIRMED'], { status: 'COMPLETED' }),
    );
  }

  // A no-show gives the consumer 2 points automatically. The professional
  // only gets the viewing back, not the consumer's strike record.
  async noShow(userId: number, id: number) {
    const viewing = await this.forOutcome(userId, id);
    return this.prisma.$transaction(async (db) => {
      const updated = await this.move(db, id, ['CONFIRMED'], {
        status: 'NO_SHOW',
      });
      await this.strikes.issue(db, {
        userId: viewing.consumer.id,
        viewingId: id,
        reason: 'NO_SHOW',
        points: NO_SHOW_POINTS,
      });
      return updated;
    });
  }

  // Who may cancel, and what it costs:
  // - consumer, REQUESTED (never confirmed): free, even after its time, so
  //   a request nobody answered doesn't block them from booking again
  // - consumer, CONFIRMED: the cancellation policy, from the booking time
  // - professional, CONFIRMED: the same policy, from the confirmation time
  //   (a request is declined instead)
  // The status change and the strike are saved in one transaction, and the
  // change only applies if the status hasn't moved meanwhile.
  async cancel(user: PublicUser, id: number, reason?: string) {
    const viewing = await this.find(id);
    const isConsumer = viewing.consumer.id === user.id;
    const isProfessional = viewing.property.professional.userId === user.id;
    if (!isConsumer && !isProfessional)
      throw new ForbiddenException('This viewing belongs to someone else.');
    const allowed: ViewingStatus[] = isConsumer ? OPEN_STATUSES : ['CONFIRMED'];
    if (!allowed.includes(viewing.status))
      throw new BadRequestException(
        `A ${viewing.status} viewing can't be cancelled${isProfessional && viewing.status === 'REQUESTED' ? '; decline it instead' : ''}.`,
      );

    const cancelledAt = new Date();
    const confirmed = viewing.status === 'CONFIRMED';
    if (confirmed && viewing.scheduledAt <= cancelledAt)
      throw new BadRequestException(
        'This viewing time has passed; the professional marks it completed or a no-show.',
      );
    const penalty = confirmed
      ? cancellationPenalty(
          cancelledAt,
          viewing.scheduledAt,
          isConsumer ? viewing.createdAt : viewing.confirmedAt!,
        )
      : null;

    return this.prisma.$transaction(async (db) => {
      const updated = await this.move(db, id, [viewing.status], {
        status: 'CANCELLED',
        cancelledAt,
        cancelledById: user.id,
        cancellationReason: reason,
      });
      // The canceller sees their own strike and standing
      const strike = penalty
        ? await this.strikes.issue(db, {
            userId: user.id,
            viewingId: id,
            ...penalty,
          })
        : null;
      return { viewing: updated, strike };
    });
  }

  // Closing a listing (properties service): its REQUESTED viewings are
  // declined with no points. Refused while CONFIRMED viewings are still
  // ahead: the professional cancels those under the normal policy first.
  async closeListingViewings(db: Db, propertyId: number) {
    const upcoming = await db.viewing.count({
      where: {
        propertyId,
        status: 'CONFIRMED',
        scheduledAt: { gt: new Date() },
      },
    });
    if (upcoming > 0)
      throw new ConflictException(
        `This listing has ${upcoming} confirmed viewing(s) ahead. Cancel them before closing it.`,
      );
    await db.viewing.updateMany({
      where: { propertyId, status: 'REQUESTED' },
      data: {
        status: 'DECLINED',
        cancellationReason: 'The listing was closed.',
      },
    });
  }

  // Daily job: CONFIRMED viewings more than 48 hours in the past are marked
  // COMPLETED, so the no-show window really closes
  async completeStaleViewings() {
    const { count } = await this.prisma.viewing.updateMany({
      where: {
        status: 'CONFIRMED',
        scheduledAt: {
          lt: new Date(Date.now() - OUTCOME_WINDOW_HOURS * HOUR_MS),
        },
      },
      data: { status: 'COMPLETED' },
    });
    if (count > 0)
      this.logger.log(`Marked ${count} past viewing(s) as completed.`);
    return count;
  }

  private list(where: Prisma.ViewingWhereInput, query: ViewingsQueryDto) {
    const filter = { ...where, ...(query.status && { status: query.status }) };
    return paginate(
      query,
      async (page) =>
        (
          await this.prisma.viewing.findMany({
            where: filter,
            orderBy: { scheduledAt: 'asc' },
            select: viewingSelect,
            ...page,
          })
        ).map(present),
      () => this.prisma.viewing.count({ where: filter }),
    );
  }

  private async find(id: number) {
    const viewing = await this.prisma.viewing.findUnique({
      where: { id },
      select: viewingSelect,
    });
    if (!viewing) throw new NotFoundException('Viewing not found.');
    return viewing;
  }

  private async forProfessional(
    userId: number,
    id: number,
    statuses: ViewingStatus[],
  ) {
    const viewing = await this.find(id);
    if (viewing.property.professional.userId !== userId)
      throw new ForbiddenException('This viewing belongs to someone else.');
    if (!statuses.includes(viewing.status))
      throw new BadRequestException(
        `This viewing is ${viewing.status}; it must be ${statuses.join(' or ')}.`,
      );
    return viewing;
  }

  // Completed / no-show: CONFIRMED, after the viewing, within 48 hours
  private async forOutcome(userId: number, id: number) {
    const viewing = await this.forProfessional(userId, id, ['CONFIRMED']);
    const sinceViewing = Date.now() - viewing.scheduledAt.getTime();
    if (sinceViewing < 0)
      throw new BadRequestException("This viewing hasn't happened yet.");
    if (sinceViewing > OUTCOME_WINDOW_HOURS * HOUR_MS)
      throw new BadRequestException(
        `The outcome can only be set within ${OUTCOME_WINDOW_HOURS} hours after the viewing.`,
      );
    return viewing;
  }

  // Changes the status only if it is still one of `from`. Two requests at
  // the same moment (a double-click, or a cancel during a confirm) can't
  // both succeed: the second gets 409 and its strike is never issued.
  private async move(
    db: Db,
    id: number,
    from: ViewingStatus[],
    data: Prisma.ViewingUncheckedUpdateManyInput,
  ) {
    const { count } = await db.viewing.updateMany({
      where: { id, status: { in: from } },
      data,
    });
    if (count === 0)
      throw new ConflictException(
        'This viewing was just changed by someone else. Reload it and try again.',
      );
    return present(
      await db.viewing.findUniqueOrThrow({
        where: { id },
        select: viewingSelect,
      }),
    );
  }
}
