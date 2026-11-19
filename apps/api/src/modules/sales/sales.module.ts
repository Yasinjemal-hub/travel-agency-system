import { Module } from '@nestjs/common';
import { SalesService } from './sales.service';
import { SalesController } from './sales.controller';
import { PassengersModule } from '../passengers/passengers.module';
import { ReferenceService } from '../../common/references/reference.service';

@Module({
  imports: [PassengersModule],
  controllers: [SalesController],
  providers: [SalesService, ReferenceService],
  exports: [SalesService],
})
export class SalesModule {}
