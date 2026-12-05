'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { CalendarDays, CheckSquare2, ChevronRight, FolderTree, Home, LogOut, type LucideIcon, Menu, PanelLeftClose, PanelLeftOpen, Search, UserRound, Users } from 'lucide-react';
import dynamic from 'next/dynamic';
import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from 'react';

import { AmbientBackground } from '@/components/ambient-background';
import { useAccount } from '@/components/auth-gate';
import { useI18n } from '@/components/i18n-provider';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { titleBarProps, useDesktopWindow, WindowControls } from '@/components/desktop-window';
import { TelegramMenu } from '@/components/quick-capture';
import { clamp, ResizeHandle } from '@/components/resize-handle';
import { useWorkspace } from '@/components/workspace-provider';
import type { TranslationKey } from '@/lib/i18n';
import { onboardingEvent } from '@/lib/onboarding';
import { type NavGroupId, type NavItem as PageItem, type ResolvedNavGroup, type ResolvedNavItem, navItems, resolveNav, useSidebarPrefs } from '@/lib/navigation';
import { cn } from '@/lib/utils';

type NavItem = { key: TranslationKey; href: string; icon: LucideIcon };

/** Thumb-reachable navigation on phones; "Menu" opens the full sidebar as a drawer. */
const mobileNav: NavItem[] = [
  { key: 'nav.dashboard', href: '/', icon: Home },
  { key: 'nav.explorer', href: '/explorer', icon: FolderTree },
  { key: 'nav.tasks', href: '/tasks', icon: CheckSquare2 },
  { key: 'nav.calendar', href: '/calendar', icon: CalendarDays },
  { key: 'nav.menu', href: '#menu', icon: Menu },
];
/** Pages that lay out their own explorer + content panes edge to edge (no page padding). */
const fullBleed = ['/explorer', '/docs', '/database'];

const isActive = (pathname: string, href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));

const pinnedStorageKey = 'anamnesies.sidebarPinned';
const widthStorageKey = 'anamnesies.sidebarWidth';
/** Width of the open navigation panel: default and the range its edge can be dragged in. */
const SIDEBAR_WIDTH = 248;
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 440;

