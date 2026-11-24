import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Input, Select, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType, SorterResult } from 'antd/es/table/interface';
import type { TablePaginationConfig } from 'antd';
import { AlarmClock, Filter, Plus, RefreshCw, Search } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import PageHeader from '../../layout/PageHeader';
import { formatCalendarDate, formatDate, formatDateTime } from '../../lib/format';
import { can } from '../../lib/permissions';
import { INQUIRY_STATUS, type InquiryStatus } from '../../lib/workflow';
import { StatusTag } from '../shared/common';
import { travellers, useInquiries, type InquiryListItem, type InquiryListParams } from './api';

const PAGE_SIZE = 20;

const STATUS_OPTIONS = [{ value: '', label: 'All statuses' }, ...(Object.keys(INQUIRY_STATUS) as InquiryStatus[]).map((s) => ({ value: s, label: INQUIRY_STATUS[s].label }))];

function readParams(sp: URLSearchParams): InquiryListParams {
  const n = (k: string) => (sp.get(k) ? Number(sp.get(k)) : undefined);
  return {
    q: sp.get('q') || undefined,
    status: (sp.get('status') as InquiryStatus) || undefined,
    assignedTo: sp.get('assignedTo') || undefined,
    followUpDue: sp.get('followUpDue') === 'true' ? 'true' : undefined,
    overdue: sp.get('overdue') === 'true' ? 'true' : undefined,
    sort: sp.get('sort') || undefined,
    page: n('page'),
    pageSize: n('pageSize'),
  };
}
function writeParams(p: InquiryListParams): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '' && v !== null) sp.set(k, String(v));
  return sp;
}

