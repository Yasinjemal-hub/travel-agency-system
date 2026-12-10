import { Module } from '@nestjs/common';
import { CustomersService } from './customers.service';
import { CustomersController } from './customers.controller';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CustomerEmailService } from './customer-email.service';

@Module({
  imports: [CryptoModule, NotificationsModule],
  controllers: [CustomersController],
  providers: [CustomersService, CustomerEmailService],
  exports: [CustomersService],
})
export class CustomersModule {}

