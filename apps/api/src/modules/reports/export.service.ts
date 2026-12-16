import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Response } from 'express';
import { ExportFormat } from './dto/export-query.dto';
import {
  AgentReportQueryDto,
  CustomerReportQueryDto,
  InquiryReportQueryDto,
  PaymentReportQueryDto,
  RevenueReportQueryDto,
  SalesReportQueryDto,
} from './dto/report-query.dto';
import { exportCsvToStream } from './exporters/csv-exporter';
import { exportExcelToStream } from './exporters/excel-exporter';
import { exportPdfToStream } from './exporters/pdf-exporter';
import { sanitizeFilename } from './exporters/formula-sanitizer';
import { ReportExportData } from './exporters/report-exporter.interface';
import { ReportHeaderService } from './report-header.service';
import { StandardReport } from './standard-reports.service';
import { currencyListText, ReportsService } from './reports.service';

const MAX_EXPORT_RECORDS = 20_000;

/** "salesAgentId: ..." style filter list for the header; paging is not a filter. */
const filterText = (query: object) =>
  Object.entries(query)
    .filter(([k, v]) => !['format', 'page', 'pageSize', 'sort'].includes(k) && v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase())}: ${/^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10).split('-').reverse().join('/') : v}`);

@Injectable()
export class ExportService {
  constructor(
    private readonly reportsService: ReportsService,
    @Optional() private readonly headers?: ReportHeaderService,
  ) {}

  /** RPT-10: prints the same rows and totals the screen shows. */
  async exportStandard(report: StandardReport, format: 'xlsx' | 'pdf' | 'csv', actor: { id: string; role: UserRole; name?: string }, res: Response) {
    const f = format === 'xlsx' ? ExportFormat.EXCEL : format === 'pdf' ? ExportFormat.PDF : ExportFormat.CSV;
    this.prepareHeaders(res, report.key.replace(/-/g, '_'), f);
    const data: ReportExportData = { title: report.title, generatedAt: new Date(), generatedBy: actor.name || actor.role, columns: report.columns, rows: report.rows, summary: report.totals };
    return this.streamReport(data, f, res, report.filters, actor);
  }

  private prepareHeaders(res: Response, baseFilename: string, format: ExportFormat) {
    const today = new Date().toISOString().slice(0, 10);
    const filename = sanitizeFilename(`${baseFilename}_${today}`, format === ExportFormat.EXCEL ? 'xlsx' : format);

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    switch (format) {
      case ExportFormat.EXCEL:
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        break;
      case ExportFormat.PDF:
        res.setHeader('Content-Type', 'application/pdf');
        break;
      case ExportFormat.CSV:
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        break;
      default:
        throw new BadRequestException(`Unsupported export format: ${format}`);
    }
  }

  private async streamReport(data: ReportExportData, format: ExportFormat, res: Response, filters: string[], actor: { id: string }, total = data.rows.length): Promise<void> {
    if (total > data.rows.length) {
      // never a file that silently holds less than the screen's totals
      res.removeHeader('Content-Disposition');
      res.removeHeader('Content-Type');
      throw new BadRequestException({ code: 'EXPORT_TOO_LARGE', message: `This report has ${total} rows; exports hold up to ${MAX_EXPORT_RECORDS}. Choose a shorter period.` });
    }
    data.filters = filters;
    if (this.headers) {
      Object.assign(data, await this.headers.header());
      await this.headers.recordExport(actor.id, data.title, format, filters, data.rows.length);
    }
    switch (format) {
      case ExportFormat.EXCEL:
        return exportExcelToStream(data, res);
      case ExportFormat.PDF:
        return exportPdfToStream(data, res);
      case ExportFormat.CSV:
        return exportCsvToStream(data, res);
    }
  }

  // 1. Export Customers
  async exportCustomers(
    query: CustomerReportQueryDto,
    format: ExportFormat,
    actor: { id: string; role: UserRole; name?: string },
    res: Response,
  ) {
    this.prepareHeaders(res, 'customer_report', format);
    // Pass the actor: the report scopes sales totals to a sales agent's own sales (same as the on-screen report).
    const result = await this.reportsService.getCustomerReport(
      {
        ...query,
        page: 1,
        pageSize: MAX_EXPORT_RECORDS, // the whole filtered set: the DTO defaults pageSize to 25 (one screen page)
      },
      actor,
    );

    const exportData: ReportExportData = {
      title: 'Customer Acquisition and Spending Report',
      subtitle: `Total Customers: ${result.total}`,
      generatedAt: new Date(),
      generatedBy: actor.name || actor.role,
      columns: [
        { header: 'Full Name', key: 'fullName', width: 22 },
        { header: 'Phone Number', key: 'phone', width: 16 },
        { header: 'Email', key: 'email', width: 24 },
        { header: 'Nationality', key: 'nationality', width: 12 },
        { header: 'Status', key: 'statusText', width: 10 },
        { header: 'Inquiries', key: 'totalInquiries', width: 10 },
        { header: 'Sales Count', key: 'totalSales', width: 12 },
        { header: 'Total Spent', key: 'totalSpent', width: 14 },
        { header: 'Currency', key: 'currency', width: 10 },
        { header: 'All Currencies', key: 'allCurrencies', width: 28 },
        { header: 'Created Date', key: 'createdDate', width: 14 },
      ],
      rows: result.data.map((c) => ({
        fullName: c.fullName,
        phone: c.phone,
        email: c.email || 'N/A',
        nationality: c.nationality || 'N/A',
        statusText: c.isActive ? 'Active' : 'Inactive',
        totalInquiries: c.totalInquiries,
        totalSales: c.totalSales,
        totalSpent: c.totalSpent,
        currency: c.currency,
        allCurrencies: currencyListText(c.totalsByCurrency),
        createdDate: new Date(c.createdAt).toISOString().slice(0, 10),
      })),
      summary: {
        'Total Customers': result.summary?.totalCustomers || result.total,
        'Active Customers': result.summary?.activeCustomers || 0,
        'Inactive Customers': result.summary?.inactiveCustomers || 0,
      },
    };

    return this.streamReport(exportData, format, res, filterText(query), actor, result.total);
  }

  // 2. Export Inquiries
  async exportInquiries(
    query: InquiryReportQueryDto,
    format: ExportFormat,
    actor: { id: string; role: UserRole; name?: string },
    res: Response,
  ) {
    this.prepareHeaders(res, 'inquiry_report', format);
    const result = await this.reportsService.getInquiryReport(
      {
        ...query,
        page: 1,
        pageSize: MAX_EXPORT_RECORDS, // the whole filtered set: the DTO defaults pageSize to 25 (one screen page)
      },
      actor,
    );

    const exportData: ReportExportData = {
      title: 'Inquiry Pipeline and Routing Report',
      subtitle: `Total Inquiries: ${result.total}`,
      generatedAt: new Date(),
      generatedBy: actor.name || actor.role,
      columns: [
        { header: 'Reference', key: 'reference', width: 16 },
        { header: 'Customer Name', key: 'customerName', width: 20 },
        { header: 'Customer Phone', key: 'customerPhone', width: 15 },
        { header: 'Trip Type', key: 'tripType', width: 12 },
        { header: 'Route', key: 'route', width: 12 },
        { header: 'Travel Date', key: 'travelDate', width: 12 },
        { header: 'Status', key: 'status', width: 16 },
        { header: 'Assigned Agent', key: 'agentName', width: 18 },
        { header: 'Budget', key: 'budget', width: 12 },
        { header: 'Currency', key: 'budgetCurrency', width: 10 },
      ],
      rows: result.data.map((i) => ({
        reference: i.reference,
        customerName: i.customer?.fullName || 'N/A',
        customerPhone: i.customer?.phone || 'N/A',
        tripType: i.tripType,
        route: `${i.origin} -> ${i.destination}`,
        travelDate: i.travelDate ? new Date(i.travelDate).toISOString().slice(0, 10) : 'N/A',
        status: i.status,
        agentName: i.agent?.name || 'Unassigned',
        budget: i.budget || '0.00',
        budgetCurrency: i.budgetCurrency,
      })),
      summary: {
        'Total Inquiries': result.total,
        ...result.summary?.byStatus,
      },
    };

    return this.streamReport(exportData, format, res, filterText(query), actor, result.total);
  }

  // 3. Export Sales
  async exportSales(
    query: SalesReportQueryDto,
    format: ExportFormat,
    actor: { id: string; role: UserRole; name?: string },
    res: Response,
  ) {
    this.prepareHeaders(res, 'sales_report', format);
    const result = await this.reportsService.getSalesReport(
      {
        ...query,
        page: 1,
        pageSize: MAX_EXPORT_RECORDS, // the whole filtered set: the DTO defaults pageSize to 25 (one screen page)
      },
      actor,
    );

    const exportData: ReportExportData = {
      title: 'Sales Ledger and Revenue Report',
      subtitle: `Total Bookings: ${result.total}`,
      generatedAt: new Date(),
      generatedBy: actor.name || actor.role,
      columns: [
        { header: 'Reference', key: 'reference', width: 16 },
        { header: 'PNR', key: 'pnr', width: 12 },
        { header: 'Customer', key: 'customerName', width: 20 },
        { header: 'Agent', key: 'agentName', width: 18 },
        { header: 'Sale Date', key: 'saleDate', width: 12 },
        { header: 'Status', key: 'ticketStatus', width: 16 },
        { header: 'Subtotal', key: 'subtotal', width: 12 },
        { header: 'Tax Amount', key: 'taxAmount', width: 12 },
        { header: 'Amount Due', key: 'amountDue', width: 14 },
        { header: 'Currency', key: 'currency', width: 10 },
      ],
      rows: result.data.map((s) => ({
        reference: s.reference,
        pnr: s.pnr || 'N/A',
        customerName: s.customer?.fullName || 'N/A',
        agentName: s.salesAgent?.name || 'Unassigned',
        saleDate: s.saleDate ? new Date(s.saleDate).toISOString().slice(0, 10) : 'N/A',
        ticketStatus: s.ticketStatus,
        subtotal: s.subtotal,
        taxAmount: s.taxAmount,
        amountDue: s.amountDue,
        currency: s.currency,
      })),
      summary: {
        'Total Sales Count': result.total,
        ...Object.entries(result.summary?.totalAmountDue || {}).reduce(
          (acc, [cur, val]) => ({ ...acc, [`Total Due (${cur})`]: val }),
          {},
        ),
      },
    };

    return this.streamReport(exportData, format, res, filterText(query), actor, result.total);
  }

  // 4. Export Payments
  async exportPayments(
    query: PaymentReportQueryDto,
    format: ExportFormat,
    actor: { id: string; role: UserRole; name?: string },
    res: Response,
  ) {
    this.prepareHeaders(res, 'payment_report', format);
    const result = await this.reportsService.getPaymentReport(
      {
        ...query,
        page: 1,
        pageSize: MAX_EXPORT_RECORDS, // the whole filtered set: the DTO defaults pageSize to 25 (one screen page)
      },
      actor,
    );

    const exportData: ReportExportData = {
      title: 'Payment Transactions and Refund Report',
      subtitle: `Total Payments: ${result.total}`,
      generatedAt: new Date(),
      generatedBy: actor.name || actor.role,
      columns: [
        { header: 'Reference', key: 'paymentReference', width: 16 },
        { header: 'Sale Reference', key: 'saleReference', width: 16 },
        { header: 'Customer', key: 'customerName', width: 20 },
        { header: 'Method', key: 'method', width: 16 },
        { header: 'Channel', key: 'channel', width: 18 },
        { header: 'Status', key: 'status', width: 14 },
        { header: 'Is Refund', key: 'isRefundText', width: 10 },
        { header: 'Amount', key: 'amount', width: 14 },
        { header: 'Currency', key: 'currency', width: 10 },
        { header: 'Tx Reference', key: 'referenceNo', width: 16 },
        { header: 'Paid Date', key: 'paidDate', width: 12 },
      ],
      rows: result.data.map((p) => ({
        paymentReference: p.paymentReference,
        saleReference: p.sale?.reference || 'N/A',
        customerName: p.sale?.customer?.fullName || 'N/A',
        method: p.method,
        channel: p.channel || 'N/A',
        status: p.status,
        isRefundText: p.isRefund ? 'YES' : 'NO',
        amount: p.amount,
        currency: p.currency,
        referenceNo: p.referenceNo || 'N/A',
        paidDate: p.paidAt ? new Date(new Date(p.paidAt).getTime() + 3 * 3_600_000).toISOString() /* Addis Ababa day, as on screen */.slice(0, 10) : 'N/A',
      })),
      summary: {
        'Total Transactions': result.total,
        ...Object.entries(result.summary?.totalsByCurrency || {}).reduce(
          (acc, [cur, val]: any) => ({
            ...acc,
            [`Collected (${cur})`]: val.grossConfirmed,
            [`Refunded (${cur})`]: val.refunded,
            [`Net Collected (${cur})`]: val.netCollected,
          }),
          {},
        ),
      },
    };

    return this.streamReport(exportData, format, res, filterText(query), actor, result.total);
  }

  // 5. Export Revenue
  async exportRevenue(
    query: RevenueReportQueryDto,
    format: ExportFormat,
    actor: { id: string; role: UserRole; name?: string },
    res: Response,
  ) {
    this.prepareHeaders(res, 'revenue_report', format);
    const result = await this.reportsService.getRevenueReport(query, actor);

    const exportData: ReportExportData = {
      title: 'Revenue Performance Trends Report',
      subtitle: `Interval: ${result.interval} | Total Periods: ${result.totalPeriods}`,
      generatedAt: new Date(),
      generatedBy: actor.name || actor.role,
      columns: [
        { header: 'Period', key: 'period', width: 14 },
        { header: 'Currency', key: 'currency', width: 10 },
        { header: 'Bookings Count', key: 'salesCount', width: 14 },
        { header: 'Booked Revenue', key: 'bookedRevenue', width: 16 },
        { header: 'Collected Cash', key: 'collectedRevenue', width: 16 },
        { header: 'Refunds Issued', key: 'refundedRevenue', width: 16 },
        { header: 'Net Revenue', key: 'netRevenue', width: 16 },
        { header: 'Outstanding', key: 'outstandingRevenue', width: 16 },
      ],
      rows: result.data.map((r: any) => ({
        period: r.period,
        currency: r.currency,
        salesCount: r.salesCount,
        bookedRevenue: r.bookedRevenue,
        collectedRevenue: r.collectedRevenue,
        refundedRevenue: r.refundedRevenue,
        netRevenue: r.netRevenue,
        outstandingRevenue: r.outstandingRevenue,
      })),
    };

    return this.streamReport(exportData, format, res, filterText(query), actor);
  }

  // 6. Export Agents Performance
  async exportAgents(
    query: AgentReportQueryDto,
    format: ExportFormat,
    actor: { id: string; role: UserRole; name?: string },
    res: Response,
  ) {
    this.prepareHeaders(res, 'agent_performance_report', format);
    const result = await this.reportsService.getAgentPerformanceReport(
      {
        ...query,
        page: 1,
        pageSize: MAX_EXPORT_RECORDS, // the whole filtered set: the DTO defaults pageSize to 25 (one screen page)
      },
      actor,
    );

    const exportData: ReportExportData = {
      title: 'Sales Agent Performance Report',
      subtitle: `Total Agents: ${result.total}`,
      generatedAt: new Date(),
      generatedBy: actor.name || actor.role,
      columns: [
        { header: 'Agent Name', key: 'agentName', width: 22 },
        { header: 'Email', key: 'email', width: 24 },
        { header: 'Inquiries Assigned', key: 'inquiriesAssigned', width: 16 },
        { header: 'Inquiries Converted', key: 'inquiriesConverted', width: 16 },
        { header: 'Conversion Rate', key: 'conversionRate', width: 16 },
        { header: 'Sales Count', key: 'salesCount', width: 14 },
        { header: 'Total Sales Revenue', key: 'totalSalesAmount', width: 18 },
        { header: 'Currency', key: 'currency', width: 10 },
        { header: 'All Currencies', key: 'allCurrencies', width: 28 },
      ],
      rows: result.data.map((a: any) => ({
        agentName: a.agentName,
        email: a.email,
        inquiriesAssigned: a.inquiriesAssigned,
        inquiriesConverted: a.inquiriesConverted,
        conversionRate: `${a.conversionRatePercent.toFixed(2)}%`,
        salesCount: a.salesCount,
        totalSalesAmount: a.totalSalesAmount,
        currency: a.currency,
        allCurrencies: currencyListText(a.totalsByCurrency),
      })),
    };

    return this.streamReport(exportData, format, res, filterText(query), actor, result.total);
  }
}
