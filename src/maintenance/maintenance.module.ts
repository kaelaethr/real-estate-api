import { Module } from '@nestjs/common';
import { ProfessionalsModule } from '../professionals/professionals.module.js';
import { ViewingsModule } from '../viewings/viewings.module.js';
import { MaintenanceService } from './maintenance.service.js';

@Module({
  imports: [ProfessionalsModule, ViewingsModule],
  providers: [MaintenanceService],
})
export class MaintenanceModule {}
