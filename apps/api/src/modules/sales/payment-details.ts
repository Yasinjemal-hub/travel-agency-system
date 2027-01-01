import type { BankAccount } from '../settings/settings.service';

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
  const accounts = d.accounts.map((a) => `🏦 ${a.bankName}\nAccount name: ${a.accountName}\nAccount number: ${a.accountNumber}`);
  return [
    `Hello ${d.customerName},`,
    `Your booking ${d.saleReference} is ready for payment.\n\nAmount to pay: ${d.amount}${d.due ? `\nPlease pay by: ${d.due}` : ''}`,
    accounts.length > 1 ? 'Pay into one of these accounts:' : 'Pay into this account:',
    ...accounts,
    `Write ${d.saleReference} as the payment reason.`,
    d.inTelegram ? 'After paying, send a photo of the bank receipt in this chat and tap "I have paid".' : 'After paying, please send us the bank receipt.',
    d.agencyName,
  ].join('\n\n');
}
