import { Transform } from 'class-transformer';
import { IsEnum, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import { trim } from '../../common/dto/transforms.js';
import { InquiryStatus } from '../../generated/prisma/client.js';

export class CreateInquiryDto {
  @Transform(trim)
  @IsString()
  @Length(10, 2000)
  message!: string;
}

// NEW is only the starting status
const SET_STATUSES = ['READ', 'RESPONDED', 'CLOSED'] as const;

export class InquiryStatusDto {
  @IsIn(SET_STATUSES, { message: 'status must be READ, RESPONDED or CLOSED' })
  status!: (typeof SET_STATUSES)[number];
}

export class InquiriesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(InquiryStatus)
  status?: InquiryStatus;
}
