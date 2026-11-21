import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Input,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { TablePaginationConfig } from 'antd';
import type { ColumnsType, SorterResult } from 'antd/es/table/interface';
import {
  CheckCircleOutlined,
  CompassOutlined,
  FilterOutlined,
  MailOutlined,
  PhoneOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SendOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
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
  { value: '', label: 'All Statuses' },
  { value: 'true', label: 'Active Only' },
  { value: 'false', label: 'Deactivated' },
];

const YES_NO_TELEGRAM = [
  { value: '', label: 'Telegram: All' },
  { value: 'true', label: 'Linked' },
  { value: 'false', label: 'Not Linked' },
];

const YES_NO_TRAVEL = [
  { value: '', label: 'Upcoming Travel: All' },
  { value: 'true', label: 'Has Upcoming' },
  { value: 'false', label: 'No Upcoming' },
];

// Consistent avatar background colors based on name
const AVATAR_COLORS = [
  '#2563eb',
  '#0d9488',
  '#7c3aed',
  '#db2777',
  '#ea580c',
  '#0284c7',
  '#4f46e5',
];

function getAvatarColor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export default function CustomerListPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseListParams(searchParams), [searchParams]);
  const canCreate = canCustomers(user?.role, 'CREATE');
  const canUpdate = canCustomers(user?.role, 'UPDATE');

  const { data, isPending, isFetching, isError, error, refetch } = useCustomers(params);

  const update = (patch: Partial<CustomerListParams>, resetPage = true) =>
    setSearchParams(
      toSearchParams({ ...params, ...patch, ...(resetPage ? { page: undefined } : {}) }),
      { replace: true },
    );

  // Debounced search box → URL
  const [qInput, setQInput] = useState(params.q ?? '');
  useEffect(() => setQInput(params.q ?? ''), [params.q]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (qInput.trim() !== (params.q ?? '')) update({ q: qInput.trim() || undefined });
    }, 350);
    return () => clearTimeout(t);
  }, [qInput]);

  const sort = currentSort(params.sort);
  const sortOrder = (field: SortField) =>
    sort.field === field ? (sort.order === 'asc' ? 'ascend' : 'descend') : null;
  const filtered = hasActiveFilters(params);
  const clearAll = () => {
    setQInput('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  // Quick stats computed from current dataset
  const totalCount = data?.total ?? 0;
  const activeCount = data?.data ? data.data.filter((c) => c.isActive).length : 0;
  const telegramLinkedCount = data?.data
    ? data.data.filter((c) => c.telegramChats.some((t) => t.status === 'active')).length
    : 0;

  const columns: ColumnsType<CustomerListItem> = [
    {
      title: 'Customer',
      dataIndex: 'fullName',
      key: 'fullName',
      sorter: true,
      sortOrder: sortOrder('fullName'),
      render: (name: string, c) => (
        <Space size={12} align="center">
          <Avatar
            style={{
              backgroundColor: getAvatarColor(name),
              fontWeight: 600,
              boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
            }}
            size={40}
          >
            {getInitials(name)}
          </Avatar>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>
              <Link to={`/customers/${c.id}`} style={{ color: '#0f172a' }}>
                {name}
              </Link>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
              <span
                className={`status-pill ${c.isActive ? 'status-pill-active' : 'status-pill-inactive'}`}
              >
                <span
                  className={`status-dot ${c.statusDot ?? (c.isActive ? 'status-dot-active' : 'status-dot-inactive')}`}
                />
                {c.isActive ? 'Active' : 'Deactivated'}
              </span>
            </div>
          </div>
        </Space>
      ),
    },
    {
      title: 'Phone',
      dataIndex: 'phone',
      key: 'phone',
      sorter: true,
      sortOrder: sortOrder('phone'),
      render: (phone: string) => (
        <Space size={6} style={{ color: '#334155', fontWeight: 500 }}>
          <PhoneOutlined style={{ color: '#94a3b8' }} />
          <span>{phone}</span>
        </Space>
      ),
    },
    {
      title: 'Email',
      dataIndex: 'email',
      key: 'email',
      sorter: true,
      sortOrder: sortOrder('email'),
      responsive: ['md'],
      render: (v: string | null) =>
        v ? (
          <Space size={6} style={{ color: '#475569' }}>
            <MailOutlined style={{ color: '#94a3b8' }} />
            <span>{v}</span>
          </Space>
        ) : (
          <span style={{ color: '#94a3b8' }}>—</span>
        ),
    },
    {
      title: 'Telegram',
      key: 'telegram',
      responsive: ['md'],
      render: (_: unknown, c) => {
        const active = c.telegramChats.find((t) => t.status === 'active');
        return active ? (
          <Tag
            color="cyan"
            icon={<SendOutlined />}
            style={{ borderRadius: 12, padding: '2px 10px', fontWeight: 500 }}
          >
            {active.username ? `@${active.username}` : 'Connected'}
          </Tag>
        ) : (
          <Tag style={{ borderRadius: 12, padding: '2px 8px', color: '#94a3b8', borderStyle: 'dashed' }}>
            Not linked
          </Tag>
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
      render: (v: string) => (
        <span style={{ color: '#64748b', fontSize: 13 }}>{formatDate(v)}</span>
      ),
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: (_: unknown, c) => (
        <Space size={8}>
          <Button
            size="small"
            style={{ borderRadius: 6, fontWeight: 500 }}
            onClick={() => navigate(`/customers/${c.id}`)}
          >
            View
          </Button>
          {canUpdate && (
            <Button
              size="small"
              type="primary"
              ghost
              style={{ borderRadius: 6, fontWeight: 500 }}
              onClick={() => navigate(`/customers/${c.id}/edit`)}
            >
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
    const nextSort =
      s?.field && s.order ? `${String(s.field)}:${s.order === 'ascend' ? 'asc' : 'desc'}` : undefined;
    const sortChanged = nextSort !== params.sort;
    const pageSizeChanged = pagination.pageSize !== (params.pageSize ?? DEFAULT_PAGE_SIZE);
    update(
      {
        sort: nextSort,
        pageSize:
          pagination.pageSize && pagination.pageSize !== DEFAULT_PAGE_SIZE
            ? pagination.pageSize
            : undefined,
        page: sortChanged || pageSizeChanged ? undefined : pagination.current,
      },
      false,
    );
  };

  const emptyText = filtered ? (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description="No customers match your search filters"
    >
      <Button type="primary" onClick={clearAll} style={{ borderRadius: 6 }}>
        Clear filters
      </Button>
    </Empty>
  ) : (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description="No customer records in the database yet"
    >
      {canCreate && (
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => navigate('/customers/new')}
          style={{ borderRadius: 6 }}
        >
          Add the first customer
        </Button>
      )}
    </Empty>
  );

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {/* Header Bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <Typography.Title level={2} style={{ margin: 0, fontWeight: 700, color: '#0f172a' }}>
            Customer Directory
          </Typography.Title>
          <Typography.Text type="secondary" style={{ fontSize: 14 }}>
            Client database, passport records, and Telegram messaging channels
          </Typography.Text>
        </div>
        <Space size="middle">
          <Tooltip title="Refresh list">
            <Button
              icon={<ReloadOutlined spin={isFetching} />}
              onClick={() => refetch()}
              style={{ borderRadius: 8 }}
            />
          </Tooltip>
          {canCreate && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => navigate('/customers/new')}
              style={{
                height: 40,
                borderRadius: 8,
                padding: '0 20px',
                fontWeight: 600,
                boxShadow: '0 4px 12px rgba(37, 99, 235, 0.25)',
              }}
            >
              Add Customer
            </Button>
          )}
        </Space>
      </div>

      {/* KPI Metric Cards */}
      <Row gutter={[16, 16]}>
        <Col xs={12} sm={6}>
          <div className="stat-card">
            <div>
              <div style={{ color: '#64748b', fontSize: 13, fontWeight: 600 }}>Total Clients</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#0f172a', marginTop: 4 }}>
                {totalCount}
              </div>
            </div>
            <div className="stat-icon" style={{ backgroundColor: '#eff6ff', color: '#2563eb' }}>
              <TeamOutlined />
            </div>
          </div>
        </Col>
        <Col xs={12} sm={6}>
          <div className="stat-card">
            <div>
              <div style={{ color: '#64748b', fontSize: 13, fontWeight: 600 }}>Active Profiles</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#10b981', marginTop: 4 }}>
                {activeCount}
              </div>
            </div>
            <div className="stat-icon" style={{ backgroundColor: '#ecfdf5', color: '#10b981' }}>
              <CheckCircleOutlined />
            </div>
          </div>
        </Col>
        <Col xs={12} sm={6}>
          <div className="stat-card">
            <div>
              <div style={{ color: '#64748b', fontSize: 13, fontWeight: 600 }}>Telegram Linked</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#0284c7', marginTop: 4 }}>
                {telegramLinkedCount}
              </div>
            </div>
            <div className="stat-icon" style={{ backgroundColor: '#f0f9ff', color: '#0284c7' }}>
              <SendOutlined />
            </div>
          </div>
        </Col>
        <Col xs={12} sm={6}>
          <div className="stat-card">
            <div>
              <div style={{ color: '#64748b', fontSize: 13, fontWeight: 600 }}>Travel Active</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#8b5cf6', marginTop: 4 }}>
                {params.hasUpcomingTravel === 'true' ? 'Filtered' : 'Monitored'}
              </div>
            </div>
            <div className="stat-icon" style={{ backgroundColor: '#f5f3ff', color: '#8b5cf6' }}>
              <CompassOutlined />
            </div>
          </div>
        </Col>
      </Row>

      {/* Filter Toolbar */}
      <Card
        className="modern-card"
        bodyStyle={{ padding: 16 }}
      >
        <div className="filter-grid">
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: '#94a3b8' }} />}
            placeholder="Search by name, phone, email, or passport..."
            value={qInput}
            maxLength={100}
            onChange={(e) => setQInput(e.target.value)}
            aria-label="Search customers"
            style={{ borderRadius: 8, height: 38 }}
          />
          <Select
            value={params.isActive ?? ''}
            options={STATUS}
            onChange={(v) =>
              update({ isActive: (v || undefined) as CustomerListParams['isActive'] })
            }
            aria-label="Customer status"
            style={{ width: '100%', height: 38 }}
          />
          <Select
            value={params.hasTelegram ?? ''}
            options={YES_NO_TELEGRAM}
            onChange={(v) =>
              update({ hasTelegram: (v || undefined) as CustomerListParams['hasTelegram'] })
            }
            aria-label="Has Telegram"
            style={{ width: '100%', height: 38 }}
          />
          <Select
            value={params.hasUpcomingTravel ?? ''}
            options={YES_NO_TRAVEL}
            onChange={(v) =>
              update({
                hasUpcomingTravel: (v || undefined) as CustomerListParams['hasUpcomingTravel'],
              })
            }
            aria-label="Has upcoming travel"
            style={{ width: '100%', height: 38 }}
          />
          <DatePicker.RangePicker
            style={{ width: '100%', borderRadius: 8, height: 38 }}
            value={[
              params.createdFrom ? dayjs(params.createdFrom) : null,
              params.createdTo ? dayjs(params.createdTo) : null,
            ]}
            format={DATE_PICKER_FORMAT}
            placeholder={['Registered from', 'Registered to']}
            onChange={(r) =>
              update({
                createdFrom: r?.[0]?.format('YYYY-MM-DD'),
                createdTo: r?.[1]?.format('YYYY-MM-DD'),
              })
            }
            allowEmpty={[true, true]}
          />
          <Button
            onClick={clearAll}
            disabled={!filtered && !params.sort}
            icon={<FilterOutlined />}
            style={{ borderRadius: 8, height: 38 }}
          >
            Reset
          </Button>
        </div>
      </Card>

      {/* Main Table */}
      {isError ? (
        <Alert
          type="error"
          showIcon
          message="Could not load customer records"
          description={(error as Error)?.message}
          action={
            <Button size="small" icon={<ReloadOutlined />} onClick={() => refetch()}>
              Retry
            </Button>
          }
          style={{ borderRadius: 8 }}
        />
      ) : (
        <Card className="modern-card" bodyStyle={{ padding: 0 }}>
          <Table<CustomerListItem>
            rowKey="id"
            columns={columns}
            dataSource={data?.data}
            loading={isPending || isFetching}
            locale={{ emptyText: isPending ? ' ' : emptyText }}
            onChange={onTableChange}
            scroll={{ x: 800 }}
            pagination={{
              current: data?.page ?? params.page ?? 1,
              pageSize: params.pageSize ?? DEFAULT_PAGE_SIZE,
              total: data?.total ?? 0,
              pageSizeOptions: PAGE_SIZES.map(String),
              showSizeChanger: true,
              showTotal: (total, [from, to]) => (
                <span style={{ color: '#64748b', fontSize: 13 }}>
                  Showing <b>{from}–{to}</b> of <b>{total}</b>
                </span>
              ),
              responsive: true,
              hideOnSinglePage: false,
              style: { padding: '12px 16px', margin: 0 },
            }}
          />
        </Card>
      )}
    </Space>
  );
}
