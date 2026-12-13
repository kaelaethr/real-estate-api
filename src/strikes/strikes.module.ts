import { Module } from '@nestjs/common';
import { StrikesController } from './strikes.controller.js';
import { StrikesService } from './strikes.service.js';

@Module({
  controllers: [StrikesController],
  providers: [StrikesService],
  exports: [StrikesService],
})
export class StrikesModule {}
