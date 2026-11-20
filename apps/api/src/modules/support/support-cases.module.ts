import { Module } from '@nestjs/common';
import { SupportCasesController } from './support-cases.controller';
import { SupportCasesService } from './support-cases.service';
import { ReferenceService } from '../../common/references/reference.service';

@Module({
  controllers: [SupportCasesController],
  providers: [SupportCasesService, ReferenceService],
  exports: [SupportCasesService],
})
export class SupportCasesModule {}
