import { Module } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { PaymentsController, SalePaymentsController } from './payments.controller';
import { ReferenceService } from '../../common/references/reference.service';

@Module({
  controllers: [SalePaymentsController, PaymentsController],
  providers: [PaymentsService, ReferenceService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
