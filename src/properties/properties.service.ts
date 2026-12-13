import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  paginate,
  type PaginationQueryDto,
} from '../common/dto/pagination.dto.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ViewingsService } from '../viewings/viewings.service.js';
import type {
  ClosePropertyDto,
  CreatePropertyDto,
  SearchPropertiesDto,
  UpdatePropertyDto,
} from './dto/property.dto.js';
import { listingChecklistProblems } from './listing-checklist.js';
import { propertySelect, publicListing } from './listing-queries.js';
import { EDITABLE_STATUSES, ListingStatusCode } from './listing-status.js';

export { propertySelect, publicListing } from './listing-queries.js';

@Injectable()
export class PropertiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly viewings: ViewingsService,
  ) {}

  search(query: SearchPropertiesDto) {
    const barangay: Prisma.BarangayWhereInput = {};
    if (query.cityId) barangay.cityMunicipalityId = query.cityId;
    if (query.provinceId)
      barangay.cityMunicipality = { provinceId: query.provinceId };

    const where: Prisma.PropertyWhereInput = {
      AND: [
        publicListing,
        {
          ...(query.listingType && {
            typeAndStatus: {
              listingType: { code: query.listingType.toUpperCase() },
            },
          }),
          ...(query.propertyType && {
            propertyType: { code: query.propertyType.toUpperCase() },
          }),
          ...(query.barangayId && { barangayId: query.barangayId }),
          ...(Object.keys(barangay).length > 0 && { barangay }),
          ...(query.q && {
            title: { contains: query.q, mode: 'insensitive' },
          }),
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
        },
      ],
    };
    const orderBy: Prisma.PropertyOrderByWithRelationInput =
      query.sort === 'price_asc'
        ? { price: 'asc' }
        : query.sort === 'price_desc'
          ? { price: 'desc' }
          : { createdAt: 'desc' };

    return paginate(
      query,
      (page) =>
        this.prisma.property.findMany({
          where,
          orderBy: [orderBy, { id: 'desc' }],
          select: propertySelect,
          ...page,
        }),
      () => this.prisma.property.count({ where }),
    );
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
  mine(userId: number, query: PaginationQueryDto) {
    const where = { professional: { userId } };
    return paginate(
      query,
      (page) =>
        this.prisma.property.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          select: propertySelect,
          ...page,
        }),
      () => this.prisma.property.count({ where }),
    );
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
    const draft = await this.statusId(ListingStatusCode.DRAFT);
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
    if (listing.status !== ListingStatusCode.DRAFT)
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
    const { status } = await this.editable(userId, id);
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
    return this.moveStatus(id, status, ListingStatusCode.PENDING_REVIEW, {
      rejectionReason: null,
    });
  }

  // ACTIVE → SOLD (sale only), RENTED (rent only) or INACTIVE. Its REQUESTED
  // viewings are declined with no points; closing is refused (409) while
  // CONFIRMED viewings are still ahead.
  async close(userId: number, id: number, dto: ClosePropertyDto) {
    const listing = await this.owned(userId, id);
    if (listing.status !== ListingStatusCode.ACTIVE)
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
    return this.prisma.$transaction(async (db) => {
      await this.viewings.closeListingViewings(db, id);
      return this.moveStatus(id, ListingStatusCode.ACTIVE, dto.status, {}, db);
    });
  }

  // Changes the status only if it is still `from`, so two changes at the
  // same moment (e.g. an admin's approve and reject) can't both succeed
  async moveStatus(
    id: number,
    from: ListingStatusCode,
    to: ListingStatusCode,
    extra: Prisma.PropertyUncheckedUpdateManyInput = {},
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const [fromId, toId] = await Promise.all([
      this.statusId(from),
      this.statusId(to),
    ]);
    const { count } = await db.property.updateMany({
      where: { id, listingStatusId: fromId },
      data: { ...extra, listingStatusId: toId },
    });
    if (count === 0)
      throw new ConflictException(
        `This listing is no longer ${from}. Reload it and try again.`,
      );
    return db.property.findUniqueOrThrow({
      where: { id },
      select: propertySelect,
    });
  }

  async statusId(code: ListingStatusCode) {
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
      status: listing.typeAndStatus.listingStatus.code as ListingStatusCode,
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
