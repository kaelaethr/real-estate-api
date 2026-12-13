import { Module } from '@nestjs/common';
import { PropertiesModule } from '../properties/properties.module.js';
import { StrikesModule } from '../strikes/strikes.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

@Module({
  imports: [PropertiesModule, StrikesModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
