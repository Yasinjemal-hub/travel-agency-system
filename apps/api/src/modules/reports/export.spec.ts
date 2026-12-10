import { PassThrough } from 'stream';
import { UserRole } from '@prisma/client';
import { ExportFormat } from './dto/export-query.dto';
import { ExportService } from './export.service';
import { exportCsvToStream } from './exporters/csv-exporter';
import { exportExcelToStream } from './exporters/excel-exporter';
import { exportPdfToStream } from './exporters/pdf-exporter';
import { sanitizeCellValue, sanitizeFilename, toCsvRow } from './exporters/formula-sanitizer';
import { ReportExportData } from './exporters/report-exporter.interface';

describe('Report Export Functionality', () => {
  describe('Formula & Filename Sanitizer', () => {
    it('neutralizes spreadsheet formula injection prefixes', () => {
      expect(sanitizeCellValue('=1+2')).toBe(`'=1+2`);
      expect(sanitizeCellValue('+1234')).toBe(`'+1234`);
      expect(sanitizeCellValue('-5678')).toBe(`'-5678`);
      expect(sanitizeCellValue('@danger')).toBe(`'@danger`);
      expect(sanitizeCellValue('\tcmd')).toBe(`'\tcmd`);
      expect(sanitizeCellValue('\rpayload')).toBe(`'\rpayload`);
      expect(sanitizeCellValue('Safe Text')).toBe('Safe Text');
      expect(sanitizeCellValue(null)).toBe('');
      expect(sanitizeCellValue(undefined)).toBe('');
    });

    it('sanitizes filenames preventing path traversal and unsafe characters', () => {
      expect(sanitizeFilename('../../etc/passwd', 'csv')).toBe('etc_passwd.csv');
      expect(sanitizeFilename('Customer Report 2026!@#', 'xlsx')).toBe('Customer_Report_2026.xlsx');
      expect(sanitizeFilename('sales-report_nov', '.pdf')).toBe('sales-report_nov.pdf');
      expect(sanitizeFilename('', 'csv')).toBe('report.csv');
    });

    it('formats CSV rows with RFC 4180 escaping and formula neutralization', () => {
      const row = toCsvRow(['John Doe', '=SUM(A1:A10)', 'Addis Ababa, Ethiopia', 'Quotes "Included"']);
      expect(row).toBe('John Doe,"\'=SUM(A1:A10)","Addis Ababa, Ethiopia","Quotes ""Included"""');
    });
  });

  describe('CSV Exporter', () => {
    it('streams CSV with UTF-8 BOM, title, columns, and summary block', async () => {
      const data: ReportExportData = {
        title: 'Customer Report',
        subtitle: 'Filtered by: Active',
        generatedAt: new Date('2026-11-20T10:00:00Z'),
        generatedBy: 'Admin',
        columns: [
          { header: 'Name', key: 'name' },
          { header: 'Phone', key: 'phone' },
          { header: 'Total Spent', key: 'spent' },
        ],
        rows: [
          { name: 'Abebe Bikila', phone: '+251911223344', spent: '50000.00' },
          { name: '=InjectedFormula', phone: '+251922334455', spent: '30000.00' },
        ],
        summary: {
          'Total Customers': 2,
          'Total Spent': '80000.00',
        },
      };

      const stream = new PassThrough();
      const chunks: Buffer[] = [];
      stream.on('data', (c) => chunks.push(c));

      await exportCsvToStream(data, stream);
      const output = Buffer.concat(chunks).toString('utf8');

      expect(output.charCodeAt(0)).toBe(0xfeff); // UTF-8 BOM
      expect(output).toContain('Customer Report');
      expect(output).toContain('Abebe Bikila');
      expect(output).toContain(`"'=InjectedFormula"`); // sanitized
      expect(output).toContain('--- Summary Totals ---');
      expect(output).toContain('Total Spent,80000.00');
    });
  });

  describe('Excel Exporter', () => {
    it('generates a valid excel stream without error', async () => {
      const data: ReportExportData = {
        title: 'Sales Report',
        generatedAt: new Date('2026-11-20T10:00:00Z'),
        generatedBy: 'Admin',
        columns: [
          { header: 'Reference', key: 'ref', width: 20 },
          { header: 'Amount Due', key: 'amount', width: 15 },
          { header: 'Currency', key: 'currency', width: 10 },
        ],
        rows: [
          { ref: 'SAL-01', amount: '12500.50', currency: 'ETB' },
          { ref: 'SAL-02', amount: 25000, currency: 'ETB' },
        ],
        summary: {
          'Total Bookings': 2,
        },
      };

      const stream = new PassThrough();
      const chunks: Buffer[] = [];
      stream.on('data', (c) => chunks.push(c));

      await exportExcelToStream(data, stream);
      const buffer = Buffer.concat(chunks);

      expect(buffer.length).toBeGreaterThan(100);
      // PK signature for ZIP / XLSX
      expect(buffer[0]).toBe(0x50);
      expect(buffer[1]).toBe(0x4b);
    });
  });

  describe('PDF Exporter', () => {
    it('generates a valid PDF document stream without error', async () => {
      const data: ReportExportData = {
        title: 'Revenue Report',
        generatedAt: new Date('2026-11-20T10:00:00Z'),
        generatedBy: 'Admin',
        columns: [
          { header: 'Period', key: 'period' },
          { header: 'Currency', key: 'currency' },
          { header: 'Booked', key: 'booked' },
          { header: 'Net Revenue', key: 'net' },
        ],
        rows: [
          { period: '2026-10', currency: 'ETB', booked: '500000.00', net: '450000.00' },
          { period: '2026-11', currency: 'ETB', booked: '700000.00', net: '650000.00' },
        ],
        summary: {
          'Total Net Revenue': '1100000.00 ETB',
        },
      };

      const stream = new PassThrough();
      const chunks: Buffer[] = [];
      stream.on('data', (c) => chunks.push(c));

      await exportPdfToStream(data, stream);
      const buffer = Buffer.concat(chunks);

      expect(buffer.length).toBeGreaterThan(100);
      // %PDF header check
      expect(buffer.toString('utf8', 0, 4)).toBe('%PDF');
    });
  });

  describe('ExportService', () => {
    let exportService: ExportService;
    let mockReportsService: any;
    let mockResponse: any;

    beforeEach(() => {
      mockReportsService = {
        getCustomerReport: jest.fn().mockResolvedValue({
          data: [
            {
              id: 'c1',
              fullName: 'Abebe Bikila',
              phone: '+251911223344',
              email: 'abebe@example.com',
              nationality: 'ETH',
              isActive: true,
              totalInquiries: 2,
              totalSales: 1,
              totalSpent: '50000.00',
              currency: 'ETB',
              createdAt: new Date('2026-01-01'),
            },
          ],
          total: 1,
          summary: {
            totalCustomers: 1,
            activeCustomers: 1,
            inactiveCustomers: 0,
          },
        }),
      };

      exportService = new ExportService(mockReportsService);

      mockResponse = new PassThrough();
      mockResponse.setHeader = jest.fn();
    });

    it('sets proper response headers for Excel export', async () => {
      await exportService.exportCustomers(
        {},
        ExportFormat.EXCEL,
        { id: 'admin-1', role: UserRole.ADMIN, name: 'Admin User' },
        mockResponse,
      );

      expect(mockResponse.setHeader).toHaveBeenCalledWith(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      expect(mockResponse.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        expect.stringMatching(/attachment; filename="customer_report_\d{4}-\d{2}-\d{2}\.xlsx"/),
      );
    });

    it('sets proper response headers for PDF export', async () => {
      await exportService.exportCustomers(
        {},
        ExportFormat.PDF,
        { id: 'admin-1', role: UserRole.ADMIN, name: 'Admin User' },
        mockResponse,
      );

      expect(mockResponse.setHeader).toHaveBeenCalledWith('Content-Type', 'application/pdf');
      expect(mockResponse.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        expect.stringMatching(/attachment; filename="customer_report_\d{4}-\d{2}-\d{2}\.pdf"/),
      );
    });

    it('sets proper response headers for CSV export', async () => {
      await exportService.exportCustomers(
        {},
        ExportFormat.CSV,
        { id: 'admin-1', role: UserRole.ADMIN, name: 'Admin User' },
        mockResponse,
      );

      expect(mockResponse.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
      expect(mockResponse.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        expect.stringMatching(/attachment; filename="customer_report_\d{4}-\d{2}-\d{2}\.csv"/),
      );
    });
  });
});
