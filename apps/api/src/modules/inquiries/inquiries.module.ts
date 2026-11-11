import { Module } from '@nestjs/common';
import { InquiriesService } from './inquiries.service';
import { InquiriesController, AirportsController } from './inquiries.controller';

@Module({
  controllers: [InquiriesController, AirportsController],
  providers: [InquiriesService],
  exports: [InquiriesService],
})
export class InquiriesModule {}

