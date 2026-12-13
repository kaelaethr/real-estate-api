import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { normalizeEmail } from '../../common/dto/transforms.js';

export class LoginDto {
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;

  // No strength rules here: those apply when a password is chosen, not when
  // it's typed. The cap only stops huge inputs from reaching bcrypt.
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  password!: string;
}
