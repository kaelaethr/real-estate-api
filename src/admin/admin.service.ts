import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { paginate } from '../common/dto/pagination.dto.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { documentSelect } from '../professionals/professionals.service.js';
import { propertySelect } from '../properties/listing-queries.js';
import { ListingStatusCode } from '../properties/listing-status.js';
import { PropertiesService } from '../properties/properties.service.js';
import { StorageService } from '../storage/storage.service.js';
import { StrikesService } from '../strikes/strikes.service.js';
import { publicUserSelect } from '../users/public-user.js';
import type {
  AccountStatusDto,
  IssueStrikeDto,
  ListingsQueryDto,
  ProfessionalsQueryDto,
  ReviewDto,
  StrikesQueryDto,
  UsersQueryDto,
} from './dto/admin.dto.js';

const professionalSelect = {
  id: true,
  licenseNumber: true,
  agencyName: true,
  phone: true,
  verificationStatus: true,
  rejectionReason: true,
  reviewedById: true,
  reviewedAt: true,
  createdAt: true,
  user: { select: { id: true, fullName: true, email: true } },
  documents: { select: documentSelect, orderBy: { createdAt: 'desc' } },
} satisfies Prisma.ProfessionalProfileSelect;

const adminUserSelect = {
  ...publicUserSelect,
  bookingBannedUntil: true,
  suspendedUntil: true,
  accountStatusChangedById: true,
  accountStatusChangedAt: true,
} satisfies Prisma.UserSelect;

