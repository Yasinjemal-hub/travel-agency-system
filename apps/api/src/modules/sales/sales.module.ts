import { Module } from '@nestjs/common';
import { SalesService } from './sales.service';
import { SalesController } from './sales.controller';
import { ReferenceService } from '../../common/references/reference.service';

@Module({
  controllers: [SalesController],
  providers: [SalesService, ReferenceService],
  exports: [SalesService],
})
export class SalesModule {}
