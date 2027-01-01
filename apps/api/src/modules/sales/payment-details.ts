import { Prisma } from '@prisma/client';
import { eatToday } from '../../common/utils/eat-date';
import { PrismaService } from '../../prisma/prisma.service';
import { AGENCY_NAME, formatDate, formatMoney } from '../integrations/telegram/telegram-templates';
import { ledgerBalance } from '../payments/sale-balance';
import type { AgencySettings, BankAccount } from '../settings/settings.service';

/** The accounts a customer can pay a sale into: those in its currency (SAL-10). */
export const accountsFor = (cfg: Pick<AgencySettings, 'bankAccounts'> | null, currency: string): BankAccount[] => (cfg?.bankAccounts ?? []).filter((a) => a.currency === currency);

const accountText = (a: BankAccount) => `🏦 ${a.bankName}\nAccount name: ${a.accountName}\nAccount number: ${a.accountNumber}`;
const payInto = (accounts: BankAccount[]) => [accounts.length > 1 ? 'Pay into one of these accounts:' : 'Pay into this account:', ...accounts.map(accountText)].join('\n\n');

/** What a payment reminder adds: where to pay, and what to write (PAYD-07). */
export const reminderAccountsText = (accounts: BankAccount[], saleReference: string) => `${payInto(accounts)}\n\nWrite ${saleReference} as the payment reason.`;

export interface PaymentDetails {
  customerName: string;
  saleReference: string;
  /** Formatted, e.g. "1,500.00 ETB". */
  amount: string;
  /** Formatted; null when the sale has no payment due date. */
  due: string | null;
  accounts: BankAccount[];
  agencyName: string;
  /** In the bot the customer can answer with a photo and a button; elsewhere the text must not mention them. */
  inTelegram: boolean;
}

/** CR-004: what the customer reads. Plain text, so an account number is never altered by formatting. */
export function paymentDetailsText(d: PaymentDetails): string {
  return [
    `Hello ${d.customerName},`,
    `Your booking ${d.saleReference} is ready for payment.\n\nAmount to pay: ${d.amount}${d.due ? `\nPlease pay by: ${d.due}` : ''}`,
    reminderAccountsText(d.accounts, d.saleReference),
    d.inTelegram ? 'After paying, send a photo of the bank receipt in this chat and tap "I have paid".' : 'After paying, please send us the bank receipt.',
    d.agencyName,
  ].join('\n\n');
}

/** The fields of a sale the payment details are made from. */
export const PAYABLE_SELECT = { id: true, reference: true, amountDue: true, currency: true, paymentDueDate: true, customer: { select: { id: true, fullName: true } } } satisfies Prisma.SaleSelect;
export type PayableSale = Prisma.SaleGetPayload<{ select: typeof PAYABLE_SELECT }>;

export type Payable = { state: 'paid' | 'awaiting' | 'no_account' } | { state: 'owed'; text: string };

/** One source for the agent's message and the bot's "How to pay": what is not yet paid or recorded, and where to pay it. */
export async function payable(db: Prisma.TransactionClient | PrismaService, sale: PayableSale, cfg: AgencySettings | null, inTelegram: boolean): Promise<Payable> {
  const { available, pending } = await ledgerBalance(db, sale);
  if (available.lte(0)) return { state: pending.gt(0) ? 'awaiting' : 'paid' };
  const accounts = accountsFor(cfg, sale.currency);
  if (!accounts.length) return { state: 'no_account' };
  return {
    state: 'owed',
    text: paymentDetailsText({
      customerName: sale.customer.fullName,
      saleReference: sale.reference,
      amount: formatMoney(available.toFixed(2), sale.currency),
      due: sale.paymentDueDate && sale.paymentDueDate.toISOString().slice(0, 10) >= eatToday() ? formatDate(sale.paymentDueDate) : null,
      accounts,
      agencyName: cfg?.agencyName?.trim() || AGENCY_NAME,
      inTelegram,
    }),
  };
}
