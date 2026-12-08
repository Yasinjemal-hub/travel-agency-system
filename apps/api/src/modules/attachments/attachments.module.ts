import { Controller, Delete, Get, Module, Param, ParseUUIDPipe, Post, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipAutoAudit } from '../../common/decorators/skip-audit.decorator';
import { AuditCtx, AuditContext } from '../../common/decorators/audit-context.decorator';
import { SupportCasesModule } from '../support/support-cases.module';
import { AttachmentsService, FileActor } from './attachments.service';
import { FileStorageService } from './file-storage.service';
import { contentDisposition, MAX_FILE_BYTES } from './file-type';

const actorOf = (user: { id: string; role: FileActor['role'] }, audit?: AuditContext): FileActor => ({ id: user.id, role: user.role, ipAddress: audit?.ipAddress ?? null });

/** One file per request, held in memory only until its content has been checked; multer answers 413 above the limit. */
const Upload = () => UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5 } }));

@ApiTags('Attachments')
@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@ApiBearerAuth()
export class AttachmentsController {
  constructor(private readonly service: AttachmentsService) {}

  @Get('sales/:id/attachments')
  @RequirePermission('SALES', 'READ')
  @ApiOperation({ summary: 'Files of a sale, including the receipts on its payments (SAL-05)' })
  saleFiles(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.service.list('sale', id, actorOf(user));
  }

  @Post('sales/:id/attachments')
  @SkipAutoAudit()
  @RequirePermission('SALES', 'UPDATE')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Attach a PDF, JPG or PNG (up to 10 MB) to a sale (SAL-05)' })
  @Upload()
  addSaleFile(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.upload('sale', id, file, actorOf(user, audit));
  }

  @Get('payments/:id/attachments')
  @RequirePermission('PAYMENTS', 'READ')
  @ApiOperation({ summary: 'Receipts of a payment (SAL-03)' })
  paymentFiles(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.service.list('payment', id, actorOf(user));
  }

  @Post('payments/:id/attachments')
  @SkipAutoAudit()
  @RequirePermission('PAYMENTS', 'CREATE')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Attach a receipt to a payment (SAL-03)' })
  @Upload()
  addPaymentFile(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.upload('payment', id, file, actorOf(user, audit));
  }

  @Get('support-cases/:id/attachments')
  @RequirePermission('SUPPORT', 'READ')
  @ApiOperation({ summary: 'Files of a support case (SUP-01)' })
  caseFiles(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.service.list('support_case', id, actorOf(user));
  }

  @Post('support-cases/:id/attachments')
  @SkipAutoAudit()
  @RequirePermission('SUPPORT', 'CREATE')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Attach a file to a support case (SUP-01)' })
  @Upload()
  addCaseFile(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.upload('support_case', id, file, actorOf(user, audit));
  }

  // Every staff role may read customers, so this only requires a staff login; the service then applies the permission and
  // ownership rules of the record the file belongs to.
  @Get('files/:id')
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'Download a file; only for people who may see its sale, payment or case (SEC-08)' })
  async download(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any, @Res({ passthrough: true }) res: Response) {
    const f = await this.service.download(id, actorOf(user));
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(f.stream, { type: f.mimeType, disposition: contentDisposition(f.fileName), length: f.sizeBytes });
  }

  @Delete('files/:id')
  @SkipAutoAudit()
  @RequirePermission('CUSTOMERS', 'READ')
  @ApiOperation({ summary: 'Remove a file: its uploader, a manager or an administrator' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any, @AuditCtx() audit: AuditContext) {
    return this.service.remove(id, actorOf(user, audit));
  }
}

@Module({
  imports: [SupportCasesModule],
  controllers: [AttachmentsController],
  providers: [AttachmentsService, FileStorageService],
})
export class AttachmentsModule {}
