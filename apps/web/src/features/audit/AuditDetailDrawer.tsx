import {
  Calendar,
  CheckCircle2,
  Copy,
  Globe,
  Lock,
  User,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { formatDateTime } from '@/lib/format';
import { toast } from 'sonner';

export interface FormattedAuditItem {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  ipAddress: string | null;
  createdAt: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
  } | null;
  changedFields: string[];
  before: any;
  after: any;
}

interface AuditDetailDrawerProps {
  log: FormattedAuditItem | null;
  open: boolean;
  onClose: () => void;
}

function JsonDiffViewer({ before, after, changedFields }: { before: any; after: any; changedFields: string[] }) {
  if (!before && !after) {
    return <div className="py-6 text-center text-xs text-muted-foreground">No snapshot payload recorded for this event.</div>;
  }

  const isCreate = !before && !!after;
  const isDelete = !!before && !after;

  const copySnapshot = (data: any, label: string) => {
    navigator.clipboard.writeText(JSON.stringify(data, null, 2));
    toast.success(`Copied ${label} payload to clipboard`);
  };

  return (
    <div className="space-y-4">
      {/* Changed Fields Summary */}
      {changedFields && changedFields.length > 0 && (
        <div className="rounded-lg border bg-muted/30 p-3">
          <div className="text-xs font-semibold text-foreground">Modified Fields ({changedFields.length}):</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {changedFields.map((f) => (
              <span
                key={f}
                className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800"
              >
                {f}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Before / After Comparison Grid */}
      <div className="grid gap-3 sm:grid-cols-2">
        {/* Before Card */}
        <div className="flex flex-col rounded-lg border bg-card">
          <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-2 text-xs font-semibold">
            <span className={isCreate ? 'text-muted-foreground' : 'text-red-700 font-bold'}>
              {isCreate ? 'Before (Empty)' : 'State Before'}
            </span>
            {before && (
              <Button
                variant="ghost"
                size="icon"
                className="size-6 text-muted-foreground hover:text-foreground"
                onClick={() => copySnapshot(before, 'before')}
                aria-label="Copy before snapshot"
              >
                <Copy className="size-3" />
              </Button>
            )}
          </div>
          <div className="flex-1 overflow-x-auto p-3 font-mono text-xs">
            {before ? (
              <pre className="max-h-96 whitespace-pre-wrap text-[11px] leading-relaxed text-foreground">
                {JSON.stringify(before, null, 2)}
              </pre>
            ) : (
              <div className="py-8 text-center text-xs text-muted-foreground italic">
                {isCreate ? 'Initial entity creation (no prior state)' : 'None'}
              </div>
            )}
          </div>
        </div>

        {/* After Card */}
        <div className="flex flex-col rounded-lg border bg-card">
          <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-2 text-xs font-semibold">
            <span className={isDelete ? 'text-muted-foreground' : 'text-green-700 font-bold'}>
              {isDelete ? 'After (Deleted)' : 'State After'}
            </span>
            {after && (
              <Button
                variant="ghost"
                size="icon"
                className="size-6 text-muted-foreground hover:text-foreground"
                onClick={() => copySnapshot(after, 'after')}
                aria-label="Copy after snapshot"
              >
                <Copy className="size-3" />
              </Button>
            )}
          </div>
          <div className="flex-1 overflow-x-auto p-3 font-mono text-xs">
            {after ? (
              <pre className="max-h-96 whitespace-pre-wrap text-[11px] leading-relaxed text-foreground">
                {JSON.stringify(after, null, 2)}
              </pre>
            ) : (
              <div className="py-8 text-center text-xs text-muted-foreground italic">
                {isDelete ? 'Entity deleted (null state)' : 'None'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function AuditDetailDrawer({ log, open, onClose }: AuditDetailDrawerProps) {
  if (!log) return null;

  const copyId = (id: string, label: string) => {
    navigator.clipboard.writeText(id);
    toast.success(`Copied ${label} to clipboard`);
  };

  return (
    <Sheet open={open} onOpenChange={(v) => (!v ? onClose() : undefined)}>
      <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
        <SheetHeader className="pb-4 border-b">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-primary">
                {log.action}
              </span>
              <span className="text-xs text-muted-foreground">on {log.entityType}</span>
            </div>
          </div>
          <SheetTitle className="text-lg font-bold text-navy">Audit Event Details</SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            Immutable log entry recorded at {formatDateTime(log.createdAt)}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-5">
          {/* Actor & Metadata Card */}
          <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-2 text-xs">
            <div className="flex items-center gap-2.5">
              <User className="size-4 text-muted-foreground" />
              <div>
                <span className="text-muted-foreground">Actor: </span>
                <span className="font-semibold text-foreground">
                  {log.user ? `${log.user.name} (${log.user.role})` : 'System / Automated'}
                </span>
                {log.user && <div className="text-[11px] text-muted-foreground">{log.user.email}</div>}
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Calendar className="size-4 text-muted-foreground" />
              <div>
                <span className="text-muted-foreground">Timestamp: </span>
                <span className="font-semibold text-foreground">{formatDateTime(log.createdAt)}</span>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Globe className="size-4 text-muted-foreground" />
              <div>
                <span className="text-muted-foreground">IP Address: </span>
                <span className="font-semibold text-foreground font-mono">{log.ipAddress || 'Internal / N/A'}</span>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="size-4 text-muted-foreground" />
              <div>
                <span className="text-muted-foreground">Entity ID: </span>
                {log.entityId ? (
                  <button
                    type="button"
                    onClick={() => copyId(log.entityId!, 'Entity ID')}
                    className="font-mono text-primary hover:underline inline-flex items-center gap-1"
                    title="Click to copy ID"
                  >
                    <span>{log.entityId.slice(0, 13)}…</span>
                    <Copy className="size-3" />
                  </button>
                ) : (
                  <span className="text-muted-foreground">N/A</span>
                )}
              </div>
            </div>
          </div>

          {/* Redaction Notice */}
          <div className="flex items-start gap-2.5 rounded-lg border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-900">
            <Lock className="size-4 shrink-0 text-sky-700 mt-0.5" />
            <div>
              <span className="font-semibold">Security & Privacy Protection:</span>
              <p className="mt-0.5 text-sky-800">
                Credentials, authentication tokens, API secrets, and sensitive customer payment data are automatically
                scrubbed prior to audit persistence.
              </p>
            </div>
          </div>

          {/* Change Comparison */}
          <div>
            <h4 className="mb-2 text-xs font-bold tracking-wider text-muted-foreground uppercase">
              Payload & Change Comparison
            </h4>
            <JsonDiffViewer before={log.before} after={log.after} changedFields={log.changedFields} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
