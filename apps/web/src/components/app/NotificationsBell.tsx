import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { apiFetch } from '@/lib/api';
import { errorText } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { notificationHref } from './notificationLink';

interface StaffNotification {
  id: string;
  title: string;
  message: string;
  readAt: string | null;
  relatedType: string | null;
  relatedId: string | null;
  customerId: string | null;
  createdAt: string;
}
interface Inbox {
  data: StaffNotification[];
  total: number;
  unreadCount: number;
}

const KEY = ['notifications', 'bell'] as const;

/** Top-bar bell: unread count, the latest 8 in-app notifications, mark one / all as read. Refreshes every minute. */
export function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data, isLoading, isError } = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => apiFetch<Inbox>('/notifications', { query: { pageSize: 8 }, signal }),
    refetchInterval: 60_000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const readOne = useMutation({ mutationFn: (id: string) => apiFetch(`/notifications/${id}/read`, { method: 'PATCH' }), onSuccess: refresh });
  const readAll = useMutation({
    mutationFn: () => apiFetch('/notifications/read-all', { method: 'PATCH' }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorText(e, 'Could not mark notifications as read.')),
  });

  const unread = data?.unreadCount ?? 0;

  const openOne = (n: StaffNotification) => {
    if (!n.readAt) readOne.mutate(n.id);
    const href = notificationHref(n);
    setOpen(false);
    if (href) navigate(href);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
          <Bell className="size-5" />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-cta px-1 text-[10px] leading-none font-semibold text-cta-foreground tabular-nums">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,380px)] p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div>
            <p className="font-semibold text-navy">Notifications</p>
            <p className="text-xs text-muted-foreground">{unread ? `${unread} unread` : 'All caught up'}</p>
          </div>
          <Button variant="ghost" size="sm" disabled={!unread || readAll.isPending} onClick={() => readAll.mutate()}>
            <CheckCheck className="size-4" /> Mark all read
          </Button>
        </div>
        <ScrollArea className="max-h-96">
          {isLoading ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">Loading…</p>
          ) : isError ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">Notifications are unavailable right now.</p>
          ) : !data?.data.length ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">No notifications yet.</p>
          ) : (
            <ul className="divide-y">
              {data.data.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => openOne(n)} className={cn('flex w-full gap-3 px-4 py-3 text-left hover:bg-accent', !n.readAt && 'bg-blue-50/50')}>
                    <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-primary')} aria-hidden />
                    <span className="min-w-0">
                      <span className={cn('block text-sm', !n.readAt && 'font-semibold')}>{n.title}</span>
                      <span className="line-clamp-2 block text-sm text-muted-foreground">{n.message}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="sr-only">(unread)</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
