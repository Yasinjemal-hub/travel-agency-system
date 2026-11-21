import { useEffect, useMemo, useState } from 'react';
import { Alert, Avatar, Button, Card, DatePicker, Empty, Input, Modal, Select, Table, Tag, Tooltip, message } from 'antd';
import type { TablePaginationConfig } from 'antd';
import type { ColumnsType, SorterResult } from 'antd/es/table/interface';
import { Crown, Eye, Filter, Pencil, Phone, Plus, RefreshCw, Search, Send, Trash2, UserCheck, UserPlus, Users } from 'lucide-react';
import dayjs from 'dayjs';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DATE_PICKER_FORMAT, formatDate } from '../../lib/format';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError } from '../../lib/api';
import { canCustomers } from '../../lib/permissions';
import PageHeader from '../../layout/PageHeader';
import { useCustomerStats, useCustomers, useDeleteCustomer } from './api';
import { currentSort, DEFAULT_PAGE_SIZE, hasActiveFilters, PAGE_SIZES, parseListParams, toSearchParams } from './listParams';
import type { CustomerListItem, CustomerListParams, SortField } from './types';

const STATUS = [
  { value: '', label: 'All statuses' },
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Inactive' },
];
const TYPE = [
  { value: '', label: 'All types' },
  { value: 'VIP', label: 'VIP' },
  { value: 'REGULAR', label: 'Regular' },
];
const TELEGRAM = [
  { value: '', label: 'Telegram: any' },
  { value: 'true', label: 'Linked' },
  { value: 'false', label: 'Not linked' },
];
const TRAVEL = [
  { value: '', label: 'Travel: any' },
  { value: 'true', label: 'Has upcoming trip' },
  { value: 'false', label: 'No upcoming trip' },
];

// Muted, brand-consistent avatar tones (not a rainbow).
const AVATAR_TONES = ['#123b72', '#1d5a9e', '#0e7490', '#4c5d7a', '#9a3412', '#3f6b5a'];
const tone = (name: string) => AVATAR_TONES[[...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % AVATAR_TONES.length];
const initials = (name: string) => {
  const p = name.trim().split(/\s+/);
  return (p.length >= 2 ? `${p[0][0]}${p[1][0]}` : name.slice(0, 2)).toUpperCase();
};
const shortId = (id: string) => `CUS-${id.slice(0, 6).toUpperCase()}`;

function StatCard({ label, value, hint, icon, tint, loading }: { label: string; value?: number; hint?: string; icon: React.ReactNode; tint: [string, string]; loading: boolean }) {
  return (
    <div className="stat-card" role="group" aria-label={label}>
      <div>
        <div className="stat-label">{label}</div>
        <div className="stat-value">{loading || value === undefined ? '–' : value.toLocaleString()}</div>
        {hint && <div className="stat-hint">{hint}</div>}
      </div>
      <div className="stat-icon" style={{ background: tint[0], color: tint[1] }}>{icon}</div>
    </div>
  );
}

/** Row delete: administrators only; a customer with sales cannot be deleted (the API refuses it too). */
function RowDelete({ c }: { c: CustomerListItem }) {
  const del = useDeleteCustomer(c.id);
  const hasSales = c._count.sales > 0;
  const confirm = () =>
    Modal.confirm({
      title: `Permanently delete ${c.fullName}?`,
      content: 'This also removes their inquiries, support cases, notifications and Telegram link. It cannot be undone. Deactivate instead if you only want to hide them.',
      okText: 'Delete permanently',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await del.mutateAsync();
          message.success('Customer deleted');
        } catch (e) {
          message.error(e instanceof ApiError ? e.message : 'Could not delete this customer.');
          throw e;
        }
      },
    });
  return (
    <Tooltip title={hasSales ? 'Has sales: deactivate instead of deleting' : 'Delete'}>
      <Button type="text" danger disabled={hasSales} aria-label={`Delete ${c.fullName}`} icon={<Trash2 size={16} />} onClick={confirm} />
    </Tooltip>
  );
}

