import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileText, Image as ImageIcon, Mic, Video } from 'lucide-react';
import { ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { apiBlob, saveBlob } from '@/lib/api';
import { fileSize } from '@/lib/files';

/** A photo or file a customer sent to the Telegram bot. */
export interface TelegramFileItem {
  id: string;
  kind: string;
  fileName: string;
  sizeBytes: number | null;
}

const ACTIONS: Record<string, { label: string; icon: typeof FileText }> = {
  photo: { label: 'View photo', icon: ImageIcon },
  voice: { label: 'Play voice message', icon: Mic },
  video: { label: 'Open video', icon: Video },
  video_note: { label: 'Open video message', icon: Video },
};

/** Fetched with the signed-in session, so there is no public address to leak. How it is shown depends on the type the server found in the content. */
function Preview({ file }: { file: TelegramFileItem }) {
  const q = useQuery({ queryKey: ['telegram-file', file.id], queryFn: ({ signal }) => apiBlob(`/telegram-files/${file.id}`, { signal }).then((r) => r.blob), staleTime: Infinity, gcTime: 60_000, retry: false });
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!q.data) return;
    const u = URL.createObjectURL(q.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [q.data]);

  if (q.isError) return <ErrorState title="Could not open the file" error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data || !url) return <Skeleton aria-busy className="h-64 w-full" />;
  const type = q.data.type;
  return (
    <div className="space-y-3">
      {type.startsWith('image/') ? (
        <img src={url} alt={file.fileName} className="mx-auto max-h-[60vh] rounded-lg border object-contain" />
      ) : type === 'application/pdf' ? (
        <iframe src={url} title={file.fileName} className="h-[60vh] w-full rounded-lg border bg-muted" />
      ) : type === 'audio/ogg' ? (
        <audio controls src={url} aria-label={file.fileName} className="w-full" />
      ) : (
        <p className="text-sm text-muted-foreground">This type of file cannot be shown here. Download it only if you expected it from this person.</p>
      )}
      <Button variant="outline" size="sm" onClick={() => saveBlob(q.data, file.fileName)}>
        <Download className="size-4" aria-hidden /> Download
      </Button>
    </div>
  );
}

export function TelegramFile({ file }: { file: TelegramFileItem }) {
  const [open, setOpen] = useState(false);
  const { label, icon: Icon } = ACTIONS[file.kind] ?? { label: 'Open file', icon: FileText };
  return (
    <>
      <Button variant="outline" size="sm" className="mt-1" onClick={() => setOpen(true)}>
        <Icon className="size-4" aria-hidden /> {label}
      </Button>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle className="pr-6 break-all">{file.fileName}</DialogTitle>
              <DialogDescription>Sent on Telegram{file.sizeBytes ? `, ${fileSize(file.sizeBytes)}` : ''}</DialogDescription>
            </DialogHeader>
            <Preview file={file} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