// The command palette is loaded the first time it opens.
const GlobalSearch = dynamic(() => import('@/components/global-search').then((module) => module.GlobalSearch), { ssr: false });
// The first-run walkthrough is only loaded when it is shown.
const Walkthrough = dynamic(() => import('@/components/onboarding/walkthrough').then((module) => module.Walkthrough), { ssr: false });

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  // The clicked target counts as active right away, so the rail reacts before the page has rendered.
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const activePath = pendingHref ?? pathname;
  const { t } = useI18n();
  const { data, error, reload, settings } = useWorkspace();
  const [onboarding, setOnboarding] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_WIDTH);
  const resizeStart = useRef(SIDEBAR_WIDTH);
  const [hovered, setHovered] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteUsed, setPaletteUsed] = useState(false);
  const [modifier, setModifier] = useState('Ctrl');
  const hoverTimer = useRef<number | undefined>(undefined);
  const [sidebarPrefs] = useSidebarPrefs();
  // Desktop app with its own title bar: the header is the title bar (see desktop-window.tsx).
  const desktop = useDesktopWindow();
  const groups = useMemo(() => resolveNav(sidebarPrefs), [sidebarPrefs]);
  // Sub-pages the user unfolded by hand; the family of the current page is always unfolded.
  const [unfolded, setUnfolded] = useState<string[]>([]);

  useEffect(() => {
    setModifier(/Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl');
    try {
      setPinned(window.localStorage.getItem(pinnedStorageKey) === 'true');
      const width = Number(window.localStorage.getItem(widthStorageKey));
      if (width) setSidebarWidth(clamp(width, SIDEBAR_MIN, SIDEBAR_MAX));
    } catch { /* storage unavailable */ }
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => { setMobileOpen(false); setHovered(false); setPendingHref(null); }, [pathname]);

  // Dev server only: compile every page once in the background, so the first visit of a page does not
  // wait for the compiler. Production builds are compiled ahead of time and prefetched by <Link>.
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      for (const item of navItems) {
        if (cancelled) return;
        if (item.href === pathname) continue;
        await fetch(item.href, { cache: 'no-store' }).catch(() => undefined);
        router.prefetch(item.href);
      }
    }, 1500);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (paletteOpen) setPaletteUsed(true); }, [paletteOpen]);

  // First run: the walkthrough opens until it was finished or skipped once; the settings can open it again.
  useEffect(() => { if (settings && !settings.onboarding_done) setOnboarding(true); }, [settings]);
  useEffect(() => {
    const open = () => setOnboarding(true);
    window.addEventListener(onboardingEvent, open);
    return () => window.removeEventListener(onboardingEvent, open);
  }, []);

  const togglePinned = () => {
    setPinned((value) => {
      const next = !value;
      try { window.localStorage.setItem(pinnedStorageKey, String(next)); } catch { /* storage unavailable */ }
      return next;
    });
    setHovered(false);
  };

  // Opens with a short delay so passing the mouse over the rail does not flash the panel.
  const hover = (value: boolean) => {
    // Dragging the panel's edge can leave the panel for a moment; it stays open meanwhile.
    if (!value && document.body.dataset.resizing) return;
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setHovered(value), value ? 90 : 180);
  };

  const openTasks = data.tasks.filter((task) => task.status !== 'done').length;
  const expanded = pinned || hovered;

  /** A page with its sub-pages: folded into one icon on the closed rail, a small tree in the open panel. */
  const family = (item: ResolvedNavItem, open: boolean) => {
    const childActive = item.children.some((child) => isActive(activePath, child.href));
    const showChildren = open && item.children.length > 0 && (childActive || unfolded.includes(item.id));
    const hasBadge = item.id === 'tasks' && openTasks > 0;
    const link = (entry: PageItem, nested: boolean) => (
      <RailLink key={entry.id} item={entry} label={t(entry.key)} open={open} nested={nested} onNavigate={setPendingHref} onIntent={router.prefetch}
        active={isActive(activePath, entry.href) || (!nested && !open && childActive)}
        badge={entry.id === 'tasks' && openTasks > 0 ? openTasks : undefined} />
    );
    if (!item.children.length) return link(item, false);
    return (
      <Fragment key={item.id}>
        <div className="relative">
          {link(item, false)}
          {open && (
            <button type="button" aria-expanded={showChildren} aria-label={`${t('sidebar.subpages')}: ${t(item.key)}`}
              onClick={() => setUnfolded((list) => (list.includes(item.id) ? list.filter((id) => id !== item.id) : [...list, item.id]))}
              className={cn('absolute top-1 flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground transition-colors duration-300 hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring', hasBadge ? 'right-8' : 'right-1')}>
              <ChevronRight className={cn('h-3.5 w-3.5 transition-transform duration-300 ease-ds', showChildren && 'rotate-90')} strokeWidth={1.6} />
            </button>
          )}
        </div>
        {showChildren && item.children.map((child) => link(child, true))}
      </Fragment>
    );
  };

  // System pages, docs and settings sit together at the bottom of the rail.
  const pinnedGroups: NavGroupId[] = ['system', 'bottom'];
  const navGroup = (group: (typeof groups)[number], open: boolean) => (
    <div key={group.id} className="flex flex-col gap-[2px]">
      {group.key && (
        <p className={cn('ds-label overflow-hidden whitespace-nowrap px-2.5 transition-[max-height,opacity] duration-500 ease-ds', open ? 'max-h-5 opacity-100' : 'max-h-0 opacity-0')} aria-hidden={!open}>
          {t(group.key)}
        </p>
      )}
      {group.items.map((item) => family(item, open))}
    </div>
  );
  const navList = (open: boolean) => (
    <div className="flex min-h-full flex-col gap-2">
      {groups.filter((group) => !pinnedGroups.includes(group.id)).map((group) => navGroup(group, open))}
      <div className="mt-auto flex flex-col gap-2 pt-2">
        {groups.filter((group) => pinnedGroups.includes(group.id)).map((group) => navGroup(group, open))}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen" style={{ '--titlebar-inset': desktop?.os === 'macos' ? '72px' : '0px', '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}>
      <AmbientBackground />
      {/* Brand: plain text, always top left – also inside the opened navigation panel. In the desktop
          app on macOS it moves right of the window buttons (--titlebar-inset). */}
      {/* Sidebar toggle: a bare icon left of the brand, centered over the rail icons (desktop only). */}
      <button type="button" onClick={togglePinned} aria-pressed={pinned} aria-label={pinned ? t('shell.collapse') : t('shell.expand')} title={pinned ? t('shell.collapse') : t('shell.expand')}
        className="fixed left-[calc(19px+var(--titlebar-inset))] top-0 z-50 hidden h-14 items-center text-muted-foreground transition-colors duration-300 hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring lg:flex">
        {pinned ? <PanelLeftClose style={{ width: 16, height: 16 }} strokeWidth={1.6} /> : <PanelLeftOpen style={{ width: 16, height: 16 }} strokeWidth={1.6} />}
      </button>
      <Link href="/" className="fixed left-[calc(1rem+var(--titlebar-inset))] top-0 z-50 flex h-14 items-center rounded-full focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring lg:left-[calc(46px+var(--titlebar-inset))]">
        <BrandWord />
      </Link>

      {/* Floating top bar: no surface of its own, content scrolls underneath the glass pieces. In the
          desktop app it is the window's title bar: its free space moves the window. */}
      <header {...titleBarProps(desktop)}
        className={cn('fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-3 pl-[calc(120px+var(--titlebar-inset))] lg:pl-[calc(150px+var(--titlebar-inset))] pr-3 transition-[padding] duration-700 ease-ds sm:pr-4',
          desktop ? 'select-none' : 'pointer-events-none', pinned && 'lg:pl-[calc(var(--sidebar-w)+36px+var(--titlebar-inset))]')}>
        <div className="pointer-events-auto hidden min-w-0 items-center md:flex" style={{ maxWidth: `calc(50vw - 15.5rem - ${pinned ? sidebarWidth + 36 : 150}px - var(--titlebar-inset))` }}>
          <Suspense fallback={null}><Breadcrumbs /></Suspense>
        </div>

        <button type="button" onClick={() => setPaletteOpen(true)}
          className="group pointer-events-auto ml-auto flex h-8 w-8 items-center gap-2 rounded-full bg-field px-0 text-[13px] text-muted-foreground shadow-sm backdrop-blur-glass transition-[background-color,box-shadow,color] duration-600 ease-ds hover:bg-field-hover hover:text-foreground hover:shadow-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring sm:absolute sm:left-1/2 sm:ml-0 sm:w-[20rem] sm:-translate-x-1/2 sm:px-3.5 lg:w-[28rem]">
          <Search className="mx-auto h-3.5 w-3.5 shrink-0 sm:mx-0" strokeWidth={1.6} />
          <span className="hidden flex-1 truncate text-left sm:inline">{t('search.trigger')}</span>
          <kbd className="ds-kbd pointer-events-none hidden select-none sm:inline-flex">{modifier} K</kbd>
        </button>

        <div className="pointer-events-auto flex items-center justify-end gap-1.5 sm:ml-auto">
          <TelegramMenu />
          <AccountMenu />
          {desktop && <WindowControls win={desktop} className="-mr-3 ml-1.5 self-start sm:-mr-4" />}
        </div>
      </header>

      {/* Desktop rail: free-standing icons; hover or the pin button opens the full panel. */}
      <nav aria-label="Navigation"
        className={cn('fixed inset-y-0 left-0 z-40 hidden flex-col overflow-hidden pt-14 transition-[width,background-color,box-shadow] duration-700 ease-ds lg:flex',
          expanded ? 'ds-menu' : 'bg-transparent shadow-none')}
        style={{ width: expanded ? sidebarWidth : 56 }}
        onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}
        onFocusCapture={() => hover(true)}
        onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hover(false); }}>
        <div className="no-scrollbar h-full overflow-y-auto overflow-x-hidden px-3 pb-3 pt-0.5">
          {navList(expanded)}
        </div>
        {/* The open panel's right edge sets its width. */}
        {expanded && (
          <ResizeHandle className="right-0"
            onResizeStart={() => { resizeStart.current = sidebarWidth; }}
            onResize={(delta) => setSidebarWidth(clamp(resizeStart.current + delta, SIDEBAR_MIN, SIDEBAR_MAX))}
            onResizeEnd={() => setSidebarWidth((width) => { try { window.localStorage.setItem(widthStorageKey, String(width)); } catch { /* storage unavailable */ } return width; })}
            onReset={() => { setSidebarWidth(SIDEBAR_WIDTH); try { window.localStorage.removeItem(widthStorageKey); } catch { /* storage unavailable */ } }} />
        )}
      </nav>

      {mobileOpen && (
        <MobileMenu groups={groups} activePath={activePath} openTasks={openTasks} onClose={() => setMobileOpen(false)} onNavigate={setPendingHref} />
      )}

      <div className={cn('pt-14 transition-[padding] duration-700 ease-ds', pinned ? 'lg:pl-[var(--sidebar-w)]' : 'lg:pl-[56px]')}>
        <main className={cn('w-full pb-28 lg:pb-0', fullBleed.some((href) => isActive(pathname, href)) ? 'min-h-0' : 'mx-auto max-w-[1800px] px-4 py-5 sm:px-6 lg:px-10 lg:py-8 2xl:px-14')}>
          {error && (
            <div role="alert" className="ds-menu mb-6 flex flex-col gap-3 rounded-[16px] px-3.5 py-[11px] text-[13px] animate-in fade-in slide-in-from-top-2 sm:flex-row sm:items-center">
              <p className="flex-1"><span className="font-semibold text-destructive">{t('common.errorLoading')}</span> <span className="text-muted-foreground">{error}</span></p>
              <Button size="sm" variant="outline" onClick={() => void reload()}>{t('common.retry')}</Button>
            </div>
          )}
          <div key={pathname} className="page-enter">{children}</div>
        </main>
      </div>

      {/* Phone dock: one glass bar at the bottom edge, icons with short labels. */}
      <nav aria-label={t('shell.openNav')} className="pb-safe pointer-events-none fixed inset-x-0 bottom-2 z-40 flex justify-center px-3 lg:hidden">
        <div className="ds-float ds-glass pointer-events-auto flex w-full max-w-[26rem] items-stretch justify-between gap-0.5 rounded-[26px] p-1 shadow-md">
          {mobileNav.map((item) => {
            const isMenu = item.href === '#menu';
            const active = isMenu ? mobileOpen : !mobileOpen && isActive(activePath, item.href);
            const className = cn('flex h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] rounded-[22px] text-[10.5px] font-medium leading-none transition-[background-color,color,transform] duration-500 ease-ds active:scale-95 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring',
              active ? 'bg-foreground/[.08] text-foreground' : 'text-muted-foreground');
            const content = (
              <>
                <item.icon className={cn('h-[19px] w-[19px] shrink-0', active && 'text-brand')} strokeWidth={active ? 1.9 : 1.6} />
                <span className="max-w-full truncate px-1">{t(item.key)}</span>
              </>
            );
            return isMenu ? (
              <button key={item.href} type="button" onClick={() => setMobileOpen((open) => !open)} className={className} aria-expanded={mobileOpen} aria-label={t('shell.openNav')}>{content}</button>
            ) : (
              <Link key={item.href} href={item.href} className={className} aria-current={active ? 'page' : undefined} onClick={() => setPendingHref(item.href)}>{content}</Link>
            );
          })}
        </div>
      </nav>

      {onboarding && <Walkthrough onClose={() => setOnboarding(false)} />}
      {paletteUsed && <GlobalSearch open={paletteOpen} onOpenChange={setPaletteOpen} pages={navItems.map((item) => ({ href: item.href, label: t(item.key), icon: item.icon }))} />}
    </div>
  );
}

