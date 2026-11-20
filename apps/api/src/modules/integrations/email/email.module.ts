import { Module } from '@nestjs/common';
import { IntegrationsCommonModule } from '../common/integrations-common.module';
import { SmtpProvider } from './smtp.provider';

/** E-mail integration: the DeliveryProvider only. Depends on integrations/common; nothing depends on it. */
@Module({ imports: [IntegrationsCommonModule], providers: [SmtpProvider], exports: [SmtpProvider] })
export class EmailModule {}
