import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Merge } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { Field } from '../../shared/records';
import CustomerPicker from '../CustomerPicker';
import type { CustomerDetail } from '../types';

/** CUS-07: this record is the duplicate; everything moves to the customer chosen here. */
export default function MergeDialog({ c, onClose }: { c: CustomerDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [target, setTarget] = useState<{ id: string; label: string }>();
  const merge = useMutation({
    mutationFn: (targetId: string) => apiFetch('/customers/merge', { method: 'POST', body: { targetId, sourceId: c.id } }),
    onSuccess: (_r, targetId) => {
      toast.success('Customers merged');
      void qc.invalidateQueries();
      onClose();
      navigate(`/customers/${targetId}`, { replace: true });
    },
    onError: (e) => toast.error(errorText(e, 'Could not merge the customers.')),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !merge.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Merge {c.fullName} into another customer</DialogTitle>
          <DialogDescription>
            Inquiries, sales, support cases and messages move to the customer you choose. This record is then deactivated. It cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <Field label="Customer to keep">
          {(id) => <CustomerPicker id={id} value={target?.id} excludeId={c.id} onChange={(v, label) => setTarget(v ? { id: v, label: label ?? '' } : undefined)} />}
        </Field>
        {target && <p className="text-sm">Keep: {target.label}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={merge.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={!target || merge.isPending} onClick={() => target && merge.mutate(target.id)}>
            {merge.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Merge className="size-4" />} Merge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
