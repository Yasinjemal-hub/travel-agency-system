import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import {
  CreateTemplateDto,
  UpdateTemplateDto,
  PreviewTemplateDto,
} from './dto/template.dto';
import { NotificationType } from '@prisma/client';
import { ALLOWED_PLACEHOLDERS, PLACEHOLDERS_BY_TYPE, placeholdersFor, renderTemplateBody, SAMPLE_TEMPLATE_DATA, telegramHtmlProblems, unknownPlaceholders } from './template-render';

export { ALLOWED_PLACEHOLDERS, escapeTelegramHtml } from './template-render';

@Injectable()
export class TemplatesService {
  constructor(
    private prisma: PrismaService,
    @Optional() private auditService?: AuditService,
    @Optional() private settings?: SettingsService,
  ) {}

  /**
   * TPL-02: only allowed placeholders; TPL-05: for HTML templates, only markup Telegram accepts, properly closed.
   * A bad template is refused when it is saved, never discovered when a customer message fails.
   */
  private validateBody(type: NotificationType, body: string, parseMode: string): void {
    const allowed = placeholdersFor(type);
    const invalid = unknownPlaceholders(body, allowed);
    if (invalid.length > 0) {
      throw new BadRequestException(
        `${invalid.join(', ')} cannot be used in this message type. Allowed: ${allowed.join(', ')}`,
      );
    }
    if (parseMode.toUpperCase() === 'HTML') {
      const problems = telegramHtmlProblems(body);
      if (problems.length) throw new BadRequestException(`The template markup would be rejected by Telegram: ${problems.join('; ')}`);
    }
  }

  /**
   * TPL-03: Render function used by BOTH preview and actual sending
   */
  renderTemplate(body: string, data: Record<string, string>): string {
    return renderTemplateBody(body, data);
  }

  async findAll() {
    return this.prisma.messageTemplate.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const template = await this.prisma.messageTemplate.findUnique({ where: { id } });
    if (!template) throw new NotFoundException('Template not found');
    return template;
  }

  async create(dto: CreateTemplateDto, userId: string) {
    this.validateBody(dto.type, dto.body, dto.parseMode || 'HTML');

    const created = await this.prisma.messageTemplate.create({
      data: {
        type: dto.type,
        name: dto.name,
        body: dto.body,
        isActive: dto.isActive !== undefined ? dto.isActive : true,
        parseMode: dto.parseMode || 'HTML',
        createdBy: userId,
      },
    });

    if (this.auditService) {
      await this.auditService.log({
        userId,
        action: 'TEMPLATE_CREATED',
        entityType: 'template',
        entityId: created.id,
        before: null,
        after: {
          type: created.type,
          name: created.name,
          isActive: created.isActive,
          parseMode: created.parseMode,
        },
      });
    }

    return created;
  }

  async update(id: string, dto: UpdateTemplateDto, userId?: string) {
    const template = await this.findOne(id);

    if (dto.body !== undefined || dto.parseMode !== undefined) {
      this.validateBody(template.type, dto.body ?? template.body, dto.parseMode ?? template.parseMode);
    }

    // TPL-01: Ensure at least one active template per type remains
    if (dto.isActive === false && template.isActive) {
      const otherActive = await this.prisma.messageTemplate.count({
        where: { type: template.type, isActive: true, NOT: { id } },
      });
      if (otherActive === 0) {
        throw new BadRequestException(
          'This is the only active template for this message type. Switch another one on first.',
        );
      }
    }

    const updated = await this.prisma.messageTemplate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.body !== undefined && { body: dto.body }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        ...(dto.parseMode !== undefined && { parseMode: dto.parseMode }),
      },
    });

    if (this.auditService) {
      await this.auditService.log({
        userId: userId ?? null,
        action: 'TEMPLATE_UPDATED',
        entityType: 'template',
        entityId: id,
        before: { name: template.name, body: template.body, isActive: template.isActive, parseMode: template.parseMode },
        after: { name: updated.name, body: updated.body, isActive: updated.isActive, parseMode: updated.parseMode },
      });
    }

    return updated;
  }

  async remove(id: string, userId?: string) {
    const template = await this.findOne(id);

    const otherActive = await this.prisma.messageTemplate.count({
      where: { type: template.type, isActive: true, NOT: { id } },
    });
    if (template.isActive && otherActive === 0) {
      throw new BadRequestException(
        'This is the only active template for this message type. Switch another one on first.',
      );
    }

    const deleted = await this.prisma.messageTemplate.delete({ where: { id } });

    if (this.auditService) {
      await this.auditService.log({
        userId: userId ?? null,
        action: 'TEMPLATE_DELETED',
        entityType: 'template',
        entityId: id,
        before: { name: template.name, type: template.type, isActive: template.isActive },
        after: null,
      });
    }

    return deleted;
  }

  /**
   * TPL-03: Preview template before saving or sending
   */
  async preview(id: string, dto: PreviewTemplateDto) {
    return this.renderPreview(await this.findOne(id), dto);
  }

  async previewDraft(dto: PreviewTemplateDto) {
    if (!dto.type || !dto.customBody?.trim()) throw new BadRequestException('Choose the message type and write the text first');
    return this.renderPreview({ id: null, type: dto.type, body: dto.customBody, parseMode: 'HTML' }, dto);
  }

  private async renderPreview(template: { id: string | null; type: NotificationType; body: string; parseMode: string }, dto: PreviewTemplateDto) {
    const bodyToRender = dto.customBody ?? template.body;
    const parseMode = dto.parseMode ?? template.parseMode;
    this.validateBody(template.type, bodyToRender, parseMode); // the preview never shows what saving would refuse

    // the agency's own name and phone, exactly as customers will see them
    const cfg = await this.settings?.get();
    const agency = cfg ? { agency_name: cfg.agencyName, agency_phone: cfg.agencyPhone } : {};
    const data = { ...SAMPLE_TEMPLATE_DATA, ...agency, ...(dto.sampleData || {}) };
    const rendered = renderTemplateBody(bodyToRender, data, parseMode.toUpperCase() !== 'TEXT');

    return {
      templateId: template.id,
      parseMode,
      rendered,
    };
  }

  getPlaceholdersByType() {
    return PLACEHOLDERS_BY_TYPE;
  }

  getAllowedPlaceholders() {
    return ALLOWED_PLACEHOLDERS;
  }
}

