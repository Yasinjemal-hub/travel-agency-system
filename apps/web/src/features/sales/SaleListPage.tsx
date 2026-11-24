import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, DatePicker, Empty, Input, Select, Table, Tooltip } from 'antd';
import type { ColumnsType, SorterResult } from 'antd/es/table/interface';
import type { TablePaginationConfig } from 'antd';
import dayjs from 'dayjs';
import { Filter, Plus, RefreshCw, Search } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import PageHeader from '../../layout/PageHeader';
import { DATE_PICKER_FORMAT, formatCalendarDate, formatMoney } from '../../lib/format';
import { can } from '../../lib/permissions';
import { TICKET_STATUS, type TicketStatus } from '../../lib/workflow';
import { StatusTag } from '../shared/common';
import { useSales, type SaleListItem, type SaleListParams } from './api';

const PAGE_SIZE = 20;
const STATUS_OPTIONS = [{ value: '', label: 'All statuses' }, ...(Object.keys(TICKET_STATUS) as TicketStatus[]).map((s) => ({ value: s, label: TICKET_STATUS[s].label }))];

function readParams(sp: URLSearchParams): SaleListParams {
  const n = (k: string) => (sp.get(k) ? Number(sp.get(k)) : undefined);
  return {
    q: sp.get('q') || undefined,
    status: (sp.get('status') as TicketStatus) || undefined,
    salesAgentId: sp.get('salesAgentId') || undefined,
    saleDateFrom: sp.get('saleDateFrom') || undefined,
    saleDateTo: sp.get('saleDateTo') || undefined,
    sort: sp.get('sort') || undefined,
    page: n('page'),
    pageSize: n('pageSize'),
  };
}
const writeParams = (p: SaleListParams) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '') sp.set(k, String(v));
  return sp;
};

