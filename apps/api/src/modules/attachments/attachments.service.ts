import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Attachment, CaseStatus, PaymentStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { hasPermission, PermissionAction, ResourceArea } from '../../common/constants/permissions.matrix';
import { SupportCasesService } from '../support/support-cases.service';
import { detectMime, EXTENSION, MAX_FILE_BYTES, safeFileName } from './file-type';
import { FileStorageService } from './file-storage.service';

export type OwnerType = 'sale' | 'payment' | 'support_case';

export interface FileActor {
  id: string;
  role: UserRole;
  ipAddress?: string | null;
}

export const MAX_FILES_PER_RECORD = 50;

/** Table 3.8a: a file is as visible, and as changeable, as the record it belongs to. */
const RULES: Record<OwnerType, { area: ResourceArea; add: PermissionAction; entity: string }> = {
  sale: { area: 'SALES', add: 'UPDATE', entity: 'sales' },
  payment: { area: 'PAYMENTS', add: 'CREATE', entity: 'payments' },
  support_case: { area: 'SUPPORT', add: 'CREATE', entity: 'support_cases' },
};

/** SAL-05, SAL-03 (receipts), SUP-01, SEC-08 */
@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: FileStorageService,
    private readonly cases: SupportCasesService,
  ) {}

  /** The owning record, if this person may see it; 404 otherwise, so other agents' records are not revealed. */
  private async owner(type: OwnerType, id: string, actor: FileActor): Promise<{ saleId: string | null; closed: boolean }> {
    if (!hasPermission(actor.role, RULES[type].area, 'READ')) throw new ForbiddenException('Forbidden');
    if (type === 'support_case') {
      const c = await this.cases.findOne(id, actor);
      return { saleId: null, closed: c.status === CaseStatus.CLOSED };
    }
    const sale =
      type === 'sale'
        ? await this.prisma.sale.findUnique({ where: { id }, select: { id: true, salesAgentId: true } })
        : (await this.prisma.payment.findUnique({ where: { id }, select: { sale: { select: { id: true, salesAgentId: true } } } }))?.sale;
    if (!sale || (actor.role === UserRole.SALES_AGENT && sale.salesAgentId !== actor.id)) {
      throw new NotFoundException(`${type === 'sale' ? 'Sale' : 'Payment'} with ID ${id} not found`);
    }
    return { saleId: sale.id, closed: false };
  }

  /** The payments among these files' owners that are already decided: their receipts are the proof of that decision. */
  private async decidedPayments(rows: Array<Pick<Attachment, 'ownerType' | 'ownerId'>>): Promise<Set<string>> {
    const ids = [...new Set(rows.filter((r) => r.ownerType === 'payment').map((r) => r.ownerId))];
    if (!ids.length) return new Set();
    return new Set((await this.prisma.payment.findMany({ where: { id: { in: ids }, status: { not: PaymentStatus.PENDING } }, select: { id: true } })).map((p) => p.id));
  }

  /** The uploader may remove a file, except the receipt of a payment that is no longer pending. */
  private canRemove(a: Pick<Attachment, 'createdBy' | 'ownerId'>, actor: FileActor, decided: Set<string>) {
    return actor.role === UserRole.ADMIN || actor.role === UserRole.MANAGER || (a.createdBy === actor.id && !decided.has(a.ownerId));
  }

  private async present(rows: Attachment[], actor: FileActor) {
    const ids = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => !!x))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const decided = await this.decidedPayments(rows);
    return rows.map((r) => ({
      id: r.id,
      fileName: r.fileName,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      ownerType: r.ownerType,
      ownerId: r.ownerId,
      createdAt: r.createdAt,
      uploadedBy: users.find((u) => u.id === r.createdBy) ?? null,
      canRemove: this.canRemove(r, actor, decided),
    }));
  }

  /** A sale also lists the receipts attached to its payments, for people who may see payments. */
  async list(type: OwnerType, id: string, actor: FileActor) {
    await this.owner(type, id, actor);
    const where: Prisma.AttachmentWhereInput =
      type === 'sale'
        ? { saleId: id, ownerType: { in: hasPermission(actor.role, 'PAYMENTS', 'READ') ? ['sale', 'payment'] : ['sale'] } }
        : { ownerType: type, ownerId: id };
    const rows = await this.prisma.attachment.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] });
    return { data: await this.present(rows, actor) };
  }

  async upload(type: OwnerType, id: string, file: Pick<Express.Multer.File, 'buffer' | 'originalname'> | undefined, actor: FileActor) {
    const { saleId, closed } = await this.owner(type, id, actor);
    if (!hasPermission(actor.role, RULES[type].area, RULES[type].add)) throw new ForbiddenException('Forbidden');
    if (closed) throw new ConflictException({ code: 'CASE_CLOSED', message: 'This support case is closed; reopen it before adding files' });
    if (!file?.buffer?.length) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Choose a file to upload' });
    if (file.buffer.length > MAX_FILE_BYTES) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Files can be up to 10 MB' });
    const mime = detectMime(file.buffer);
    if (!mime) throw new BadRequestException({ code: 'FILE_TYPE_NOT_ALLOWED', message: 'Only PDF, JPG and PNG files can be uploaded' });
    if ((await this.prisma.attachment.count({ where: { ownerType: type, ownerId: id } })) >= MAX_FILES_PER_RECORD) {
      throw new ConflictException({ code: 'TOO_MANY_FILES', message: `A record can hold up to ${MAX_FILES_PER_RECORD} files` });
    }

    const storagePath = await this.storage.save(file.buffer, EXTENSION[mime]);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.attachment.create({
          data: { fileName: safeFileName(file.originalname, mime), mimeType: mime, sizeBytes: file.buffer.length, storagePath, ownerType: type, ownerId: id, saleId, createdBy: actor.id },
        });
        await this.audit(tx, actor, 'ATTACHMENT_ADDED', created, null, this.facts(created));
        return created;
      });
      return (await this.present([row], actor))[0];
    } catch (e) {
      await this.storage.remove(storagePath);
      throw e;
    }
  }

  private async load(id: string, actor: FileActor) {
    const row = await this.prisma.attachment.findUnique({ where: { id } });
    if (!row || !(row.ownerType in RULES)) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
    await this.owner(row.ownerType as OwnerType, row.ownerId, actor);
    return row;
  }

  async download(id: string, actor: FileActor) {
    const row = await this.load(id, actor);
    return { fileName: row.fileName, mimeType: row.mimeType, sizeBytes: row.sizeBytes, stream: await this.storage.open(row.storagePath) };
  }

  async remove(id: string, actor: FileActor) {
    const row = await this.load(id, actor);
    const decided = await this.decidedPayments([row]);
    if (!this.canRemove(row, actor, decided)) {
      throw new ForbiddenException({
        code: 'FILE_REMOVE_FORBIDDEN',
        message: decided.size ? 'This payment is already decided: only a manager or an administrator can remove its receipt' : 'Only the person who uploaded the file, a manager or an administrator can remove it',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.attachment.deleteMany({ where: { id } });
      if (count) await this.audit(tx, actor, 'ATTACHMENT_REMOVED', row, this.facts(row), null);
    });
    await this.storage.remove(row.storagePath);
    return { id, removed: true };
  }

  private facts(a: Attachment) {
    return { attachmentId: a.id, fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes };
  }

  /** Written on the owning record, so it shows in the sale / case history. */
  private audit(tx: Prisma.TransactionClient, actor: FileActor, action: string, a: Attachment, before: unknown, after: unknown) {
    return tx.auditLog.create({
      data: {
        userId: actor.id,
        action,
        entityType: RULES[a.ownerType as OwnerType].entity,
        entityId: a.ownerId,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        ipAddress: actor.ipAddress ?? null,
      },
    });
  }
}
