import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { trim } from '../../common/dto/transforms.js';

// A 6-digit authenticator code, or (for /2fa/verify) a backup code like
// ABCDE-FGHJK. The service tells them apart.
export class TwoFactorCodeDto {
  @Transform(trim)
  @IsString()
  @Length(6, 20)
  code!: string;
}
