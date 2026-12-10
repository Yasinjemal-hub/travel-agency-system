import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  LifeBuoy,
  Plus,
  Search,
  MessageSquare,
  CheckCircle2,
  Send,
  Loader2,
  ChevronRight,
  ArrowLeft,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { EmptyState, ErrorState } from '@/components/app/States';
import { formatDateTime, formatCalendarDate } from '@/lib/format';
import { portalFetch } from './portalApi';
import { PortalSupportCaseSummary, PortalSupportCaseDetail, PortalBooking } from './portalTypes';
import { toast } from 'sonner';

export default function PortalSupportPage() {
  const qc = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);

  // New Case Dialog State
  const [isNewDialogOpen, setIsNewDialogOpen] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newPriority, setNewPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');
  const [newSaleId, setNewSaleId] = useState<string>('NONE');

  // Reply State
  const [replyBody, setReplyBody] = useState('');

  // Fetch support cases list
  const { data: cases, isLoading, error, refetch } = useQuery<PortalSupportCaseSummary[]>({
    queryKey: ['portal', 'support-cases'],
    queryFn: () => portalFetch<PortalSupportCaseSummary[]>('/portal/support-cases'),
  });

  // Fetch bookings for linking to a support ticket
  const { data: bookings } = useQuery<PortalBooking[]>({
    queryKey: ['portal', 'bookings'],
    queryFn: () => portalFetch<PortalBooking[]>('/portal/bookings'),
  });

  // Fetch active case detail
  const { data: activeCase, isLoading: isCaseDetailLoading } = useQuery<PortalSupportCaseDetail>({
    queryKey: ['portal', 'support-case', selectedCaseId],
    queryFn: () => portalFetch<PortalSupportCaseDetail>(`/portal/support-cases/${selectedCaseId}`),
    enabled: !!selectedCaseId,
  });

  // Mutation: Create Support Case
  const createCaseMutation = useMutation({
    mutationFn: (body: {
      subject: string;
      description: string;
      priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
      saleId?: string;
    }) =>
      portalFetch('/portal/support-cases', {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Support ticket created successfully');
      setIsNewDialogOpen(false);
      setNewSubject('');
      setNewDescription('');
      setNewPriority('MEDIUM');
      setNewSaleId('NONE');
      qc.invalidateQueries({ queryKey: ['portal', 'support-cases'] });
      qc.invalidateQueries({ queryKey: ['portal', 'dashboard'] });
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to create support ticket');
    },
  });

  // Mutation: Post Reply
  const replyMutation = useMutation({
    mutationFn: ({ caseId, body }: { caseId: string; body: string }) =>
      portalFetch(`/portal/support-cases/${caseId}/reply`, {
        method: 'POST',
        body: { body },
      }),
    onSuccess: () => {
      toast.success('Reply submitted');
      setReplyBody('');
      qc.invalidateQueries({ queryKey: ['portal', 'support-case', selectedCaseId] });
      qc.invalidateQueries({ queryKey: ['portal', 'support-cases'] });
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to submit reply');
    },
  });

  const handleCreateCase = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubject.trim() || newSubject.trim().length < 3) {
      toast.error('Subject must be at least 3 characters');
      return;
    }
    if (!newDescription.trim() || newDescription.trim().length < 5) {
      toast.error('Description must be at least 5 characters');
      return;
    }

    createCaseMutation.mutate({
      subject: newSubject.trim(),
      description: newDescription.trim(),
      priority: newPriority,
      saleId: newSaleId !== 'NONE' ? newSaleId : undefined,
    });
  };

  const handleSendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCaseId || !replyBody.trim()) return;
    replyMutation.mutate({ caseId: selectedCaseId, body: replyBody.trim() });
  };

  // Filter cases
  const filteredCases = useMemo(() => {
    if (!cases) return [];
    return cases.filter((c) => {
      const matchSearch =
        c.subject.toLowerCase().includes(searchTerm.toLowerCase()) ||
        c.caseNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (c.bookingReference && c.bookingReference.toLowerCase().includes(searchTerm.toLowerCase())) ||
        c.category.toLowerCase().includes(searchTerm.toLowerCase());

      const matchStatus =
        statusFilter === 'ALL' ||
        (statusFilter === 'OPEN' && (c.status === 'OPEN' || !['RESOLVED', 'CLOSED'].includes(c.status))) ||
        (statusFilter === 'RESOLVED' && (c.status === 'RESOLVED' || c.status === 'CLOSED'));

      return matchSearch && matchStatus;
    });
  }, [cases, searchTerm, statusFilter]);

  const priorityBadge = (priority: string) => {
    switch (priority.toUpperCase()) {
      case 'URGENT':
        return <Badge className="bg-red-50 text-red-700 border-red-200">Urgent</Badge>;
      case 'HIGH':
        return <Badge className="bg-orange-50 text-orange-700 border-orange-200">High</Badge>;
      case 'LOW':
        return <Badge className="bg-slate-50 text-slate-600 border-slate-200">Low</Badge>;
      default:
        return <Badge className="bg-blue-50 text-blue-700 border-blue-200">Normal</Badge>;
    }
  };

  const statusBadge = (status: string) => {
    switch (status.toUpperCase()) {
      case 'OPEN':
        return <Badge className="bg-blue-100 text-blue-800 border-blue-200">New</Badge>;
      case 'ASSIGNED':
        return <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200">Assigned</Badge>;
      case 'WAITING_FOR_CUSTOMER':
        return <Badge className="bg-purple-100 text-purple-800 border-purple-200">Waiting for you</Badge>;
      case 'IN_PROGRESS':
        return <Badge className="bg-amber-100 text-amber-800 border-amber-200">In Progress</Badge>;
      case 'RESOLVED':
        return <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">Resolved</Badge>;
      case 'CLOSED':
        return <Badge className="bg-slate-100 text-slate-700 border-slate-200">Closed</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#102A43]">Support & Assistance</h1>
          <p className="text-sm text-slate-500">
            Submit service requests, inquire about existing bookings, and track resolution updates.
          </p>
        </div>

        <Dialog open={isNewDialogOpen} onOpenChange={setIsNewDialogOpen}>
          <DialogTrigger asChild>
            <Button className="bg-[#1769AA] text-white hover:bg-[#1769AA]/90 gap-1.5 shadow-sm">
              <Plus className="h-4 w-4" /> New Support Ticket
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="text-[#102A43]">Open a Support Ticket</DialogTitle>
              <DialogDescription>
                Describe your question or issue in detail. Our customer service team will respond promptly.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreateCase} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">Subject</label>
                <Input
                  placeholder="e.g. Flight baggage inquiry, seat change request..."
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">Priority</label>
                  <Select value={newPriority} onValueChange={(val: any) => setNewPriority(val)}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select priority" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="LOW">Low</SelectItem>
                      <SelectItem value="MEDIUM">Medium</SelectItem>
                      <SelectItem value="HIGH">High</SelectItem>
                      <SelectItem value="URGENT">Urgent</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700">Related Booking (Optional)</label>
                  <Select value={newSaleId} onValueChange={setNewSaleId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select booking" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NONE">None / General</SelectItem>
                      {bookings?.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.reference} {b.pnr ? `(PNR: ${b.pnr})` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">Description</label>
                <Textarea
                  placeholder="Provide any relevant flight numbers, passenger names, or specifics..."
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  rows={4}
                  required
                />
              </div>

              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsNewDialogOpen(false)}
                  disabled={createCaseMutation.isPending}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="bg-[#1769AA] text-white hover:bg-[#1769AA]/90"
                  disabled={createCaseMutation.isPending}
                >
                  {createCaseMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Submitting...
                    </>
                  ) : (
                    'Submit Ticket'
                  )}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* Main View: If a ticket is selected, display ticket details & replies */}
      {selectedCaseId ? (
        <div className="space-y-6">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelectedCaseId(null)}
            className="text-slate-600 hover:text-slate-900 gap-1.5 -ml-2"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Support Tickets
          </Button>

          {isCaseDetailLoading || !activeCase ? (
            <Skeleton className="h-96 w-full rounded-xl bg-slate-200" />
          ) : (
            <div className="grid gap-6 lg:grid-cols-3">
              {/* Left / Center 2 cols: Thread */}
              <div className="lg:col-span-2 space-y-4">
                {/* Header Card */}
                <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div>
                      <span className="font-mono text-xs text-slate-400">Case #{activeCase.caseNumber}</span>
                      <h2 className="text-lg font-bold text-slate-900 mt-0.5">{activeCase.subject}</h2>
                    </div>
                    <div className="flex items-center gap-2">
                      {priorityBadge(activeCase.priority)}
                      {statusBadge(activeCase.status)}
                    </div>
                  </div>

                  {/* Initial Description */}
                  <div className="mt-4 text-sm text-slate-700 leading-relaxed bg-slate-50/70 p-4 rounded-lg">
                    <p className="font-semibold text-slate-800 text-xs uppercase tracking-wider mb-1">Original Request:</p>
                    {activeCase.description}
                  </div>

                  {activeCase.resolution && (
                    <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                      <div className="flex items-center gap-2 font-semibold">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Official Resolution
                      </div>
                      <p className="mt-1 text-xs text-emerald-800">{activeCase.resolution}</p>
                    </div>
                  )}
                </div>

                {/* Conversation Messages */}
                <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
                  <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-[#1769AA]" /> Communication History
                  </h3>

                  {activeCase.messages.length === 0 ? (
                    <div className="text-center py-6 text-sm text-slate-400">
                      No customer service responses yet. An agent is reviewing your ticket.
                    </div>
                  ) : (
                    <div className="space-y-3 pt-2">
                      {activeCase.messages.map((m) => (
                        <div
                          key={m.id}
                          className="rounded-lg border border-slate-200 bg-slate-50/50 p-4 text-sm space-y-1.5"
                        >
                          <div className="flex items-center justify-between text-xs text-slate-400">
                            <span className="font-medium text-slate-700">Support Team / Customer Response</span>
                            <span>{formatDateTime(m.createdAt)}</span>
                          </div>
                          <p className="text-slate-800 whitespace-pre-wrap">{m.body}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Reply Input */}
                  {activeCase.status !== 'CLOSED' ? (
                    <form onSubmit={handleSendReply} className="pt-4 border-t border-slate-100 space-y-3">
                      <Textarea
                        placeholder="Type your message or follow-up question here..."
                        value={replyBody}
                        onChange={(e) => setReplyBody(e.target.value)}
                        rows={3}
                        className="bg-white border-slate-200 focus-visible:ring-[#1769AA]"
                      />
                      <div className="flex justify-end">
                        <Button
                          type="submit"
                          className="bg-[#1769AA] text-white hover:bg-[#1769AA]/90 gap-1.5"
                          disabled={replyMutation.isPending || !replyBody.trim()}
                        >
                          {replyMutation.isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Send className="h-4 w-4" />
                          )}
                          Send Reply
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="rounded-lg bg-slate-100 p-3 text-center text-xs text-slate-500">
                      This ticket is closed. If you require further assistance, please open a new ticket.
                    </div>
                  )}
                </div>
              </div>

              {/* Right Col: Metadata sidebar */}
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 text-xs">
                  <h4 className="font-bold text-slate-800 text-sm">Ticket Details</h4>
                  <div className="space-y-2.5 pt-1 text-slate-600">
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-slate-400">Category:</span>
                      <span className="font-medium text-slate-800">{activeCase.category}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-slate-400">Linked Booking:</span>
                      <span className="font-medium text-[#1769AA]">
                        {activeCase.bookingReference || 'None'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-slate-400">Created:</span>
                      <span className="font-medium text-slate-800">
                        {formatDateTime(activeCase.createdAt)}
                      </span>
                    </div>
                    {activeCase.resolvedAt && (
                      <div className="flex justify-between py-1 border-b border-slate-100">
                        <span className="text-slate-400">Resolved:</span>
                        <span className="font-medium text-slate-800">
                          {formatDateTime(activeCase.resolvedAt)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-4 text-xs text-blue-900 space-y-1">
                  <p className="font-semibold text-[#1769AA]">Assigned Travel Agents</p>
                  <p className="text-slate-600">
                    Your assigned travel agent is notified as soon as you reply to this ticket. Normal response time is within 2 to 4 business hours.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* List View */
        <div className="space-y-4">
          {/* Controls: Search and Status Tabs */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                placeholder="Search ticket number, subject, booking..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-9 bg-white border-slate-200 focus-visible:ring-[#1769AA]"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setStatusFilter('ALL')}
                className={`text-xs px-3 h-8 ${statusFilter === 'ALL' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
              >
                All ({cases?.length || 0})
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setStatusFilter('OPEN')}
                className={`text-xs px-3 h-8 ${statusFilter === 'OPEN' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Open / Active
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setStatusFilter('RESOLVED')}
                className={`text-xs px-3 h-8 ${statusFilter === 'RESOLVED' ? 'bg-[#102A43] text-white hover:bg-[#102A43]/90' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Resolved & Closed
              </Button>
            </div>
          </div>

          {/* List Content */}
          {isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-24 w-full rounded-xl bg-slate-200" />
              ))}
            </div>
          ) : error ? (
            <ErrorState title="Unable to load support tickets" error={error} onRetry={() => refetch()} />
          ) : filteredCases.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-sm">
              <EmptyState
                icon={<LifeBuoy className="h-10 w-10 text-slate-400" />}
                title={searchTerm ? 'No matching tickets found' : 'No support tickets'}
                description={
                  searchTerm
                    ? 'Try searching with a different ticket number or keyword.'
                    : 'Need assistance with a flight or booking? Open a ticket anytime.'
                }
              />
            </div>
          ) : (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              {filteredCases.map((c) => (
                <div
                  key={c.id}
                  onClick={() => setSelectedCaseId(c.id)}
                  className="group flex flex-col sm:flex-row sm:items-center justify-between p-4 sm:p-5 hover:bg-slate-50/80 transition-colors cursor-pointer gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500">
                        #{c.caseNumber}
                      </span>
                      {priorityBadge(c.priority)}
                      {statusBadge(c.status)}
                      {c.bookingReference && (
                        <Badge variant="outline" className="text-[10px] text-slate-600 border-slate-200">
                          Booking: {c.bookingReference}
                        </Badge>
                      )}
                    </div>
                    <h3 className="font-semibold text-slate-900 group-hover:text-[#1769AA] transition-colors text-base truncate">
                      {c.subject}
                    </h3>
                    <div className="flex items-center gap-3 text-xs text-slate-400">
                      <span>Category: {c.category}</span>
                      <span>•</span>
                      <span>Submitted: {formatCalendarDate(c.createdAt)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 self-end sm:self-center">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-[#1769AA] group-hover:translate-x-0.5 transition-transform p-0 h-auto font-medium"
                    >
                      View Ticket <ChevronRight className="h-4 w-4 ml-1" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
