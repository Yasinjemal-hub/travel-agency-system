import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye, Loader2, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import { DatePicker } from '@/components/app/DatePickers';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AIRLINE_LIST } from '@/components/app/AirlineNames';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { useTemplates } from '../admin/api';
import CustomerPicker from '../customers/CustomerPicker';
import { Field } from '../shared/records';
import { fillBroadcast, toAudience, type AudienceForm, type AudienceKind } from './delivery';

interface Preview {
  total: number;
  reachable: number;
  noChat: number;
  optedOut: number;
  sampleRecipients: string[];
  sampleText: string;
}

/** TG-07: write, preview (who and exactly what), then confirm. Nothing is sent without the preview's count. */
export default function BroadcastDialog({ onClose }: { onClose: (sent: boolean) => void }) {
  const qc = useQueryClient();
  const templates = useTemplates();
  const choices = (templates.data ?? []).filter((t) => t.type === 'BROADCAST' && t.isActive);
  // One id per composed broadcast: a repeated click or a lost answer can never send it twice.
  const [id] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  // What the user wrote before choosing a template, so a second template does not wrap the first.
  const [applied, setApplied] = useState({ body: '', message: '' });
  const [parseMode, setParseMode] = useState<'TEXT' | 'HTML'>('TEXT');
  const [aud, setAud] = useState<AudienceForm>({ kind: 'travel', destination: '', airline: '', upcomingOnly: true, customers: [] });
  const [preview, setPreview] = useState<Preview | null>(null);
  const audience = toAudience(aud);
  const change = (patch: Partial<AudienceForm>) => setAud({ ...aud, ...patch });

  const check = useMutation({
    mutationFn: () => apiFetch<Preview>('/broadcasts/preview', { method: 'POST', body: { audience, body, parseMode } }),
    onSuccess: setPreview,
    onError: (e) => toast.error(errorText(e, 'Could not prepare the preview.')),
  });
  const send = useMutation({
    mutationFn: () => apiFetch('/broadcasts', { method: 'POST', body: { id, title, audience, body, parseMode, confirmedRecipients: preview?.reachable } }),
    onSuccess: () => {
      toast.success(`Queued for ${preview?.reachable} customers`);
      qc.invalidateQueries({ queryKey: ['messages'] });
      onClose(true);
    },
    onError: (e) => {
      toast.error(errorText(e, 'Could not send the broadcast.'));
      if (e instanceof ApiError && e.code === 'AUDIENCE_CHANGED') check.mutate();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !send.isPending && onClose(false)}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{preview ? 'Check before sending' : 'New broadcast'}</DialogTitle>
          <DialogDescription>{preview ? 'A broadcast cannot be unsent.' : 'A Telegram message to many customers. You see a preview before it is sent.'}</DialogDescription>
        </DialogHeader>

        {preview ? (
          <div className="space-y-4">
            <p className="text-lg font-semibold">
              {preview.reachable.toLocaleString()} {preview.reachable === 1 ? 'customer' : 'customers'} will receive “{title}”
            </p>
            <p className="text-sm text-muted-foreground">
              {preview.total} match. {preview.noChat} have no linked Telegram and {preview.optedOut} opted out.
              {preview.sampleRecipients.length > 0 && ` For example: ${preview.sampleRecipients.join(', ')}.`}
            </p>
            <pre className="max-h-72 overflow-auto rounded-lg border bg-surface-muted p-3 font-sans text-sm whitespace-pre-wrap">{preview.sampleText}</pre>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Name" hint="For your records; customers do not see it.">
              {(fid) => <Input id={fid} maxLength={150} value={title} onChange={(e) => setTitle(e.target.value)} />}
            </Field>
            <div>
              <p className="mb-2 text-sm font-medium">Who receives it</p>
              <Tabs value={aud.kind} onValueChange={(k) => change({ kind: k as AudienceKind })}>
                <TabsList>
                  <TabsTrigger value="travel">By travel</TabsTrigger>
                  <TabsTrigger value="selected">Chosen customers</TabsTrigger>
                  <TabsTrigger value="everyone">Everyone</TabsTrigger>
                </TabsList>
              </Tabs>
              {aud.kind === 'travel' && (
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <Field label="Departs from">{(fid) => <DatePicker id={fid} value={aud.departFrom} onChange={(v) => change({ departFrom: v })} placeholder="Any date" />}</Field>
                  <Field label="Departs until">{(fid) => <DatePicker id={fid} value={aud.departTo} min={aud.departFrom} onChange={(v) => change({ departTo: v })} placeholder="Any date" />}</Field>
                  <Field label="Flying to" hint="Airport code, e.g. DXB">
                    {(fid) => <Input id={fid} maxLength={3} className="font-mono uppercase" value={aud.destination} onChange={(e) => change({ destination: e.target.value })} />}
                  </Field>
                  <Field label="Airline">{(fid) => <Input id={fid} list={AIRLINE_LIST} maxLength={100} value={aud.airline} onChange={(e) => change({ airline: e.target.value })} />}</Field>
                  <label className="flex items-center gap-3 text-sm sm:col-span-2">
                    <Switch checked={aud.upcomingOnly} onCheckedChange={(v: boolean) => change({ upcomingOnly: v })} /> Only flights that have not left yet
                  </label>
                </div>
              )}
              {aud.kind === 'selected' && <ChosenCustomers value={aud.customers} onChange={(customers) => change({ customers })} />}
              {aud.kind === 'everyone' && <p className="mt-3 text-sm text-muted-foreground">Every active customer with a linked Telegram who has not opted out.</p>}
            </div>
            {choices.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Start from a template:</span>
                {choices.map((t) => (
                  <Button
                    key={t.id}
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const message = body === applied.body ? applied.message : body;
                      const next = fillBroadcast(t.body, message || 'Write your announcement here');
                      setApplied({ body: next, message });
                      setBody(next);
                      setParseMode(t.parseMode);
                    }}
                  >
                    {t.name}
                  </Button>
                ))}
              </div>
            )}
            <Field label="Message" hint={`${body.length} / 3500 · you can use {customer_name}, {agency_name} and {agency_phone}`}>
              {(fid) => <Textarea id={fid} rows={7} maxLength={3500} value={body} onChange={(e) => setBody(e.target.value)} />}
            </Field>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={parseMode === 'HTML'} onCheckedChange={(v: boolean) => setParseMode(v ? 'HTML' : 'TEXT')} /> Telegram formatting (&lt;b&gt;, &lt;i&gt;, links)
            </label>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" disabled={send.isPending} onClick={() => (preview ? setPreview(null) : onClose(false))}>
            {preview ? 'Back' : 'Cancel'}
          </Button>
          {preview ? (
            <Button disabled={!preview.reachable || send.isPending || check.isPending} onClick={() => send.mutate()}>
              {send.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" />} Send to {preview.reachable.toLocaleString()}
            </Button>
          ) : (
            <Button disabled={!audience || !title.trim() || !body.trim() || check.isPending} onClick={() => check.mutate()}>
              {check.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Eye className="size-4" />} Preview
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChosenCustomers({ value, onChange }: { value: AudienceForm['customers']; onChange: (v: AudienceForm['customers']) => void }) {
  return (
    <div className="mt-3 space-y-3">
      <CustomerPicker value={undefined} onChange={(id, label) => id && !value.some((c) => c.id === id) && onChange([...value, { id, name: label ?? id }])} />
      <ul aria-label="Chosen customers" className="flex flex-wrap gap-2">
        {value.map((c) => (
          <li key={c.id} className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-sm">
            {c.name}
            <button type="button" aria-label={`Remove ${c.name}`} onClick={() => onChange(value.filter((x) => x.id !== c.id))}>
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
