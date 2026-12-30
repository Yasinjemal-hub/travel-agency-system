import { apiFetch } from '@/lib/api';
import { PAYMENT_METHODS, type PaymentMethod } from '@/lib/workflow';

export interface AnalyticsQuery {
  [key: string]: string | number | boolean | undefined | null;
  startDate?: string;
  endDate?: string;
  salesAgentId?: string;
  currency?: string;
}

export interface GeneralMetrics {
  totalCustomers: number;
  totalInquiries: number;
  totalSales: number;
  activeSales: number;
  conversionRatePercent: number;
}

export interface CurrencyFinancialMetrics {
  currency: string;
  totalSalesCount: number;
  totalSalesAmount: string;
  validSalesCount: number;
  validSalesAmount: string;
  grossCollectedAmount: string;
  totalRefundedAmount: string;
  netCollectedAmount: string;
  totalOutstandingAmount: string;
  partiallyPaidCount: number;
  partiallyPaidAmountDue: string;
  partiallyPaidNetPaid: string;
  partiallyPaidOutstanding: string;
  fullyPaidCount: number;
  fullyPaidAmountDue: string;
  fullyPaidNetPaid: string;
  unpaidCount: number;
  unpaidAmountDue: string;
  cancelledCount: number;
  cancelledAmountDue: string;
  cancelledNetPaid: string;
  totalConfirmedPaymentsCount: number;
  totalRefundRowsCount: number;
  fullyRefundedPaymentsCount: number;
  pendingPaymentsCount: number;
  pendingPaymentsAmount: string;
}

export interface MonthlySalesMetric {
  month: string;
  currency: string;
  salesCount: number;
  totalAmountDue: string;
}

export interface InquiryConversionMetrics {
  totalInquiries: number;
  convertedInquiries: number;
  conversionRatePercent: number;
  byStatus: Record<string, number>;
}

export interface AgentPerformanceMetric {
  agentId: string;
  agentName: string;
  inquiriesAssigned: number;
  inquiriesConverted: number;
  conversionRatePercent: number;
  salesCount: number;
  totalSalesAmount: string;
  currency: string;
}

export interface PendingSupportMetrics {
  totalPendingCases: number;
  byStatus: Record<string, number>;
  byPriority: Record<string, number>;
}

export interface DashboardAnalyticsResponse {
  period: {
    startDate: string | null;
    endDate: string | null;
  };
  general: GeneralMetrics;
  financials: Record<string, CurrencyFinancialMetrics>;
  monthlySales: MonthlySalesMetric[];
  inquiryConversions: InquiryConversionMetrics;
  agentPerformance: AgentPerformanceMetric[];
  pendingSupport: PendingSupportMetrics;
}

export async function fetchDashboardAnalytics(query: AnalyticsQuery = {}): Promise<DashboardAnalyticsResponse> {
  return apiFetch<DashboardAnalyticsResponse>('/analytics/dashboard', { query });
}

export interface PaymentMethodTotal {
  method: PaymentMethod;
  gross: string;
  net: string;
}

/**
 * Confirmed money per payment method, from the totals of the payment report (one small request per method). With dates,
 * these are the payments received in the period, while the dashboard counts the payments of sales made in it.
 */
export async function fetchPaymentMethodTotals(query: { startDate?: string; endDate?: string; currency: string }, signal?: AbortSignal): Promise<PaymentMethodTotal[]> {
  const rows = await Promise.all(
    PAYMENT_METHODS.map(async (method) => {
      const r = await apiFetch<{ summary: { totalsByCurrency: Record<string, { grossConfirmed: string; netCollected: string }> } }>('/reports/payments', {
        query: { ...query, paymentMethod: method, page: 1, pageSize: 1 },
        signal,
      });
      const t = r.summary.totalsByCurrency[query.currency];
      return { method, gross: t?.grossConfirmed ?? '0.00', net: t?.netCollected ?? '0.00' };
    }),
  );
  return rows.filter((r) => Number(r.gross) > 0).sort((a, b) => Number(b.gross) - Number(a.gross));
}

export async function fetchFinancialAnalytics(query: AnalyticsQuery = {}): Promise<Record<string, CurrencyFinancialMetrics>> {
  return apiFetch<Record<string, CurrencyFinancialMetrics>>('/analytics/financials', { query });
}

export async function fetchMonthlySales(query: AnalyticsQuery = {}): Promise<MonthlySalesMetric[]> {
  return apiFetch<MonthlySalesMetric[]>('/analytics/monthly-sales', { query });
}

export async function fetchInquiryConversions(query: AnalyticsQuery = {}): Promise<InquiryConversionMetrics> {
  return apiFetch<InquiryConversionMetrics>('/analytics/inquiries-conversion', { query });
}

export async function fetchAgentPerformance(query: AnalyticsQuery = {}): Promise<AgentPerformanceMetric[]> {
  return apiFetch<AgentPerformanceMetric[]>('/analytics/agent-performance', { query });
}

export async function fetchSupportCasesAnalytics(query: AnalyticsQuery = {}): Promise<PendingSupportMetrics> {
  return apiFetch<PendingSupportMetrics>('/analytics/support-cases', { query });
}
