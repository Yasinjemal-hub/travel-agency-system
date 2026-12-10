import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { detectMime } from '../attachments/file-type';

const MAX_LOGO_BYTES = 1024 * 1024;
const LOGO_CACHE_MS = 10 * 60_000;

/** RPT-10: what every exported report carries besides its rows (agency name and logo), and the audit entry of the export. */
@Injectable()
export class ReportHeaderService {
  private cache: { url: string; at: number; logo: Buffer | null } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async header(): Promise<{ agencyName: string; logo: Buffer | null }> {
    const s = await this.settings.get();
    return { agencyName: s.agencyName, logo: await this.logo(s.agencyLogoUrl) };
  }

  /** The address is set by an administrator (https only). A slow, missing or non-image logo never blocks a report. */
  private async logo(url: string): Promise<Buffer | null> {
    if (!url.startsWith('https://')) return null;
    if (this.cache?.url === url && Date.now() - this.cache.at < LOGO_CACHE_MS) return this.cache.logo;
    let logo: Buffer | null = null;
    try {
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) });
      if (res.ok && Number(res.headers.get('content-length') ?? 0) <= MAX_LOGO_BYTES) {
        const buf = Buffer.from(await res.arrayBuffer());
        const mime = detectMime(buf);
        if (buf.length <= MAX_LOGO_BYTES && (mime === 'image/png' || mime === 'image/jpeg')) logo = buf;
      }
    } catch {
      logo = null;
    }
    this.cache = { url, at: Date.now(), logo };
    return logo;
  }

  /** SEC-09: exports take customer data out of the system, so each one is recorded. */
  async recordExport(userId: string, report: string, format: string, filters: string[], rows: number) {
    await this.prisma.auditLog.create({ data: { userId, action: 'REPORT_EXPORTED', entityType: 'reports', after: JSON.stringify({ report, format, filters, rows }) } });
  }
}
