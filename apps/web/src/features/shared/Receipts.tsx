import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, FileText } from 'lucide-react';
import { ErrorState } from '@/components/app/States';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { apiBlob } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { UploadButton, useAttachments, type AttachmentItem } from './Attachments';

/** Shows a stored file on the page. It is fetched with the signed-in session, so there is no public address to leak. */
export function FilePreview({ file }: { file: Pick<AttachmentItem, 'id' | 'fileName' | 'mimeType'> }) {
  const blob = useQuery({ queryKey: ['file', file.id], queryFn: ({ signal }) => apiBlob(`/files/${file.id}`, { signal }).then((r) => r.blob), staleTime: Infinity, gcTime: 60_000 });
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob.data) return;
    const u = URL.createObjectURL(blob.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob.data]);

  if (blob.isError) return <ErrorState title="Could not open the file" error={blob.error} onRetry={() => blob.refetch()} />;
  if (!url) return <Skeleton aria-busy className="h-64 w-full" />;
  return (
    <div className="space-y-2">
      {file.mimeType === 'application/pdf' ? (
        <iframe src={url} title={file.fileName} className="h-[55vh] w-full rounded-lg border bg-muted" />
      ) : (
        <img src={url} alt={file.fileName} className="mx-auto max-h-[55vh] rounded-lg border object-contain" />
      )}
      <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
        <ExternalLink className="size-3.5" aria-hidden /> Open in a new tab
      </a>
    </div>
  );
}

/** One file of any record, in a dialog. */
export function FileDialog({ file, onClose }: { file: AttachmentItem; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="pr-6 break-all">{file.fileName}</DialogTitle>
          <DialogDescription>
            Added {formatDateTime(file.createdAt)}
            {file.uploadedBy ? ` by ${file.uploadedBy.name}` : ''}
          </DialogDescription>
        </DialogHeader>
        <FilePreview file={file} />
      </DialogContent>
    </Dialog>
  );
}

/** SAL-03: the receipts of one payment. With `footer`, the place where finance compares them with the payment and decides. */
export function ReceiptDialog({ paymentId, title, details, canAdd = false, footer, onClose }: { paymentId: string; title: string; details?: ReactNode; canAdd?: boolean; footer?: ReactNode; onClose: () => void }) {
  const list = useAttachments('payments', paymentId);
  const files = list.data?.data ?? [];
  const [chosen, setChosen] = useState<string>();
  const file = files.find((f) => f.id === chosen) ?? files[0];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{footer ? 'Compare the receipt with the payment before you confirm it.' : 'The receipt stored with this payment.'}</DialogDescription>
        </DialogHeader>
        {details}
        {list.isPending ? (
          <Skeleton aria-busy className="h-64 w-full" />
        ) : list.isError ? (
          <ErrorState title="Could not load the receipt" error={list.error} onRetry={() => list.refetch()} />
        ) : !file ? (
          <p role="status" className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> No receipt was added to this payment.{footer ? ' Check that the money arrived before you confirm it.' : ''}
          </p>
        ) : (
          <>
            {files.length > 1 && (
              <div role="group" aria-label="Receipts" className="flex flex-wrap gap-2">
                {files.map((f) => (
                  <button key={f.id} type="button" aria-pressed={f.id === file.id} onClick={() => setChosen(f.id)} className="inline-flex max-w-60 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs aria-pressed:border-primary aria-pressed:text-primary">
                    <FileText className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">{f.fileName}</span>
                  </button>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {file.fileName} · added {formatDateTime(file.createdAt)}
              {file.uploadedBy ? ` by ${file.uploadedBy.name}` : ''}
            </p>
            <FilePreview key={file.id} file={file} />
          </>
        )}
        {(canAdd || footer) && (
          <DialogFooter>
            {canAdd && <UploadButton owner="payments" id={paymentId} label={files.length ? 'Add another receipt' : 'Add receipt'} />}
            {footer}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
