import { apiFetch } from '@/lib/api';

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
  paymentMethods?: Record<
    string,
    {
      count: number;
      totalGrossAmount: string;
      totalRefundedAmount: string;
      netAmount: string;
    }
  >;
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
