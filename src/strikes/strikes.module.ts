import { Module } from '@nestjs/common';
import { StrikesService } from './strikes.service.js';

@Module({
  providers: [StrikesService],
  exports: [StrikesService],
})
export class StrikesModule {}
