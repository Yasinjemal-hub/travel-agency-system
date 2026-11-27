import { useState } from 'react';
import { Download, FileSpreadsheet, FileText, Loader2, TableProperties } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { downloadReportExport, type ExportFormat } from './downloadExport';

export interface ExportDropdownProps {
  reportType: 'customers' | 'inquiries' | 'sales' | 'payments' | 'revenue' | 'agents';
  query?: Record<string, string | number | boolean | undefined | null>;
  disabled?: boolean;
}

export function ExportDropdown({ reportType, query, disabled }: ExportDropdownProps) {
  const [exportingFormat, setExportingFormat] = useState<ExportFormat | null>(null);

  const handleExport = async (format: ExportFormat) => {
    try {
      setExportingFormat(format);
      await downloadReportExport(reportType, format, query);
    } catch {
      // Toast already shown
    } finally {
      setExportingFormat(null);
    }
  };

  const isBusy = exportingFormat !== null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={disabled || isBusy}
          className="gap-2 text-xs font-semibold"
          aria-label="Export options"
        >
          {isBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
          <span>{isBusy ? `Exporting…` : 'Export'}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Download report as</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => handleExport('excel')}
          disabled={isBusy}
          className="flex cursor-pointer items-center gap-2 text-xs font-medium"
        >
          <FileSpreadsheet className="size-4 text-emerald-600" />
          <span>Excel (.xlsx)</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => handleExport('pdf')}
          disabled={isBusy}
          className="flex cursor-pointer items-center gap-2 text-xs font-medium"
        >
          <FileText className="size-4 text-red-600" />
          <span>PDF Document (.pdf)</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => handleExport('csv')}
          disabled={isBusy}
          className="flex cursor-pointer items-center gap-2 text-xs font-medium"
        >
          <TableProperties className="size-4 text-sky-600" />
          <span>CSV Spreadsheet (.csv)</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
