import {
  Controller,
  Delete,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { IdPipe } from '../common/pipes/id.pipe.js';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { Role } from '../generated/prisma/client.js';
import { MAX_UPLOAD_BYTES } from '../storage/file-type.js';
import type { PublicUser } from '../users/public-user.js';
import { PropertyImagesService } from './property-images.service.js';

@ApiTags('Property images')
@ApiBearerAuth()
@Roles(Role.PROFESSIONAL)
@Controller('properties/:propertyId/images')
export class PropertyImagesController {
  constructor(private readonly images: PropertyImagesService) {}

  // multipart/form-data with one "file" field: JPEG, PNG or WebP, up to 5 MB
  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  add(
    @CurrentUser() user: PublicUser,
    @Param('propertyId', IdPipe) propertyId: number,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.images.add(user.id, propertyId, file);
  }

  @Delete(':imageId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: PublicUser,
    @Param('propertyId', IdPipe) propertyId: number,
    @Param('imageId', IdPipe) imageId: number,
  ) {
    await this.images.remove(user.id, propertyId, imageId);
  }
}
