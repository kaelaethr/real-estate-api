import { PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { trim } from '../../common/dto/transforms.js';

export class CreatePropertyTypeDto {
  // Uppercase code such as TOWNHOUSE
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z][A-Z0-9_]{1,29}$/, {
    message:
      'code must be 2-30 capital letters, digits or underscores, starting with a letter',
  })
  code!: string;

  @Transform(trim)
  @IsString()
  @Length(2, 50)
  name!: string;

  @IsOptional()
  @IsBoolean()
  requiresFloorArea?: boolean;

  @IsOptional()
  @IsBoolean()
  requiresLotArea?: boolean;

  @IsOptional()
  @IsBoolean()
  requiresRooms?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePropertyTypeDto extends PartialType(CreatePropertyTypeDto) {}
