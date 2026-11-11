import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { CustomersModule } from './modules/customers/customers.module';
import { InquiriesModule } from './modules/inquiries/inquiries.module';
import { SalesModule } from './modules/sales/sales.module';
import { TelegramModule } from './modules/telegram/telegram.module';
import { TemplatesModule } from './modules/templates/templates.module';
import { SupportModule } from './modules/support/support.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SettingsModule } from './modules/settings/settings.module';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';

@Module({
  imports: [
    // Global config from .env
    ConfigModule.forRoot({ isGlobal: true }),

    // Database
    PrismaModule,

    // Modules (one per SRS section 3 area)
    AuthModule,
    UsersModule,
    CustomersModule,
    InquiriesModule,
    SalesModule,
    TelegramModule,
    TemplatesModule,
    SupportModule,
    ReportsModule,
    SettingsModule,
  ],
  providers: [
    // Global audit interceptor (SEC-05)
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
})
export class AppModule { }
