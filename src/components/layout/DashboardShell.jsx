import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FlaskConical,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  User,
  X,
} from 'lucide-react';
import Logo from '../common/Logo';
import LiveStatusBadge from '../common/LiveStatusBadge';
import { useAuth } from '../../context/AuthContext';

const ROLE_SWITCHER_OPTIONS = [
  { id: 'candidate', label: 'Candidate Portal', path: '/candidate/dashboard' },
  { id: 'hr', label: 'HR Portal', path: '/hr/dashboard' },
  { id: 'vendor', label: 'Vendor Portal', path: '/vendor/dashboard' },
  { id: 'corporate', label: 'Corporate Portal', path: '/corporate/dashboard' },
  { id: 'management', label: 'Management / Admin', path: '/management/dashboard' },
];

const GROUP_ACCENT_STYLES = {
  sky: {
    box: 'rounded-2xl border border-[#159BD7]/30 bg-[#E6F5FD]/90 p-2 shadow-[0_2px_10px_-4px_rgba(21,155,215,0.18)]',
    label: 'text-[#0B74A6]',
    dot: 'bg-[#159BD7]',
    badge: 'bg-white/95 text-[#0B74A6] border-[#159BD7]/25',
  },
  orange: {
    box: 'rounded-2xl border border-[#FF8A35]/30 bg-[#FFF2E6]/90 p-2 shadow-[0_2px_10px_-4px_rgba(255,138,53,0.18)]',
    label: 'text-[#C85A0E]',
    dot: 'bg-[#FF8A35]',
    badge: 'bg-white/95 text-[#C85A0E] border-[#FF8A35]/25',
  },
  emerald: {
    box: 'rounded-2xl border border-emerald-300/60 bg-emerald-50/90 p-2 shadow-[0_2px_10px_-4px_rgba(16,185,129,0.16)]',
    label: 'text-emerald-800',
    dot: 'bg-emerald-500',
    badge: 'bg-white/95 text-emerald-700 border-emerald-200',
  },
  indigo: {
    box: 'rounded-2xl border border-indigo-300/55 bg-indigo-50/85 p-2 shadow-[0_2px_10px_-4px_rgba(99,102,241,0.16)]',
    label: 'text-indigo-800',
    dot: 'bg-indigo-500',
    badge: 'bg-white/95 text-indigo-700 border-indigo-200',
  },
  amber: {
    box: 'rounded-2xl border border-amber-300/65 bg-amber-50/85 p-2 shadow-[0_2px_10px_-4px_rgba(245,158,11,0.16)]',
    label: 'text-amber-800',
    dot: 'bg-amber-500',
    badge: 'bg-white/95 text-amber-800 border-amber-200',
  },
  slate: {
    box: 'rounded-2xl border border-slate-300/70 bg-slate-100/85 p-2 shadow-[0_2px_10px_-4px_rgba(15,23,42,0.08)]',
    label: 'text-slate-700',
    dot: 'bg-slate-500',
    badge: 'bg-white/95 text-slate-600 border-slate-200',
  },
  navy: {
    box: 'rounded-2xl border border-[#16324F]/15 bg-[#EEF3F9]/90 p-2 shadow-[0_2px_10px_-4px_rgba(22,50,79,0.12)]',
    label: 'text-[#16324F]',
    dot: 'bg-[#16324F]',
    badge: 'bg-white/95 text-[#16324F] border-[#16324F]/15',
  },
  default: {
    box: '',
    label: 'text-[#64748B]',
    dot: 'bg-[#94A3B8]',
    badge: 'bg-white/90 text-[#475569] border-slate-200/80',
  },
};

