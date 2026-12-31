import { useState, useEffect } from 'react';
import {
  ChevronDown,
  KeyRound,
  LogOut,
  Menu,
  UserRound,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { AirlineNames } from '@/components/app/AirlineNames';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { YasinLogo } from '@/components/brand/YasinLogo';
import { cn } from '@/lib/utils';
import { HeaderSearch } from './HeaderSearch';
import { NotificationsBell } from './NotificationsBell';
import { isActiveItem, visibleNav } from './nav';

const initials = (name = '') =>
  (name.trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('') || 'A').toUpperCase();

export default function AppShell() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [drawer, setDrawer] = useState(false);

  useEffect(() => setDrawer(false), [pathname]);

  // Menu sections come from the role permission matrix (nav.ts): an admin sees every section,
  // other roles only what they may open.
  const navGroups = visibleNav(user?.role);

  // A folded section (Reports) opens on click, and by itself when one of its pages is shown.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const current = navGroups.find((g) => g.foldIcon && g.items.some((i) => isActiveItem(i.to, pathname)))?.label;
  useEffect(() => {
    if (current) setOpen((o) => ({ ...o, [current]: true }));
  }, [current]);

  const navContent = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col py-6 px-4 bg-[#0A2540]">
      {/* Brand */}
      <div className="flex items-center px-2 pb-6 border-b border-white/10">
        <Link to="/analytics" className="flex items-center" onClick={onNavigate}>
          <YasinLogo variant="light" size="md" subtitle="none" />
        </Link>
      </div>

      {/* Navigation, grouped by section */}
      <nav aria-label="Main" className="mt-4 flex-1 space-y-3.5 overflow-y-auto pr-1">
        {navGroups.map(({ foldIcon: FoldIcon, ...group }) => (
          <div key={group.label}>
            {FoldIcon ? (
              <button
                type="button"
                aria-expanded={!!open[group.label]}
                onClick={() => setOpen((o) => ({ ...o, [group.label]: !o[group.label] }))}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-xl px-3.5 py-[7px] text-sm font-semibold transition-colors hover:bg-white/10 hover:text-white',
                  // closed while one of its pages is shown: the row says where you are
                  current === group.label && !open[group.label] ? 'bg-white/10 text-white' : 'text-slate-300',
                )}
              >
                <FoldIcon className="size-[18px] shrink-0 text-slate-400 transition-colors group-hover:text-white" aria-hidden />
                <span className="truncate">{group.label}</span>
                <ChevronDown className={cn('ml-auto size-4 shrink-0 text-slate-400 transition-transform', open[group.label] && 'rotate-180')} aria-hidden />
              </button>
            ) : (
              <p className="mb-1 px-3.5 text-[11px] font-semibold text-slate-500">{group.label}</p>
            )}
            <ul hidden={!!FoldIcon && !open[group.label]} className={cn('space-y-0.5', FoldIcon && 'mt-0.5 ml-3 border-l border-white/10 pl-2')}>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = isActiveItem(item.to, pathname);

                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      onClick={onNavigate}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'group flex items-center gap-3 rounded-xl px-3.5 py-[7px] text-sm font-semibold transition-colors',
                        isActive
                          ? 'bg-[#0284C7] text-white shadow-md'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white',
                      )}
                    >
                      <Icon
                        className={cn(
                          'size-[18px] shrink-0 transition-colors',
                          isActive ? 'text-white' : 'text-slate-400 group-hover:text-white',
                        )}
                        aria-hidden
                      />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Logout Link at bottom of sidebar */}
      <div className="mt-4 pt-4 border-t border-white/10">
        <button
          type="button"
          onClick={() => logout()}
          className="group flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-400 hover:bg-white/10 hover:text-white transition-colors"
        >
          <LogOut className="size-4.5" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F1F5F9] font-sans text-base text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:shadow-md"
      >
        Skip to content
      </a>

      {/* Desktop Fixed Sidebar (250px) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[250px] flex-col bg-[#0A2540] shadow-xl lg:flex">
        {navContent()}
      </aside>

      {/* Main Content Area */}
      <div className="app-canvas flex min-w-0 flex-1 flex-col lg:pl-[250px]">
        {/* Sticky Header */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 shadow-xs sm:px-8">
          {/* Left: Mobile Toggle & Search Bar */}
          <div className="flex items-center gap-3 flex-1 max-w-md">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden text-slate-700 hover:bg-slate-100"
              aria-label="Open menu"
              onClick={() => setDrawer(true)}
            >
              <Menu className="size-5" />
            </Button>

            <HeaderSearch />
          </div>

          {/* Right: Notifications & User Profile */}
          <div className="flex items-center gap-3">
            <NotificationsBell />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Account menu: ${user?.name || 'Admin'}`}
                  className="flex cursor-pointer items-center gap-2.5 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-2.5 shadow-xs transition outline-none hover:bg-slate-50 focus-visible:ring-[3px] focus-visible:ring-[#0284C7]/50"
                >
                  <Avatar className="size-7">
                    <AvatarFallback className="bg-[#0284C7] text-xs font-bold text-white">
                      {initials(user?.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden sm:inline font-semibold text-xs text-slate-800">
                    {user?.name || 'Admin'}
                  </span>
                  <ChevronDown className="size-3.5 text-slate-400" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <span className="block truncate font-semibold">{user?.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{user?.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate('/profile')}>
                  <UserRound className="size-4" /> My profile
                </DropdownMenuItem>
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

        {/* Mobile Drawer */}
        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetContent side="left" className="w-[260px] p-0 bg-[#0A2540] text-white border-r border-white/10">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SheetDescription className="sr-only">Main navigation</SheetDescription>
            {navContent(() => setDrawer(false))}
          </SheetContent>
        </Sheet>

        {/* Main Canvas */}
        <main id="main" tabIndex={-1} className="relative min-w-0 flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto outline-none">
          <Outlet />
          <AirlineNames />
        </main>
      </div>
    </div>
  );
}
