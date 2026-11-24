import { useState } from 'react';
import { Avatar, Button, Drawer, Dropdown } from 'antd';
import type { MenuProps } from 'antd';
import { ChevronDown, Compass, KeyRound, LifeBuoy, LogOut, Menu as MenuIcon, MessageSquare, Plane, Receipt, Users } from 'lucide-react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';

const NAV = [
  { to: '/customers', label: 'Customers', icon: Users },
  { to: '/inquiries', label: 'Inquiries', icon: Plane },
  { to: '/sales', label: 'Sales', icon: Receipt },
  { to: '/support', label: 'Support cases', icon: LifeBuoy },
  { to: '/inbox', label: 'Agent Inbox', icon: MessageSquare },
];

const initials = (name = '') => (name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('') || '?').toUpperCase();

function Brand() {
  return (
    <Link to="/customers" className="brand" aria-label="Travel Agency Management System, home">
      <span className="brand-mark"><Compass size={22} aria-hidden /></span>
      <span>
        <div className="brand-name">SkyRoute Travel</div>
        <div className="brand-sub">Agency Management</div>
      </span>
    </Link>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Main">
      <div className="nav-label">Workspace</div>
      <ul className="nav-list">
        {NAV.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink to={to} className="nav-link" aria-current={pathname.startsWith(to) ? 'page' : undefined} onClick={onNavigate}>
              <Icon size={18} aria-hidden />
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const locked = !!user?.mustChangePassword;
  const [drawer, setDrawer] = useState(false);

  const menu: MenuProps['items'] = [
    { key: 'password', icon: <KeyRound size={16} />, label: 'Change password', onClick: () => navigate('/change-password') },
    { type: 'divider' },
    { key: 'logout', danger: true, icon: <LogOut size={16} />, label: 'Sign out', onClick: logout },
  ];
  const role = user?.role.replace('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">Skip to content</a>
      {!locked && (
        <aside className="sidebar">
          <Brand />
          <NavList />
          <div className="sidebar-foot">Signed in as {user?.name}</div>
        </aside>
      )}

      <div className="main-col">
        <div className="topbar">
          <div className="topbar-left">
            {!locked && (
              <Button className="show-on-mobile" type="text" aria-label="Open menu" icon={<MenuIcon size={22} />} onClick={() => setDrawer(true)} />
            )}
            {locked && <Brand />}
          </div>
          <div className="topbar-right">
            <Dropdown menu={{ items: menu }} trigger={['click']} placement="bottomRight">
              <button type="button" className="user-chip" aria-label="Account menu">
                <Avatar size={30} style={{ background: '#123b72', fontWeight: 600, fontSize: 12 }}>{initials(user?.name)}</Avatar>
                <span className="hide-xs" style={{ textAlign: 'left' }}>
                  <div className="user-chip-name">{user?.name}</div>
                  <div className="user-chip-role">{role}</div>
                </span>
                <ChevronDown size={16} aria-hidden />
              </button>
            </Dropdown>
          </div>
        </div>

        <Drawer
          placement="left"
          width={280}
          open={drawer}
          onClose={() => setDrawer(false)}
          styles={{ body: { background: '#0b1f3a', padding: '20px 14px' }, header: { display: 'none' } }}
        >
          <Brand />
          <NavList onNavigate={() => setDrawer(false)} />
        </Drawer>

        <main id="main" className="app-content-wrapper" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