export default function DashboardShell({
  roleId,
  roleLabel,
  userProfile,
  navGroups,
  activeTab,
  onSelectTab,
  notifications = [],
  profileMenuItems = null,
  syncStatus = null,
  children,
}) {
  const navigate = useNavigate();
  const { user, isAuthenticated, logout } = useAuth();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const effectiveProfile =
    isAuthenticated && user && roleId === 'candidate'
      ? {
          name: user.displayName || userProfile?.name,
          subtitle: user.email,
          email: user.email,
        }
      : userProfile;

  const handleSignOut = async () => {
    setProfileOpen(false);
    if (isAuthenticated) {
      try {
        await logout();
      } catch {
        // Fallback to login route even if sign-out fails locally
      }
    }
    navigate('/login');
  };

  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifList, setNotifList] = useState(notifications);

  const notifRef = useRef(null);
  const profileRef = useRef(null);

  useEffect(() => {
    setNotifList(notifications);
  }, [notifications]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const unreadCount = notifList.filter((n) => n.unread).length;

  const markAllRead = () => {
    setNotifList((prev) => prev.map((n) => ({ ...n, unread: false })));
  };

  const activeNavItem = navGroups
    .flatMap((g) => g.items)
    .find((item) => item.id === activeTab);

  const handleSelectNav = (id) => {
    onSelectTab(id);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderSidebarContent = (isMobile = false) => (
    <div className="fz-glass-sidebar flex h-full flex-col text-[#16324F]">
      {/* Sidebar Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#16324F]/[0.08] px-4">
        {!sidebarCollapsed || isMobile ? (
          <Logo variant="dark" size="sm" to="/" />
        ) : (
          <Link
            to="/"
            className="mx-auto flex h-8 w-8 items-center justify-center rounded-xl bg-[#16324F] font-display text-xs font-extrabold text-white shadow-sm"
            title="FutureZar Home"
          >
            F<span className="text-[#38BDF8]">Z</span>
          </Link>
        )}

        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#16324F]/5 hover:text-[#16324F]"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex rounded-lg p-1.5 text-[#64748B] hover:bg-[#16324F]/5 hover:text-[#16324F]"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Role Tag */}
      {(!sidebarCollapsed || isMobile) && (
        <div className="border-b border-[#16324F]/[0.06] px-3.5 py-2.5">
          <div className="rounded-xl border border-[#159BD7]/20 bg-gradient-to-r from-[#EAF7FF]/80 to-white/70 px-3 py-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#159BD7]">Workspace Portal</div>
            <div className="mt-0.5 text-xs font-bold text-[#16324F] truncate">{roleLabel}</div>
          </div>
        </div>
      )}

      {/* Navigation Links with Clean Separated Module Parts */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-3" aria-label="Dashboard Sidebar">
        {navGroups.map((group) => {
          const accentStyle =
            GROUP_ACCENT_STYLES[group.accent || 'default'] || GROUP_ACCENT_STYLES.default;
          const useCardWrap = Boolean(group.accent && (!sidebarCollapsed || isMobile));
          return (
            <div key={group.title || 'default'} className={useCardWrap ? accentStyle.box : ''}>
              {group.title && (!sidebarCollapsed || isMobile) && (
                <div className="mb-1.5 flex items-center justify-between gap-1 px-1.5 pt-0.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${accentStyle.dot}`} />
                    <span className={`truncate text-[9.5px] font-bold uppercase tracking-wide ${accentStyle.label}`}>
                      {group.title}
                    </span>
                  </div>
                  {group.badge && (
                    <span className={`shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-tight ${accentStyle.badge}`}>
                      {group.badge}
                    </span>
                  )}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectNav(item.id)}
                      title={sidebarCollapsed && !isMobile ? item.label : undefined}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium transition-all ${
                        isActive
                          ? 'bg-[#159BD7] text-white shadow-sm shadow-[#159BD7]/25 font-semibold'
                          : 'text-[#334155] hover:bg-white/90 hover:text-[#16324F]'
                      } ${sidebarCollapsed && !isMobile ? 'justify-center px-2' : ''}`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-[#64748B]'}`} />
                      {(!sidebarCollapsed || isMobile) && <span className="truncate">{item.label}</span>}
                      {(!sidebarCollapsed || isMobile) && item.badge && (
                        <span
                          className={`ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                            isActive ? 'bg-white/25 text-white' : 'bg-[#FF8A35] text-white'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Sidebar Footer */}
      <div className="border-t border-[#16324F]/[0.08] p-2.5">
        <Link
          to="/"
          className={`flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-[#475569] hover:bg-white/80 hover:text-[#16324F] ${
            sidebarCollapsed && !isMobile ? 'justify-center px-2' : ''
          }`}
          title="Return to Public Website"
        >
          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
          {(!sidebarCollapsed || isMobile) && <span>Public Website</span>}
        </Link>
      </div>
    </div>
  );

  return (
    <div className="fz-glass-canvas flex min-h-screen text-[#16324F]">
      {/* Desktop Sticky Frosted Glass Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-all duration-200 ${
          sidebarCollapsed ? 'w-[68px]' : 'w-[272px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#16324F]/45 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 h-full w-72 max-w-[85vw] shadow-2xl">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Right Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* DEV-ONLY DEMO MODE Banner & Switcher (compiled out in production builds) */}
        {import.meta.env.DEV && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#159BD7]/20 bg-[#EAF7FF]/80 px-4 py-1.5 text-xs text-[#16324F] backdrop-blur-md sm:px-6">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FF8A35] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                <FlaskConical className="h-3 w-3" /> LOCAL DEV PREVIEW
              </span>
              <span className="text-[11px] text-[#16324F]/80">
                Development workspace only — hidden in production builds.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="role-switcher" className="hidden sm:inline text-[11px] font-semibold text-[#64748B]">
                Switch Portal:
              </label>
              <select
                id="role-switcher"
                value={roleId}
                onChange={(e) => {
                  const target = ROLE_SWITCHER_OPTIONS.find((r) => r.id === e.target.value);
                  if (target) navigate(target.path);
                }}
                className="rounded-lg border border-[#159BD7]/30 bg-white/90 px-2 py-0.5 text-xs font-semibold text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              >
                {ROLE_SWITCHER_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Sticky Frosted Glass Top Header */}
        <header className="fz-glass-topbar sticky top-0 z-30 flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex lg:hidden h-8 w-8 items-center justify-center rounded-xl border border-[#16324F]/10 bg-white/80 text-[#16324F] hover:bg-white"
              aria-label="Open dashboard menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Breadcrumbs */}
            <div className="flex items-center gap-1.5 text-xs sm:text-[13px] min-w-0">
              <span className="hidden sm:inline font-medium text-[#64748B] truncate">{roleLabel}</span>
              <ChevronRight className="hidden sm:inline h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
              <span className="font-display font-bold text-[#16324F] truncate">
                {activeNavItem?.label || 'Overview'}
              </span>
            </div>
          </div>

          {/* Right Header Controls */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            {syncStatus && <LiveStatusBadge status={syncStatus} />}

            {/* Notifications Popover */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                className="relative flex h-8 w-8 items-center justify-center rounded-xl border border-white/80 bg-white/75 text-[#16324F] shadow-sm backdrop-blur-md hover:border-[#159BD7]/40 hover:text-[#159BD7]"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#FF8A35] px-1 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200/95 bg-white p-3 shadow-2xl ring-1 ring-slate-900/5">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2 px-1">
                    <span className="font-display text-xs font-bold text-[#16324F]">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-[11px] font-semibold text-[#159BD7] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
                    {notifList.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[#64748B]">No new notifications.</p>
                    ) : (
                      notifList.map((n) => (
                        <div
                          key={n.id}
                          className={`rounded-xl p-2.5 text-xs ${n.unread ? 'bg-[#EAF7FF]' : 'bg-slate-50'}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#16324F]">{n.title}</span>
                            <span className="shrink-0 text-[10px] text-[#64748B]">{n.time}</span>
                          </div>
                          <p className="mt-1 text-[#64748B] leading-snug">{n.detail}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Dropdown */}
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2 rounded-xl border border-white/80 bg-white/80 px-2 py-1 text-left shadow-sm backdrop-blur-md hover:border-[#159BD7]/40"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#16324F] font-display text-[11px] font-bold text-white">
                  {(effectiveProfile?.name || 'FZ')
                    .split(' ')
                    .map((s) => s[0])
                    .slice(0, 2)
                    .join('')}
                </div>
                <div className="hidden md:block leading-tight">
                  <div className="max-w-[130px] truncate text-xs font-bold text-[#16324F]">{effectiveProfile?.name}</div>
                  <div className="max-w-[130px] truncate text-[10px] text-[#64748B]">{effectiveProfile?.subtitle}</div>
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-60 rounded-2xl border border-slate-200/95 bg-white p-2 shadow-2xl ring-1 ring-slate-900/5">
                  <div className="border-b border-slate-100 px-3 py-2">
                    <div className="text-xs font-bold text-[#16324F]">{effectiveProfile?.name}</div>
                    <div className="truncate text-[11px] text-[#64748B]">{effectiveProfile?.email}</div>
                  </div>
                  <div className="mt-1 space-y-0.5">
                    {Array.isArray(profileMenuItems) && profileMenuItems.length > 0 ? (
                      profileMenuItems.map((menuItem) => {
                        const MenuIcon = menuItem.icon || User;
                        return (
                          <button
                            key={menuItem.label}
                            type="button"
                            onClick={() => {
                              setProfileOpen(false);
                              if (menuItem.tabId) handleSelectNav(menuItem.tabId);
                              if (menuItem.onClick) menuItem.onClick();
                            }}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#16324F] transition-colors hover:bg-[#EAF7FF] hover:text-[#0E76A8]"
                          >
                            <MenuIcon className="h-3.5 w-3.5 text-[#64748B]" /> {menuItem.label}
                          </button>
                        );
                      })
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setProfileOpen(false);
                            onSelectTab('settings');
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#16324F] transition-colors hover:bg-[#EAF7FF] hover:text-[#0E76A8]"
                        >
                          <Settings className="h-3.5 w-3.5 text-[#64748B]" /> Portal Settings
                        </button>
                        <Link
                          to="/"
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#16324F] transition-colors hover:bg-[#EAF7FF] hover:text-[#0E76A8]"
                        >
                          <User className="h-3.5 w-3.5 text-[#64748B]" /> Visit Public Website
                        </Link>
                      </>
                    )}
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50"
                    >
                      <LogOut className="h-3.5 w-3.5" /> {isAuthenticated ? 'Sign Out' : 'Exit Demo Portal'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Scrollable Content */}
        <main className="flex-1 p-4 sm:p-5 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
