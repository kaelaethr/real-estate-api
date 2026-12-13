import { ConflictException, Injectable } from '@nestjs/common';
import type { DocumentType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DOCUMENT_KINDS } from '../storage/file-type.js';
import { StorageService } from '../storage/storage.service.js';

// What a professional sees of their own documents: never the file reference
export const documentSelect = {
  id: true,
  documentType: true,
  status: true,
  rejectionReason: true,
  reviewedAt: true,
  createdAt: true,
} as const;

@Injectable()
export class ProfessionalsService {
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
    await Promise.all(older.map((d) => this.storage.deleteDocument(d.fileUrl)));
    return document;
  }

  async myDocuments(userId: number) {
    return this.prisma.verificationDocument.findMany({
      where: { professional: { userId } },
      orderBy: { createdAt: 'desc' },
      select: documentSelect,
    });
  }
}
