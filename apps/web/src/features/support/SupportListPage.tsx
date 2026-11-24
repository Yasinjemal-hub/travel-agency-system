import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Input, Select, Table, Tooltip } from 'antd';
import type { ColumnsType, SorterResult } from 'antd/es/table/interface';
import type { TablePaginationConfig } from 'antd';
import { Filter, Plus, RefreshCw, Search } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import PageHeader from '../../layout/PageHeader';
import { formatDateTime } from '../../lib/format';
import { can } from '../../lib/permissions';
import { CASE_PRIORITY, CASE_STATUS, type CasePriority, type CaseStatus } from '../../lib/workflow';
import { StatusTag } from '../shared/common';
import { useCases, useCategories, type CaseListItem, type CaseListParams } from './api';

const PAGE_SIZE = 20;

function readParams(sp: URLSearchParams): CaseListParams {
  const n = (k: string) => (sp.get(k) ? Number(sp.get(k)) : undefined);
  const open = sp.get('open');
  return {
    q: sp.get('q') || undefined,
    status: (sp.get('status') as CaseStatus) || undefined,
    priority: (sp.get('priority') as CasePriority) || undefined,
    categoryId: sp.get('categoryId') || undefined,
    assignedTo: sp.get('assignedTo') || undefined,
    // Open cases are the default view; "all" is stored explicitly.
    open: open === 'all' ? undefined : open === 'false' ? 'false' : 'true',
    sort: sp.get('sort') || undefined,
    page: n('page'),
    pageSize: n('pageSize'),
  };
}
const writeParams = (p: CaseListParams & { openView?: string }) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    if (k === 'open' || k === 'openView' || v === undefined || v === '') continue;
    sp.set(k, String(v));
  }
  if (p.openView && p.openView !== 'true') sp.set('open', p.openView);
  return sp;
};

