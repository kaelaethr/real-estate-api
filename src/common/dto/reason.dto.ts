import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { trim } from './transforms.js';

// A required reason: rejecting a listing, waiving or disputing a strike
export class ReasonDto {
  @Transform(trim)
  @IsString()
  @Length(5, 500)
  reason!: string;
}
