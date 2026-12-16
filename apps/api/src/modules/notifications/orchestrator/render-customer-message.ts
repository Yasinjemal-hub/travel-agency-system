import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { structuredLog } from '../../../common/logging/structured-log';
import { PrismaService } from '../../../prisma/prisma.service';
import type { CustomerMessageDraft } from '../../events/customer-messages.rules';
import type { AgencySettings } from '../../settings/settings.service';
import { AGENCY_NAME } from '../../integrations/telegram/telegram-templates';
import { renderTemplateBody } from '../../templates/template-render';

export interface RenderedMessage {
  body: string;
  parseMode: 'HTML' | 'TEXT';
  templateId: string | null;
}

/**
 * TPL-01..05: the text of a Telegram message. The active template of the type (most recently edited, if several) is
 * rendered with the SAME function as the preview, every value HTML-escaped; parse mode follows the template.
 * No template, no data or a render error -> the draft's plain-text body. The template is read now, so an edit applies
 * to every message queued after it (TPL-04).
 */
export async function renderCustomerMessage(
  db: Prisma.TransactionClient | PrismaService,
  draft: Pick<CustomerMessageDraft, 'type' | 'body' | 'customerId' | 'templateData'>,
  cfg: AgencySettings | null,
  log = new Logger('CustomerMessages'),
): Promise<RenderedMessage> {
  // The plain text is signed with the built-in name; the one in Settings wins.
  const name = cfg?.agencyName?.trim();
  const plain = name && draft.body.endsWith(`\n${AGENCY_NAME}`) ? draft.body.slice(0, -AGENCY_NAME.length) + name : draft.body;
  const fallback: RenderedMessage = { body: plain, parseMode: 'TEXT', templateId: null };
  if (!draft.templateData) return fallback;
  try {
    const tpl = await db.messageTemplate.findFirst({
      where: { type: draft.type, isActive: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, body: true, parseMode: true },
    });
    if (!tpl) return fallback;
    const customer = await db.customer.findUnique({ where: { id: draft.customerId }, select: { fullName: true } });
    const html = tpl.parseMode?.toUpperCase() !== 'TEXT';
    const body = renderTemplateBody(
      tpl.body,
      { customer_name: customer?.fullName ?? '', agency_name: cfg?.agencyName ?? '', agency_phone: cfg?.agencyPhone ?? '', ...draft.templateData },
      html,
    ).trim();
    if (!body) return fallback;
    // Cutting HTML could split a tag, so an over-long message falls back to the plain text.
    if (body.length > 4000) return { ...fallback, body: plain.slice(0, 4000) };
    return { body, parseMode: html ? 'HTML' : 'TEXT', templateId: tpl.id };
  } catch (e) {
    structuredLog(log, 'error', 'template render failed; plain text used', { type: draft.type, error: String((e as Error)?.message ?? e).slice(0, 200) });
    return fallback;
  }
}
