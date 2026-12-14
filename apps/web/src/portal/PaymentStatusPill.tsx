/** The payment status of a booking, in the list and on the booking page. */
export function PaymentStatusPill({ status }: { status: string }) {
  if (status === 'PAID') {
    return <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-600/20">PAID</span>;
  }
  if (status === 'OVERPAID') {
    return <span className="rounded-full bg-purple-50 px-2 py-0.5 text-[11px] font-bold text-purple-700 ring-1 ring-purple-600/20">OVERPAID</span>;
  }
  if (status === 'PARTIAL') {
    return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 ring-1 ring-amber-600/20">PARTIAL</span>;
  }
  return <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-600/20">UNPAID</span>;
}
