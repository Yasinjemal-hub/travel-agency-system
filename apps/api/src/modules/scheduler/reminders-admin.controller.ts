import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { isWithinWorkingHours } from './working-hours';
import { PaymentRemindersService } from './payment-reminders.service';
import { UpcomingPaymentRemindersService } from './upcoming-payment-reminders.service';
import { OverdueInquiriesService } from './overdue-inquiries.service';
import { ScheduledNotificationsService } from './scheduled-notifications.service';
import { PeriodicCleanupService } from './periodic-cleanup.service';
import { SupportSlaService } from './support-sla.service';
import { BullMqSchedulerService } from './bullmq-scheduler.service';
import { BUSINESS_TIMEZONE, WORKING_HOURS_END, WORKING_HOURS_START } from './scheduler.constants';

export class RescheduleFollowUpDto {
  @IsISO8601()
  nextFollowUpAt!: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

@ApiTags('Reminders and Scheduling (operations)')
@Controller('integrations/reminders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class RemindersAdminController {
  constructor(
    private readonly paymentReminders: PaymentRemindersService,
    private readonly upcomingPaymentReminders: UpcomingPaymentRemindersService,
    private readonly overdueInquiries: OverdueInquiriesService,
    private readonly scheduledNotifications: ScheduledNotificationsService,
    private readonly cleanup: PeriodicCleanupService,
    private readonly supportSla: SupportSlaService,
    private readonly bullmq: BullMqSchedulerService,
  ) {}

  @Get('status')
  @RequirePermission('INTEGRATIONS', 'READ')
  @ApiOperation({ summary: 'Monitoring dashboard for reminders, working hours, and scheduler metrics' })
  async getStatus() {
    const now = new Date();
    const inWindow = isWithinWorkingHours(now);
    const [inquirySummary, supportMetrics, queueMetrics] = await Promise.all([
      this.overdueInquiries.getSummary(now),
      this.supportSla.getMetrics(now),
      this.bullmq.getMetrics(),
    ]);

    return {
      status: 'operational',
      timezone: BUSINESS_TIMEZONE,
      currentTime: now.toISOString(),
      workingHours: {
        start: `${WORKING_HOURS_START}:00`,
        end: `${WORKING_HOURS_END}:00`,
        isWithinWindow: inWindow,
      },
      inquiries: {
        dueForFollowUp: inquirySummary.totalDue,
        overdueSla: inquirySummary.totalOverdue,
      },
      supportCases: {
        unassigned: supportMetrics.unassignedCount,
        overdueSla: supportMetrics.overdueCount,
      },
      schedulerEngine: queueMetrics,
    };
  }

  @Post('run-all')
  @SkipAutoAudit()
  @HttpCode(200)
  @RequirePermission('INTEGRATIONS', 'UPDATE')
  @ApiOperation({ summary: 'Manually run all reminder evaluators (overdue payments, upcoming payments, follow-ups, support SLA)' })
  async runAllReminders() {
    const now = new Date();
    const [upcoming, overdue, inquiries, supportSla] = await Promise.all([
      this.upcomingPaymentReminders.runDue(now),
      this.paymentReminders.runDue(now),
      this.overdueInquiries.detectAndAnnounceOverdue(now),
      this.supportSla.runSlaCheck(now),
    ]);

    return {
      executedAt: now.toISOString(),
      upcomingPayments: upcoming,
      overduePayments: overdue,
      inquiries,
      supportSla,
    };
  }

  @Post('run-cleanup')
  @SkipAutoAudit()
  @HttpCode(200)
  @RequirePermission('INTEGRATIONS', 'UPDATE')
  @ApiOperation({ summary: 'Manually execute periodic cleanup for expired tokens and temporary logs' })
  async runCleanup() {
    return this.cleanup.runCleanup();
  }

  @Patch('inquiries/:id/reschedule-follow-up')
  @SkipAutoAudit()
  @RequirePermission('INQUIRIES', 'UPDATE')
  @ApiOperation({ summary: 'Reschedule an inquiry follow-up with audit logging and event dispatch' })
  async rescheduleFollowUp(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleFollowUpDto,
    @CurrentUser() user: any,
  ) {
    return this.overdueInquiries.reschedule(id, dto.nextFollowUpAt, dto.reason, {
      id: user.id,
      role: user.role,
    });
  }
}
