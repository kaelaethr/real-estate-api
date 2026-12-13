import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import { trim } from '../../common/dto/transforms.js';
import { ViewingStatus } from '../../generated/prisma/client.js';

export class BookViewingDto {
  // ISO 8601 with a time zone, e.g. 2027-01-15T14:00:00+08:00
  @IsDateString({ strict: true })
  scheduledAt!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  note?: string;
}

export class CancelViewingDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  reason?: string;
}

export class ViewingsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(ViewingStatus)
  status?: ViewingStatus;
}