export default function InquiryListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const params = useMemo(() => readParams(sp), [sp]);
  const canCreate = can(user?.role, 'INQUIRIES', 'CREATE');
  const isAgent = user?.role === 'SALES_AGENT';
  const { data, isPending, isFetching, isError, error, refetch } = useInquiries({ ...params, pageSize: params.pageSize ?? PAGE_SIZE });

  const update = (patch: Partial<InquiryListParams>, resetPage = true) =>
    setSp(writeParams({ ...params, ...patch, ...(resetPage ? { page: undefined } : {}) }), { replace: true });

  const [q, setQ] = useState(params.q ?? '');
  useEffect(() => setQ(params.q ?? ''), [params.q]);
  useEffect(() => {
    const t = setTimeout(() => q.trim() !== (params.q ?? '') && update({ q: q.trim() || undefined }), 350);
    return () => clearTimeout(t);
  }, [q]);

  const filtered = !!(params.q || params.status || params.assignedTo || params.followUpDue || params.overdue);
  const [sortField, sortDir] = (params.sort ?? 'createdAt:desc').split(':');
  const order = (f: string) => (sortField === f ? (sortDir === 'asc' ? 'ascend' : 'descend') : null);

  const assigneeOptions = [
    { value: '', label: 'Anyone' },
    { value: 'me', label: 'Assigned to me' },
    { value: 'unassigned', label: 'Unassigned' },
  ];

  const columns: ColumnsType<InquiryListItem> = [
    {
      title: 'Inquiry',
      key: 'reference',
      render: (_, i) => (
        <div>
          <Link to={`/inquiries/${i.id}`} style={{ fontWeight: 600 }}>{i.reference}</Link>
          <div style={{ color: '#64748b', fontSize: 13 }}>{formatDate(i.createdAt)}</div>
        </div>
      ),
    },
    {
      title: 'Customer',
      key: 'customer',
      render: (_, i) => (
        <div>
          <Link to={`/customers/${i.customer.id}`}>{i.customer.fullName}</Link>
          <div style={{ color: '#64748b', fontSize: 13 }}>{i.customer.phone}</div>
        </div>
      ),
    },
    {
      title: 'Trip',
      key: 'travelDate',
      sorter: true,
      sortOrder: order('travelDate'),
      render: (_, i) => (
        <div>
          <div style={{ fontWeight: 500 }}>{i.origin} → {i.destination}{i.tripType === 'RETURN' ? ' → ' + i.origin : ''}</div>
          <div style={{ color: '#64748b', fontSize: 13 }}>
            {formatCalendarDate(i.travelDate)}{i.returnDate ? ` – ${formatCalendarDate(i.returnDate)}` : ''} · {travellers(i)}
          </div>
        </div>
      ),
    },
    { title: 'Status', key: 'status', render: (_, i) => <StatusTag value={i.status} table={INQUIRY_STATUS} /> },
    {
      title: 'Agent',
      key: 'agent',
      responsive: ['md'],
      render: (_, i) => i.agent?.name ?? <span style={{ color: '#94a3b8' }}>Unassigned</span>,
    },
    {
      title: 'Follow-up',
      key: 'nextFollowUpAt',
      sorter: true,
      sortOrder: order('nextFollowUpAt'),
      responsive: ['lg'],
      render: (_, i) => (
        <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          {i.nextFollowUpAt ? formatDateTime(i.nextFollowUpAt) : <span style={{ color: '#94a3b8' }}>—</span>}
          {i.isFollowUpDue && <Tag color="orange" icon={<AlarmClock size={11} style={{ marginRight: 4 }} />}>Due</Tag>}
          {i.isOverdue && <Tag color="red">Overdue</Tag>}
        </span>
      ),
    },
    {
      title: 'Options / sale',
      key: 'options',
      align: 'center',
      responsive: ['lg'],
      render: (_, i) => (i.sale ? <Link to={`/sales/${i.sale.id}`}>{i.sale.reference}</Link> : i._count.options),
    },
  ];

  const onChange = (pg: TablePaginationConfig, _f: unknown, sorter: SorterResult<InquiryListItem> | SorterResult<InquiryListItem>[]) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    const sort = s?.columnKey && s.order ? `${String(s.columnKey)}:${s.order === 'ascend' ? 'asc' : 'desc'}` : undefined;
    update({ sort, page: sort !== params.sort ? undefined : pg.current, pageSize: pg.pageSize !== PAGE_SIZE ? pg.pageSize : undefined }, false);
  };

  return (
    <>
      <PageHeader
        title="Inquiries"
        subtitle={isAgent ? 'Your inquiries and the unassigned ones you can pick up.' : 'Every travel request, from first contact to sale.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Inquiries' }]}
        actions={
          <>
            <Tooltip title="Refresh">
              <Button aria-label="Refresh inquiries" icon={<RefreshCw size={16} className={isFetching ? 'spin' : undefined} />} onClick={() => refetch()} />
            </Tooltip>
            {canCreate && (
              <Button type="primary" icon={<Plus size={16} />} onClick={() => navigate('/inquiries/new')} style={{ background: '#f97316', borderColor: '#f97316' }}>
                New inquiry
              </Button>
            )}
          </>
        }
      />

      <Card className="modern-card" styles={{ body: { padding: 16 } }} style={{ marginBottom: 16 }}>
        <div className="filter-grid" role="search">
          <Input className="filter-search" allowClear prefix={<Search size={16} color="#94a3b8" aria-hidden />} placeholder="Search reference, customer name or phone" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} aria-label="Search inquiries" />
          <Select value={params.status ?? ''} options={STATUS_OPTIONS} onChange={(v) => update({ status: (v || undefined) as InquiryStatus })} aria-label="Filter by status" />
          <Select value={params.assignedTo ?? ''} options={assigneeOptions} onChange={(v) => update({ assignedTo: v || undefined })} aria-label="Filter by assignee" />
          <Select
            value={params.overdue ? 'overdue' : params.followUpDue ? 'due' : ''}
            options={[{ value: '', label: 'Any follow-up' }, { value: 'due', label: 'Follow-up due' }, { value: 'overdue', label: 'Overdue' }]}
            onChange={(v) => update({ followUpDue: v === 'due' ? 'true' : undefined, overdue: v === 'overdue' ? 'true' : undefined })}
            aria-label="Filter by follow-up"
          />
          <Button icon={<Filter size={16} />} disabled={!filtered} onClick={() => { setQ(''); setSp(new URLSearchParams(), { replace: true }); }}>Clear filters</Button>
        </div>
      </Card>

      {isError ? (
        <Alert type="error" showIcon message="Could not load inquiries" description={(error as Error)?.message} action={<Button size="small" onClick={() => refetch()}>Retry</Button>} />
      ) : (
        <Card className="modern-card" styles={{ body: { padding: 0 } }}>
          <Table<InquiryListItem>
            rowKey="id"
            columns={columns}
            dataSource={data?.data}
            loading={isPending || isFetching}
            onChange={onChange}
            scroll={{ x: 820 }}
            onRow={(i) => ({ onDoubleClick: () => navigate(`/inquiries/${i.id}`) })}
            // Inquiries have a numeric `children` (child passengers); antd would otherwise read it as nested rows.
            expandable={{ childrenColumnName: '__noNestedRows' }}
            locale={{
              emptyText: isPending ? ' ' : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filtered ? 'No inquiries match these filters' : 'No inquiries yet'}>
                  {!filtered && canCreate && <Button type="primary" onClick={() => navigate('/inquiries/new')}>Record the first inquiry</Button>}
                </Empty>
              ),
            }}
            pagination={{
              current: data?.page ?? 1,
              pageSize: params.pageSize ?? PAGE_SIZE,
              total: data?.total ?? 0,
              showSizeChanger: true,
              pageSizeOptions: ['10', '20', '50', '100'],
              showTotal: (t, [a, b]) => <span style={{ color: '#64748b', fontSize: 13 }}>Showing <b>{a}–{b}</b> of <b>{t}</b></span>,
              style: { padding: '12px 16px', margin: 0 },
            }}
          />
        </Card>
      )}
    </>
  );
}
