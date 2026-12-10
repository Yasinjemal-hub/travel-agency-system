import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  ChevronDown,
  CreditCard,
  FileQuestion,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Plane,
  Search,
  User,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { YasinLogo } from '@/components/brand/YasinLogo';
import { cn } from '@/lib/utils';
import { usePortalAuth } from './PortalAuthProvider';
import { portalFetch } from './portalApi';
import { PlanePhoto } from './PlanePhoto';
import type { PortalDashboardData, PortalNotification } from './portalTypes';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Unread count shown as a red badge; hidden when 0. */
  count?: (d?: PortalDashboardData) => number;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/portal/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/portal/inquiries', label: 'My Inquiries', icon: FileQuestion },
  { to: '/portal/bookings', label: 'My Bookings', icon: Plane },
  { to: '/portal/passengers', label: 'Passengers', icon: Users },
  { to: '/portal/payments', label: 'Payments', icon: CreditCard },
  { to: '/portal/messages', label: 'Messages', icon: Mail, count: (d) => d?.stats.unreadMessages ?? 0 },
  { to: '/portal/support', label: 'Support', icon: HelpCircle },
  { to: '/portal/notifications', label: 'Notifications', icon: Bell },
  { to: '/portal/profile', label: 'My Profile', icon: User },
];

function firstLetter(name?: string | null) {
  return name?.trim().charAt(0).toUpperCase() || '?';
}

