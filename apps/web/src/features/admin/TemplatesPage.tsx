import { useMemo, useRef, useState } from 'react';
import { Eye, Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import Forbidden from '@/layout/Forbidden';
import { errorText } from '@/lib/errors';
import { can } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import {
  previewTemplate,
  TEMPLATE_TYPE_LABELS,
  useDeleteTemplate,
  usePlaceholders,
  useSaveTemplate,
  useTemplates,
  type MessageTemplate,
  type TemplateType,
} from './api';
import { TelegramText } from './TelegramText';
import { templatesInUse } from './adminForm';

interface Draft {
  id?: string;
  type: TemplateType;
  name: string;
  body: string;
  isActive: boolean;
  parseMode: 'HTML' | 'TEXT';
}

const NEW_DRAFT: Draft = { type: 'THANK_YOU', name: '', body: '', isActive: true, parseMode: 'HTML' };

/**
 * TPL-01..05: administrators edit the message templates; managers may read them. Saving is validated by the server
 * (allowed placeholders, Telegram-safe markup); the preview is rendered by the server with sample data, by the same
 * function real messages use. A change applies to messages queued after it.
 */
export default function TemplatesPage() {
  const { user } = useAuth();
  const role = user?.role;
  const canEdit = can(role, 'TEMPLATES_SETTINGS', 'UPDATE');
  const templates = useTemplates();
  const placeholders = usePlaceholders();
  const save = useSaveTemplate();
  const remove = useDeleteTemplate();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preview, setPreview] = useState<{ of: string; text: string; html: boolean } | null>(null);
  // A preview belongs to the exact text it was made from; it disappears when that changes.
  const current = draft && JSON.stringify([draft.id, draft.type, draft.body, draft.parseMode]);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const grouped = useMemo(() => {
    const m = new Map<string, MessageTemplate[]>();
    for (const t of templates.data ?? []) m.set(t.type, [...(m.get(t.type) ?? []), t]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [templates.data]);
  const used = useMemo(() => templatesInUse(templates.data ?? []), [templates.data]);

  if (!can(role, 'TEMPLATES_SETTINGS', 'READ')) return <Forbidden />;

  const insert = (ph: string) => {
    if (!draft || !canEdit) return;
    const el = bodyRef.current;
    const at = el?.selectionStart ?? draft.body.length;
    const body = draft.body.slice(0, at) + ph + draft.body.slice(el?.selectionEnd ?? at);
    setDraft({ ...draft, body });
    requestAnimationFrame(() => el?.focus());
  };

  const onSave = async () => {
    if (!draft) return;
    try {
      const body = draft.id
        ? { name: draft.name, body: draft.body, isActive: draft.isActive, parseMode: draft.parseMode }
        : { type: draft.type, name: draft.name, body: draft.body, isActive: draft.isActive, parseMode: draft.parseMode };
      const saved = await save.mutateAsync({ id: draft.id, body });
      setDraft({ id: saved.id, type: saved.type, name: saved.name, body: saved.body, isActive: saved.isActive, parseMode: saved.parseMode });
      toast.success('Template saved', { description: 'It applies to messages queued from now on.' });
    } catch (e) {
      toast.error(errorText(e, 'Could not save the template.'));
    }
  };

  const onPreview = async () => {
    if (!draft || !current) return;
    try {
      const r = await previewTemplate({ type: draft.type, customBody: draft.body, parseMode: draft.parseMode });
      setPreview({ of: current, text: r.rendered, html: r.parseMode === 'HTML' });
    } catch (e) {
      toast.error(errorText(e, 'Could not render the preview.'));
    }
  };

  const onDelete = async () => {
    if (!draft?.id) return;
    const yes = await confirm({ title: `Delete "${draft.name}"?`, description: 'Messages already sent keep their text.', confirmText: 'Delete', destructive: true });
    if (!yes) return;
    try {
      await remove.mutateAsync(draft.id);
      setDraft(null);
      toast.success('Template deleted');
    } catch (e) {
      toast.error(errorText(e, 'Could not delete the template.'));
    }
  };

  return (
    <div>
      <PageHeader
        title="Message templates"
        subtitle="What customers receive on Telegram. Placeholders are filled in when a message is queued."
        actions={
          canEdit && (
            <Button onClick={() => setDraft({ ...NEW_DRAFT })}>
              <Plus className="size-4" /> New template
            </Button>
          )
        }
      />
      {templates.isError ? (
        <ErrorState error={templates.error} onRetry={() => templates.refetch()} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(260px,340px)_1fr]">
          <Card>
            <CardContent className="space-y-4 pt-6">
              {templates.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
              {!templates.isLoading && grouped.length === 0 && <EmptyState title="No templates yet" />}
              {grouped.map(([type, list]) => (
                <div key={type}>
                  <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{TEMPLATE_TYPE_LABELS[type] ?? type}</div>
                  <ul className="space-y-1">
                    {list.map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => setDraft({ id: t.id, type: t.type, name: t.name, body: t.body, isActive: t.isActive, parseMode: t.parseMode })}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-accent',
                            draft?.id === t.id && 'bg-accent font-medium',
                          )}
                        >
                          <span className="truncate">{t.name}</span>
                          <Badge variant={used.has(t.id) ? 'secondary' : 'outline'}>{used.has(t.id) ? 'In use' : t.isActive ? 'On, not used' : 'Off'}</Badge>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </CardContent>
          </Card>

          {!draft ? (
            <EmptyState title="Choose a template" description="Pick one on the left to read, edit or preview it." />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>{draft.id ? draft.name || 'Template' : 'New template'}</CardTitle>
                <CardDescription>
                  {TEMPLATE_TYPE_LABELS[draft.type] ?? draft.type}
                  {draft.type === 'BROADCAST' ? '. A starting point for new broadcasts; {message} is where the announcement goes.' : '. If several are on, the one saved last is used.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {!draft.id && (
                  <div className="space-y-1.5">
                    <Label htmlFor="tpl-type">Message type</Label>
                    <select
                      id="tpl-type"
                      className="h-9 w-full rounded-md border bg-background px-3 text-sm"
                      value={draft.type}
                      onChange={(e) => setDraft({ ...draft, type: e.target.value as TemplateType })}
                    >
                      {Object.entries(TEMPLATE_TYPE_LABELS).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="tpl-name">Name</Label>
                  <Input id="tpl-name" value={draft.name} disabled={!canEdit} maxLength={255} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tpl-body">Text</Label>
                  <Textarea
                    id="tpl-body"
                    ref={bodyRef}
                    rows={10}
                    maxLength={3500}
                    className="font-mono text-sm"
                    value={draft.body}
                    disabled={!canEdit}
                    onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                  />
                  {canEdit && (
                    <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Insert a placeholder">
                      {(placeholders.data?.[draft.type] ?? []).map((ph) => (
                        <Button key={ph} type="button" variant="outline" size="sm" className="h-7 font-mono text-xs" onClick={() => insert(ph)}>
                          {ph}
                        </Button>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    HTML mode allows Telegram formatting: &lt;b&gt;, &lt;i&gt;, &lt;u&gt;, &lt;s&gt;, &lt;code&gt;, &lt;a href="https://…"&gt;. Customer data is always escaped.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-6">
                  <label className="flex items-center gap-2 text-sm">
                    <Switch checked={draft.isActive} disabled={!canEdit} onCheckedChange={(v: boolean) => setDraft({ ...draft, isActive: v })} /> Active
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <Switch
                      checked={draft.parseMode === 'HTML'}
                      disabled={!canEdit}
                      onCheckedChange={(v: boolean) => setDraft({ ...draft, parseMode: v ? 'HTML' : 'TEXT' })}
                    />{' '}
                    Telegram formatting (HTML)
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  {canEdit && (
                    <Button onClick={onSave} disabled={save.isPending || !draft.name.trim() || !draft.body.trim()}>
                      <Save className="size-4" /> Save
                    </Button>
                  )}
                  {draft.body.trim() && (
                    <Button variant="outline" onClick={onPreview}>
                      <Eye className="size-4" /> Preview with sample data
                    </Button>
                  )}
                  {canEdit && draft.id && can(role, 'TEMPLATES_SETTINGS', 'DELETE') && (
                    <Button variant="ghost" className="text-destructive" onClick={onDelete} disabled={remove.isPending}>
                      <Trash2 className="size-4" /> Delete
                    </Button>
                  )}
                </div>
                {preview && preview.of === current && (
                  <div className="rounded-lg border bg-muted/40 p-4">
                    <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Preview</div>
                    <div className="whitespace-pre-wrap break-words text-sm">{preview.html ? <TelegramText html={preview.text} /> : preview.text}</div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
