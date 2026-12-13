import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { pageArgs, pageResult } from '../common/dto/pagination.dto.js';
import type { Prisma, ViewingStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicListing } from '../properties/properties.service.js';
import { DAY_MS } from '../strikes/strike-policy.js';
import { StrikesService } from '../strikes/strikes.service.js';
import type { PublicUser } from '../users/public-user.js';
import {
  cancellationPenalty,
  HOUR_MS,
  MAX_BOOKING_AHEAD_DAYS,
  MIN_BOOKING_NOTICE_HOURS,
} from './cancellation-policy.js';
import type { BookViewingDto, ViewingsQueryDto } from './dto/viewing.dto.js';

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
const OPEN_STATUSES: ViewingStatus[] = ['REQUESTED', 'CONFIRMED'];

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
    const now = Date.now();
    if (scheduledAt.getTime() < now + MIN_BOOKING_NOTICE_HOURS * HOUR_MS)
      throw new BadRequestException(
        `A viewing must be booked at least ${MIN_BOOKING_NOTICE_HOURS} hours ahead.`,
      );
    if (scheduledAt.getTime() > now + MAX_BOOKING_AHEAD_DAYS * DAY_MS)
      throw new BadRequestException(
        `A viewing can be booked at most ${MAX_BOOKING_AHEAD_DAYS} days ahead.`,
      );

    const listing = await this.prisma.property.findFirst({
      where: { id: propertyId, ...publicListing },
    });
    if (!listing) throw new NotFoundException('Listing not found.');
    const open = await this.prisma.viewing.findFirst({
      where: { propertyId, consumerId: user.id, status: { in: OPEN_STATUSES } },
    });
    if (open)
      throw new ConflictException(
        'You already have an open viewing for this listing.',
      );

    const viewing = await this.prisma.viewing.create({
      data: {
        propertyId,
        consumerId: user.id,
        scheduledAt,
        consumerNote: dto.note,
      },
      select: viewingSelect,
    });
    return present(viewing);
  }

  async mine(consumerId: number, query: ViewingsQueryDto) {
    return this.list({ consumerId }, query);
  }

  async received(professionalUserId: number, query: ViewingsQueryDto) {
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
    return this.update(id, { status: 'CONFIRMED', confirmedAt: new Date() });
  }

  // REQUESTED → DECLINED, by the listing's professional; no penalty
  async decline(userId: number, id: number, reason?: string) {
    await this.forProfessional(userId, id, ['REQUESTED']);
    return this.update(id, {
      status: 'DECLINED',
      cancellationReason: reason,
    });
  }

  // CONFIRMED → COMPLETED or NO_SHOW, after the viewing time. A no-show
  // gives the consumer 2 points automatically.
  async complete(userId: number, id: number) {
    await this.forProfessional(userId, id, ['CONFIRMED'], true);
    return this.update(id, { status: 'COMPLETED' });
  }

  async noShow(userId: number, id: number) {
    const viewing = await this.forProfessional(userId, id, ['CONFIRMED'], true);
    return this.prisma.$transaction(async (db) => {
      const updated = await db.viewing.update({
        where: { id },
        data: { status: 'NO_SHOW' },
        select: viewingSelect,
      });
      const strike = await this.strikes.issue(db, {
        userId: viewing.consumer.id,
        viewingId: id,
        reason: 'NO_SHOW',
        points: 2,
      });
      return { viewing: present(updated), strike };
    });
  }

  // The consumer can cancel a REQUESTED or CONFIRMED viewing; the
  // professional can cancel a CONFIRMED one (a request is declined instead).
  // Points follow the cancellation policy and are issued in the same
  // transaction as the cancellation.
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
    if (viewing.scheduledAt <= cancelledAt)
      throw new BadRequestException('This viewing time has passed.');

    const penalty = cancellationPenalty(
      cancelledAt,
      viewing.scheduledAt,
      isConsumer ? viewing.createdAt : viewing.confirmedAt!,
    );
    return this.prisma.$transaction(async (db) => {
      const updated = await db.viewing.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledAt,
          cancelledById: user.id,
          cancellationReason: reason,
        },
        select: viewingSelect,
      });
      const strike = penalty
        ? await this.strikes.issue(db, {
            userId: user.id,
            viewingId: id,
            ...penalty,
          })
        : null;
      return { viewing: present(updated), strike };
    });
  }

  private async list(where: Prisma.ViewingWhereInput, query: ViewingsQueryDto) {
    const filter = { ...where, ...(query.status && { status: query.status }) };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.viewing.findMany({
        where: filter,
        orderBy: { scheduledAt: 'asc' },
        select: viewingSelect,
        ...pageArgs(query),
      }),
      this.prisma.viewing.count({ where: filter }),
    ]);
    return pageResult(data.map(present), total, query);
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
    afterTime = false,
  ) {
    const viewing = await this.find(id);
    if (viewing.property.professional.userId !== userId)
      throw new ForbiddenException('This viewing belongs to someone else.');
    if (!statuses.includes(viewing.status))
      throw new BadRequestException(
        `This viewing is ${viewing.status}; it must be ${statuses.join(' or ')}.`,
      );
    if (afterTime && viewing.scheduledAt > new Date())
      throw new BadRequestException("This viewing hasn't happened yet.");
    return viewing;
  }

  private async update(id: number, data: Prisma.ViewingUpdateInput) {
    return present(
      await this.prisma.viewing.update({
        where: { id },
        data,
        select: viewingSelect,
      }),
    );
  }
}
