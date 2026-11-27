import { useEffect, useState } from 'react';
import { ChevronDown, KeyRound, LogOut, Menu, UserRound } from 'lucide-react';
import { Globe, PanelLeft } from 'akar-icons';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { visibleNav } from './nav';
import { BRAND } from '@/lib/brand';
import { NotificationsBell } from './NotificationsBell';
import { PageBanner } from './PageBanner';
import bannerImage from '@/assets/images/banner-staff.webp';

const COLLAPSED_KEY = 'sidebar-collapsed';
const initials = (name = '') => (name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('') || '?').toUpperCase();
const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'Administrator',
  MANAGER: 'Manager',
  SALES_AGENT: 'Sales agent',
  SUPPORT_AGENT: 'Support agent',
  FINANCE_OFFICER: 'Finance officer',
};

function Brand({ collapsed }: { collapsed?: boolean }) {
  return (
    <Link to="/customers" className="flex items-center gap-3 rounded-lg px-2 py-1.5 focus-visible:outline-2" aria-label={`${BRAND}, home`}>
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-sky to-primary text-white">
        <Globe className="size-5" aria-hidden />
      </span>
      {!collapsed && (
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-lg font-bold text-white">{BRAND}</span>
          <span className="block truncate text-sm text-sidebar-foreground">Agency Management</span>
        </span>
      )}
    </Link>
  );
}

