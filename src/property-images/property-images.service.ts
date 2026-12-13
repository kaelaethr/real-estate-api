import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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
    const { _count, _max } = await this.prisma.propertyImage.aggregate({
      where: { propertyId },
      _count: true,
      _max: { displayOrder: true },
    });
    if (_count >= MAX_LISTING_PHOTOS)
      throw new BadRequestException(
        `A listing can have at most ${MAX_LISTING_PHOTOS} photos.`,
      );

    const imageUrl = await this.storage.uploadListingImage(file!);
    return this.prisma.propertyImage.create({
      data: {
        propertyId,
        imageUrl,
        displayOrder: (_max.displayOrder ?? 0) + 1,
      },
      select: { id: true, imageUrl: true, displayOrder: true },
    });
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
}
