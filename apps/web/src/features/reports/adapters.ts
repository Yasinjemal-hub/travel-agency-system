/**
 * The /reports API answers `{ data, total, page, pageSize, summary }` with nested relations
 * (customer.fullName, salesAgent.name, sale.reference …). The report pages render flat rows inside
 * `{ items, total, page, pageSize, totalPages }`. These adapters translate one into the other, so a page
 * never silently renders an empty table because it looked for a key the API does not send.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = { data?: any[]; total?: number; page?: number; pageSize?: number };

const wrap = <T>(raw: Raw, map: (r: any) => T, fallbackSize: number) => {
  const items = (raw.data ?? []).map(map);
  const total = raw.total ?? items.length;
  const pageSize = raw.pageSize ?? fallbackSize;
  return { items, total, page: raw.page ?? 1, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
};

export const toCustomerReport = (raw: Raw, size = 25) =>
  wrap(
    raw,
    (c) => ({
      id: c.id,
      name: c.fullName ?? c.name ?? '',
      phone: c.phone,
      email: c.email ?? null,
      status: c.isActive === false ? 'inactive' : 'active',
      salesCount: c.totalSales ?? c.salesCount ?? 0,
      totalSpent: c.totalSpent ?? '0.00',
      currency: c.currency ?? 'ETB',
      lastBookingDate: c.lastBookingDate ?? null,
      createdAt: c.createdAt,
    }),
    size,
  );

export const toInquiryReport = (raw: Raw, size = 25) =>
  wrap(
    raw,
    (i) => ({
      id: i.id,
      reference: i.reference,
      customerId: i.customer?.id ?? i.customerId,
      customerName: i.customer?.fullName ?? i.customerName ?? '',
      destination: i.origin && i.destination ? `${i.origin} → ${i.destination}` : (i.destination ?? null),
      status: i.status,
      salesAgentId: i.agent?.id ?? null,
      salesAgentName: i.agent?.name ?? null,
      convertedSaleId: i.sale?.id ?? null,
      convertedSaleRef: i.sale?.reference ?? null,
      departureDate: i.travelDate ?? null,
      createdAt: i.createdAt,
    }),
    size,
  );

export const toSalesReport = (raw: Raw, size = 25) =>
  wrap(
    raw,
    (s) => ({
      id: s.id,
      reference: s.reference,
      customerId: s.customer?.id ?? s.customerId,
      customerName: s.customer?.fullName ?? s.customerName ?? '',
      salesAgentId: s.salesAgent?.id ?? null,
      salesAgentName: s.salesAgent?.name ?? null,
      amountDue: s.amountDue,
      currency: s.currency,
      ticketStatus: s.ticketStatus,
      saleDate: s.saleDate,
      createdAt: s.createdAt,
    }),
    size,
  );

export const toPaymentReport = (raw: Raw, size = 25) =>
  wrap(
    raw,
    (p) => ({
      id: p.id,
      paymentReference: p.paymentReference,
      saleId: p.sale?.id,
      saleReference: p.sale?.reference ?? '',
      customerName: p.sale?.customer?.fullName ?? '',
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      isRefund: !!p.isRefund,
      method: p.method,
      paidAt: p.paidAt,
    }),
    size,
  );

export const toAgentReport = (raw: Raw, size = 25) =>
  wrap(
    raw,
    (a) => ({
      agentId: a.agentId,
      agentName: a.agentName,
      inquiriesAssigned: a.inquiriesAssigned ?? 0,
      inquiriesConverted: a.inquiriesConverted ?? 0,
      conversionRatePercent: a.conversionRatePercent ?? 0,
      salesCount: a.salesCount ?? 0,
      totalSalesAmount: a.totalSalesAmount ?? '0.00',
      averageDealSize: a.salesCount ? (Number(a.totalSalesAmount) / a.salesCount).toFixed(2) : '0.00',
      currency: a.currency ?? 'ETB',
    }),
    size,
  );

/** The revenue endpoint returns every period at once, so it is paged here. */
export const toRevenueReport = (raw: Raw, page = 1, size = 25) => {
  const rows = (raw.data ?? []).map((r: any) => {
    const booked = Number(r.bookedRevenue ?? 0);
    const collected = Number(r.collectedRevenue ?? 0);
    return {
      period: r.period,
      currency: r.currency,
      salesCount: r.salesCount ?? 0,
      totalSalesAmount: r.bookedRevenue ?? '0.00',
      netCollectedAmount: r.netRevenue ?? '0.00',
      outstandingAmount: Math.max(0, booked - collected).toFixed(2),
    };
  });
  rows.reverse(); // newest period first
  const total = rows.length;
  return { items: rows.slice((page - 1) * size, page * size), total, page, pageSize: size, totalPages: Math.max(1, Math.ceil(total / size)) };
};