export default function SaleListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const params = useMemo(() => readParams(sp), [sp]);
  const canCreate = can(user?.role, 'SALES', 'CREATE');
  const isAgent = user?.role === 'SALES_AGENT';
  const { data, isPending, isFetching, isError, error, refetch } = useSales({ ...params, pageSize: params.pageSize ?? PAGE_SIZE });

  const update = (patch: Partial<SaleListParams>, resetPage = true) => setSp(writeParams({ ...params, ...patch, ...(resetPage ? { page: undefined } : {}) }), { replace: true });
  const [q, setQ] = useState(params.q ?? '');
  useEffect(() => setQ(params.q ?? ''), [params.q]);
  useEffect(() => {
    const t = setTimeout(() => q.trim() !== (params.q ?? '') && update({ q: q.trim() || undefined }), 350);
    return () => clearTimeout(t);
  }, [q]);

  const filtered = !!(params.q || params.status || params.salesAgentId || params.saleDateFrom || params.saleDateTo);
  const [sortField, sortDir] = (params.sort ?? 'createdAt:desc').split(':');
  const order = (f: string) => (sortField === f ? (sortDir === 'asc' ? 'ascend' : 'descend') : null);

  const columns: ColumnsType<SaleListItem> = [
    {
      title: 'Sale',
      key: 'saleDate',
      sorter: true,
      sortOrder: order('saleDate'),
      render: (_, s) => (
        <div>
          <Link to={`/sales/${s.id}`} style={{ fontWeight: 600 }}>{s.reference}</Link>
          <div style={{ color: '#64748b', fontSize: 13 }}>{formatCalendarDate(s.saleDate)}{s.pnr ? ` · PNR ${s.pnr}` : ''}</div>
        </div>
      ),
    },
    {
      title: 'Customer',
      key: 'customer',
      render: (_, s) => (
        <div>
          <Link to={`/customers/${s.customer.id}`}>{s.customer.fullName}</Link>
          <div style={{ color: '#64748b', fontSize: 13 }}>{s.customer.phone}</div>
        </div>
      ),
    },
    { title: 'Status', key: 'status', render: (_, s) => <StatusTag value={s.ticketStatus} table={TICKET_STATUS} /> },
    {
      title: 'Amount due',
      key: 'amountDue',
      align: 'right',
      sorter: true,
      sortOrder: order('amountDue'),
      render: (_, s) => <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{formatMoney(s.amountDue, s.currency)}</span>,
    },
    {
      title: 'Payment due',
      key: 'paymentDueDate',
      responsive: ['md'],
      render: (_, s) => {
        if (!s.paymentDueDate) return <span style={{ color: '#94a3b8' }}>—</span>;
        const late = s.paymentDueDate.slice(0, 10) < dayjs().format('YYYY-MM-DD') && (s.ticketStatus === 'RESERVED' || s.ticketStatus === 'PAYMENT_PENDING');
        return <span style={{ color: late ? '#dc2626' : undefined, fontWeight: late ? 600 : undefined }}>{formatCalendarDate(s.paymentDueDate)}{late ? ' · overdue' : ''}</span>;
      },
    },
    { title: 'Agent', key: 'agent', responsive: ['lg'], render: (_, s) => s.salesAgent?.name ?? '—' },
    { title: 'Pax', key: 'pax', align: 'center', responsive: ['lg'], render: (_, s) => s._count.passengers },
  ];

  const onChange = (pg: TablePaginationConfig, _f: unknown, sorter: SorterResult<SaleListItem> | SorterResult<SaleListItem>[]) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    const sort = s?.columnKey && s.order ? `${String(s.columnKey)}:${s.order === 'ascend' ? 'asc' : 'desc'}` : undefined;
    update({ sort, page: sort !== params.sort ? undefined : pg.current, pageSize: pg.pageSize !== PAGE_SIZE ? pg.pageSize : undefined }, false);
  };

  return (
    <>
      <PageHeader
        title="Sales"
        subtitle={isAgent ? 'Your bookings and what is still owed on them.' : 'Bookings, their payment status and what is still owed.'}
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Sales' }]}
        actions={
          <>
            <Tooltip title="Refresh">
              <Button aria-label="Refresh sales" icon={<RefreshCw size={16} className={isFetching ? 'spin' : undefined} />} onClick={() => refetch()} />
            </Tooltip>
            {canCreate && (
              <Tooltip title="For a booking that did not start as an inquiry. Most sales are created from an inquiry.">
                <Button type="primary" icon={<Plus size={16} />} onClick={() => navigate('/sales/new')} style={{ background: '#f97316', borderColor: '#f97316' }}>New sale</Button>
              </Tooltip>
            )}
          </>
        }
      />

      {!!data?.totalsByCurrency?.length && (
        <section aria-label="Totals" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 16, marginBottom: 16 }}>
          {data.totalsByCurrency.map((t) => (
            <div key={t.currency} className="stat-card">
              <div>
                <div className="stat-label">{filtered ? 'Matching sales' : 'All sales'} in {t.currency}</div>
                <div className="stat-value" style={{ fontSize: 22 }}>{formatMoney(t.amountDue, t.currency)}</div>
                <div className="stat-hint">{t.count} sale{t.count === 1 ? '' : 's'} · amount due before payments</div>
              </div>
            </div>
          ))}
        </section>
      )}

      <Card className="modern-card" styles={{ body: { padding: 16 } }} style={{ marginBottom: 16 }}>
        <div className="filter-grid" role="search">
          <Input className="filter-search" allowClear prefix={<Search size={16} color="#94a3b8" aria-hidden />} placeholder="Search reference, PNR, customer name or phone" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} aria-label="Search sales" />
          <Select value={params.status ?? ''} options={STATUS_OPTIONS} onChange={(v) => update({ status: (v || undefined) as TicketStatus })} aria-label="Filter by status" />
          {!isAgent && (
            <Select value={params.salesAgentId ?? ''} options={[{ value: '', label: 'Any agent' }, { value: 'me', label: 'My sales' }]} onChange={(v) => update({ salesAgentId: v || undefined })} aria-label="Filter by agent" />
          )}
          <DatePicker.RangePicker
            value={[params.saleDateFrom ? dayjs(params.saleDateFrom) : null, params.saleDateTo ? dayjs(params.saleDateTo) : null]}
            format={DATE_PICKER_FORMAT}
            placeholder={['Sold from', 'to']}
            allowEmpty={[true, true]}
            onChange={(r) => update({ saleDateFrom: r?.[0]?.format('YYYY-MM-DD'), saleDateTo: r?.[1]?.format('YYYY-MM-DD') })}
            style={{ width: '100%' }}
          />
          <Button icon={<Filter size={16} />} disabled={!filtered} onClick={() => { setQ(''); setSp(new URLSearchParams(), { replace: true }); }}>Clear filters</Button>
        </div>
      </Card>

      {isError ? (
        <Alert type="error" showIcon message="Could not load sales" description={(error as Error)?.message} action={<Button size="small" onClick={() => refetch()}>Retry</Button>} />
      ) : (
        <Card className="modern-card" styles={{ body: { padding: 0 } }}>
          <Table<SaleListItem>
            rowKey="id"
            columns={columns}
            dataSource={data?.data}
            loading={isPending || isFetching}
            onChange={onChange}
            scroll={{ x: 780 }}
            onRow={(s) => ({ onDoubleClick: () => navigate(`/sales/${s.id}`) })}
            locale={{ emptyText: isPending ? ' ' : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filtered ? 'No sales match these filters' : 'No sales yet. Convert an inquiry to create one.'} /> }}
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
