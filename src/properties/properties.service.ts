import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  pageArgs,
  pageResult,
  type PaginationQueryDto,
} from '../common/dto/pagination.dto.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import type {
  ClosePropertyDto,
  CreatePropertyDto,
  SearchPropertiesDto,
  UpdatePropertyDto,
} from './dto/property.dto.js';
import { listingChecklistProblems } from './listing-checklist.js';

// What a listing looks like in every response
export const propertySelect = {
  id: true,
  title: true,
  description: true,
  price: true,
  floorArea: true,
  lotArea: true,
  bedrooms: true,
  bathrooms: true,
  addressLine: true,
  latitude: true,
  longitude: true,
  rejectionReason: true,
  createdAt: true,
  updatedAt: true,
  propertyType: { select: { id: true, code: true, name: true } },
  typeAndStatus: {
    select: {
      listingType: {
        select: { id: true, code: true, name: true, priceUnit: true },
      },
      listingStatus: { select: { code: true, name: true, isPublic: true } },
    },
  },
  barangay: {
    select: {
      id: true,
      name: true,
      cityMunicipality: {
        select: {
          id: true,
          name: true,
          province: { select: { id: true, name: true } },
        },
      },
    },
  },
  images: {
    orderBy: { displayOrder: 'asc' },
    select: { id: true, imageUrl: true, displayOrder: true },
  },
  professional: {
    select: {
      id: true,
      agencyName: true,
      verificationStatus: true,
      user: { select: { fullName: true } },
    },
  },
} satisfies Prisma.PropertySelect;

// Only public statuses (ACTIVE) show up in search and public pages
export const publicListing = {
  typeAndStatus: { listingStatus: { isPublic: true } },
} satisfies Prisma.PropertyWhereInput;

// A professional may edit, and (re)submit, a listing in these statuses.
// To change an ACTIVE listing: mark it INACTIVE, edit it, submit it again.
export const EDITABLE_STATUSES = ['DRAFT', 'REJECTED', 'INACTIVE'];

@Injectable()
export class PropertiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async search(query: SearchPropertiesDto) {
    const barangay: Prisma.BarangayWhereInput = {};
    if (query.cityId) barangay.cityMunicipalityId = query.cityId;
    if (query.provinceId)
      barangay.cityMunicipality = { provinceId: query.provinceId };

