import { Body, Controller, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsPhoneNumber, IsString, Length } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { trim } from '../common/dto/transforms.js';
import type { PublicUser } from './public-user.js';
import { UsersService } from './users.service.js';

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

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  // Any logged-in user: their own name and phone. Email, role and password
  // are not changed here.
  @Patch('me')
  updateMe(@CurrentUser() user: PublicUser, @Body() dto: UpdateMeDto) {
    return this.users.updateMe(user.id, dto);
  }
}
