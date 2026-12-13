import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { pageArgs, pageResult } from '../common/dto/pagination.dto.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { documentSelect } from '../professionals/professionals.service.js';
import {
  propertySelect,
  PropertiesService,
} from '../properties/properties.service.js';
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
  createdAt: true,
  user: { select: { id: true, fullName: true, email: true } },
  documents: { select: documentSelect, orderBy: { createdAt: 'desc' } },
} satisfies Prisma.ProfessionalProfileSelect;

// Everything admins do. Every route is admin-only (see the controller), and
// every review records who did it (reviewed_by, issued_by, waived_by).
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly properties: PropertiesService,
    private readonly storage: StorageService,
    private readonly strikes: StrikesService,
  ) {}

  // ---------- Professionals and their documents ----------

  async professionals(query: ProfessionalsQueryDto) {
    const where = query.status ? { verificationStatus: query.status } : {};
    const [data, total] = await this.prisma.$transaction([
      this.prisma.professionalProfile.findMany({
        where,
        orderBy: { createdAt: 'asc' }, // oldest first: a review queue
        select: professionalSelect,
        ...pageArgs(query),
      }),
      this.prisma.professionalProfile.count({ where }),
    ]);
    return pageResult(data, total, query);
  }

  async professional(id: number) {
    const profile = await this.prisma.professionalProfile.findUnique({
      where: { id },
      select: professionalSelect,
    });
    if (!profile) throw new NotFoundException('Professional not found.');
    return profile;
  }

  // A download link that works for 5 minutes; the file has no public URL
  async documentFile(id: number) {
    const document = await this.prisma.verificationDocument.findUnique({
      where: { id },
    });
    if (!document) throw new NotFoundException('Document not found.');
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

  // VERIFIED needs a verified PRC ID and a verified government ID
  async reviewProfessional(id: number, dto: ReviewDto) {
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
      },
      select: professionalSelect,
    });
  }

  // ---------- Listing moderation ----------

  async listings(query: ListingsQueryDto) {
    const where = {
      typeAndStatus: { listingStatus: { code: query.status.toUpperCase() } },
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.property.findMany({
        where,
        orderBy: { updatedAt: 'asc' },
        select: propertySelect,
        ...pageArgs(query),
      }),
      this.prisma.property.count({ where }),
    ]);
    return pageResult(data, total, query);
  }

  // PENDING_REVIEW → ACTIVE, if the professional is still verified
  async approveListing(id: number) {
    const listing = await this.pendingListing(id);
    if (listing.professional.verificationStatus !== 'VERIFIED')
      throw new BadRequestException(
        "The listing's professional is no longer verified.",
      );
    return this.properties.setStatus(id, 'ACTIVE', { rejectionReason: null });
  }

  // PENDING_REVIEW → REJECTED, with the reason shown to the professional
  async rejectListing(id: number, reason: string) {
    await this.pendingListing(id);
    return this.properties.setStatus(id, 'REJECTED', {
      rejectionReason: reason,
    });
  }

  private async pendingListing(id: number) {
    const listing = await this.prisma.property.findUnique({
      where: { id },
      include: {
        professional: true,
        typeAndStatus: { include: { listingStatus: true } },
      },
    });
    if (!listing) throw new NotFoundException('Listing not found.');
    if (listing.typeAndStatus.listingStatus.code !== 'PENDING_REVIEW')
      throw new BadRequestException(
        'Only listings in PENDING_REVIEW can be reviewed.',
      );
    return listing;
  }

  // ---------- Accounts ----------

  async users(query: UsersQueryDto) {
    const where: Prisma.UserWhereInput = {
      ...(query.role && { role: query.role }),
      ...(query.accountStatus && { accountStatus: query.accountStatus }),
      ...(query.email && { email: query.email.toLowerCase() }),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        select: { ...publicUserSelect, bookingBannedUntil: true },
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return pageResult(data, total, query);
  }

  // Takes effect on the user's next request, because JwtAuthGuard reloads
  // the account every time. Admin accounts can't be changed here.
  async setAccountStatus(id: number, dto: AccountStatusDto) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('User not found.');
    if (user.role === 'ADMIN')
      throw new ForbiddenException("Admin accounts can't be changed here.");
    return this.prisma.user.update({
      where: { id },
      data: { accountStatus: dto.accountStatus },
      select: publicUserSelect,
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
