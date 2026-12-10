import { Controller, Get, Post, Patch, Param, Body, Query, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SupportActor, SupportCasesService } from './support-cases.service';
import {
  AssignSupportCaseDto,
  ChangeSupportCaseStatusDto,
  CreateSupportCaseDto,
  CreateSupportCaseNoteDto,
  CreateSupportCategoryDto,
  EscalateSupportCaseDto,
  SupportCaseListQueryDto,
  UpdateSupportCaseDto,
  UpdateSupportCategoryDto,
} from './dto/support-case.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';

const actorOf = (user: { id: string; role: SupportActor['role'] }, audit?: AuditContext): SupportActor => ({
  id: user.id,
  role: user.role,
  ipAddress: audit?.ipAddress ?? null,
});

/**
 * Every mutating route writes its own audit entries in the same transaction as the change (they are the case
 * history), so the generic AuditInterceptor is skipped: it would copy whole response bodies, including internal
 * notes, into audit_logs.
 */
@ApiTags('Support cases')
@Controller('support-cases')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class SupportCasesController {
  constructor(private readonly service: SupportCasesService) {}

  @Post()
  @SkipAutoAudit()
  @RequirePermission('SUPPORT', 'CREATE')
  @ApiOperation({ summary: 'Open a support case for an existing customer' })
  create(@Body() dto: CreateSupportCaseDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.create(dto, actorOf(user, audit));
  }

  @Get()
  @RequirePermission('SUPPORT', 'READ')
  @ApiOperation({ summary: 'List support cases; filter by status, priority, category, assignee, customer; search by case number or subject' })
  findAll(@Query() query: SupportCaseListQueryDto, @CurrentUser() user: any) {
    return this.service.findAll(query, actorOf(user));
  }

  // Declared before ':id' so "categories" is not parsed as a case ID.
  @Get('categories')
  @RequirePermission('SUPPORT', 'READ')
  @ApiOperation({ summary: 'Active support categories to choose from when opening a case' })
  categories() {
    return this.service.categories();
  }

  @Get('categories/all')
  @RequirePermission('TEMPLATES_SETTINGS', 'READ')
  @ApiOperation({ summary: 'Every category with its use, for the settings screen (SUP-02)' })
  allCategories() {
    return this.service.allCategories();
  }

  @Post('categories')
  @SkipAutoAudit()
  @RequirePermission('TEMPLATES_SETTINGS', 'CREATE')
  @ApiOperation({ summary: 'Add a support category (administrator, SUP-02)' })
  createCategory(@Body() dto: CreateSupportCategoryDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.createCategory(dto, actorOf(user, audit));
  }

  @Patch('categories/:categoryId')
  @SkipAutoAudit()
  @RequirePermission('TEMPLATES_SETTINGS', 'UPDATE')
  @ApiOperation({ summary: 'Rename a category or switch it on / off (administrator, SUP-02)' })
  updateCategory(@Param('categoryId', ParseUUIDPipe) id: string, @Body() dto: UpdateSupportCategoryDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.updateCategory(id, dto, actorOf(user, audit));
  }

  @Get('escalation-targets')
  @RequirePermission('SUPPORT', 'UPDATE')
  @ApiOperation({ summary: 'Managers and administrators who can receive an escalation (SUP-05)' })
  escalationTargets() {
    return this.service.escalationTargets();
  }

  @Post(':id/escalate')
  @SkipAutoAudit()
  @RequirePermission('SUPPORT', 'UPDATE')
  @ApiOperation({ summary: 'Escalate a case to a manager or administrator (SUP-05)' })
  escalate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EscalateSupportCaseDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.escalate(id, dto, actorOf(user, audit));
  }

  @Get(':id')
  @RequirePermission('SUPPORT', 'READ')
  @ApiOperation({ summary: 'Case details; internal notes only for staff who may work cases' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.service.findOne(id, actorOf(user));
  }

  @Patch(':id')
  @SkipAutoAudit()
  @RequirePermission('SUPPORT', 'UPDATE')
  @ApiOperation({ summary: 'Edit subject, description, priority, category or linked sale' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSupportCaseDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.update(id, dto, actorOf(user, audit));
  }

  @Patch(':id/assign')
  @SkipAutoAudit()
  @RequirePermission('SUPPORT', 'UPDATE')
  @ApiOperation({ summary: 'Assign, reassign or self-assign a case to support staff' })
  assign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignSupportCaseDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.assign(id, dto, actorOf(user, audit));
  }

  @Patch(':id/status')
  @SkipAutoAudit()
  @RequirePermission('SUPPORT', 'UPDATE')
  @ApiOperation({ summary: 'Change case status through the state machine; RESOLVED needs a resolution' })
  changeStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeSupportCaseStatusDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.changeStatus(id, dto, actorOf(user, audit));
  }

  @Post(':id/notes')
  @SkipAutoAudit()
  @RequirePermission('SUPPORT', 'UPDATE')
  @ApiOperation({ summary: 'Add an internal note (default) or a customer-facing response (isInternal=false)' })
  addNote(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateSupportCaseNoteDto, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.addNote(id, dto, actorOf(user, audit));
  }

  @Get(':id/history')
  @RequirePermission('SUPPORT', 'READ')
  @ApiOperation({ summary: 'Case history: creation, edits, assignments, every status transition, notes' })
  history(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.service.history(id, actorOf(user));
  }
}