function NavGroups({ collapsed, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {visibleNav(user?.role).map((g) => (
        <div key={g.label}>
          {!collapsed && <p className="mb-2 px-3 text-[11px] font-bold tracking-wider text-sidebar-muted uppercase">{g.label}</p>}
          <ul className="flex flex-col gap-1">
            {g.items.map(({ to, label, icon: Icon }) => {
              const active =
                pathname === to ||
                (to === '/analytics'
                  ? pathname === '/analytics/overview'
                  : to !== '/' && pathname.startsWith(to + '/'));
              const link = (
                <NavLink
                  to={to}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm leading-5 font-medium text-sidebar-foreground transition-colors hover:bg-white/10 hover:text-white',
                    active && 'bg-sidebar-accent font-semibold text-white shadow-sm hover:bg-sidebar-accent before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-sidebar-primary',
                    collapsed && 'justify-center px-0',
                  )}
                >
                  <Icon className="size-5 shrink-0" aria-hidden />
                  {collapsed ? <span className="sr-only">{label}</span> : label}
                </NavLink>
              );
              return (
                <li key={to}>
                  {collapsed ? (
                    <Tooltip>
                      <TooltipTrigger asChild>{link}</TooltipTrigger>
                      <TooltipContent side="right">{label}</TooltipContent>
                    </Tooltip>
                  ) : (
                    link
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** The signed-in person and their account actions, at the bottom of the sidebar (icons with tooltips when collapsed). */
function SidebarAccount({ collapsed }: { collapsed?: boolean }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const role = ROLE_LABEL[user?.role ?? ''] ?? user?.role;
  const actions = [
    { label: 'My profile', icon: UserRound, run: () => navigate('/profile'), active: pathname === '/profile' },
    { label: 'Change password', icon: KeyRound, run: () => navigate('/change-password'), active: pathname === '/change-password' },
    { label: 'Sign out', icon: LogOut, run: () => logout(), danger: true },
  ];
  const withTip = (label: string, el: React.ReactElement) =>
    collapsed ? (
      <Tooltip>
        <TooltipTrigger asChild>{el}</TooltipTrigger>
        <TooltipContent side="right">{label}</TooltipContent>
      </Tooltip>
    ) : (
      el
    );
  return (
    <div aria-label="Account" role="group" className="space-y-1">
      {withTip(
        `${user?.name ?? ''} · ${role ?? ''}`,
        <div className={cn('flex items-center gap-3 rounded-lg px-2 py-2', collapsed && 'justify-center px-0')} tabIndex={collapsed ? 0 : undefined}>
          <Avatar className="size-10 shrink-0">
            <AvatarFallback className="bg-sidebar-accent text-sm font-semibold text-white">{initials(user?.name)}</AvatarFallback>
          </Avatar>
          {!collapsed && (
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-base font-semibold text-white">{user?.name}</span>
              <span className="block truncate text-sm text-sidebar-muted">{role}</span>
            </span>
          )}
        </div>,
      )}
      {actions.map(({ label, icon: Icon, run, active, danger }) => (
        <div key={label}>
          {withTip(
            label,
            <button
              type="button"
              onClick={run}
              aria-current={active ? 'page' : undefined}
              aria-label={collapsed ? label : undefined}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[17px] font-semibold text-sidebar-foreground transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-sidebar-ring',
                active && 'bg-sidebar-accent text-white hover:bg-sidebar-accent',
                danger && 'text-red-200 hover:bg-red-500/20 hover:text-white',
                collapsed && 'justify-center px-0',
              )}
            >
              <Icon className="size-5 shrink-0" aria-hidden />
              {!collapsed && label}
            </button>,
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * The staff application frame: navy sidebar (collapsible to icons from 1024 px, a drawer below), top bar with
 * notifications and the account menu, and the page. While a temporary password must be replaced, no navigation is
 * offered (the user can only change the password or sign out).
 */
export default function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const locked = !!user?.mustChangePassword;
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1');
  useEffect(() => localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0'), [collapsed]);
  useEffect(() => setDrawer(false), [pathname]);

  return (
    <div className="flex min-h-screen bg-background font-sans text-base text-foreground">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow-popover">
        Skip to content
      </a>

      {!locked && (
        <aside
          className={cn(
            'sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 lg:flex',
            collapsed ? 'w-[80px]' : 'w-[19rem]',
          )}
        >
          <div className={cn('flex h-16 items-center', collapsed ? 'justify-center px-2' : 'px-3')}>
            <Brand collapsed={collapsed} />
          </div>
          <div className={cn('flex-1 overflow-y-auto py-4', collapsed ? 'px-2' : 'px-3')}>
            <NavGroups collapsed={collapsed} />
          </div>
          <div className={cn('space-y-2 border-t border-sidebar-border p-3', collapsed && 'px-2')}>
            <SidebarAccount collapsed={collapsed} />
            <div className="border-t border-sidebar-border pt-2" />
            <Button
              variant="ghost"
              size={collapsed ? 'icon' : 'sm'}
              className="w-full justify-start text-base font-semibold text-sidebar-foreground hover:bg-white/10 hover:text-white"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <PanelLeft className="size-5 rotate-180" aria-hidden /> : <><PanelLeft className="size-5" aria-hidden /> Collapse</>}
            </Button>
          </div>
        </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-header-border bg-header px-4 text-header-foreground shadow-sm md:px-6">
          {!locked && (
            <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setDrawer(true)}>
              <Menu className="size-5" />
            </Button>
          )}
          {locked && (
            <div className="rounded-lg bg-sidebar">
              <Brand />
            </div>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {!locked && <NotificationsBell />}
            {locked && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-11 gap-2.5 px-2" aria-label="Account menu">
                  <Avatar className="size-8">
                    <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">{initials(user?.name)}</AvatarFallback>
                  </Avatar>
                  <span className="hidden text-left leading-tight sm:block">
                    <span className="block max-w-40 truncate text-sm font-semibold">{user?.name}</span>
                    <span className="block text-xs text-muted-foreground">{ROLE_LABEL[user?.role ?? ''] ?? user?.role}</span>
                  </span>
                  <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <span className="block truncate font-semibold">{user?.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{user?.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {!locked && (
                  <DropdownMenuItem onSelect={() => navigate('/profile')}>
                    <UserRound className="size-4" /> My profile
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => navigate('/change-password')}>
                  <KeyRound className="size-4" /> Change password
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => logout()}>
                  <LogOut className="size-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            )}
          </div>
        </header>

        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetContent side="left" className="w-[19rem] border-sidebar-border bg-sidebar p-0 text-sidebar-foreground [&>button]:text-white">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SheetDescription className="sr-only">Main navigation</SheetDescription>
            <div className="flex h-16 items-center px-3">
              <Brand />
            </div>
            <div className="flex h-[calc(100%-4rem)] flex-col">
              <div className="flex-1 overflow-y-auto px-3 py-4">
                <NavGroups onNavigate={() => setDrawer(false)} />
              </div>
              <div className="border-t border-sidebar-border p-3">
                <SidebarAccount />
              </div>
            </div>
          </SheetContent>
        </Sheet>

        <main id="main" tabIndex={-1} className="relative isolate min-w-0 flex-1 p-4 outline-none md:p-6 lg:p-8">
          <PageBanner image={bannerImage} />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
