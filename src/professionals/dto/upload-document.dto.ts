import { IsEnum } from 'class-validator';
import { DocumentType } from '../../generated/prisma/client.js';

// The text field sent with the file in the multipart upload
export class UploadDocumentDto {
  @IsEnum(DocumentType, {
    message: 'documentType must be PRC_ID or GOVERNMENT_ID',
  })
  documentType!: DocumentType;
}
