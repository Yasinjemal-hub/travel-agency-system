import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorText } from '@/lib/errors';
import { useSaveSettings } from '../admin/api';
import { hoursText, isOverdueLimit } from './dashboard';

/** INQ-08: change the overdue limit from the dashboard card. The same setting as Settings > Work rules, so administrators only (USR-05). */
export function OverdueLimitDialog({ hours }: { hours: number }) {
  const qc = useQueryClient();
  const save = useSaveSettings();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const value = text.trim() === '' ? NaN : Number(text);
  const valid = isOverdueLimit(value);

  const onSave = async () => {
    try {
      await save.mutateAsync({ inquiryOverdueHours: value });
      await Promise.all([qc.invalidateQueries({ queryKey: ['dashboard'] }), qc.invalidateQueries({ queryKey: ['inquiries'] })]);
      toast.success(`Inquiries are now overdue after ${hoursText(value)}`);
      setOpen(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not save the limit.'));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setText(String(hours));
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="absolute right-5 bottom-1.5 size-8 text-muted-foreground" aria-label="Change the overdue limit" title="Change the overdue limit">
          <Settings2 className="size-4" aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !save.isPending) void onSave();
          }}
        >
          <DialogHeader>
            <DialogTitle>Overdue inquiries</DialogTitle>
            <DialogDescription>An inquiry without a response is shown in red as overdue after this time. It applies to everyone.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="overdue-limit">Overdue after (hours)</Label>
            <Input id="overdue-limit" type="number" min={0.25} max={336} step="any" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!valid} aria-describedby="overdue-limit-hint" />
            <p id="overdue-limit-hint" className={valid ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>
              From 0.25 (15 minutes) to 336 (14 days).
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || save.isPending}>
              {save.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
