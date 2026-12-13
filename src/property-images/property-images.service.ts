import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PropertiesService } from '../properties/properties.service.js';
import { IMAGE_KINDS } from '../storage/file-type.js';
import { StorageService } from '../storage/storage.service.js';

export const MAX_LISTING_PHOTOS = 20;

@Injectable()
export class PropertyImagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly properties: PropertiesService,
    private readonly storage: StorageService,
  ) {}

  // Photos can be changed while the listing can be edited (DRAFT, REJECTED,
  // INACTIVE). Each new photo goes last.
  async add(
    userId: number,
    propertyId: number,
    file: Express.Multer.File | undefined,
  ) {
    await this.properties.editable(userId, propertyId);
    this.storage.checkKind(file, IMAGE_KINDS);
    // Checked before uploading, so a full listing doesn't upload for nothing
    await this.ensureRoom(this.prisma, propertyId);

    const imageUrl = await this.storage.uploadListingImage(file!);
    try {
      return await this.prisma.$transaction(async (db) => {
        // Lock the listing: two uploads at the same moment are saved one at
        // a time, so they can't pass 20 photos or take the same position
        await db.$queryRaw`SELECT id FROM properties WHERE id = ${propertyId} FOR UPDATE`;
        const last = await this.ensureRoom(db, propertyId);
        return db.propertyImage.create({
          data: { propertyId, imageUrl, displayOrder: last + 1 },
          select: { id: true, imageUrl: true, displayOrder: true },
        });
      });
    } catch (error) {
      // Nothing points to the uploaded file: don't leave it in storage
      await this.storage.deleteListingImage(imageUrl);
      throw error;
    }
  }

  async remove(userId: number, propertyId: number, imageId: number) {
    await this.properties.editable(userId, propertyId);
    const image = await this.prisma.propertyImage.findFirst({
      where: { id: imageId, propertyId },
    });
    if (!image) throw new NotFoundException('Photo not found.');
    await this.prisma.propertyImage.delete({ where: { id: imageId } });
    await this.storage.deleteListingImage(image.imageUrl);
  }

  // Returns the last display order, or throws if the listing is full
  private async ensureRoom(db: Prisma.TransactionClient, propertyId: number) {
    const { _count, _max } = await db.propertyImage.aggregate({
      where: { propertyId },
      _count: true,
      _max: { displayOrder: true },
    });
    if (_count >= MAX_LISTING_PHOTOS)
      throw new BadRequestException(
        `A listing can have at most ${MAX_LISTING_PHOTOS} photos.`,
      );
    return _max.displayOrder ?? 0;
  }
}