export default function CustomerListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseListParams(searchParams), [searchParams]);
  const canCreate = canCustomers(user?.role, 'CREATE');
  const canUpdate = canCustomers(user?.role, 'UPDATE');
  const canDelete = canCustomers(user?.role, 'DELETE');

  const { data, isPending, isFetching, isError, error, refetch } = useCustomers(params);
  const stats = useCustomerStats();

  const update = (patch: Partial<CustomerListParams>, resetPage = true) =>
    setSearchParams(toSearchParams({ ...params, ...patch, ...(resetPage ? { page: undefined } : {}) }), { replace: true });

  // Real-time search and country: typed text is debounced into the URL.
  const [qInput, setQInput] = useState(params.q ?? '');
  const [countryInput, setCountryInput] = useState(params.nationality ?? '');
  useEffect(() => setQInput(params.q ?? ''), [params.q]);
  useEffect(() => setCountryInput(params.nationality ?? ''), [params.nationality]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (qInput.trim() !== (params.q ?? '')) update({ q: qInput.trim() || undefined });
    }, 350);
    return () => clearTimeout(t);
  }, [qInput]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (countryInput.trim() !== (params.nationality ?? '')) update({ nationality: countryInput.trim() || undefined });
    }, 350);
    return () => clearTimeout(t);
  }, [countryInput]);

  const sort = currentSort(params.sort);
  const sortOrder = (field: SortField) => (sort.field === field ? (sort.order === 'asc' ? 'ascend' : 'descend') : null);
  const filtered = hasActiveFilters(params);
  const clearAll = () => {
    setQInput('');
    setCountryInput('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const columns: ColumnsType<CustomerListItem> = [
    {
      title: 'Customer',
      dataIndex: 'fullName',
      key: 'fullName',
      sorter: true,
      sortOrder: sortOrder('fullName'),
      render: (name: string, c) => (
        <div className="person">
          <Avatar size={40} style={{ background: tone(name), fontWeight: 600 }}>{initials(name)}</Avatar>
          <div style={{ minWidth: 0 }}>
            <Link to={`/customers/${c.id}`} className="person-name">{name}</Link>
            <div className="person-id">{shortId(c.id)}</div>
          </div>
        </div>
      ),
    },
    {
      title: 'Contact',
      key: 'contact',
      sorter: true,
      sortOrder: sortOrder('phone'),
      render: (_: unknown, c) => (
        <div style={{ lineHeight: 1.5 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}><Phone size={13} color="#94a3b8" aria-hidden /> {c.phone}</div>
          <div style={{ color: '#64748b', fontSize: 13 }}>{c.email ?? '–'}</div>
        </div>
      ),
    },
    {
      title: 'Country',
      dataIndex: 'nationality',
      key: 'nationality',
      responsive: ['lg'],
      render: (v: string | null) => v ?? <span style={{ color: '#94a3b8' }}>–</span>,
    },
    {
      title: 'Type',
      dataIndex: 'customerType',
      key: 'customerType',
      responsive: ['md'],
      render: (t: CustomerListItem['customerType']) =>
        t === 'VIP' ? <span className="type-pill type-vip"><Crown size={12} aria-hidden /> VIP</span> : <span className="type-pill type-regular">Regular</span>,
    },
    {
      title: 'Bookings',
      key: 'bookings',
      align: 'center',
      responsive: ['md'],
      render: (_: unknown, c) => <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{c._count.sales}</span>,
    },
    {
      title: 'Telegram',
      key: 'telegram',
      responsive: ['xl'],
      render: (_: unknown, c) => {
        const active = c.telegramChats.find((t) => t.status === 'active');
        return active ? (
          <Tag color="blue" icon={<Send size={11} style={{ marginRight: 4 }} aria-hidden />} style={{ borderRadius: 999 }}>{active.username ? `@${active.username}` : 'Linked'}</Tag>
        ) : (
          <span style={{ color: '#94a3b8', fontSize: 13 }}>Not linked</span>
        );
      },
    },
    {
      title: 'Registered',
      dataIndex: 'createdAt',
      key: 'createdAt',
      sorter: true,
      sortOrder: sortOrder('createdAt'),
      responsive: ['lg'],
      render: (v: string) => <span style={{ color: '#64748b', fontSize: 13 }}>{formatDate(v)}</span>,
    },
    {
      title: 'Status',
      dataIndex: 'isActive',
      key: 'status',
      render: (active: boolean) => (
        <span className={`status-pill ${active ? 'status-pill-active' : 'status-pill-inactive'}`}>
          <span className={`status-dot ${active ? 'status-dot-active' : 'status-dot-inactive'}`} />
          {active ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: (_: unknown, c) => (
        <div style={{ display: 'inline-flex', gap: 2 }}>
          <Tooltip title="View"><Button type="text" aria-label={`View ${c.fullName}`} icon={<Eye size={16} />} onClick={() => navigate(`/customers/${c.id}`)} /></Tooltip>
          {canUpdate && <Tooltip title="Edit"><Button type="text" aria-label={`Edit ${c.fullName}`} icon={<Pencil size={16} />} onClick={() => navigate(`/customers/${c.id}/edit`)} /></Tooltip>}
          {canDelete && <RowDelete c={c} />}
        </div>
      ),
    },
  ];

  const onTableChange = (pagination: TablePaginationConfig, _f: unknown, sorter: SorterResult<CustomerListItem> | SorterResult<CustomerListItem>[]) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    // The "Contact" column sorts by phone.
    const field = s?.columnKey === 'contact' ? 'phone' : s?.field;
    const nextSort = field && s.order ? `${String(field)}:${s.order === 'ascend' ? 'asc' : 'desc'}` : undefined;
    const sortChanged = nextSort !== params.sort;
    const pageSizeChanged = pagination.pageSize !== (params.pageSize ?? DEFAULT_PAGE_SIZE);
    update(
      {
        sort: nextSort,
        pageSize: pagination.pageSize && pagination.pageSize !== DEFAULT_PAGE_SIZE ? pagination.pageSize : undefined,
        page: sortChanged || pageSizeChanged ? undefined : pagination.current,
      },
      false,
    );
  };

  const emptyText = filtered ? (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No customers match these filters">
      <Button type="primary" onClick={clearAll}>Clear filters</Button>
    </Empty>
  ) : (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No customers yet">
      {canCreate && <Button type="primary" icon={<Plus size={16} />} onClick={() => navigate('/customers/new')}>Add the first customer</Button>}
    </Empty>
  );

  const s = stats.data;
  const sl = stats.isPending;

  return (
    <>
      <PageHeader
        title="Customer Management"
        subtitle="Everyone you serve, their trips and their Telegram channel, in one place."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Customer Management' }]}
        actions={
          <>
            <Tooltip title="Refresh">
              <Button aria-label="Refresh customers" icon={<RefreshCw size={16} className={isFetching ? 'spin' : undefined} />} onClick={() => { refetch(); stats.refetch(); }} />
            </Tooltip>
            {canCreate && (
              <Button type="primary" icon={<Plus size={16} />} onClick={() => navigate('/customers/new')} style={{ background: '#f97316', borderColor: '#f97316' }}>
                Add Customer
              </Button>
            )}
          </>
        }
      />

      <section aria-label="Customer statistics" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 16, marginBottom: 20 }}>
        <StatCard label="Total customers" value={s?.total} icon={<Users size={22} />} tint={['#e8f0fb', '#123b72']} loading={sl} />
        <StatCard label="Active customers" value={s?.active} icon={<UserCheck size={22} />} tint={['#e7f7ee', '#16803c']} loading={sl} />
        <StatCard label="New this month" value={s?.newThisMonth} icon={<UserPlus size={22} />} tint={['#e6f6fe', '#0b78a8']} loading={sl} />
        <StatCard label="VIP customers" value={s?.vip} hint={s ? `${s.vipMinSales}+ bookings` : undefined} icon={<Crown size={22} />} tint={['#fff1e3', '#c2570c']} loading={sl} />
      </section>
      {stats.isError && <Alert type="warning" showIcon message="Statistics are unavailable right now." style={{ marginBottom: 16 }} />}

      <Card className="modern-card" styles={{ body: { padding: 16 } }} style={{ marginBottom: 16 }}>
        <div className="filter-grid" role="search">
          <Input className="filter-search" allowClear prefix={<Search size={16} color="#94a3b8" aria-hidden />} placeholder="Search name, phone, email, passport or Telegram" value={qInput} maxLength={100} onChange={(e) => setQInput(e.target.value)} aria-label="Search customers" />
          <Select value={params.isActive ?? ''} options={STATUS} onChange={(v) => update({ isActive: (v || undefined) as CustomerListParams['isActive'] })} aria-label="Filter by status" />
          <Select value={params.customerType ?? ''} options={TYPE} onChange={(v) => update({ customerType: (v || undefined) as CustomerListParams['customerType'] })} aria-label="Filter by customer type" />
          <Input allowClear placeholder="Country" value={countryInput} maxLength={100} onChange={(e) => setCountryInput(e.target.value)} aria-label="Filter by country" />
          <Select value={params.hasTelegram ?? ''} options={TELEGRAM} onChange={(v) => update({ hasTelegram: (v || undefined) as CustomerListParams['hasTelegram'] })} aria-label="Filter by Telegram link" />
          <Select value={params.hasUpcomingTravel ?? ''} options={TRAVEL} onChange={(v) => update({ hasUpcomingTravel: (v || undefined) as CustomerListParams['hasUpcomingTravel'] })} aria-label="Filter by upcoming travel" />
          <DatePicker.RangePicker
            value={[params.createdFrom ? dayjs(params.createdFrom) : null, params.createdTo ? dayjs(params.createdTo) : null]}
            format={DATE_PICKER_FORMAT}
            placeholder={['Registered from', 'to']}
            onChange={(r) => update({ createdFrom: r?.[0]?.format('YYYY-MM-DD'), createdTo: r?.[1]?.format('YYYY-MM-DD') })}
            allowEmpty={[true, true]}
            style={{ width: '100%' }}
          />
          <Button onClick={clearAll} disabled={!filtered && !params.sort} icon={<Filter size={16} />}>Clear filters</Button>
        </div>
      </Card>

      {isError ? (
        <Alert type="error" showIcon message="Could not load customers" description={(error as Error)?.message} action={<Button size="small" onClick={() => refetch()}>Retry</Button>} />
      ) : (
        <Card className="modern-card" styles={{ body: { padding: 0 } }}>
          <Table<CustomerListItem>
            rowKey="id"
            columns={columns}
            dataSource={data?.data}
            loading={isPending || isFetching}
            locale={{ emptyText: isPending ? ' ' : emptyText }}
            onChange={onTableChange}
            scroll={{ x: 760 }}
            pagination={{
              current: data?.page ?? params.page ?? 1,
              pageSize: params.pageSize ?? DEFAULT_PAGE_SIZE,
              total: data?.total ?? 0,
              pageSizeOptions: PAGE_SIZES.map(String),
              showSizeChanger: true,
              showTotal: (total, [from, to]) => <span style={{ color: '#64748b', fontSize: 13 }}>Showing <b>{from}–{to}</b> of <b>{total}</b></span>,
              style: { padding: '12px 16px', margin: 0 },
            }}
          />
        </Card>
      )}
    </>
  );
}
