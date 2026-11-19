import { Button, Layout, Menu, Space, Tag, Typography } from 'antd';
import { KeyOutlined, LogoutOutlined, TeamOutlined } from '@ant-design/icons';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';

const { Header, Sider, Content } = Layout;

/** Left navigation by module (SRS 5.1). Only Customers exists so far; add entries as modules ship. */
const NAV = [{ key: '/customers', icon: <TeamOutlined />, label: 'Customers' }];

export default function AppLayout() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const locked = !!user?.mustChangePassword; // must set a new password before using the portal
  const selected = NAV.find((n) => pathname.startsWith(n.key))?.key;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', gap: 8 }}>
        <Link to="/customers" style={{ color: '#fff', fontWeight: 600, whiteSpace: 'nowrap' }}>
          Travel Agency Portal
        </Link>
        <Space size="small">
          <Typography.Text style={{ color: '#fff' }} className="hide-xs">
            {user?.name}
          </Typography.Text>
          <Tag>{user?.role.replace('_', ' ')}</Tag>
          <Button size="small" icon={<KeyOutlined />} onClick={() => navigate('/change-password')} aria-label="Change password">
            <span className="hide-xs">Password</span>
          </Button>
          <Button size="small" icon={<LogoutOutlined />} onClick={logout} aria-label="Sign out">
            <span className="hide-xs">Sign out</span>
          </Button>
        </Space>
      </Header>
      <Layout>
        {!locked && (
          <Sider theme="light" width={200} breakpoint="md" collapsedWidth={0}>
            <Menu
              mode="inline"
              selectedKeys={selected ? [selected] : []}
              items={NAV}
              onClick={({ key }) => navigate(key)}
              style={{ height: '100%', borderInlineEnd: 0 }}
            />
          </Sider>
        )}
        <Content style={{ padding: 16, minWidth: 0 }}>
          <div style={{ maxWidth: 1280, margin: '0 auto' }}>
            <Outlet />
          </div>
        </Content>
      </Layout>
    </Layout>
  );
}
