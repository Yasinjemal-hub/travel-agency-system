import type { Role } from '@/lib/permissions';

export interface StandardReportDef {
  key: string;
  title: string;
  about: string;
  roles: readonly Role[];
  interval?: boolean;
  /** Can be narrowed to one airline or destination. */
  trip?: boolean;
  customer?: boolean;
  /** Rows are payments whose receipts can be opened. */
  receipts?: boolean;
  /** Looks forward: without dates, the next 7 days. */
  ahead?: boolean;
}

const MONEY: readonly Role[] = ['ADMIN', 'MANAGER', 'SALES_AGENT', 'FINANCE_OFFICER'];
const SALES: readonly Role[] = ['ADMIN', 'MANAGER', 'SALES_AGENT'];

/** The menu copy of the API's STANDARD_REPORTS (standardReports.test.ts fails if keys or roles drift). */
export const STANDARD_REPORTS: readonly StandardReportDef[] = [
  { key: 'inquiry-summary', title: 'Ticket inquiry report', about: 'Inquiries by status, agent and channel, with the conversion rate.', roles: SALES },
  { key: 'sales-by-airline', title: 'Sales by date and airline', about: 'Each sale counts once, under the airline of its first flight.', roles: MONEY, interval: true, trip: true },
  { key: 'sales-by-destination', title: 'Sales by destination', about: 'Each sale counts once, under the place the trip goes to.', roles: MONEY, trip: true },
  { key: 'customer-history', title: 'Customer purchase history', about: 'One customer’s sales and payments.', roles: MONEY, customer: true },
  { key: 'upcoming-departures', title: 'Upcoming departures', about: 'Passengers leaving soon and whether their reminder was sent.', roles: SALES, ahead: true },
  { key: 'pending-payments', title: 'Pending payments', about: 'Sales that still have a balance to pay. Only confirmed payments count.', roles: MONEY },
  { key: 'payment-receipts', title: 'Payment receipts', about: 'Every payment with the receipt stored for it, by the day it was paid. Missing receipts are marked.', roles: ['ADMIN', 'MANAGER', 'FINANCE_OFFICER'], receipts: true },
  { key: 'cancelled-refunded', title: 'Cancelled and refunded tickets', about: 'By the day the ticket was cancelled, or of the refund when the sale goes ahead.', roles: MONEY },
  {
    key: 'support-performance',
    title: 'Support performance',
    about: 'Cases opened in the period, and how quickly they were answered and resolved.',
    roles: ['ADMIN', 'MANAGER', 'SUPPORT_AGENT'],
  },
];
