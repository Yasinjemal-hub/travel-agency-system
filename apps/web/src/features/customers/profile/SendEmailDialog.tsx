import { useState } from 'react';
import { Loader2, Mail, Send } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { errorText } from '@/lib/errors';
import { canEmailCustomer, isCustomerAgentRole } from '@/lib/permissions';
import { Field } from '../../shared/records';
import { useSendCustomerEmail } from '../api';
import type { CustomerDetail } from '../types';

const SUBJECT_MAX = 150;
const MESSAGE_MAX = 1500;

/** Why the button is disabled, or null when the customer can be e-mailed. */
function blockedReason(c: CustomerDetail): string | null {
  if (!c.isActive) return 'This customer is deactivated.';
  if (!c.email) return 'This customer has no e-mail address. Add one with Edit first.';
  if (c.emailOptOut) return 'This customer turned e-mail notifications off.';
  return null;
}

/**
 * "Send e-mail" on the customer profile. Shown to admins and managers, and to sales / support agents on customers
 * assigned to them (the API enforces the same rule). The e-mail is queued, sent by the delivery worker, and appears in
 * the customer's timeline.
 */
export default function SendEmailDialog({ c }: { c: CustomerDetail }) {
  const { user } = useAuth();
  const send = useSendCustomerEmail(c.id);
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');

  if (!canEmailCustomer(user?.role, user?.id, c.assignedAgentId)) {
    // Agents see why they cannot e-mail a customer that is not theirs; other roles see nothing.
    if (!isCustomerAgentRole(user?.role)) return null;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0}>
            <Button variant="outline" disabled>
              <Mail className="size-4" /> Send email
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>Only this customer's account agent or a manager can e-mail them. Use “Assign to me” first.</TooltipContent>
      </Tooltip>
    );
  }

  const reason = blockedReason(c);
  const submit = async () => {
    try {
      await send.mutateAsync({ subject: subject.trim(), message: message.trim() });
      toast.success(`E-mail to ${c.email} queued; it will be sent shortly.`);
      setOpen(false);
      setSubject('');
      setMessage('');
    } catch (e) {
      toast.error(errorText(e, 'Could not send the e-mail.'));
    }
  };

  const button = (
    <Button variant="outline" disabled={!!reason} onClick={() => setOpen(true)}>
      <Mail className="size-4" /> Send email
    </Button>
  );

  return (
    <>
      {reason ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0}>{button}</span>
          </TooltipTrigger>
          <TooltipContent>{reason}</TooltipContent>
        </Tooltip>
      ) : (
        button
      )}
      <Dialog open={open} onOpenChange={(o) => !send.isPending && setOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>E-mail {c.fullName}</DialogTitle>
            <DialogDescription>
              To <span className="font-medium text-foreground">{c.email}</span>. The message is sent with the agency's e-mail layout and saved in the customer's timeline.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="Subject">
              {(fid) => <Input id={fid} value={subject} maxLength={SUBJECT_MAX} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Your trip to Dubai" />}
            </Field>
            <Field
              label="Message"
              hint={`${message.length}/${MESSAGE_MAX}. For privacy, phone numbers, e-mail addresses and passport numbers are removed from the message.`}
            >
              {(fid) => (
                <Textarea id={fid} rows={8} value={message} maxLength={MESSAGE_MAX} onChange={(e) => setMessage(e.target.value)} placeholder="Write your message to the customer…" />
              )}
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={send.isPending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!subject.trim() || !message.trim() || send.isPending} onClick={submit}>
              {send.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Send email
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
