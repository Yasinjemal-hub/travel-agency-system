import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, DatePicker, Empty, Input, Select, Space, Table, Tag, Typography } from 'antd';
import type { TablePaginationConfig } from 'antd';
import type { ColumnsType, SorterResult } from 'antd/es/table/interface';
import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { DATE_PICKER_FORMAT, formatDate } from '../../lib/format';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { canCustomers } from '../../lib/permissions';
import { useCustomers } from './api';
import {
  currentSort,
  DEFAULT_PAGE_SIZE,
  hasActiveFilters,
  PAGE_SIZES,
  parseListParams,
  toSearchParams,
} from './listParams';
import type { CustomerListItem, CustomerListParams, SortField } from './types';

const STATUS = [
  { value: '', label: 'Any' },
  { value: 'true', label: 'Active' },
  { value: 'false', label: 'Deactivated' },
];

const YES_NO = [
  { value: '', label: 'Any' },
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];

export default function CustomerListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseListParams(searchParams), [searchParams]);
  const canCreate = canCustomers(user?.role, 'CREATE');
  const canUpdate = canCustomers(user?.role, 'UPDATE');

  const { data, isPending, isFetching, isError, error, refetch } = useCustomers(params);

  const update = (patch: Partial<CustomerListParams>, resetPage = true) =>
    setSearchParams(toSearchParams({ ...params, ...patch, ...(resetPage ? { page: undefined } : {}) }), { replace: true });

  // Debounced search box → URL.
  const [qInput, setQInput] = useState(params.q ?? '');
  useEffect(() => setQInput(params.q ?? ''), [params.q]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (qInput.trim() !== (params.q ?? '')) update({ q: qInput.trim() || undefined });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qInput]);

  const sort = currentSort(params.sort);
  const sortOrder = (field: SortField) => (sort.field === field ? (sort.order === 'asc' ? 'ascend' : 'descend') : null);
  const filtered = hasActiveFilters(params);
  const clearAll = () => {
    setQInput('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const columns: ColumnsType<CustomerListItem> = [
    {
      title: 'Name',
      dataIndex: 'fullName',
      key: 'fullName',
      sorter: true,
      sortOrder: sortOrder('fullName'),
      render: (name: string, c) => (
        <Space size={4} wrap>
          <Link to={`/customers/${c.id}`}>{name}</Link>
          {!c.isActive && <Tag>Inactive</Tag>}
        </Space>
      ),
    },
    { title: 'Phone', dataIndex: 'phone', key: 'phone', sorter: true, sortOrder: sortOrder('phone') },
    {
      title: 'Email',
      dataIndex: 'email',
      key: 'email',
      sorter: true,
      sortOrder: sortOrder('email'),
      responsive: ['md'],
      render: (v: string | null) => v ?? '—',
    },
    {
      title: 'Telegram',
      key: 'telegram',
      responsive: ['md'],
      render: (_: unknown, c) => {
        const active = c.telegramChats.find((t) => t.status === 'active');
        return active ? <Tag color="blue">{active.username ? `@${active.username}` : 'Linked'}</Tag> : <Tag>Not linked</Tag>;
      },
    },
    {
      title: 'Created',
      dataIndex: 'createdAt',
      key: 'createdAt',
      sorter: true,
      sortOrder: sortOrder('createdAt'),
      responsive: ['lg'],
      render: (v: string) => formatDate(v),
    },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_: unknown, c) => (
        <Space size="small">
          <Button size="small" onClick={() => navigate(`/customers/${c.id}`)}>
            View
          </Button>
          {canUpdate && (
            <Button size="small" onClick={() => navigate(`/customers/${c.id}/edit`)}>
              Edit
            </Button>
          )}
        </Space>
      ),
    },
  ];

  const onTableChange = (
    pagination: TablePaginationConfig,
    _filters: unknown,
    sorter: SorterResult<CustomerListItem> | SorterResult<CustomerListItem>[],
  ) => {
    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    const nextSort = s?.field && s.order ? `${String(s.field)}:${s.order === 'ascend' ? 'asc' : 'desc'}` : undefined;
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
    <Empty description="No customers match your search or filters">
      <Button onClick={clearAll}>Clear search and filters</Button>
    </Empty>
  ) : (
    <Empty description="No customers yet">
      {canCreate && (
        <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/customers/new')}>
          Add the first customer
        </Button>
      )}
    </Empty>
  );

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          Customers
        </Typography.Title>
        {canCreate && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/customers/new')}>
            Add customer
          </Button>
        )}
      </div>

      <Card size="small">
        <div className="filter-grid">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Search name, phone, email, passport, Telegram"
            value={qInput}
            maxLength={100}
            onChange={(e) => setQInput(e.target.value)}
            aria-label="Search customers"
          />
          <Select
            value={params.hasTelegram ?? ''}
            options={YES_NO}
            onChange={(v) => update({ hasTelegram: (v || undefined) as CustomerListParams['hasTelegram'] })}
            aria-label="Has Telegram"
            prefix="Telegram"
          />
          <Select
            value={params.hasUpcomingTravel ?? ''}
            options={YES_NO}
            onChange={(v) => update({ hasUpcomingTravel: (v || undefined) as CustomerListParams['hasUpcomingTravel'] })}
            aria-label="Has upcoming travel"
            prefix="Upcoming travel"
          />
          <Select
            value={params.isActive ?? ''}
            options={STATUS}
            onChange={(v) => update({ isActive: (v || undefined) as CustomerListParams['isActive'] })}
            aria-label="Customer status"
            prefix="Status"
          />
          <DatePicker.RangePicker
            style={{ width: '100%' }}
            value={[params.createdFrom ? dayjs(params.createdFrom) : null, params.createdTo ? dayjs(params.createdTo) : null]}
            format={DATE_PICKER_FORMAT}
            placeholder={['Created from', 'Created to']}
            onChange={(r) =>
              update({ createdFrom: r?.[0]?.format('YYYY-MM-DD'), createdTo: r?.[1]?.format('YYYY-MM-DD') })
            }
            allowEmpty={[true, true]}
          />
          <Button onClick={clearAll} disabled={!filtered && !params.sort}>
            Reset
          </Button>
        </div>
      </Card>

      {isError ? (
        <Alert
          type="error"
          showIcon
          message="Could not load customers"
          description={(error as Error)?.message}
          action={
            <Button size="small" icon={<ReloadOutlined />} onClick={() => refetch()}>
              Retry
            </Button>
          }
        />
      ) : (
        <Table<CustomerListItem>
          rowKey="id"
          columns={columns}
          dataSource={data?.data}
          loading={isPending || isFetching}
          locale={{ emptyText: isPending ? ' ' : emptyText }}
          onChange={onTableChange}
          scroll={{ x: 'max-content' }}
          pagination={{
            current: data?.page ?? params.page ?? 1,
            pageSize: params.pageSize ?? DEFAULT_PAGE_SIZE,
            total: data?.total ?? 0,
            pageSizeOptions: PAGE_SIZES.map(String),
            showSizeChanger: true,
            showTotal: (total, [from, to]) => `${from}–${to} of ${total}`,
            responsive: true,
            hideOnSinglePage: false,
          }}
        />
      )}
    </Space>
  );
}
