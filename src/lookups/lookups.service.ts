import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreatePropertyTypeDto,
  UpdatePropertyTypeDto,
} from './dto/property-type.dto.js';

@Injectable()
export class LookupsService {
  constructor(private readonly prisma: PrismaService) {}

  propertyTypes() {
    return this.prisma.propertyType.findMany({ orderBy: { id: 'asc' } });
  }

  // Each listing type with the statuses it allows (SALE → SOLD, RENT → RENTED)
  listingTypes() {
    return this.prisma.listingType.findMany({
      orderBy: { id: 'asc' },
      include: {
        allowedStatuses: {
          select: { listingStatus: { select: { code: true } } },
        },
      },
    });
  }

  listingStatuses() {
    return this.prisma.listingStatus.findMany({ orderBy: { id: 'asc' } });
  }

  async createPropertyType(dto: CreatePropertyTypeDto) {
    await this.ensureCodeFree(dto.code);
    return this.prisma.propertyType.create({ data: dto });
  }

  async updatePropertyType(id: number, dto: UpdatePropertyTypeDto) {
    const existing = await this.prisma.propertyType.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Property type not found.');
    if (dto.code && dto.code !== existing.code)
      await this.ensureCodeFree(dto.code);
    // Deactivating (isActive: false) keeps old listings valid; the type just
    // can't be picked for new ones. Types are never deleted.
    return this.prisma.propertyType.update({ where: { id }, data: dto });
  }

  private async ensureCodeFree(code: string) {
    if (await this.prisma.propertyType.findUnique({ where: { code } }))
      throw new ConflictException(`Property type ${code} already exists.`);
  }
}
