export interface ExportColumn {
  header: string;
  key: string;
  width?: number; // Approximate width for Excel / PDF
}

export interface ReportExportData {
  title: string;
  subtitle?: string;
  generatedAt: Date;
  generatedBy: string;
  columns: ExportColumn[];
  rows: Record<string, any>[];
  summary?: Record<string, string | number>;
}
