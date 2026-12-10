import { Injectable, NotFoundException } from '@nestjs/common';
import { PaymentStatus, Prisma, TicketStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  aggregateFinancials,
  calculateSaleFinancialBreakdown,
  CurrencyFinancialSummary,
  FinancialPaymentItem,
  FinancialSaleItem,
  FormattedCurrencyFinancialSummary,
  formatCurrencyFinancialSummary,
  SaleFinancialBreakdown,
} from './financial-summary';

export interface FinancialFilterOptions {
  startDate?: Date | string;
  endDate?: Date | string;
  salesAgentId?: string;
  customerId?: string;
  currency?: string;
  ticketStatus?: TicketStatus;
}

@Injectable()
export class FinancialCalculationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Fetches sales and related payments matching the filter and aggregates
   * portfolio financials strictly by currency with zero float calculations.
   */
  async getFinancialSummary(
    filters?: FinancialFilterOptions,
  ): Promise<Record<string, CurrencyFinancialSummary>> {
    const saleWhere: Prisma.SaleWhereInput = {};

    if (filters?.startDate || filters?.endDate) {
      saleWhere.saleDate = {};
      if (filters.startDate) {
        saleWhere.saleDate.gte = new Date(filters.startDate);
      }
      if (filters.endDate) {
        saleWhere.saleDate.lte = new Date(filters.endDate);
      }
    }

    if (filters?.salesAgentId) {
      saleWhere.salesAgentId = filters.salesAgentId;
    }

    if (filters?.customerId) {
      saleWhere.customerId = filters.customerId;
    }

    if (filters?.currency) {
      saleWhere.currency = filters.currency;
    }

    if (filters?.ticketStatus) {
      saleWhere.ticketStatus = filters.ticketStatus;
    }

    // 1. Fetch matching sales with minimal necessary columns
    const rawSales = await this.prisma.sale.findMany({
      where: saleWhere,
      select: {
        id: true,
        reference: true,
        currency: true,
        amountDue: true,
        ticketStatus: true,
        saleDate: true,
        salesAgentId: true,
        customerId: true,
      },
    });

    if (rawSales.length === 0) {
      return {};
    }

    const saleIds = rawSales.map((s) => s.id);

    // 2. Fetch payments associated with these sales
    const rawPayments = await this.prisma.payment.findMany({
      where: {
        saleId: { in: saleIds },
        status: { in: [PaymentStatus.CONFIRMED, PaymentStatus.REFUNDED, PaymentStatus.PENDING] },
      },
      select: {
        id: true,
        paymentReference: true,
        saleId: true,
        currency: true,
        amount: true,
        status: true,
        isRefund: true,
        refundOfId: true,
        paidAt: true,
        method: true,
      },
    });

    const sales: FinancialSaleItem[] = rawSales.map((s) => ({
      id: s.id,
      reference: s.reference,
      currency: s.currency,
      amountDue: s.amountDue,
      ticketStatus: s.ticketStatus,
      saleDate: s.saleDate,
      salesAgentId: s.salesAgentId,
      customerId: s.customerId,
    }));

    const payments: FinancialPaymentItem[] = rawPayments.map((p) => ({
      id: p.id,
      paymentReference: p.paymentReference,
      saleId: p.saleId,
      currency: p.currency,
      amount: p.amount,
      status: p.status,
      isRefund: p.isRefund,
      refundOfId: p.refundOfId,
      paidAt: p.paidAt,
      method: p.method,
    }));

    return aggregateFinancials(sales, payments);
  }

  /**
   * Returns formatted summaries with strings (2 decimals) ready for JSON responses.
   */
  async getFormattedFinancialSummary(
    filters?: FinancialFilterOptions,
  ): Promise<Record<string, FormattedCurrencyFinancialSummary>> {
    const raw = await this.getFinancialSummary(filters);
    const result: Record<string, FormattedCurrencyFinancialSummary> = {};
    for (const [currency, summary] of Object.entries(raw)) {
      result[currency] = formatCurrencyFinancialSummary(summary);
    }
    return result;
  }

  /**
   * Detailed ledger breakdown for a single sale.
   */
  async getSaleBreakdown(saleId: string): Promise<SaleFinancialBreakdown> {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      select: {
        id: true,
        reference: true,
        currency: true,
        amountDue: true,
        ticketStatus: true,
      },
    });

    if (!sale) {
      throw new NotFoundException(`Sale with ID ${saleId} not found`);
    }

    const payments = await this.prisma.payment.findMany({
      where: { saleId },
      select: {
        id: true,
        paymentReference: true,
        saleId: true,
        currency: true,
        amount: true,
        status: true,
        isRefund: true,
        refundOfId: true,
      },
    });

    return calculateSaleFinancialBreakdown(sale, payments);
  }
}
