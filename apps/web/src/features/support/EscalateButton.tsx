import { useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { errorText } from '@/lib/errors';
import { Field } from '../shared/records';
import { useEscalateCase, useEscalationTargets, type CaseDetail } from './api';

/** SUP-05: hand a case to a manager or administrator, who is notified. */
export default function EscalateButton({ c }: { c: CaseDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <AlertTriangle className="size-4" /> Escalate
      </Button>
      {open && <EscalateDialog c={c} onClose={() => setOpen(false)} />}
    </>
  );
}

function EscalateDialog({ c, onClose }: { c: CaseDetail; onClose: () => void }) {
  const targets = useEscalationTargets();
  const escalate = useEscalateCase(c.id);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const run = async () => {
    try {
      await escalate.mutateAsync({ escalatedTo: to, reason: reason.trim() });
      toast.success('Case escalated');
      onClose();
    } catch (e) {
      toast.error(errorText(e, 'Could not escalate the case.'));
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Escalate {c.caseNumber}</DialogTitle>
          <DialogDescription>The person you choose is notified.</DialogDescription>
        </DialogHeader>
        <Field label="Escalate to" error={targets.isError ? 'Could not load the managers' : undefined}>
          {(id) => (
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger id={id} className="w-full">
                <SelectValue placeholder="Choose a manager" />
              </SelectTrigger>
              <SelectContent>
                {(targets.data?.data ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name} ({u.role === 'ADMIN' ? 'administrator' : 'manager'})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label="Reason">{(id) => <Textarea id={id} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!to || reason.trim().length < 3 || escalate.isPending} onClick={run}>
            {escalate.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Escalate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
