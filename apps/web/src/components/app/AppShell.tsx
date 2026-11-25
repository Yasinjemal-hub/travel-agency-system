import { useEffect, useState } from 'react';
import { ChevronDown, Compass, KeyRound, LogOut, Menu, PanelLeftClose, PanelLeftOpen, UserRound } from 'lucide-react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { visibleNav } from './nav';
import { NotificationsBell } from './NotificationsBell';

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
    <Link to="/customers" className="flex items-center gap-3 rounded-lg px-2 py-1.5 focus-visible:outline-2" aria-label="SkyRoute Travel, home">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-sky to-primary text-white">
        <Compass className="size-5" aria-hidden />
      </span>
      {!collapsed && (
        <span className="min-w-0 leading-tight">
          <span className="block truncate font-semibold text-white">SkyRoute Travel</span>
          <span className="block truncate text-xs text-sidebar-foreground/80">Agency Management</span>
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
          {!collapsed && <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-sidebar-foreground/60 uppercase">{g.label}</p>}
          <ul className="flex flex-col gap-0.5">
            {g.items.map(({ to, label, icon: Icon }) => {
              const active = pathname === to || pathname.startsWith(to + '/');
              const link = (
                <NavLink
                  to={to}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative flex items-center gap-3 rounded-lg px-3 py-2 text-[14px] font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-white',
                    active && 'bg-sidebar-accent text-white before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-sidebar-primary',
                    collapsed && 'justify-center px-0',
                  )}
                >
                  <Icon className="size-[18px] shrink-0" aria-hidden />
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
            collapsed ? 'w-[72px]' : 'w-64',
          )}
        >
          <div className={cn('flex h-16 items-center', collapsed ? 'justify-center px-2' : 'px-3')}>
            <Brand collapsed={collapsed} />
          </div>
          <div className={cn('flex-1 overflow-y-auto py-4', collapsed ? 'px-2' : 'px-3')}>
            <NavGroups collapsed={collapsed} />
          </div>
          <div className={cn('border-t border-sidebar-border p-3', collapsed && 'flex justify-center px-2')}>
            <Button
              variant="ghost"
              size={collapsed ? 'icon' : 'sm'}
              className="w-full justify-start text-sidebar-foreground hover:bg-sidebar-accent hover:text-white"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <><PanelLeftClose className="size-[18px]" /> Collapse</>}
            </Button>
          </div>
        </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b bg-card/95 px-4 backdrop-blur md:px-6">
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
          </div>
        </header>

        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetContent side="left" className="w-72 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground [&>button]:text-white">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SheetDescription className="sr-only">Main navigation</SheetDescription>
            <div className="flex h-16 items-center px-3">
              <Brand />
            </div>
            <div className="px-3 py-4">
              <NavGroups onNavigate={() => setDrawer(false)} />
            </div>
          </SheetContent>
        </Sheet>

        <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-4 outline-none md:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
