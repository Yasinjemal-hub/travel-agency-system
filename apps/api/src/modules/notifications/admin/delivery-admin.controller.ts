import { ConflictException, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DomainEventStatus, NotificationStatus, UserNotificationStatus } from '@prisma/client';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { SkipAutoAudit } from '../../../common/decorators/skip-audit.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { auditTime } from '../../../common/utils/audit-time';
import { PrismaService } from '../../../prisma/prisma.service';
import { ProviderRegistry } from '../../integrations/common/provider-registry';
import { CustomerDeliveryService } from '../delivery/customer-delivery.service';
import { QueueService } from '../../queue/queue.service';
import { JobStateRow, summarizeJobCounts } from '../../queue/queue-stats';

/**
 * Operations view of the integration layer. Only ADMIN and MANAGER (permission area INTEGRATIONS). Nothing here returns
 * message text, addresses or contact details: ids, types, counts and error KINDS only.
 */
@ApiTags('Integrations (operations)')
@Controller('integrations')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class DeliveryAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ProviderRegistry,
    private readonly customerDelivery: CustomerDeliveryService,
    private readonly queue: QueueService,
  ) {}

  @Get('status')
  @RequirePermission('INTEGRATIONS', 'READ')
  @ApiOperation({ summary: 'Provider health and queue counters (dead letters, backlog)' })
  async status() {
    const [failedEvents, pendingEvents, failedCustomer, queuedCustomer, failedStaff, pendingStaff, oldestQueued] = await Promise.all([
      this.prisma.domainEvent.count({ where: { status: DomainEventStatus.FAILED } }),
      this.prisma.domainEvent.count({ where: { status: { in: [DomainEventStatus.PENDING, DomainEventStatus.PROCESSING] } } }),
      this.prisma.notification.count({ where: { status: NotificationStatus.FAILED } }),
      this.prisma.notification.count({ where: { status: { in: [NotificationStatus.QUEUED, NotificationStatus.SENDING] } } }),
      this.prisma.userNotification.count({ where: { status: UserNotificationStatus.FAILED, channel: { not: 'IN_APP' } } }),
      this.prisma.userNotification.count({ where: { status: UserNotificationStatus.PENDING, channel: { not: 'IN_APP' } } }),
      this.prisma.notification.findFirst({ where: { status: NotificationStatus.QUEUED }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    ]);
    const providers = await Promise.all(
      this.registry.all().map(async (p) => ({ channel: p.channel, name: p.name, enabled: p.isEnabled(), ...(p.isEnabled() ? await p.health() : { ok: false, detail: 'not configured' }) })),
    );
    return {
      providers,
      events: { failed: failedEvents, pending: pendingEvents },
      customerMessages: { failed: failedCustomer, queued: queuedCustomer, oldestQueuedAt: oldestQueued?.createdAt ?? null },
      staffExternal: { failed: failedStaff, pending: pendingStaff },
    };
  }

  @Get('deliveries/failed')
  @RequirePermission('INTEGRATIONS', 'READ')
  @ApiOperation({ summary: 'Dead letters: customer messages and staff external notifications that gave up' })
  async failed() {
    const [customer, staff] = await Promise.all([
      this.prisma.notification.findMany({
        where: { status: NotificationStatus.FAILED },
        orderBy: { updatedAt: 'desc' },
        take: 100,
        select: { id: true, type: true, attempts: true, failureKind: true, relatedType: true, relatedId: true, customerId: true, createdAt: true, updatedAt: true },
      }),
      this.prisma.userNotification.findMany({
        where: { status: UserNotificationStatus.FAILED, channel: { not: 'IN_APP' } },
        orderBy: { updatedAt: 'desc' },
        take: 100,
        select: { id: true, type: true, channel: true, attempts: true, failureKind: true, relatedType: true, relatedId: true, createdAt: true, updatedAt: true },
      }),
    ]);
    return {
      customerMessages: customer.map((c) => ({ ...c, channel: 'TELEGRAM' })),
      staffNotifications: staff,
    };
  }

  @Post('deliveries/customer/:id/retry')
  @SkipAutoAudit()
  @HttpCode(200)
  @RequirePermission('INTEGRATIONS', 'UPDATE')
  @ApiOperation({ summary: 'Re-queue a failed customer message (the worker sends it on its next pass)' })
  async retryCustomer(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: { id: string }) {
    const row = await this.prisma.notification.findUnique({ where: { id }, select: { status: true } });
    if (!row) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Message not found' });
    if (!(await this.customerDelivery.retryFailed(id))) throw new ConflictException({ code: 'NOT_RETRYABLE', message: 'Only failed messages can be retried' });
    await this.prisma.auditLog.create({ data: { userId: user.id, action: 'DELIVERY_RETRY', entityType: 'notifications', entityId: id, createdAt: auditTime() } });
    return { id, status: 'QUEUED' };
  }

  @Get('queues')
  @RequirePermission('INTEGRATIONS', 'READ')
  @ApiOperation({ summary: 'Background queue health: waiting / active / completed / failed counts per job, and recent failed runs' })
  async queues() {
    const health = this.queue.health();
    if (!health.running) return { queue: health, jobs: [], recentFailures: [] };
    try {
      const [rows, failures] = await Promise.all([
        this.prisma.$queryRaw<JobStateRow[]>`SELECT name, state::text AS state, count(*)::int AS count FROM pgboss.job GROUP BY name, state`,
        // ids, names and counters only: a job's output / stack trace is never returned
        this.prisma.$queryRaw<Array<{ id: string; name: string; retrycount: number; completedon: Date | null }>>`
          SELECT id, name, retrycount, completedon FROM pgboss.job WHERE state = 'failed' ORDER BY completedon DESC NULLS LAST LIMIT 20`,
      ]);
      return {
        queue: health,
        jobs: summarizeJobCounts(rows),
        recentFailures: failures.map((f) => ({ id: f.id, name: f.name, retryCount: f.retrycount, failedAt: f.completedon })),
      };
    } catch {
      return { queue: { ...health, running: false }, jobs: [], recentFailures: [], error: 'QUEUE_TABLES_UNAVAILABLE' };
    }
  }

  @Post('queues/:name/run')
  @SkipAutoAudit()
  @HttpCode(200)
  @RequirePermission('INTEGRATIONS', 'UPDATE')
  @ApiOperation({ summary: 'Run a registered background job once now (safe retry: every job is idempotent)' })
  async runQueueJob(@Param('name') name: string, @CurrentUser() user: { id: string }) {
    if (!this.queue.health().jobs.includes(name)) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Unknown background job' });
    const jobId = await this.queue.runNow(name);
    if (!jobId) throw new ConflictException({ code: 'ALREADY_QUEUED', message: 'This job was just queued; try again in a minute' });
    await this.prisma.auditLog.create({ data: { userId: user.id, action: 'QUEUE_RUN_NOW', entityType: 'queue_jobs', entityId: jobId, createdAt: auditTime() } });
    return { job: name, jobId, status: 'QUEUED' };
  }
}
