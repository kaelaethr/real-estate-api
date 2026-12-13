import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import { trim } from '../../common/dto/transforms.js';
import { IsId } from '../../common/pipes/id.pipe.js';
import { ListingStatusCode } from '../../properties/listing-status.js';
import {
  AccountStatus,
  Role,
  VerificationStatus,
} from '../../generated/prisma/client.js';

const REVIEW_RESULTS = ['VERIFIED', 'REJECTED'] as const;

// Reviewing a document or a professional: a reason is required to reject
export class ReviewDto {
  @IsIn(REVIEW_RESULTS, { message: 'status must be VERIFIED or REJECTED' })
  status!: (typeof REVIEW_RESULTS)[number];

  @ValidateIf((o: ReviewDto) => o.status === 'REJECTED')
  @Transform(trim)
  @IsString()
  @Length(5, 500)
  rejectionReason?: string;
}

export class AccountStatusDto {
  @IsEnum(AccountStatus)
  accountStatus!: AccountStatus;
}

// Manual strikes; the viewing strikes are issued automatically
export const MANUAL_STRIKE_REASONS = ['FAKE_LISTING', 'MISCONDUCT'] as const;

export class IssueStrikeDto {
  @IsId()
  userId!: number;

  @IsIn(MANUAL_STRIKE_REASONS, {
    message: 'reason must be FAKE_LISTING or MISCONDUCT',
  })
  reason!: (typeof MANUAL_STRIKE_REASONS)[number];

  @IsIn([1, 2], { message: 'points must be 1 or 2' })
  points!: 1 | 2;
}

export class ProfessionalsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(VerificationStatus)
  status?: VerificationStatus;
}

export class ListingsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  status: string = ListingStatusCode.PENDING_REVIEW;
}

export class UsersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @IsOptional()
  @IsEnum(AccountStatus)
  accountStatus?: AccountStatus;

  @IsOptional()
  @Transform(trim)
  @IsEmail()
  @MaxLength(150)
  email?: string;
}

export class StrikesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsId()
  userId?: number;

  // ?disputed=true: disputed strikes still waiting for a decision
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  disputed?: boolean;
}
