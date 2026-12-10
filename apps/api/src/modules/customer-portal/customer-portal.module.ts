import { Module, forwardRef } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { ReferenceService } from '../../common/references/reference.service';
import { TelegramModule } from '../integrations/telegram/telegram.module';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerJwtGuard } from './customer-jwt.guard';
import { CustomerJwtStrategy } from './customer-jwt.strategy';
import { PortalController } from './portal.controller';
import { PortalDataService } from './portal-data.service';
import { RegistrationController } from './registration.controller';
import { RegistrationCoreModule } from './registration-core.module';

/** Customer-facing side: self-registration endpoints and the portal API (own auth, separate from staff). */
@Module({
  imports: [PassportModule, CryptoModule, RegistrationCoreModule, forwardRef(() => TelegramModule)],
  controllers: [RegistrationController, PortalController],
  providers: [CustomerAuthService, CustomerJwtStrategy, CustomerJwtGuard, PortalDataService, ReferenceService],
  exports: [CustomerJwtGuard, CustomerJwtStrategy],
})
export class CustomerPortalModule {}
