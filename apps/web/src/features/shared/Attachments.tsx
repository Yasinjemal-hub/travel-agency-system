import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, FileText, Image as ImageIcon, Loader2, Paperclip, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiBlob, apiFetch, saveBlob } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { fileProblem, fileSize } from '@/lib/files';
import { formatDateTime } from '@/lib/format';
import { FileDialog } from './Receipts';

export interface AttachmentItem {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  ownerType: string;
  ownerId: string;
  createdAt: string;
  uploadedBy: { id: string; name: string } | null;
  canRemove: boolean;
}

type Owner = 'sales' | 'payments' | 'support-cases';

export const uploadFile = (owner: Owner, id: string, file: File) => {
  const form = new FormData();
  form.append('file', file);
  return apiFetch<AttachmentItem>(`/${owner}/${id}/attachments`, { method: 'POST', body: form });
};

export const useAttachments = (owner: Owner, id: string) =>
  useQuery({
    queryKey: ['attachments', owner, id],
    queryFn: ({ signal }) => apiFetch<{ data: AttachmentItem[] }>(`/${owner}/${id}/attachments`, { signal }),
  });

/** Choose and upload one or more files; each failure is reported by name and the others still go through. */
export function UploadButton({ owner, id, label = 'Add files', size }: { owner: Owner; id: string; label?: string; size?: 'sm' }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = useMutation({
    mutationFn: (file: File) => uploadFile(owner, id, file),
    onSuccess: () => {
      for (const k of ['attachments', 'reports']) qc.invalidateQueries({ queryKey: [k] });
    },
  });

  const run = async (files: File[]) => {
    setBusy(true);
    let done = 0;
    for (const f of files) {
      const problem = fileProblem(f);
      if (problem) {
        toast.error(problem);
        continue;
      }
      try {
        await upload.mutateAsync(f);
        done++;
      } catch (e) {
        toast.error(`${f.name}: ${errorText(e, 'could not be uploaded')}`);
      }
    }
    if (done) toast.success(done === 1 ? 'File added' : `${done} files added`);
    setBusy(false);
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        className="hidden"
        aria-label={label}
        accept=".pdf,.jpg,.jpeg,.png"
        multiple
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void run(files);
        }}
      />
      <Button type="button" variant="outline" size={size} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" />} {label}
      </Button>
    </>
  );
}

/** SAL-05 / SUP-01: the files of a record. Every download goes through a permission-checked endpoint. */
export function Attachments({ owner, id, canAdd }: { owner: Owner; id: string; canAdd: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string>();
  const [viewing, setViewing] = useState<AttachmentItem>();
  const list = useAttachments(owner, id);

  const download = async (a: AttachmentItem) => {
    setBusy(a.id);
    try {
      saveBlob((await apiBlob(`/files/${a.id}`)).blob, a.fileName);
    } catch (e) {
      toast.error(errorText(e, 'Could not download the file.'));
    } finally {
      setBusy(undefined);
    }
  };
  const remove = async (a: AttachmentItem) => {
    if (!(await confirm({ title: `Remove ${a.fileName}?`, description: 'The file is deleted. The removal is kept in the history.', confirmText: 'Remove', destructive: true }))) return;
    setBusy(a.id);
    try {
      await apiFetch(`/files/${a.id}`, { method: 'DELETE' });
      toast.success('File removed');
      await qc.invalidateQueries({ queryKey: ['attachments'] });
    } catch (e) {
      toast.error(errorText(e, 'Could not remove the file.'));
    } finally {
      setBusy(undefined);
    }
  };

  const files = list.data?.data ?? [];
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">PDF, JPG or PNG, up to 10 MB each.</p>
        {canAdd && <UploadButton owner={owner} id={id} />}
      </div>
      {list.isPending ? (
        <Skeleton aria-busy className="h-16 w-full" />
      ) : list.isError ? (
        <ErrorState title="Could not load the files" error={list.error} onRetry={() => list.refetch()} />
      ) : !files.length ? (
        <EmptyState icon={<Paperclip className="size-5" />} title="No files yet" />
      ) : (
        <ul aria-label="Files" className="divide-y rounded-lg border">
          {files.map((a) => (
            <li key={a.id} className="flex items-center gap-3 p-3">
              {a.mimeType === 'application/pdf' ? <FileText className="size-5 shrink-0 text-primary" aria-hidden /> : <ImageIcon className="size-5 shrink-0 text-primary" aria-hidden />}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium" title={a.fileName}>
                  {a.fileName}
                </div>
                <div className="text-xs text-muted-foreground">
                  {a.ownerType === 'payment' && owner === 'sales' ? 'Payment receipt · ' : ''}
                  {fileSize(a.sizeBytes)} · {formatDateTime(a.createdAt)}
                  {a.uploadedBy ? ` · ${a.uploadedBy.name}` : ''}
                </div>
              </div>
              <Button variant="ghost" size="icon" aria-label={`View ${a.fileName}`} onClick={() => setViewing(a)}>
                <Eye className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Download ${a.fileName}`} disabled={busy === a.id} onClick={() => download(a)}>
                <Download className="size-4" />
              </Button>
              {a.canRemove && (
                <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive" aria-label={`Remove ${a.fileName}`} disabled={busy === a.id} onClick={() => remove(a)}>
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {viewing && <FileDialog file={viewing} onClose={() => setViewing(undefined)} />}
    </>
  );
}
