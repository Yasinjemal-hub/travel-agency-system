import { useState } from 'react';
import {
  Avatar,
  Button,
  Drawer,
  Dropdown,
  Layout,
  Menu,
  Space,
  Tag,
  Typography,
} from 'antd';
import type { MenuProps } from 'antd';
import {
  CompassOutlined,
  KeyOutlined,
  LogoutOutlined,
  MenuOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';

const { Header, Sider, Content } = Layout;

const NAV = [
  {
    key: '/customers',
    icon: <TeamOutlined style={{ fontSize: 16 }} />,
    label: <span style={{ fontWeight: 600, fontSize: 14 }}>Customers</span>,
  },
];

export default function AppLayout() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const locked = !!user?.mustChangePassword;
  const selected = NAV.find((n) => pathname.startsWith(n.key))?.key;
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const userMenuItems: MenuProps['items'] = [
    {
      key: 'user-info',
      disabled: true,
      label: (
        <div style={{ padding: '6px 4px' }}>
          <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 14 }}>{user?.name}</div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
            {user?.role.replace('_', ' ')}
          </div>
        </div>
      ),
    },
    { type: 'divider' },
    {
      key: 'password',
      icon: <KeyOutlined />,
      label: 'Change Password',
      onClick: () => navigate('/change-password'),
    },
    {
      key: 'logout',
      danger: true,
      icon: <LogoutOutlined />,
      label: 'Sign Out',
      onClick: logout,
    },
  ];

  return (
    <Layout className="app-layout-root">
      {/* Top Header Bar */}
      <Header className="app-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {/* Mobile hamburger trigger */}
          {!locked && (
            <Button
              type="text"
              icon={<MenuOutlined style={{ color: '#f8fafc', fontSize: 20 }} />}
              onClick={() => setMobileDrawerOpen(true)}
              className="show-on-mobile"
              aria-label="Toggle menu"
              style={{ padding: 4 }}
            />
          )}

          <Link
            to="/customers"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              textDecoration: 'none',
            }}
          >
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                background: 'linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 2px 8px rgba(37, 99, 235, 0.4)',
                flexShrink: 0,
              }}
            >
              <CompassOutlined style={{ color: '#ffffff', fontSize: 20 }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <span
                style={{
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: 16,
                  lineHeight: '20px',
                  letterSpacing: '-0.01em',
                }}
              >
                SkyRoute Travel
              </span>
              <span
                style={{
                  color: '#94a3b8',
                  fontSize: 11,
                  fontWeight: 500,
                  lineHeight: '14px',
                  marginTop: 2,
                }}
                className="hide-xs"
              >
                Management Portal
              </span>
            </div>
          </Link>
        </div>

        {/* Desktop User Section */}
        <div className="hide-on-mobile">
          <Space size="middle" align="center">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                background: 'rgba(255, 255, 255, 0.08)',
                padding: '5px 14px',
                borderRadius: 24,
                border: '1px solid rgba(255, 255, 255, 0.12)',
              }}
            >
              <Avatar
                size={26}
                icon={<UserOutlined />}
                style={{ backgroundColor: '#2563eb', fontWeight: 600 }}
              />
              <Typography.Text style={{ color: '#f8fafc', fontWeight: 600, fontSize: 13 }}>
                {user?.name}
              </Typography.Text>
              <Tag
                color="blue"
                style={{
                  margin: 0,
                  fontSize: 11,
                  border: 'none',
                  fontWeight: 700,
                  borderRadius: 12,
                  padding: '1px 8px',
                }}
              >
                {user?.role.replace('_', ' ')}
              </Tag>
            </div>

            <Button
              type="text"
              size="middle"
              icon={<KeyOutlined />}
              onClick={() => navigate('/change-password')}
              style={{ color: '#cbd5e1', fontWeight: 500 }}
            >
              Password
            </Button>

            <Button
              type="primary"
              danger
              size="middle"
              icon={<LogoutOutlined />}
              onClick={logout}
              style={{ borderRadius: 8, fontWeight: 600 }}
            >
              Sign out
            </Button>
          </Space>
        </div>

        {/* Mobile User Section */}
        <div className="show-on-mobile">
          <Dropdown menu={{ items: userMenuItems }} trigger={['click']} placement="bottomRight">
            <Avatar
              size={36}
              icon={<UserOutlined />}
              style={{
                backgroundColor: '#2563eb',
                cursor: 'pointer',
                border: '2px solid rgba(255, 255, 255, 0.3)',
              }}
            />
          </Dropdown>
        </div>
      </Header>

      {/* Main App Layout */}
      <Layout style={{ flex: 1, background: '#f8fafc', width: '100%' }}>
        {/* Desktop Sider */}
        {!locked && (
          <Sider
            theme="light"
            width={230}
            breakpoint="lg"
            collapsedWidth={0}
            trigger={null}
            className="hide-on-mobile"
            style={{
              borderRight: '1px solid #e2e8f0',
              background: '#ffffff',
              minHeight: 'calc(100vh - 64px)',
            }}
          >
            <div
              style={{
                padding: '20px 20px 10px 20px',
                color: '#94a3b8',
                fontSize: 11,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
              }}
            >
              Navigation
            </div>
            <Menu
              mode="inline"
              selectedKeys={selected ? [selected] : []}
              items={NAV}
              onClick={({ key }) => navigate(key)}
              style={{
                borderInlineEnd: 0,
                background: 'transparent',
                padding: '0 10px',
              }}
            />
          </Sider>
        )}

        {/* Mobile Navigation Drawer */}
        <Drawer
          title={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  background: '#2563eb',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ffffff',
                }}
              >
                <CompassOutlined style={{ fontSize: 18 }} />
              </div>
              <span style={{ fontWeight: 700, fontSize: 16 }}>SkyRoute Travel</span>
            </div>
          }
          placement="left"
          onClose={() => setMobileDrawerOpen(false)}
          open={mobileDrawerOpen}
          bodyStyle={{ padding: 0 }}
          width={280}
        >
          <Menu
            mode="inline"
            selectedKeys={selected ? [selected] : []}
            items={NAV}
            onClick={({ key }) => {
              navigate(key);
              setMobileDrawerOpen(false);
            }}
            style={{ borderInlineEnd: 0 }}
          />
        </Drawer>

        {/* Full-Width Main Content */}
        <Content style={{ width: '100%', minWidth: 0, overflowY: 'auto' }}>
          <div className="app-content-wrapper">
            <Outlet />
          </div>
        </Content>
      </Layout>
    </Layout>
  );
}