    const where: Prisma.PropertyWhereInput = {
      typeAndStatus: {
        listingStatus: { isPublic: true },
        ...(query.listingType && {
          listingType: { code: query.listingType.toUpperCase() },
        }),
      },
      ...(query.propertyType && {
        propertyType: { code: query.propertyType.toUpperCase() },
      }),
      ...(query.barangayId && { barangayId: query.barangayId }),
      ...(Object.keys(barangay).length > 0 && { barangay }),
      ...(query.q && { title: { contains: query.q, mode: 'insensitive' } }),
      ...((query.minPrice || query.maxPrice) && {
        price: {
          ...(query.minPrice && { gte: query.minPrice }),
          ...(query.maxPrice && { lte: query.maxPrice }),
        },
      }),
      ...(query.minBedrooms !== undefined && {
        bedrooms: { gte: query.minBedrooms },
      }),
      ...(query.minBathrooms !== undefined && {
        bathrooms: { gte: query.minBathrooms },
      }),
    };
    const orderBy: Prisma.PropertyOrderByWithRelationInput =
      query.sort === 'price_asc'
        ? { price: 'asc' }
        : query.sort === 'price_desc'
          ? { price: 'desc' }
          : { createdAt: 'desc' };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.property.findMany({
        where,
        orderBy: [orderBy, { id: 'desc' }],
        select: propertySelect,
        ...pageArgs(query),
      }),
      this.prisma.property.count({ where }),
    ]);
    return pageResult(data, total, query);
  }

  async findPublic(id: number) {
    const listing = await this.prisma.property.findFirst({
      where: { id, ...publicListing },
      select: propertySelect,
    });
    if (!listing) throw new NotFoundException('Listing not found.');
    return listing;
  }

  // The professional's own listings, in every status
  async mine(userId: number, query: PaginationQueryDto) {
    const where = { professional: { userId } };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.property.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        select: propertySelect,
        ...pageArgs(query),
      }),
      this.prisma.property.count({ where }),
    ]);
    return pageResult(data, total, query);
  }

  async findMine(userId: number, id: number) {
    await this.owned(userId, id);
    return this.prisma.property.findUniqueOrThrow({
      where: { id },
      select: propertySelect,
    });
  }

  // New listings always start as DRAFT. Unverified professionals may write
  // drafts; verification is checked when they submit.
  async create(userId: number, dto: CreatePropertyDto) {
    const profile = await this.prisma.professionalProfile.findUnique({
      where: { userId },
    });
    if (!profile) throw new ForbiddenException('Only professionals can list.');
    await this.checkReferences(dto);
    const draft = await this.statusId('DRAFT');
    return this.prisma.property.create({
      data: { ...dto, professionalId: profile.id, listingStatusId: draft },
      select: propertySelect,
    });
  }

  async update(userId: number, id: number, dto: UpdatePropertyDto) {
    await this.editable(userId, id);
    await this.checkReferences(dto);
    return this.prisma.property.update({
      where: { id },
      data: dto,
      select: propertySelect,
    });
  }

  // Only drafts can be deleted; listings that were ever public are closed
  // instead, so inquiries and viewings keep their listing
  async remove(userId: number, id: number) {
    const listing = await this.owned(userId, id);
    if (listing.status !== 'DRAFT')
      throw new BadRequestException(
        'Only drafts can be deleted. Mark the listing INACTIVE instead.',
      );
    const images = await this.prisma.propertyImage.findMany({
      where: { propertyId: id },
    });
    await this.prisma.property.delete({ where: { id } });
    await Promise.all(
      images.map((image) => this.storage.deleteListingImage(image.imageUrl)),
    );
  }

  // DRAFT / REJECTED / INACTIVE → PENDING_REVIEW, if the checklist passes
  async submit(userId: number, id: number) {
    await this.editable(userId, id);
    const listing = await this.prisma.property.findUniqueOrThrow({
      where: { id },
      include: {
        propertyType: true,
        professional: true,
        _count: { select: { images: true } },
      },
    });
    const problems = listingChecklistProblems({
      ...listing,
      photoCount: listing._count.images,
      professionalStatus: listing.professional.verificationStatus,
    });
    if (problems.length > 0) {
      throw new BadRequestException({
        message: "This listing can't be submitted yet.",
        problems,
      });
    }
    return this.setStatus(id, 'PENDING_REVIEW', { rejectionReason: null });
  }

  // ACTIVE → SOLD (sale only), RENTED (rent only) or INACTIVE
  async close(userId: number, id: number, dto: ClosePropertyDto) {
    const listing = await this.owned(userId, id);
    if (listing.status !== 'ACTIVE')
      throw new BadRequestException('Only an ACTIVE listing can be closed.');
    const statusId = await this.statusId(dto.status);
    // The composite foreign key enforces this too; checking first gives a
    // clear message instead of a database error
    const allowed = await this.prisma.listingTypeStatus.findUnique({
      where: {
        listingTypeId_listingStatusId: {
          listingTypeId: listing.listingTypeId,
          listingStatusId: statusId,
        },
      },
    });
    if (!allowed)
      throw new BadRequestException(
        `A ${listing.listingType} listing can't be marked ${dto.status}.`,
      );
    return this.setStatus(id, dto.status);
  }

  // Shared with the admin moderation routes
  async setStatus(
    id: number,
    code: string,
    extra: Prisma.PropertyUncheckedUpdateInput = {},
  ) {
    return this.prisma.property.update({
      where: { id },
      data: { ...extra, listingStatusId: await this.statusId(code) },
      select: propertySelect,
    });
  }

  async statusId(code: string) {
    return (
      await this.prisma.listingStatus.findUniqueOrThrow({ where: { code } })
    ).id;
  }

  // 404 if the listing doesn't exist, 403 if it isn't this professional's
  async owned(userId: number, id: number) {
    const listing = await this.prisma.property.findUnique({
      where: { id },
      select: {
        listingTypeId: true,
        professional: { select: { userId: true } },
        typeAndStatus: {
          select: {
            listingType: { select: { code: true } },
            listingStatus: { select: { code: true } },
          },
        },
      },
    });
    if (!listing) throw new NotFoundException('Listing not found.');
    if (listing.professional.userId !== userId)
      throw new ForbiddenException('This listing belongs to someone else.');
    return {
      listingTypeId: listing.listingTypeId,
      listingType: listing.typeAndStatus.listingType.code,
      status: listing.typeAndStatus.listingStatus.code,
    };
  }

  async editable(userId: number, id: number) {
    const listing = await this.owned(userId, id);
    if (!EDITABLE_STATUSES.includes(listing.status))
      throw new BadRequestException(
        `A ${listing.status} listing can't be changed. Only DRAFT, REJECTED and INACTIVE listings can.`,
      );
    return listing;
  }

  // The chosen type, listing type and barangay must exist (400, not 500)
  private async checkReferences(dto: UpdatePropertyDto) {
    if (dto.propertyTypeId !== undefined) {
      const type = await this.prisma.propertyType.findUnique({
        where: { id: dto.propertyTypeId },
      });
      if (!type?.isActive)
        throw new BadRequestException(
          'propertyTypeId must be an active property type.',
        );
    }
    if (
      dto.listingTypeId !== undefined &&
      !(await this.prisma.listingType.findUnique({
        where: { id: dto.listingTypeId },
      }))
    )
      throw new BadRequestException('listingTypeId is not a listing type.');
    if (
      dto.barangayId !== undefined &&
      !(await this.prisma.barangay.findUnique({
        where: { id: dto.barangayId },
      }))
    )
      throw new BadRequestException('barangayId is not a barangay.');
  }
}
