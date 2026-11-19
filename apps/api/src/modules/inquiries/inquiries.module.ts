import { Module } from '@nestjs/common';
import { InquiriesService } from './inquiries.service';
import { InquiriesController } from './inquiries.controller';
import { SalesModule } from '../sales/sales.module';
import { ReferenceService } from '../../common/references/reference.service';

@Module({
  imports: [SalesModule],
  controllers: [InquiriesController],
  providers: [InquiriesService, ReferenceService],
  exports: [InquiriesService],
})
export class InquiriesModule {}
