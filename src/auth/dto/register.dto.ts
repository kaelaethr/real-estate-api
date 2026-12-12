import { Transform } from 'class-transformer';
import {
  IsByteLength,
  IsEmail,
  IsIn,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Length,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Role } from '../../generated/prisma/client.js';

// Admins can't sign up: they are only ever created by the seed script
export const SIGN_UP_ROLES = [Role.CONSUMER, Role.PROFESSIONAL] as const;
export type SignUpRole = (typeof SIGN_UP_ROLES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class RegisterDto {
  @IsIn(SIGN_UP_ROLES, { message: 'role must be CONSUMER or PROFESSIONAL' })
  role!: SignUpRole;

  @Transform(trim)
  @IsString()
  @Length(2, 100)
  fullName!: string;

  // Stored lowercase, so "Juan@Mail.com" and "juan@mail.com" are one account
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(150)
  email!: string;

  // Stand-in policy until the team picks one: at least 8 characters.
  // bcrypt only reads the first 72 bytes, so longer passwords are refused
  // instead of being silently cut.
  @IsString()
  @MinLength(8)
  @IsByteLength(0, 72, { message: 'password must be at most 72 bytes' })
  password!: string;

  // Optional for consumers (required later, before booking a viewing);
  // required for professionals
  @ValidateIf(
    (o: RegisterDto) => o.role === Role.PROFESSIONAL || o.phone !== undefined,
  )
  @Transform(trim)
  @IsPhoneNumber('PH', {
    message: 'phone must be a valid Philippine phone number',
  })
  phone?: string;

  // Professionals only: their PRC license number
  @ValidateIf(
    (o: RegisterDto) =>
      o.role === Role.PROFESSIONAL || o.licenseNumber !== undefined,
  )
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  licenseNumber?: string;

  // Professionals only, optional
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  agencyName?: string;
}
