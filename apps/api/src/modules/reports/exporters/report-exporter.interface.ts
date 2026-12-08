/** Generation time as staff read it: DD/MM/YYYY HH:mm, East Africa Time. */
export function generatedText(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Addis_Ababa', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute} (EAT)`;
}

export interface ExportColumn {
  header: string;
  key: string;
  width?: number; // Approximate width for Excel / PDF
}

export interface ReportExportData {
  title: string;
  subtitle?: string;
  /** RPT-10 header: agency name, logo (PNG / JPEG) and the filters in force. */
  agencyName?: string;
  logo?: Buffer | null;
  filters?: string[];
  generatedAt: Date;
  generatedBy: string;
  columns: ExportColumn[];
  rows: Record<string, any>[];
  summary?: Record<string, string | number>;
}
