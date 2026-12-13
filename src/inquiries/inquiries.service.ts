import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { pageArgs, pageResult } from '../common/dto/pagination.dto.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicListing } from '../properties/properties.service.js';
import type { InquiriesQueryDto, InquiryStatusDto } from './dto/inquiry.dto.js';

const inquirySelect = {
  id: true,
  message: true,
  inquiryStatus: true,
  createdAt: true,
  updatedAt: true,
  property: { select: { id: true, title: true } },
  // The consumer's email lets the professional reply; phones stay private
  user: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.InquirySelect;

@Injectable()
export class InquiriesService {
  constructor(private readonly prisma: PrismaService) {}

  // Consumers ask about public (ACTIVE) listings only
  async create(userId: number, propertyId: number, message: string) {
    const listing = await this.prisma.property.findFirst({
      where: { id: propertyId, ...publicListing },
    });
    if (!listing) throw new NotFoundException('Listing not found.');
    return this.prisma.inquiry.create({
      data: { userId, propertyId, message },
      select: inquirySelect,
    });
  }

  mine(userId: number, query: InquiriesQueryDto) {
    return this.list({ userId }, query);
  }

  // Inquiries about the professional's own listings
  received(professionalUserId: number, query: InquiriesQueryDto) {
    return this.list(
      { property: { professional: { userId: professionalUserId } } },
      query,
    );
  }

  async setStatus(userId: number, id: number, dto: InquiryStatusDto) {
    const inquiry = await this.prisma.inquiry.findUnique({
      where: { id },
      select: {
        property: { select: { professional: { select: { userId: true } } } },
      },
    });
    if (!inquiry) throw new NotFoundException('Inquiry not found.');
    if (inquiry.property.professional.userId !== userId)
      throw new ForbiddenException(
        'This inquiry is about someone else’s listing.',
      );
    return this.prisma.inquiry.update({
      where: { id },
      data: { inquiryStatus: dto.status },
      select: inquirySelect,
    });
  }

  private async list(
    where: Prisma.InquiryWhereInput,
    query: InquiriesQueryDto,
  ) {
    const filter = {
      ...where,
      ...(query.status && { inquiryStatus: query.status }),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.inquiry.findMany({
        where: filter,
        orderBy: { createdAt: 'desc' },
        select: inquirySelect,
        ...pageArgs(query),
      }),
      this.prisma.inquiry.count({ where: filter }),
    ]);
    return pageResult(data, total, query);
  }
}
