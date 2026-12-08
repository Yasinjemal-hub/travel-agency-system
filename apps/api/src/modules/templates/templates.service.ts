import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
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
        `Unknown placeholders rejected: ${invalid.join(', ')}. Allowed for this message type: ${allowed.join(', ')} (TPL-02)`,
      );
    }
    if (parseMode.toUpperCase() === 'HTML') {
      const problems = telegramHtmlProblems(body);
      if (problems.length) throw new BadRequestException(`The template markup would be rejected by Telegram: ${problems.join('; ')} (TPL-05)`);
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
          `Cannot deactivate: At least one active template of type ${template.type} is required (TPL-01)`,
        );
      }
    }

    const updated = await this.prisma.messageTemplate.update({
      where: { id },
      data: {
        ...(dto.name && { name: dto.name }),
        ...(dto.body && { body: dto.body }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        ...(dto.parseMode && { parseMode: dto.parseMode }),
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
    if (otherActive === 0) {
      throw new BadRequestException(
        `Cannot delete: At least one active template of type ${template.type} is required (TPL-01)`,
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
    const template = await this.findOne(id);
    const bodyToRender = dto.customBody || template.body;

    const data = { ...SAMPLE_TEMPLATE_DATA, ...(dto.sampleData || {}) };
    const rendered = renderTemplateBody(bodyToRender, data, template.parseMode?.toUpperCase() !== 'TEXT');

    return {
      templateId: template.id,
      parseMode: template.parseMode,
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

