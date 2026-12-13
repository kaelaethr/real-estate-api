import {
  Body,
  Controller,
  Get,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { DocumentType, Role } from '../generated/prisma/client.js';
import { MAX_UPLOAD_BYTES } from '../storage/file-type.js';
import type { PublicUser } from '../users/public-user.js';
import { ProfessionalsService } from './professionals.service.js';

export class UploadDocumentDto {
  @IsEnum(DocumentType, {
    message: 'documentType must be PRC_ID or GOVERNMENT_ID',
  })
  documentType!: DocumentType;
}

@ApiTags('Professionals')
@ApiBearerAuth()
@Roles(Role.PROFESSIONAL)
@Controller('professionals/me/documents')
export class ProfessionalsController {
  constructor(private readonly professionals: ProfessionalsService) {}

  // multipart/form-data: "documentType" and "file" (JPEG, PNG or PDF, 5 MB).
  // Stored privately; only admins can open it.
  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['documentType', 'file'],
      properties: {
        documentType: { type: 'string', enum: Object.values(DocumentType) },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  upload(
    @CurrentUser() user: PublicUser,
    @Body() dto: UploadDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.professionals.uploadDocument(user.id, dto.documentType, file);
  }

  @Get()
  list(@CurrentUser() user: PublicUser) {
    return this.professionals.myDocuments(user.id);
  }
}
