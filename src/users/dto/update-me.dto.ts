import { Transform } from 'class-transformer';
import { IsOptional, IsPhoneNumber, IsString, Length } from 'class-validator';
import { trim } from '../../common/dto/transforms.js';

export class UpdateMeDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  fullName?: string;

  // Consumers need one before booking a viewing (handoff 3.1)
  @IsOptional()
  @Transform(trim)
  @IsPhoneNumber('PH', {
    message: 'phone must be a valid Philippine phone number',
  })
  phone?: string;
}
