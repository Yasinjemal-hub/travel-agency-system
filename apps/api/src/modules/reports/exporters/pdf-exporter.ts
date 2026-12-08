import { Writable } from 'stream';
import { sanitizeCellValue } from './formula-sanitizer';
import { generatedText, ReportExportData } from './report-exporter.interface';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const PDFDocument = require('pdfkit');

export function exportPdfToStream(data: ReportExportData, stream: Writable): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const isLandscape = data.columns.length > 5;
      const doc = new PDFDocument({
        size: 'A4',
        layout: isLandscape ? 'landscape' : 'portrait',
        margin: 40,
        bufferPages: true,
      });

      doc.pipe(stream);
      stream.on('error', reject);
      doc.on('error', reject);
      stream.on('finish', resolve);

      // Title & Header
      if (data.logo) {
        try {
          doc.image(data.logo, (isLandscape ? 841.89 : 595.28) - 40 - 90, 30, { fit: [90, 42], align: 'right' });
        } catch {
          // an unreadable logo never blocks the report
        }
      }
      if (data.agencyName) doc.fontSize(11).fillColor('#0F172A').text(data.agencyName, { align: 'left' }).moveDown(0.3);
      doc.fontSize(18).fillColor('#1E3A8A').text(data.title, { align: 'left' });
      doc.moveDown(0.3);

      if (data.subtitle) {
        doc.fontSize(10).fillColor('#475569').text(data.subtitle, { align: 'left' });
        doc.moveDown(0.2);
      }

      if (data.filters?.length) doc.fontSize(9).fillColor('#475569').text(data.filters.join('  |  '), { align: 'left' }).moveDown(0.2);

      doc.fontSize(9).fillColor('#64748B').text(
        `Generated: ${generatedText(data.generatedAt)}  |  Author: ${data.generatedBy}`,
        { align: 'left' },
      );
      doc.moveDown(1);

      // Table Setup
      const pageWidth = isLandscape ? 841.89 - 80 : 595.28 - 80;
      const colCount = data.columns.length;
      const defaultColWidth = Math.floor(pageWidth / colCount);

      const colWidths = data.columns.map((c) => {
        if (c.width) {
          const ratio = c.width / 20;
          return Math.floor(defaultColWidth * ratio);
        }
        return defaultColWidth;
      });

      // Normalize widths to exact page width
      const totalAllocated = colWidths.reduce((a, b) => a + b, 0);
      const scale = pageWidth / totalAllocated;
      const scaledWidths = colWidths.map((w) => Math.floor(w * scale));

      let currentY = doc.y;
      const pageHeight = isLandscape ? 595.28 : 841.89;
      const bottomLimit = pageHeight - 50; // keeps clear of the footer line
      const PAD_X = 4;
      const PAD_Y = 4;

      // Rows grow to fit their tallest wrapped cell (pdfkit's `ellipsis` only truncates with a fixed height,
      // so a fixed row height let long values such as BANK_TRANSFER spill into the next row).
      // Enum values (BANK_TRANSFER, TRAVEL_COMPLETED) read and wrap better with spaces; PDF only, CSV/Excel keep raw values.
      const cellText = (v: unknown) => {
        if (v === undefined || v === null) return '';
        const t = String(sanitizeCellValue(v));
        return /^[A-Z]+(_[A-Z]+)+$/.test(t) ? t.replace(/_/g, ' ') : t;
      };
      const rowHeight = (cells: string[], fontSize: number) => {
        doc.fontSize(fontSize);
        const tallest = Math.max(...cells.map((t, idx) => doc.heightOfString(t || ' ', { width: scaledWidths[idx] - PAD_X * 2 })));
        return Math.ceil(tallest) + PAD_Y * 2;
      };
      const drawCells = (cells: string[], y: number, fontSize: number, color: string) => {
        let x = 40;
        doc.fontSize(fontSize).fillColor(color);
        cells.forEach((t, idx) => {
          doc.text(t, x + PAD_X, y + PAD_Y, { width: scaledWidths[idx] - PAD_X * 2, align: 'left', lineBreak: true });
          x += scaledWidths[idx];
        });
      };

      const headers = data.columns.map((c) => c.header);
      const drawTableHeader = () => {
        const h = rowHeight(headers, 9);
        doc.rect(40, currentY, pageWidth, h).fill('#1E3A8A');
        drawCells(headers, currentY, 9, '#FFFFFF');
        currentY += h + 2;
      };

      drawTableHeader();

      // Data Rows
      for (let r = 0; r < data.rows.length; r++) {
        const cells = data.columns.map((col) => cellText(data.rows[r][col.key]));
        const h = rowHeight(cells, 8);

        if (currentY + h > bottomLimit) {
          doc.addPage();
          currentY = 40;
          drawTableHeader();
        }

        // Alternate zebra shading
        if (r % 2 === 1) doc.rect(40, currentY, pageWidth, h).fill('#F8FAFC');
        drawCells(cells, currentY, 8, '#1E293B');

        // Thin row divider
        doc.strokeColor('#E2E8F0').lineWidth(0.5).moveTo(40, currentY + h).lineTo(40 + pageWidth, currentY + h).stroke();
        currentY += h;
      }

      // Summary Totals
      if (data.summary && Object.keys(data.summary).length > 0) {
        currentY += 10;
        const summaryHeight = 16 + Object.keys(data.summary).length * 14;
        if (currentY + summaryHeight > bottomLimit) {
          doc.addPage();
          currentY = 40;
        }

        doc.fontSize(10).fillColor('#1E3A8A').text('Summary Totals', 40, currentY);
        currentY += 16;
        doc.fontSize(9).fillColor('#334155');

        for (const [key, val] of Object.entries(data.summary)) {
          doc.text(`${key}: ${val}`, 40, currentY);
          currentY += 14;
        }
      }

      // Footer page numbering across all pages. The footer sits inside the bottom margin, where pdfkit would
      // otherwise start a new (blank) page, so the margin is lifted while it is written.
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const bottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc.fontSize(8).fillColor('#94A3B8').text(`Page ${i + 1} of ${range.count}`, 40, pageHeight - 30, {
          align: 'center',
          width: pageWidth,
          lineBreak: false,
        });
        doc.page.margins.bottom = bottomMargin;
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
