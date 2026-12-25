import { Delete, Controller, Get, Post, Patch, Param, Body, Query, UseGuards, ParseUUIDPipe, Header } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { PassengersService, PassengerActor } from './passengers.service';
import { CreatePassengerDto, UpdatePassengerDto, GetPassengerQueryDto } from './dto/passenger.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';

const actorOf = (user: { id: string; role: PassengerActor['role'] }, audit?: AuditContext): PassengerActor => ({
  id: user.id,
  role: user.role,
  ipAddress: audit?.ipAddress ?? null,
});

/**
 * Passenger data is personal data: every response is `no-store` so no proxy or browser caches it, and
 * every mutating route writes its own audit entries in the same transaction (the generic audit
 * interceptor would copy whole request/response bodies into audit_logs).
 */
@ApiTags('Passengers')
@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class PassengersController {
  constructor(private readonly passengers: PassengersService) {}

  @Post('sales/:saleId/passengers')
  @SkipAutoAudit()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Register a passenger on a sale (SAL-02); passport number is stored encrypted' })
  create(
    @Param('saleId', ParseUUIDPipe) saleId: string,
    @Body() dto: CreatePassengerDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.passengers.create(saleId, dto, actorOf(user, audit));
  }

  @Get('sales/:saleId/passengers')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'List the passengers of a sale (passport numbers masked)' })
  list(@Param('saleId', ParseUUIDPipe) saleId: string, @CurrentUser() user: any) {
    return this.passengers.list(saleId, actorOf(user));
  }

  @Get('passengers/:id')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'Passenger details; ?revealPassport=true returns the full passport number (audited)' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetPassengerQueryDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.passengers.findOne(id, actorOf(user, audit), query.revealPassport === 'true');
  }

  @Patch('passengers/:id')
  @SkipAutoAudit()
  @Header('Cache-Control', 'no-store')
  @RequirePermission('SALES', 'UPDATE')
  @ApiOperation({ summary: 'Update a passenger; needs the version you read (optimistic locking)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePassengerDto,
    @CurrentUser() user: any,
    @AuditCtx() audit: AuditContext,
  ) {
    return this.passengers.update(id, dto, actorOf(user, audit));
  }

  @Delete('passengers/:id')
  @SkipAutoAudit()
  @RequirePermission('SALES', 'UPDATE') // correcting a sale, like adding a passenger; it is not deleting one
  @ApiOperation({ summary: 'Remove a passenger added by mistake, until tickets are issued (SAL-02)' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.passengers.remove(id, actorOf(user, audit));
  }
}