export function PortalShell() {
  const { customer, logout } = usePortalAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Shared with the dashboard page (same query keys), so these do not add requests there.
  const { data: dashboardData } = useQuery({
    queryKey: ['portal', 'dashboard'],
    queryFn: () => portalFetch<PortalDashboardData>('/portal/dashboard'),
    staleTime: 30_000,
  });
  const { data: notifications } = useQuery({
    queryKey: ['portal', 'notifications'],
    queryFn: () => portalFetch<PortalNotification[]>('/portal/notifications'),
    staleTime: 30_000,
  });
  const unreadNotifications = notifications?.filter((n) => !n.isRead).length ?? 0;

  const handleLogout = async () => {
    await logout();
    navigate('/login?tab=customer', { replace: true });
  };

  const navContent = (onItemClick?: () => void) => (
    <div className="flex h-full flex-col bg-gradient-to-b from-[#0B2D57] to-[#0A2342] px-4 py-6">
      {/* Brand */}
      <Link to="/portal/dashboard" onClick={onItemClick} className="px-2">
        <YasinLogo variant="light" size="lg" subtitle="none" />
      </Link>

      {/* Navigation */}
      <nav className="mt-8 flex-1 space-y-1 overflow-y-auto" aria-label="Customer portal">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const count = item.count?.(dashboardData) ?? 0;
          const isActive =
            location.pathname === item.to ||
            location.pathname.startsWith(`${item.to}/`) ||
            (item.to === '/portal/dashboard' && location.pathname === '/portal');

          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={onItemClick}
              className={cn(
                'flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60',
                isActive
                  ? 'bg-[#1769AA] text-white shadow-[0_4px_14px_rgba(23,105,170,0.45)]'
                  : 'text-slate-300 hover:bg-white/8 hover:text-white',
              )}
            >
              <Icon className={cn('size-[18px] shrink-0', isActive ? 'text-white' : 'text-slate-400')} />
              <span className="flex-1">{item.label}</span>
              {count > 0 && (
                <span className="grid min-w-5 place-items-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold leading-5 text-white">
                  {count > 99 ? '99+' : count}
                  <span className="sr-only"> unread</span>
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Promo card */}
      <Link
        to="/portal/inquiries"
        onClick={onItemClick}
        className="group relative mt-6 block h-32 overflow-hidden rounded-xl ring-1 ring-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60"
      >
        <div className="absolute inset-0 bg-gradient-to-br from-[#1E5FA8] to-[#0B2D57]" />
        <PlanePhoto height={128} className="absolute -right-10 top-0 transition-transform duration-500 group-hover:scale-105" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#123E73] via-[#123E73]/30 to-transparent" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0A2342] via-[#0A2342]/40 to-transparent" />
        <div className="absolute bottom-3 left-4">
          <p className="text-sm font-bold leading-tight text-white">Travel More</p>
          <p className="text-sm font-bold leading-tight text-white">Explore Further</p>
        </div>
      </Link>

      {/* Signed-in customer + sign out */}
      <div className="mt-4 flex items-center gap-3 border-t border-white/10 px-1 pt-4">
        <Link
          to="/portal/profile"
          onClick={onItemClick}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#38BDF8] to-[#1769AA] text-sm font-bold text-white">
            {firstLetter(customer?.fullName)}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-white">{customer?.fullName}</span>
            <span className="block text-xs text-slate-400">Customer</span>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => {
            onItemClick?.();
            void handleLogout();
          }}
          className="grid size-9 shrink-0 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60"
          aria-label="Sign out"
          title="Sign out"
        >
          <LogOut className="size-[18px]" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#EEF3FA] text-slate-900">
      {/* Desktop sidebar */}
      {sidebarOpen && (
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-[250px] lg:block">{navContent()}</aside>
      )}

      <div className={cn('app-canvas flex min-w-0 flex-1 flex-col', sidebarOpen && 'lg:pl-[250px]')}>
        {/* Top bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200/70 bg-white/95 px-4 backdrop-blur sm:px-6 lg:px-8">
          <div className="flex flex-1 items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="text-slate-600 hover:bg-slate-100"
              onClick={() => (window.matchMedia('(min-width: 1024px)').matches ? setSidebarOpen((o) => !o) : setMobileOpen(true))}
              aria-label="Toggle navigation"
            >
              <Menu className="size-5" />
            </Button>

            {/* Searches the customer's bookings (reference, PNR, city, airline, flight); Enter opens the filtered list. */}
            <form
              role="search"
              className="relative w-full max-w-sm"
              onSubmit={(e) => {
                e.preventDefault();
                const q = searchQuery.trim();
                navigate(q ? `/portal/bookings?q=${encodeURIComponent(q)}` : '/portal/bookings');
              }}
            >
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <Input
                type="search"
                placeholder="Search bookings, cities, PNR…"
                aria-label="Search bookings"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-10 w-full rounded-lg border-slate-200/80 bg-slate-50 pl-9 text-sm text-slate-800 placeholder:text-slate-400 focus-visible:border-slate-200 focus-visible:bg-white focus-visible:ring-[#1769AA]"
              />
            </form>
          </div>

          <div className="flex items-center gap-2 sm:gap-4">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => navigate('/portal/notifications')}
              className="relative size-10 rounded-full text-[#1769AA] hover:bg-slate-100"
              aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : 'Notifications'}
            >
              <Bell className="size-5" />
              {unreadNotifications > 0 && (
                <span className="absolute right-1.5 top-1 grid size-4 place-items-center rounded-full bg-rose-500 text-[10px] font-bold text-white ring-2 ring-white">
                  {unreadNotifications > 9 ? '9+' : unreadNotifications}
                </span>
              )}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1769AA]/40"
                >
                  <span className="grid size-9 place-items-center rounded-full bg-gradient-to-br from-[#38BDF8] to-[#1769AA] text-sm font-bold text-white">
                    {firstLetter(customer?.fullName)}
                  </span>
                  <span className="hidden max-w-40 truncate text-sm font-semibold text-slate-800 sm:inline">
                    {customer?.fullName}
                  </span>
                  <ChevronDown className="size-4 text-slate-500" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel className="truncate">{customer?.fullName}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate('/portal/profile')}>
                  <User className="size-4" /> My Profile
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleLogout} className="text-rose-600 focus:text-rose-700">
                  <LogOut className="size-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>

      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-[260px] border-r border-white/10 p-0 text-white">
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation menu</SheetTitle>
          </SheetHeader>
          {navContent(() => setMobileOpen(false))}
        </SheetContent>
      </Sheet>
    </div>
  );
}
export default PortalShell;