/**
 * Phones: every page as a grid of tiles in a sheet that slides up from the dock (the desktop rail as a
 * list would be a narrow column with a gap in the middle). Tap outside, the menu button or drag the
 * sheet down to close it.
 */
function MobileMenu({ groups, activePath, openTasks, onClose, onNavigate }: {
  groups: ResolvedNavGroup[]; activePath: string; openTasks: number;
  onClose: () => void; onNavigate: (href: string) => void;
}) {
  const { t } = useI18n();
  const { mode, user } = useAccount();
  const [drag, setDrag] = useState(0);
  const dragStart = useRef<number | null>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Dragging down while the sheet is scrolled to its top closes it.
  const onTouchStart = (event: React.TouchEvent) => {
    dragStart.current = (sheet.current?.scrollTop ?? 0) <= 0 ? event.touches[0].clientY : null;
  };
  const onTouchMove = (event: React.TouchEvent) => {
    if (dragStart.current !== null) setDrag(Math.max(0, event.touches[0].clientY - dragStart.current));
  };
  const onTouchEnd = () => {
    if (drag > 90) onClose();
    dragStart.current = null;
    setDrag(0);
  };

  const name = user ? user.display_name || user.username : null;
  return (
    <div className="fixed inset-0 z-[45] lg:hidden">
      <button type="button" className="absolute inset-0 bg-black/25 backdrop-blur-[6px] duration-500 animate-in fade-in" aria-label={t('shell.closeNav')} onClick={onClose} />
      <div ref={sheet} role="dialog" aria-modal="true" aria-label={t('shell.openNav')}
        onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}
        className="ds-menu no-scrollbar absolute inset-x-2 bottom-[calc(72px+env(safe-area-inset-bottom))] max-h-[calc(100dvh-72px-env(safe-area-inset-bottom)-1.5rem)] overflow-y-auto overscroll-contain rounded-[28px] px-3 pb-3 pt-2 duration-500 ease-ds animate-in fade-in slide-in-from-bottom-6"
        style={drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : undefined}>
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-foreground/15" aria-hidden="true" />
        {mode === 'multi' && user && name && (
          <Link href="/settings?tab=account" onClick={() => onNavigate('/settings')}
            className="mb-3 flex items-center gap-3 rounded-[20px] px-2 py-2 transition-colors duration-300 hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-foreground text-[12px] font-semibold uppercase text-background">{name.slice(0, 2)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">{name}</span>
              <span className="block truncate text-[12px] text-muted-foreground">@{user.username}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" strokeWidth={1.6} />
          </Link>
        )}
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <section key={group.id} className="flex flex-col gap-1.5">
              {group.key && <p className="ds-label px-2">{t(group.key)}</p>}
              <div className="grid grid-cols-4 gap-1">
                {group.items.flatMap((item) => [item, ...item.children]).map((item) => {
                  const active = isActive(activePath, item.href);
                  const badge = item.id === 'tasks' && openTasks > 0 ? openTasks : undefined;
                  return (
                    <Link key={item.id} href={item.href} aria-current={active ? 'page' : undefined} onClick={() => onNavigate(item.href)}
                      className="group flex min-w-0 flex-col items-center gap-1.5 rounded-[18px] px-1 pb-2 pt-2.5 text-center transition-transform duration-300 ease-ds active:scale-95 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
                      <span className={cn('relative flex h-12 w-12 items-center justify-center rounded-[16px] transition-colors duration-300',
                        active ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-foreground/[.06] text-foreground group-hover:bg-foreground/10')}>
                        <item.icon className="h-5 w-5" strokeWidth={1.6} />
                        {badge !== undefined && (
                          <span className="absolute -right-1 -top-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-foreground px-1 text-[10px] font-semibold tabular-nums text-background">
                            {badge > 99 ? '99+' : badge}
                          </span>
                        )}
                      </span>
                      <span className={cn('line-clamp-2 w-full break-words text-[11.5px] leading-tight', active ? 'font-medium text-foreground' : 'text-muted-foreground')}>{t(item.key)}</span>
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * One rail entry. Closed: a free-standing glass circle (active = primary). Open: a full-width nav row.
 * The icon keeps its position between both states, so opening the panel only grows the rows.
 */
const railItemClass = (open: boolean, active: boolean) => cn(
  'group relative flex h-[32px] shrink-0 items-center gap-2.5 overflow-hidden rounded-full pl-[8px] text-[13px] transition-[width,background-color,box-shadow,color,transform] duration-600 ease-ds focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring active:scale-[0.97]',
  open
    ? cn('w-full pr-2.5 shadow-none', active ? 'bg-accent font-medium text-foreground' : 'bg-transparent text-[hsl(var(--fg-2)/var(--fg-2-a))] hover:bg-accent hover:text-foreground')
    : cn('w-[32px]', active ? 'bg-primary text-primary-foreground shadow-sm hover:shadow-md' : 'ds-glass text-foreground hover:bg-glass-hover hover:shadow-md'),
);

function RailLabel({ open, children }: { open: boolean; children: React.ReactNode }) {
  return <span className={cn('flex-1 truncate whitespace-nowrap text-left transition-opacity duration-500 ease-ds', open ? 'opacity-100 delay-100' : 'opacity-0')}>{children}</span>;
}

function RailLink({ item, label, active, open, badge, nested, onNavigate, onIntent }: {
  item: NavItem; label: string; active: boolean; open: boolean; badge?: number; nested?: boolean;
  onNavigate?: (href: string) => void; onIntent?: (href: string) => void;
}) {
  return (
    <Link href={item.href} aria-current={active ? 'page' : undefined} aria-label={open ? undefined : label} className={cn(railItemClass(open, active), nested && 'ml-[18px] w-[calc(100%-18px)] duration-300 animate-in fade-in slide-in-from-top-1')}
      onMouseEnter={() => onIntent?.(item.href)} onFocus={() => onIntent?.(item.href)}
      onClick={(event) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0) onNavigate?.(item.href); }}>
      <item.icon className={cn('h-4 w-4 shrink-0', open && active && 'text-brand')} style={{ width: 16, height: 16 }} strokeWidth={1.6} />
      <RailLabel open={open}>{label}</RailLabel>
      {badge !== undefined && (
        <span key={badge}
          className={cn('inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-semibold tabular-nums transition-colors duration-500 ease-ds animate-in zoom-in-50',
            open ? 'mr-0 bg-foreground text-background' : 'absolute right-0 top-0 scale-90 bg-foreground text-background ring-2 ring-background',
            !open && active && 'bg-primary-foreground text-primary ring-primary')}>
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </Link>
  );
}

/** Signed-in account with links to its settings and sign-out (only with accounts). */
function AccountMenu() {
  const { t } = useI18n();
  const { mode, user, signOut } = useAccount();
  if (mode !== 'multi' || !user) return null;
  const name = user.display_name || user.username;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t('account.menu')} title={name}
          className="ds-glass flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-semibold uppercase shadow-sm transition-[background-color,box-shadow] duration-500 ease-ds hover:bg-glass-hover hover:shadow-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
          {name.slice(0, 2)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[13rem]">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">@{user.username}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link href="/settings?tab=account"><UserRound />{t('account.title')}</Link></DropdownMenuItem>
        {user.is_admin && <DropdownMenuItem asChild><Link href="/settings?tab=users"><Users />{t('account.usersTitle')}</Link></DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}><LogOut />{t('account.signOut')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The brand name; its letters drift up and back in an endless, quiet loop. */
function BrandWord() {
  return (
    <p className="brand-word whitespace-nowrap text-[13px] font-semibold leading-tight tracking-[-0.01em]" aria-label="Anamnesies">
      {Array.from('Anamnesies').map((letter, index) => (
        <span key={index} aria-hidden="true" style={{ '--i': index } as React.CSSProperties}>{letter}</span>
      ))}
    </p>
  );
}
