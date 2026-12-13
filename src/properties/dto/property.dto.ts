import { PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import { trim } from '../../common/dto/transforms.js';
import { IsId } from '../../common/pipes/id.pipe.js';
import { ListingStatusCode } from '../listing-status.js';

// Money and areas are Decimals, never floats: they are taken as strings such
// as "4500000.00" (a JSON number is turned into its string first) and
// checked as positive with at most 2 decimals.
const toDecimalString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;
const PRICE = /^(?!0+(\.0+)?$)\d{1,12}(\.\d{1,2})?$/; // Decimal(14, 2), > 0
const AREA = /^(?!0+(\.0+)?$)\d{1,8}(\.\d{1,2})?$/; // Decimal(10, 2), > 0

export class CreatePropertyDto {
  @Transform(trim)
  @IsString()
  @Length(5, 100)
  title!: string;

  @Transform(trim)
  @IsString()
  @Length(20, 5000)
  description!: string;

  @Transform(toDecimalString)
  @Matches(PRICE, {
    message: 'price must be a positive amount with at most 2 decimals',
  })
  price!: string;

  @IsId()
  propertyTypeId!: number;

  @IsId()
  listingTypeId!: number;

  @IsId()
  barangayId!: number;

  @IsOptional()
  @Transform(toDecimalString)
  @Matches(AREA, { message: 'floorArea must be a positive area in sqm' })
  floorArea?: string;

  @IsOptional()
  @Transform(toDecimalString)
  @Matches(AREA, { message: 'lotArea must be a positive area in sqm' })
  lotArea?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  bedrooms?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  bathrooms?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(150)
  addressLine?: string;

  @IsOptional()
  @Transform(toDecimalString)
  @IsLatitude()
  latitude?: string;

  @IsOptional()
  @Transform(toDecimalString)
  @IsLongitude()
  longitude?: string;
}

export class UpdatePropertyDto extends PartialType(CreatePropertyDto) {}

export const CLOSING_STATUSES = [
  ListingStatusCode.SOLD,
  ListingStatusCode.RENTED,
  ListingStatusCode.INACTIVE,
] as const;

export class ClosePropertyDto {
  @IsIn(CLOSING_STATUSES, {
    message: 'status must be SOLD, RENTED or INACTIVE',
  })
  status!: (typeof CLOSING_STATUSES)[number];
}

export const SORTS = ['newest', 'price_asc', 'price_desc'] as const;

// Public search. Every filter is optional.
export class SearchPropertiesDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string; // words in the title

  @IsOptional()
  @IsString()
  propertyType?: string; // code, e.g. HOUSE

  @IsOptional()
  @IsString()
  listingType?: string; // SALE or RENT

  @IsOptional()
  @Type(() => Number)
  @IsId()
  provinceId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsId()
  cityId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsId()
  barangayId?: number;

  @IsOptional()
  @Matches(PRICE, { message: 'minPrice must be a positive amount' })
  minPrice?: string;

  @IsOptional()
  @Matches(PRICE, { message: 'maxPrice must be a positive amount' })
  maxPrice?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minBedrooms?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minBathrooms?: number;

  @IsOptional()
  @IsIn(SORTS)
  sort?: (typeof SORTS)[number];
}
