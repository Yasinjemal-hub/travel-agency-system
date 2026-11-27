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

export const ALLOWED_PLACEHOLDERS = [
  '{customer_name}',
  '{route}',
  '{departure_date}',
  '{departure_time}',
  '{airline}',
  '{flight_no}',
  '{pnr}',
  '{options}',
  '{agency_phone}',
];

/**
 * Escapes characters for Telegram HTML mode (SEC-06, TPL-05)
 */
export function escapeTelegramHtml(text: string): string {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

@Injectable()
export class TemplatesService {
  constructor(
    private prisma: PrismaService,
    @Optional() private auditService?: AuditService,
  ) {}

  /**
   * TPL-02: Validates that body only contains allowed placeholders
   */
  private validatePlaceholders(body: string): void {
    const foundPlaceholders = body.match(/\{[a-zA-Z0-9_]+\}/g) || [];
    const invalid = foundPlaceholders.filter((ph) => !ALLOWED_PLACEHOLDERS.includes(ph));

    if (invalid.length > 0) {
      throw new BadRequestException(
        `Unknown placeholders rejected: ${invalid.join(', ')}. Allowed: ${ALLOWED_PLACEHOLDERS.join(', ')} (TPL-02)`,
      );
    }
  }

  /**
   * TPL-03: Render function used by BOTH preview and actual sending
   */
  renderTemplate(body: string, data: Record<string, string>): string {
    let rendered = body;
    for (const [key, value] of Object.entries(data)) {
      const placeholder = `{${key}}`;
      const escapedValue = escapeTelegramHtml(value);
      rendered = rendered.split(placeholder).join(escapedValue);
    }
    return rendered;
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
    this.validatePlaceholders(dto.body);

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

  async update(id: string, dto: UpdateTemplateDto) {
    const template = await this.findOne(id);

    if (dto.body) {
      this.validatePlaceholders(dto.body);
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
      },
    });

    if (this.auditService) {
      await this.auditService.log({
        action: 'TEMPLATE_UPDATED',
        entityType: 'template',
        entityId: id,
        before: { name: template.name, body: template.body, isActive: template.isActive },
        after: { name: updated.name, body: updated.body, isActive: updated.isActive },
      });
    }

    return updated;
  }

  async remove(id: string) {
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

    const sampleDefaults: Record<string, string> = {
      customer_name: 'Abebe Bikila',
      route: 'ADD -> DXB',
      departure_date: '01/12/2026',
      departure_time: '08:00',
      airline: 'Ethiopian Airlines',
      flight_no: 'ET 600',
      pnr: 'AB12CD',
      options: '1. ET 600: 25,000 ETB (Direct)\n2. EK 724: 28,500 ETB (1 stop)',
      agency_phone: '+251 11 661 0000',
    };

    const data = { ...sampleDefaults, ...(dto.sampleData || {}) };
    const rendered = this.renderTemplate(bodyToRender, data);

    return {
      templateId: template.id,
      parseMode: template.parseMode,
      rendered,
    };
  }

  getAllowedPlaceholders() {
    return ALLOWED_PLACEHOLDERS;
  }
}

