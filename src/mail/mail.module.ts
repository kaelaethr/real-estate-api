import { Module } from '@nestjs/common';
import { MailService } from './mail.service.js';

// Imported by the modules that send email (AuthModule in Phase 2)
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
