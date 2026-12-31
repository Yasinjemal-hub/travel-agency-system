import type { ComponentType } from 'react';
import {
  Award,
  MapPin,
  UserCog,
  CreditCard,
  DollarSign,
  FileBarChart,
  LayoutDashboard,
  LineChart,
  MessageSquareText,
  Settings,
  Send,
  ShieldCheck,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react';
// Sidebar icons: Akar Icons (MIT), https://akaricons.com
import { ChatQuestion, Inbox, PeopleGroup, Plane, Receipt } from 'akar-icons';
import { STANDARD_REPORTS } from '@/features/reports/standardReports';
import { can, type Area, type Role } from '@/lib/permissions';

export interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<any>;
  /** The item shows when the role may READ this area, or passes custom role check. */
  area?: Area;
  checkRole?: (role: Role) => boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
  /** Set for a long section: it is one row with this icon, and its items show when it is clicked. */
  foldIcon?: NavItem['icon'];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Analytics',
    items: [
      { to: '/analytics', label: 'Dashboard', icon: LayoutDashboard, checkRole: () => true },
      {
        to: '/analytics/financial',
        label: 'Financial Analytics',
        icon: DollarSign,
        checkRole: (role) => ['ADMIN', 'MANAGER', 'FINANCE_OFFICER'].includes(role),
      },
      {
        to: '/analytics/sales-performance',
        label: 'Sales Performance',
        icon: TrendingUp,
        checkRole: (role) => ['ADMIN', 'MANAGER', 'SALES_AGENT'].includes(role),
      },
    ],
  },
  {
    label: 'Work',
    items: [
      { to: '/customers', label: 'Customers', icon: PeopleGroup, area: 'CUSTOMERS' },
      { to: '/inquiries', label: 'Inquiries', icon: Plane, area: 'INQUIRIES' },
      { to: '/sales', label: 'Sales', icon: Receipt, area: 'SALES' },
      { to: '/support', label: 'Support cases', icon: ChatQuestion, area: 'SUPPORT' },
      { to: '/inbox', label: 'Agent inbox', icon: Inbox, area: 'CONVERSATIONS' },
      // CR-002: for the roles that register customers
      { to: '/telegram-contacts', label: 'Telegram contacts', icon: UserPlus, checkRole: (role) => can(role, 'CUSTOMERS', 'CREATE') },
    ],
  },
  {
    label: 'People',
    items: [{ to: '/staff', label: 'Staff', icon: UserCog, area: 'USERS_AUDIT' }],
  },
  {
    label: 'Reports',
    foldIcon: FileBarChart,
    items: [
      { to: '/reports/customers', label: 'Customer Reports', icon: Users, area: 'CUSTOMERS' },
      { to: '/reports/inquiries', label: 'Inquiry Reports', icon: Plane, area: 'INQUIRIES' },
      {
        to: '/reports/sales',
        label: 'Sales Reports',
        icon: Receipt,
        checkRole: (role) => ['ADMIN', 'MANAGER', 'SALES_AGENT', 'FINANCE_OFFICER'].includes(role),
      },
      {
        to: '/reports/payments',
        label: 'Payment Reports',
        icon: CreditCard,
        checkRole: (role) => ['ADMIN', 'MANAGER', 'FINANCE_OFFICER', 'SALES_AGENT'].includes(role),
      },
      {
        to: '/reports/revenue',
        label: 'Revenue Reports',
        icon: LineChart,
        checkRole: (role) => ['ADMIN', 'MANAGER', 'FINANCE_OFFICER', 'SALES_AGENT'].includes(role),
      },
      {
        to: '/reports/agents',
        label: 'Agent Performance',
        icon: Award,
        checkRole: (role) => ['ADMIN', 'MANAGER', 'SALES_AGENT'].includes(role),
      },
      ...STANDARD_REPORTS.map((r) => ({ to: `/reports/${r.key}`, label: r.title, icon: FileBarChart, checkRole: (role: Role) => r.roles.includes(role) })),
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/messages', label: 'Messages', icon: Send, area: 'INTEGRATIONS' },
      { to: '/system/audit-logs', label: 'Audit Logs', icon: ShieldCheck, area: 'USERS_AUDIT' },
    ],
  },
  {
    label: 'Admin',
    items: [
      { to: '/destinations', label: 'Destinations', icon: MapPin, area: 'AIRPORTS' },
      { to: '/admin/templates', label: 'Message templates', icon: MessageSquareText, area: 'TEMPLATES_SETTINGS' },
      // USR-05: only administrators open Settings
      { to: '/admin/settings', label: 'Settings', icon: Settings, checkRole: (role) => role === 'ADMIN' },
    ],
  },
];

/** Whether a menu item is the page being shown, or the parent of it. */
export function isActiveItem(to: string, pathname: string): boolean {
  if (to === '/analytics') return ['/analytics', '/', '/analytics/overview'].includes(pathname);
  return pathname === to || pathname.startsWith(`${to}/`);
}

/** The menu for a role: only items it may access, and no empty groups. */
export function visibleNav(role: Role | undefined): NavGroup[] {
  if (!role) return [];
  return NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => {
      if (i.checkRole) return i.checkRole(role);
      if (i.area) return can(role, i.area, 'READ');
      return true;
    }),
  })).filter((g) => g.items.length > 0);
}
