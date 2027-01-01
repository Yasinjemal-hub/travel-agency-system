import { AlertTriangle, Copy, Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { errorText } from '@/lib/errors';
import { usePaymentDetails, useSendPaymentDetails, type SaleDetail } from './api';

/** CR-004: the amount to pay and the agency's bank accounts, as the customer reads them. */
export default function PaymentDetailsDialog({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const details = usePaymentDetails(sale.id);
  const send = useSendPaymentDetails(sale.id);
  const d = details.data;

  const viaTelegram = async () => {
    try {
      const { alreadySent, message } = await send.mutateAsync(undefined);
      if (alreadySent) toast.warning(message);
      else toast.success(message);
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not send the payment details.'));
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(d?.text ?? '');
      toast.success('Message copied');
    } catch {
      toast.error('Could not copy. Select the text and copy it by hand.');
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Payment details for {sale.customer.fullName}</DialogTitle>
          <DialogDescription>This is the message the customer receives.</DialogDescription>
        </DialogHeader>
        {details.isPending ? (
          <Skeleton className="h-48 w-full" />
        ) : details.isError ? (
          <ErrorState title="Payment details cannot be sent" error={details.error} onRetry={() => details.refetch()} />
        ) : (
          <>
            {!d!.canSendViaTelegram && (
              <p role="alert" className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden /> {d!.message}
              </p>
            )}
            <pre className="max-h-96 overflow-auto rounded-lg border bg-surface-muted p-3 font-sans text-sm whitespace-pre-wrap">{d!.text}</pre>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button variant="outline" disabled={!d} onClick={copy}>
            <Copy className="size-4" /> Copy text
          </Button>
          <Button disabled={!d?.canSendViaTelegram || details.isFetching || send.isPending} onClick={viaTelegram}>
            {send.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Send on Telegram
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