// Everything admins do. Every route is admin-only (see the controller), and
// every decision records which admin made it and when: documents and
// professionals (reviewed_by), listings (reviewed_by), account status
// (account_status_changed_by), strikes (issued_by, waived_by).
@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly properties: PropertiesService,
    private readonly storage: StorageService,
    private readonly strikes: StrikesService,
  ) {}

  // ---------- Professionals and their documents ----------

  professionals(query: ProfessionalsQueryDto) {
    const where = query.status ? { verificationStatus: query.status } : {};
    return paginate(
      query,
      (page) =>
        this.prisma.professionalProfile.findMany({
          where,
          orderBy: { createdAt: 'asc' }, // oldest first: a review queue
          select: professionalSelect,
          ...page,
        }),
      () => this.prisma.professionalProfile.count({ where }),
    );
  }

  async professional(id: number) {
    const profile = await this.prisma.professionalProfile.findUnique({
      where: { id },
      select: professionalSelect,
    });
    if (!profile) throw new NotFoundException('Professional not found.');
    return profile;
  }

  // A download link that works for 5 minutes; the file has no public URL.
  // Every opening is logged with the admin's id (sensitive data, RA 10173).
  async documentFile(adminId: number, id: number) {
    const document = await this.prisma.verificationDocument.findUnique({
      where: { id },
    });
    if (!document) throw new NotFoundException('Document not found.');
    if (!document.fileUrl)
      throw new GoneException(
        'This file was deleted under the retention rule.',
      );
    this.logger.log(`Admin ${adminId} opened verification document ${id}`);
    return this.storage.documentDownloadLink(document.fileUrl);
  }

  async reviewDocument(adminId: number, id: number, dto: ReviewDto) {
    const document = await this.prisma.verificationDocument.findUnique({
      where: { id },
    });
    if (!document) throw new NotFoundException('Document not found.');
    return this.prisma.verificationDocument.update({
      where: { id },
      data: {
        status: dto.status,
        rejectionReason: dto.status === 'REJECTED' ? dto.rejectionReason : null,
        reviewedById: adminId,
        reviewedAt: new Date(),
      },
      select: documentSelect,
    });
  }

  // VERIFIED needs a verified PRC ID and a verified government ID. This is
  // the "final decision" the 30-day document retention rule counts from.
  async reviewProfessional(adminId: number, id: number, dto: ReviewDto) {
    const profile = await this.professional(id);
    if (dto.status === 'VERIFIED') {
      const verifiedTypes = new Set(
        profile.documents
          .filter((d) => d.status === 'VERIFIED')
          .map((d) => d.documentType),
      );
      if (!verifiedTypes.has('PRC_ID') || !verifiedTypes.has('GOVERNMENT_ID'))
        throw new BadRequestException(
          'Verify both the PRC ID and the government ID first.',
        );
    }
    return this.prisma.professionalProfile.update({
      where: { id },
      data: {
        verificationStatus: dto.status,
        rejectionReason: dto.status === 'REJECTED' ? dto.rejectionReason : null,
        reviewedById: adminId,
        reviewedAt: new Date(),
      },
      select: professionalSelect,
    });
  }

  // ---------- Listing moderation ----------

  listings(query: ListingsQueryDto) {
    const where = {
      typeAndStatus: { listingStatus: { code: query.status.toUpperCase() } },
    };
    return paginate(
      query,
      (page) =>
        this.prisma.property.findMany({
          where,
          orderBy: { updatedAt: 'asc' },
          select: { ...propertySelect, reviewedById: true, reviewedAt: true },
          ...page,
        }),
      () => this.prisma.property.count({ where }),
    );
  }

  // PENDING_REVIEW → ACTIVE, if the professional is still verified
  async approveListing(adminId: number, id: number) {
    const listing = await this.prisma.property.findUnique({
      where: { id },
      include: { professional: true },
    });
    if (!listing) throw new NotFoundException('Listing not found.');
    if (listing.professional.verificationStatus !== 'VERIFIED')
      throw new BadRequestException(
        "The listing's professional is no longer verified.",
      );
    return this.review(adminId, id, ListingStatusCode.ACTIVE, null);
  }

  // PENDING_REVIEW → REJECTED, with the reason shown to the professional
  async rejectListing(adminId: number, id: number, reason: string) {
    if (!(await this.prisma.property.findUnique({ where: { id } })))
      throw new NotFoundException('Listing not found.');
    return this.review(adminId, id, ListingStatusCode.REJECTED, reason);
  }

  // Conditional on the listing still being PENDING_REVIEW: an approve and a
  // reject sent at the same moment can't both succeed (the second gets 409)
  private review(
    adminId: number,
    id: number,
    to: ListingStatusCode,
    rejectionReason: string | null,
  ) {
    return this.properties.moveStatus(
      id,
      ListingStatusCode.PENDING_REVIEW,
      to,
      {
        rejectionReason,
        reviewedById: adminId,
        reviewedAt: new Date(),
      },
    );
  }

  // ---------- Accounts ----------

  users(query: UsersQueryDto) {
    const where: Prisma.UserWhereInput = {
      ...(query.role && { role: query.role }),
      ...(query.accountStatus && { accountStatus: query.accountStatus }),
      ...(query.email && { email: query.email.toLowerCase() }),
    };
    return paginate(
      query,
      (page) =>
        this.prisma.user.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          select: adminUserSelect,
          ...page,
        }),
      () => this.prisma.user.count({ where }),
    );
  }

  // Takes effect on the user's next request, because JwtAuthGuard reloads
  // the account every time. A suspension by an admin has no end date (it
  // lasts until an admin lifts it), so any automatic end date is cleared.
  // Admin accounts can't be changed here.
  async setAccountStatus(adminId: number, id: number, dto: AccountStatusDto) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('User not found.');
    if (user.role === 'ADMIN')
      throw new ForbiddenException("Admin accounts can't be changed here.");
    return this.prisma.user.update({
      where: { id },
      data: {
        accountStatus: dto.accountStatus,
        suspendedUntil: null,
        accountStatusChangedById: adminId,
        accountStatusChangedAt: new Date(),
      },
      select: adminUserSelect,
    });
  }

  // ---------- Strikes ----------

  strikeList(query: StrikesQueryDto) {
    return this.strikes.list(query);
  }

  async issueStrike(adminId: number, dto: IssueStrikeDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: dto.userId },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (user.role === 'ADMIN')
      throw new BadRequestException("Admins can't get strikes.");
    return this.prisma.$transaction((db) =>
      this.strikes.issue(db, { ...dto, issuedById: adminId }),
    );
  }

  waiveStrike(adminId: number, id: number, reason: string) {
    return this.strikes.waive(adminId, id, reason);
  }
}
