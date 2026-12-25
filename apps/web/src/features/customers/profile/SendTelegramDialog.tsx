import { useRef, useState } from 'react';
import { Loader2, MessageCircle, Send } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { errorText } from '@/lib/errors';
import { can } from '@/lib/permissions';
import { Field, Why } from '../../shared/records';
import { useSendTelegram } from '../api';
import type { CustomerDetail } from '../types';

const MESSAGE_MAX = 4000;

/** "Send Telegram message" on the customer profile (SRS table 3.8a): opens a chat, so the answer comes back to the sender. */
export default function SendTelegramDialog({ c }: { c: CustomerDetail }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const send = useSendTelegram(c.id);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  /** One id per message: pressing Send again after a lost answer does not send it twice. */
  const attempt = useRef('');

  if (!can(user?.role, 'TELEGRAM_SEND', 'EXECUTE')) return null;
  const reason = !c.isActive ? 'This customer is deactivated.' : !c.telegramStatus.isLinked ? 'No linked Telegram. Create a link on the Telegram messages tab first.' : undefined;

  const submit = async () => {
    try {
      const r = await send.mutateAsync({ message: message.trim(), clientTempId: attempt.current });
      toast.success('Message queued for Telegram');
      setOpen(false);
      navigate(`/inbox/${r.conversationId}`);
    } catch (e) {
      toast.error(errorText(e, 'Could not send the message.'));
    }
  };

  return (
    <>
      <Why reason={reason}>
        <Button
          variant="outline"
          disabled={!!reason}
          onClick={() => {
            attempt.current = `first_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            setMessage('');
            setOpen(true);
          }}
        >
          <MessageCircle className="size-4" /> Send Telegram message
        </Button>
      </Why>
      <Dialog open={open} onOpenChange={(o) => !send.isPending && setOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Telegram message to {c.fullName}</DialogTitle>
            <DialogDescription>The message goes out as you write it. The answer appears in your inbox.</DialogDescription>
          </DialogHeader>
          <Field label="Message" hint={`${message.length}/${MESSAGE_MAX}`}>
            {(fid) => <Textarea id={fid} rows={6} value={message} maxLength={MESSAGE_MAX} onChange={(e) => setMessage(e.target.value)} placeholder="Write your message to the customer…" />}
          </Field>
          <DialogFooter>
            <Button variant="outline" disabled={send.isPending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!message.trim() || send.isPending} onClick={submit}>
              {send.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Send message
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
