import { Writable } from 'stream';
import { sanitizeCellValue } from './formula-sanitizer';
import { ReportExportData } from './report-exporter.interface';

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
      doc.fontSize(18).fillColor('#1E3A8A').text(data.title, { align: 'left' });
      doc.moveDown(0.3);

      if (data.subtitle) {
        doc.fontSize(10).fillColor('#475569').text(data.subtitle, { align: 'left' });
        doc.moveDown(0.2);
      }

      doc.fontSize(9).fillColor('#64748B').text(
        `Generated: ${data.generatedAt.toISOString().slice(0, 19).replace('T', ' ')} UTC  |  Author: ${data.generatedBy}`,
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

      const drawTableHeader = () => {
        doc.rect(40, currentY, pageWidth, 20).fill('#1E3A8A');
        let currentX = 40;
        doc.fontSize(9).fillColor('#FFFFFF');

        data.columns.forEach((col, idx) => {
          doc.text(col.header, currentX + 4, currentY + 5, {
            width: scaledWidths[idx] - 8,
            align: 'left',
            ellipsis: true,
          });
          currentX += scaledWidths[idx];
        });

        currentY += 24;
      };

      drawTableHeader();

      // Data Rows
      doc.fontSize(8).fillColor('#1E293B');

      for (let r = 0; r < data.rows.length; r++) {
        // Check page overflow
        const pageHeight = isLandscape ? 595.28 : 841.89;
        if (currentY + 22 > pageHeight - 50) {
          doc.addPage();
          currentY = 40;
          drawTableHeader();
        }

        const row = data.rows[r];
        // Alternate zebra shading
        if (r % 2 === 1) {
          doc.rect(40, currentY - 2, pageWidth, 16).fill('#F8FAFC');
        }

        let currentX = 40;
        doc.fillColor('#1E293B');

        data.columns.forEach((col, idx) => {
          const rawVal = row[col.key];
          const textVal = rawVal !== undefined && rawVal !== null ? sanitizeCellValue(rawVal) : '';
          doc.text(textVal, currentX + 4, currentY + 2, {
            width: scaledWidths[idx] - 8,
            align: 'left',
            ellipsis: true,
          });
          currentX += scaledWidths[idx];
        });

        // Thin row divider
        doc.strokeColor('#E2E8F0').lineWidth(0.5).moveTo(40, currentY + 14).lineTo(40 + pageWidth, currentY + 14).stroke();
        currentY += 18;
      }

      // Summary Totals
      if (data.summary && Object.keys(data.summary).length > 0) {
        currentY += 10;
        const pageHeight = isLandscape ? 595.28 : 841.89;
        if (currentY + 60 > pageHeight - 50) {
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

      // Footer page numbering across all pages
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const pageHeight = isLandscape ? 595.28 : 841.89;
        doc.fontSize(8).fillColor('#94A3B8').text(
          `Page ${i + 1} of ${range.count}`,
          40,
          pageHeight - 30,
          { align: 'center', width: pageWidth },
        );
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
