import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, Loader2, Unlink } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { canCustomers } from '@/lib/permissions';
import type { CustomerDetail } from '../types';

interface NewLink {
  deepLink: string;
  expiresAt: string;
  telegram: { status: 'sent' | 'failed' | 'no_contact' | 'unavailable'; name: string | null };
}

const DELIVERY: Record<NewLink['telegram']['status'], (who: string) => string> = {
  sent: (who) => `Sent to ${who} on Telegram. They open it and press Start.`,
  failed: (who) => `The bot could not send this to ${who}. They may have blocked it. Copy the link and send it another way.`,
  no_contact: () => 'Not sent: nobody with this phone number has written to the bot. Copy the link and send it another way.',
  unavailable: () => 'Not sent: the Telegram bot is switched off. Copy the link and send it another way.',
};

/**
 * TG-02: a one-time link and QR code, valid 7 days. The bot sends it to the customer when they already wrote to it (?contact= is
 * the Telegram contact the agent came from). The customer opens it and presses Start; staff never link by hand.
 */
export default function TelegramLink({ c }: { c: CustomerDetail }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [link, setLink] = useState<NewLink | null>(null);
  const contactId = useSearchParams()[0].get('contact') ?? undefined;
  const linked = c.telegramStatus.isLinked;
  const pending = !linked && c.telegramChats.some((t) => t.status === 'pending');
  const refresh = () => qc.invalidateQueries({ queryKey: ['customers'] });

  const create = useMutation({
    mutationFn: () => apiFetch<NewLink>(`/customers/${c.id}/telegram-link-code`, { method: 'POST', body: { contactId } }),
    onSuccess: (r) => {
      setLink(r);
      void refresh();
    },
    onError: (e) => toast.error(errorText(e, 'Could not create the link.')),
  });
  const unlink = useMutation({
    mutationFn: () => apiFetch(`/customers/${c.id}/telegram-link`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(linked ? 'Telegram unlinked' : 'Link cancelled');
      setLink(null);
      void refresh();
    },
    onError: (e) => toast.error(errorText(e, 'Could not remove the link.')),
  });
  if (!canCustomers(user?.role, 'UPDATE') || !c.isActive) return null;

  const remove = async () => {
    const yes = await confirm({
      title: linked ? 'Unlink Telegram?' : 'Cancel this link?',
      description: linked ? 'The customer receives no more Telegram messages until they open a new link.' : 'The link and QR code stop working.',
      confirmText: linked ? 'Unlink' : 'Cancel link',
      destructive: true,
    });
    if (yes) unlink.mutate();
  };
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy. Select the link and copy it by hand.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {!linked && (
          <Button disabled={create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Link2 className="size-4" />} {pending ? 'Create a new link' : 'Create Telegram link'}
          </Button>
        )}
        {(linked || pending) && (
          <Button variant="outline" disabled={unlink.isPending} onClick={remove}>
            <Unlink className="size-4" /> {linked ? 'Unlink Telegram' : 'Cancel link'}
          </Button>
        )}
      </div>
      {pending && !link && <p className="text-sm text-muted-foreground">A link was created but not used yet. It is shown only once; create a new one if the customer lost it.</p>}
      {link && !linked && (
        <div className="flex flex-col gap-4 rounded-lg border p-4 sm:flex-row sm:items-center">
          <div className="w-fit rounded bg-white p-2">
            <QRCodeSVG value={link.deepLink} size={148} title="Telegram link QR code" />
          </div>
          <div className="min-w-0 space-y-2 text-sm">
            <p role="status" className={link.telegram.status === 'sent' ? 'font-medium text-success' : 'font-medium'}>
              {DELIVERY[link.telegram.status](link.telegram.name ?? c.fullName)}
            </p>
            <p className="font-mono text-xs break-all select-all">{link.deepLink}</p>
            <p className="text-muted-foreground">Works once, until {formatDateTime(link.expiresAt)}.</p>
            <Button size="sm" variant="outline" onClick={() => copy(link.deepLink)}>
              <Copy className="size-4" /> Copy link
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
