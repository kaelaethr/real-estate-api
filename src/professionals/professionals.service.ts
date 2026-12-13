import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { DocumentType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DAY_MS } from '../strikes/strike-policy.js';
import { DOCUMENT_KINDS } from '../storage/file-type.js';
import { StorageService } from '../storage/storage.service.js';

// RA 10173 retention rule: ID document files are deleted 30 days after the
// admin's final decision on the professional (verified or rejected)
export const DOCUMENT_RETENTION_DAYS = 30;

// What a professional sees of their own documents: never the file reference
export const documentSelect = {
  id: true,
  documentType: true,
  status: true,
  rejectionReason: true,
  reviewedAt: true,
  fileDeletedAt: true,
  createdAt: true,
} as const;

@Injectable()
export class ProfessionalsService {
  private readonly logger = new Logger(ProfessionalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // A new upload replaces the earlier pending one of the same type. Once a
  // document type is verified it can't be replaced. A rejected professional
  // who uploads again goes back into the admins' review queue.
  async uploadDocument(
    userId: number,
    documentType: DocumentType,
    file: Express.Multer.File | undefined,
  ) {
    const profile = await this.prisma.professionalProfile.findUniqueOrThrow({
      where: { userId },
    });
    const verified = await this.prisma.verificationDocument.findFirst({
      where: { professionalId: profile.id, documentType, status: 'VERIFIED' },
    });
    if (verified)
      throw new ConflictException(`Your ${documentType} is already verified.`);
    this.storage.checkKind(file, DOCUMENT_KINDS);

    const fileUrl = await this.storage.uploadPrivateDocument(file!);
    try {
      const older = await this.prisma.verificationDocument.findMany({
        where: { professionalId: profile.id, documentType, status: 'PENDING' },
      });
      const [, document] = await this.prisma.$transaction([
        this.prisma.verificationDocument.deleteMany({
          where: { id: { in: older.map((d) => d.id) } },
        }),
        this.prisma.verificationDocument.create({
          data: { professionalId: profile.id, documentType, fileUrl },
          select: documentSelect,
        }),
        this.prisma.professionalProfile.updateMany({
          where: { id: profile.id, verificationStatus: 'REJECTED' },
          data: { verificationStatus: 'PENDING' },
        }),
      ]);
      await Promise.all(
        older.map((d) => d.fileUrl && this.storage.deleteDocument(d.fileUrl)),
      );
      return document;
    } catch (error) {
      // No record points to the file: delete it, so no private ID image is
      // left in storage without an owner
      await this.storage.deleteDocument(fileUrl);
      throw error;
    }
  }

  myDocuments(userId: number) {
    return this.prisma.verificationDocument.findMany({
      where: { professional: { userId } },
      orderBy: { createdAt: 'desc' },
      select: documentSelect,
    });
  }

  // Daily job: deletes the files of documents uploaded before a final
  // decision that is more than 30 days old. The database row stays (type,
  // status, reviewer) as the record of the review; only the file goes.
  async deleteExpiredDocumentFiles() {
    const cutoff = new Date(Date.now() - DOCUMENT_RETENTION_DAYS * DAY_MS);
    const documents = await this.prisma.verificationDocument.findMany({
      where: {
        fileUrl: { not: null },
        professional: {
          verificationStatus: { in: ['VERIFIED', 'REJECTED'] },
          reviewedAt: { lte: cutoff },
        },
      },
      include: { professional: { select: { reviewedAt: true } } },
    });
    let deleted = 0;
    for (const document of documents) {
      // A document uploaded after the decision belongs to a new review
      if (document.createdAt > document.professional.reviewedAt!) continue;
      if (!(await this.storage.deleteDocument(document.fileUrl!))) continue;
      await this.prisma.verificationDocument.update({
        where: { id: document.id },
        data: { fileUrl: null, fileDeletedAt: new Date() },
      });
      deleted++;
    }
    if (deleted > 0)
      this.logger.log(`Deleted ${deleted} ID document file(s) (retention).`);
    return deleted;
  }
}
