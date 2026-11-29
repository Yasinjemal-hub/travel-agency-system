import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  Bell, 
  CheckCheck, 
  Mail, 
  Send, 
  Smartphone, 
  Check, 
  Clock, 
  Info,
  CreditCard,
  Plane
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/app/States';
import { formatDateTime } from '@/lib/format';
import { portalFetch } from './portalApi';
import { PortalNotification } from './portalTypes';
import { toast } from 'sonner';

export default function PortalNotificationsPage() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<'ALL' | 'UNREAD'>('ALL');

  const { data: notifications, isLoading, error, refetch } = useQuery<PortalNotification[]>({
    queryKey: ['portal', 'notifications'],
    queryFn: () => portalFetch<PortalNotification[]>('/portal/notifications'),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) =>
      portalFetch(`/portal/notifications/${id}/read`, {
        method: 'PATCH',
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['portal', 'notifications'] });
      qc.invalidateQueries({ queryKey: ['portal', 'dashboard'] });
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to mark notification as read');
    },
  });

  const markAllMutation = useMutation({
    mutationFn: async (unreadIds: string[]) => {
      await Promise.all(
        unreadIds.map((id) =>
          portalFetch(`/portal/notifications/${id}/read`, {
            method: 'PATCH',
          }),
        ),
      );
    },
    onSuccess: () => {
      toast.success('All notifications marked as read');
      qc.invalidateQueries({ queryKey: ['portal', 'notifications'] });
      qc.invalidateQueries({ queryKey: ['portal', 'dashboard'] });
    },
  });

  const unreadItems = useMemo(() => {
    return notifications?.filter((n) => !n.isRead) || [];
  }, [notifications]);

  const filteredNotifications = useMemo(() => {
    if (!notifications) return [];
    if (filter === 'UNREAD') {
      return notifications.filter((n) => !n.isRead);
    }
    return notifications;
  }, [notifications, filter]);

  const channelIcon = (channel: string) => {
    switch (channel.toUpperCase()) {
      case 'EMAIL':
        return <Mail className="h-4 w-4 text-blue-500" />;
      case 'TELEGRAM':
        return <Send className="h-4 w-4 text-sky-500" />;
      case 'SMS':
        return <Smartphone className="h-4 w-4 text-emerald-500" />;
      default:
        return <Bell className="h-4 w-4 text-slate-500" />;
    }
  };

  const typeIcon = (type: string) => {
    switch (type.toUpperCase()) {
      case 'PAYMENT':
      case 'PAYMENT_REMINDER':
      case 'PAYMENT_RECEIVED':
        return <CreditCard className="h-4 w-4 text-emerald-600" />;
      case 'FLIGHT':
      case 'BOOKING_CONFIRMED':
      case 'TICKET_ISSUED':
        return <Plane className="h-4 w-4 text-[#1769AA]" />;
      default:
        return <Info className="h-4 w-4 text-slate-600" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#102A43]">Notifications</h1>
          <p className="text-sm text-slate-500">
            Real-time delivery status for flight confirmations, itinerary updates, and payment alerts.
          </p>
        </div>

        {unreadItems.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => markAllMutation.mutate(unreadItems.map((u) => u.id))}
            disabled={markAllMutation.isPending}
            className="gap-1.5 border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <CheckCheck className="h-4 w-4 text-[#1769AA]" /> Mark all as read
          </Button>
        )}
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 shadow-sm w-fit">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setFilter('ALL')}
          className={`text-xs px-3 h-8 ${filter === 'ALL' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
        >
          All ({notifications?.length || 0})
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setFilter('UNREAD')}
          className={`text-xs px-3 h-8 ${filter === 'UNREAD' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
        >
          Unread ({unreadItems.length})
        </Button>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl bg-slate-200" />
          ))}
        </div>
      ) : error ? (
        <ErrorState title="Unable to load notifications" error={error} onRetry={() => refetch()} />
      ) : filteredNotifications.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-sm">
          <EmptyState
            icon={<Bell className="h-10 w-10 text-slate-400" />}
            title={filter === 'UNREAD' ? 'No unread notifications' : 'No notifications'}
            description="You will receive alerts here when tickets are issued, flights are confirmed, or invoices are generated."
          />
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          {filteredNotifications.map((n) => (
            <div
              key={n.id}
              className={`flex flex-col sm:flex-row sm:items-start justify-between p-4 sm:p-5 transition-colors gap-4 ${
                !n.isRead ? 'bg-sky-50/40 hover:bg-sky-50/60' : 'hover:bg-slate-50/80'
              }`}
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg mt-0.5 ${
                    !n.isRead ? 'bg-[#1769AA]/15 text-[#1769AA]' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {typeIcon(n.type)}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!n.isRead && (
                      <span className="h-2 w-2 rounded-full bg-[#1769AA] ring-2 ring-sky-200" />
                    )}
                    <h3
                      className={`text-sm ${
                        !n.isRead ? 'font-bold text-slate-900' : 'font-semibold text-slate-700'
                      }`}
                    >
                      {n.title}
                    </h3>
                    <Badge variant="outline" className="text-[10px] gap-1 px-1.5 py-0 border-slate-200">
                      {channelIcon(n.channel)}
                      <span className="capitalize">{n.channel.toLowerCase()}</span>
                    </Badge>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed break-words">{n.message}</p>

                  <div className="flex items-center gap-2 pt-1 text-[11px] text-slate-400">
                    <Clock className="h-3 w-3" />
                    <span>{formatDateTime(n.timestamp)}</span>
                    <span>•</span>
                    <span className="capitalize text-slate-500">{n.status.toLowerCase()}</span>
                  </div>
                </div>
              </div>

              {!n.isRead && (
                <div className="self-end sm:self-center shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => markReadMutation.mutate(n.id)}
                    disabled={markReadMutation.isPending}
                    className="text-xs text-[#1769AA] hover:bg-white hover:text-[#1769AA] h-8 px-2.5 font-medium"
                  >
                    <Check className="h-3.5 w-3.5 mr-1" /> Mark read
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
