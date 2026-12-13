import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import { trim } from '../../common/dto/transforms.js';
import { ViewingStatus } from '../../generated/prisma/client.js';

// A date and time WITH its time zone. Without one, "14:00" would be read in
// the server's own zone: Philippine time on a laptop, UTC on Render.
const DATE_TIME_WITH_ZONE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export class BookViewingDto {
  @ApiProperty({ example: '2027-01-15T14:00:00+08:00' })
  @IsDateString({ strict: true })
  @Matches(DATE_TIME_WITH_ZONE, {
    message:
      'scheduledAt must be a date and time with a time zone, e.g. 2027-01-15T14:00:00+08:00',
  })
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
