// Sidebar icons: Akar Icons (MIT), https://akaricons.com
import { ChatQuestion, Inbox, PeopleGroup, Plane, Receipt } from 'akar-icons';
import { can, type Area, type Role } from '@/lib/permissions';

export interface NavItem {
  to: string;
  label: string;
  icon: typeof PeopleGroup;
  /** The item shows when the role may READ this area. */
  area: Area;
}
export interface NavGroup {
  label: 'Work' | 'People' | 'Admin';
  items: NavItem[];
}

/** People (Staff) and Admin (Destinations) are filled in when those screens exist (plan Task 10). */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Work',
    items: [
      { to: '/customers', label: 'Customers', icon: PeopleGroup, area: 'CUSTOMERS' },
      { to: '/inquiries', label: 'Inquiries', icon: Plane, area: 'INQUIRIES' },
      { to: '/sales', label: 'Sales', icon: Receipt, area: 'SALES' },
      { to: '/support', label: 'Support cases', icon: ChatQuestion, area: 'SUPPORT' },
      { to: '/inbox', label: 'Agent inbox', icon: Inbox, area: 'CONVERSATIONS' },
    ],
  },
  { label: 'People', items: [] },
  { label: 'Admin', items: [] },
];

/** The menu for a role: only items it may read, and no empty groups. */
export function visibleNav(role: Role | undefined): NavGroup[] {
  if (!role) return [];
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => can(role, i.area, 'READ')) })).filter((g) => g.items.length > 0);
}
