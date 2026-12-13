import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  pageArgs,
  pageResult,
  type PaginationQueryDto,
} from '../common/dto/pagination.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  propertySelect,
  publicListing,
} from '../properties/properties.service.js';

@Injectable()
export class FavoritesService {
  constructor(private readonly prisma: PrismaService) {}

  // A favorite whose listing later closes stays in the list, showing its
  // new status, so the consumer can see it was sold or rented
  async list(userId: number, query: PaginationQueryDto) {
    const where = { userId };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.favorite.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, property: { select: propertySelect } },
        ...pageArgs(query),
      }),
      this.prisma.favorite.count({ where }),
    ]);
    return pageResult(data, total, query);
  }

  // Only public (ACTIVE) listings can be saved
  async add(userId: number, propertyId: number) {
    const listing = await this.prisma.property.findFirst({
      where: { id: propertyId, ...publicListing },
    });
    if (!listing) throw new NotFoundException('Listing not found.');
    const existing = await this.prisma.favorite.findUnique({
      where: { userId_propertyId: { userId, propertyId } },
    });
    if (existing) throw new ConflictException('Already in your favorites.');
    return this.prisma.favorite.create({ data: { userId, propertyId } });
  }

  async remove(userId: number, propertyId: number) {
    const { count } = await this.prisma.favorite.deleteMany({
      where: { userId, propertyId },
    });
    if (count === 0) throw new NotFoundException('Not in your favorites.');
  }
}
