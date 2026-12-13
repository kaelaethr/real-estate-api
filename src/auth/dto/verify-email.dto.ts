import { Transform } from 'class-transformer';
import { IsEmail, Matches } from 'class-validator';
import { normalizeEmail, trim } from '../../common/dto/transforms.js';

export class VerifyEmailDto {
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;

  @Transform(trim)
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code!: string;
}
