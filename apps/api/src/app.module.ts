import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { CustomersModule } from './modules/customers/customers.module';
import { PassengersModule } from './modules/passengers/passengers.module';
import { PublicInquiriesModule } from './modules/public-inquiries/public-inquiries.module';
import { SalesModule } from './modules/sales/sales.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { AirportsModule } from './modules/airports/airports.module';
import { TelegramChatsModule } from './modules/telegram-chats/telegram-chats.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { InquiriesModule } from './modules/inquiries/inquiries.module';
import { SupportCasesModule } from './modules/support/support-cases.module';
import { EventsModule } from './modules/events/events.module';
import { QueueModule } from './modules/queue/queue.module';
import { IntegrationsCommonModule } from './modules/integrations/common/integrations-common.module';
import { TelegramModule } from './modules/integrations/telegram/telegram.module';
import { EmailModule } from './modules/integrations/email/email.module';
import { SchedulerModule } from './modules/scheduler/scheduler.module';
import { CustomerPortalModule } from './modules/customer-portal/customer-portal.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { ReportsModule } from './modules/reports/reports.module';
import { AuditModule } from './modules/audit/audit.module';
import { TemplatesModule } from './modules/templates/templates.module';
import { SettingsModule } from './modules/settings/settings.controller';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { MessagesModule } from './modules/messages/messages.module';
import { correlationMiddleware } from './common/correlation/correlation';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { RateLimitGuard } from './common/rate-limit/rate-limit.guard';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    QueueModule,
    IntegrationsCommonModule,
    TelegramModule,
    EmailModule,
    SchedulerModule,
    PrismaModule,
    HealthModule,
    AuthModule,
    UsersModule,
    CustomersModule,
    InquiriesModule,
    PublicInquiriesModule, // CR-001
    SalesModule,
    PassengersModule,
    PaymentsModule,
    AirportsModule,
    TelegramChatsModule,
    NotificationsModule,
    SupportCasesModule,
    EventsModule,
    CustomerPortalModule,
    ConversationsModule,
    ReportsModule,
    AuditModule,
    // TPL-01..05 / USR-05: message templates and agency settings
    TemplatesModule,
    SettingsModule,
    AttachmentsModule,
    MessagesModule,
  ],
  providers: [
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(correlationMiddleware).forRoutes('*'); // one correlation ID per request, echoed as x-request-id
  }
}