export default function SupportListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const params = useMemo(() => readParams(sp), [sp]);
  const openView = sp.get('open') ?? 'true';
  const canCreate = can(user?.role, 'SUPPORT', 'CREATE');
  const categories = useCategories();
  const { data, isPending, isFetching, isError, error, refetch } = useCases({ ...params, pageSize: params.pageSize ?? PAGE_SIZE });

  const update = (patch: Partial<CaseListParams> & { openView?: string }, resetPage = true) =>
    setSp(writeParams({ ...params, openView, ...patch, ...(resetPage ? { page: undefined } : {}) }), { replace: true });
  const [q, setQ] = useState(params.q ?? '');
  useEffect(() => setQ(params.q ?? ''), [params.q]);
  useEffect(() => {
    const t = setTimeout(() => q.trim() !== (params.q ?? '') && update({ q: q.trim() || undefined }), 350);
    return () => clearTimeout(t);
  }, [q]);

  const filtered = !!(params.q || params.status || params.priority || params.categoryId || params.assignedTo || openView !== 'true');
  const [sortField, sortDir] = (params.sort ?? 'createdAt:desc').split(':');
  const order = (f: string) => (sortField === f ? (sortDir === 'asc' ? 'ascend' : 'descend') : null);

  const columns: ColumnsType<CaseListItem> = [
    {
      title: 'Case',
      key: 'caseNumber',
      sorter: true,
      sortOrder: order('caseNumber'),
      render: (_, c) => (
        <div style={{ maxWidth: 360 }}>
          <Link to={`/support/${c.id}`} style={{ fontWeight: 600 }}>{c.caseNumber}</Link>
          <div style={{ color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.subject}>{c.subject}</div>
        </div>
      ),
    },
    {
      title: 'Customer',
      key: 'customer',
      render: (_, c) => (
        <div>
          <Link to={`/customers/${c.customer.id}`}>{c.customer.fullName}</Link>
          {c.sale && <div style={{ fontSize: 13 }}><Link to={`/sales/${c.sale.id}`}>{c.sale.reference}</Link></div>}
        </div>
      ),
    },
    { title: 'Priority', key: 'priority', sorter: true, sortOrder: order('priority'), render: (_, c) => <StatusTag value={c.priority} table={CASE_PRIORITY} /> },
    { title: 'Status', key: 'status', sorter: true, sortOrder: order('status'), render: (_, c) => <StatusTag value={c.status} table={CASE_STATUS} /> },
    { title: 'Category', key: 'category', responsive: ['lg'], render: (_, c) => c.category?.name ?? '—' },
    { title: 'Assigned to', key: 'assignee', responsive: ['md'], render: (_, c) => c.assignee?.name ?? <span style={{ color: '#b45309', fontWeight: 500 }}>Unassigned</span> },
    { title: 'Opened', key: 'createdAt', sorter: true, sortOrder: order('createdAt'), responsive: ['lg'], render: (_, c) => <span style={{ color: '#64748b', fontSize: 13 }}>{formatDateTime(c.createdAt)}</span> },
  ];

  const onChange = (pg: TablePaginationConfig, _f: unknown, sorter: SorterResult<CaseListItem> | SorterResult<CaseListItem>[]) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    const sort = s?.columnKey && s.order ? `${String(s.columnKey)}:${s.order === 'ascend' ? 'asc' : 'desc'}` : undefined;
    update({ sort, page: sort !== params.sort ? undefined : pg.current, pageSize: pg.pageSize !== PAGE_SIZE ? pg.pageSize : undefined }, false);
  };

  return (
    <>
      <PageHeader
        title="Support cases"
        subtitle="Customer problems from report to resolution."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Support cases' }]}
        actions={
          <>
            <Tooltip title="Refresh">
              <Button aria-label="Refresh cases" icon={<RefreshCw size={16} className={isFetching ? 'spin' : undefined} />} onClick={() => refetch()} />
            </Tooltip>
            {canCreate && (
              <Button type="primary" icon={<Plus size={16} />} onClick={() => navigate('/support/new')} style={{ background: '#f97316', borderColor: '#f97316' }}>New case</Button>
            )}
          </>
        }
      />

      <Card className="modern-card" styles={{ body: { padding: 16 } }} style={{ marginBottom: 16 }}>
        <div className="filter-grid" role="search">
          <Input className="filter-search" allowClear prefix={<Search size={16} color="#94a3b8" aria-hidden />} placeholder="Search case number, subject or customer" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} aria-label="Search cases" />
          <Select
            value={openView}
            options={[{ value: 'true', label: 'Open cases' }, { value: 'false', label: 'Resolved & closed' }, { value: 'all', label: 'All cases' }]}
            onChange={(v) => update({ openView: v, status: undefined })}
            aria-label="Open or finished"
          />
          <Select
            value={params.status ?? ''}
            options={[{ value: '', label: 'Any status' }, ...(Object.keys(CASE_STATUS) as CaseStatus[]).map((s) => ({ value: s, label: CASE_STATUS[s].label }))]}
            onChange={(v) => update({ status: (v || undefined) as CaseStatus, openView: v ? 'all' : openView })}
            aria-label="Filter by status"
          />
          <Select value={params.priority ?? ''} options={[{ value: '', label: 'Any priority' }, ...(Object.keys(CASE_PRIORITY) as CasePriority[]).map((p) => ({ value: p, label: CASE_PRIORITY[p].label }))]} onChange={(v) => update({ priority: (v || undefined) as CasePriority })} aria-label="Filter by priority" />
          <Select value={params.categoryId ?? ''} loading={categories.isLoading} options={[{ value: '', label: 'Any category' }, ...(categories.data?.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} onChange={(v) => update({ categoryId: v || undefined })} aria-label="Filter by category" />
          <Select value={params.assignedTo ?? ''} options={[{ value: '', label: 'Anyone' }, { value: 'me', label: 'Assigned to me' }, { value: 'unassigned', label: 'Unassigned' }]} onChange={(v) => update({ assignedTo: v || undefined })} aria-label="Filter by assignee" />
          <Button icon={<Filter size={16} />} disabled={!filtered} onClick={() => { setQ(''); setSp(new URLSearchParams(), { replace: true }); }}>Clear filters</Button>
        </div>
      </Card>

      {isError ? (
        <Alert type="error" showIcon message="Could not load support cases" description={(error as Error)?.message} action={<Button size="small" onClick={() => refetch()}>Retry</Button>} />
      ) : (
        <Card className="modern-card" styles={{ body: { padding: 0 } }}>
          <Table<CaseListItem>
            rowKey="id"
            columns={columns}
            dataSource={data?.data}
            loading={isPending || isFetching}
            onChange={onChange}
            scroll={{ x: 820 }}
            onRow={(c) => ({ onDoubleClick: () => navigate(`/support/${c.id}`) })}
            locale={{ emptyText: isPending ? ' ' : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filtered ? 'No cases match these filters' : 'No open support cases'} /> }}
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
