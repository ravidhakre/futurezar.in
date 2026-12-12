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
    <div className="flex h-full flex-col bg-[#16324F] text-slate-200">
      {/* Sidebar Header */}
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/10 px-4">
        {!sidebarCollapsed || isMobile ? (
          <Logo variant="light" size="sm" to="/" />
        ) : (
          <Link
            to="/"
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl bg-white font-display text-sm font-extrabold text-[#16324F]"
            title="FutureZar Home"
          >
            F<span className="text-[#159BD7]">Z</span>
          </Link>
        )}

        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Role Tag */}
      {(!sidebarCollapsed || isMobile) && (
        <div className="border-b border-white/10 px-4 py-3">
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#159BD7]">Workspace Portal</div>
            <div className="mt-0.5 text-xs font-bold text-white truncate">{roleLabel}</div>
          </div>
        </div>
      )}

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Dashboard Sidebar">
        {navGroups.map((group) => (
          <div key={group.title || 'default'}>
            {group.title && (!sidebarCollapsed || isMobile) && (
              <div className="mb-2 px-2.5 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                {group.title}
              </div>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    title={sidebarCollapsed && !isMobile ? item.label : undefined}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-all ${
                      isActive
                        ? 'bg-[#159BD7] text-white shadow-sm'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    } ${sidebarCollapsed && !isMobile ? 'justify-center px-2' : ''}`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                    {(!sidebarCollapsed || isMobile) && <span className="truncate">{item.label}</span>}
                    {(!sidebarCollapsed || isMobile) && item.badge && (
                      <span
                        className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isActive ? 'bg-white/20 text-white' : 'bg-[#FF8A35] text-white'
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
        ))}
      </nav>

      {/* Sidebar Footer */}
      <div className="border-t border-white/10 p-3">
        <Link
          to="/"
          className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-white/10 hover:text-white ${
            sidebarCollapsed && !isMobile ? 'justify-center px-2' : ''
          }`}
          title="Return to Public Website"
        >
          <ExternalLink className="h-4 w-4 shrink-0 text-[#159BD7]" />
          {(!sidebarCollapsed || isMobile) && <span>Public Website</span>}
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F5F8FA] text-[#16324F]">
      {/* Desktop Sticky Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-all duration-200 ${
          sidebarCollapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#16324F]/60 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Right Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* DEV-ONLY DEMO MODE Banner & Switcher (compiled out in production builds) */}
        {import.meta.env.DEV && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#EAF7FF] border-b border-[#159BD7]/20 px-4 py-1.5 text-xs text-[#16324F] sm:px-6">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FF8A35] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                <FlaskConical className="h-3 w-3" /> LOCAL DEV PREVIEW
              </span>
              <span className="text-[#16324F]/80">
                Development workspace only — hidden in production builds.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="role-switcher" className="hidden sm:inline font-semibold text-[#64748B]">
                Switch Portal:
              </label>
              <select
                id="role-switcher"
                value={roleId}
                onChange={(e) => {
                  const target = ROLE_SWITCHER_OPTIONS.find((r) => r.id === e.target.value);
                  if (target) navigate(target.path);
                }}
                className="rounded-lg border border-[#159BD7]/30 bg-white px-2.5 py-1 text-xs font-semibold text-[#16324F] focus:border-[#159BD7] focus:outline-none"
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

        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-[#E5EAF0] bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex lg:hidden h-9 w-9 items-center justify-center rounded-xl border border-[#E5EAF0] text-[#16324F] hover:bg-[#F5F8FA]"
              aria-label="Open dashboard menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Breadcrumbs */}
            <div className="flex items-center gap-1.5 text-xs sm:text-sm min-w-0">
              <span className="hidden sm:inline font-medium text-[#64748B] truncate">{roleLabel}</span>
              <ChevronRight className="hidden sm:inline h-4 w-4 shrink-0 text-[#64748B]" />
              <span className="font-display font-bold text-[#16324F] truncate">
                {activeNavItem?.label || 'Overview'}
              </span>
            </div>
          </div>

          {/* Right Header Controls */}
          <div className="flex items-center gap-2 sm:gap-3">
            {syncStatus && <LiveStatusBadge status={syncStatus} />}
            {/* Notifications Popover */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7]"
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
                <div className="absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#E5EAF0] bg-white p-3 shadow-card-hover">
                  <div className="flex items-center justify-between border-b border-[#E5EAF0] pb-2.5 px-1">
                    <span className="font-display text-sm font-bold text-[#16324F]">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-xs font-semibold text-[#159BD7] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
                    {notifList.map((n) => (
                      <div
                        key={n.id}
                        className={`rounded-xl p-2.5 text-xs ${n.unread ? 'bg-[#EAF7FF]/70' : 'bg-[#F5F8FA]/60'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#16324F]">{n.title}</span>
                          <span className="shrink-0 text-[10px] text-[#64748B]">{n.time}</span>
                        </div>
                        <p className="mt-1 text-[#64748B] leading-snug">{n.detail}</p>
                      </div>
                    ))}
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
                className="flex items-center gap-2.5 rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-left hover:border-[#159BD7]"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#16324F] font-display text-xs font-bold text-white">
                  {(effectiveProfile?.name || 'FZ')
                    .split(' ')
                    .map((s) => s[0])
                    .slice(0, 2)
                    .join('')}
                </div>
                <div className="hidden md:block leading-tight">
                  <div className="text-xs font-bold text-[#16324F] max-w-[140px] truncate">{effectiveProfile?.name}</div>
                  <div className="text-[10px] text-[#64748B] max-w-[140px] truncate">{effectiveProfile?.subtitle}</div>
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-full mt-2 w-60 rounded-2xl border border-[#E5EAF0] bg-white p-2 shadow-card-hover">
                  <div className="border-b border-[#E5EAF0] px-3 py-2.5">
                    <div className="text-sm font-bold text-[#16324F]">{effectiveProfile?.name}</div>
                    <div className="text-xs text-[#64748B] truncate">{effectiveProfile?.email}</div>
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
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#16324F] hover:bg-[#F5F8FA]"
                          >
                            <MenuIcon className="h-4 w-4 text-[#64748B]" /> {menuItem.label}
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
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#16324F] hover:bg-[#F5F8FA]"
                        >
                          <Settings className="h-4 w-4 text-[#64748B]" /> Portal Settings
                        </button>
                        <Link
                          to="/"
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#16324F] hover:bg-[#F5F8FA]"
                        >
                          <User className="h-4 w-4 text-[#64748B]" /> Visit Public Website
                        </Link>
                      </>
                    )}
                    <div className="my-1 border-t border-[#E5EAF0]" />
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                    >
                      <LogOut className="h-4 w-4" /> {isAuthenticated ? 'Sign Out' : 'Exit Demo Portal'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Scrollable Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
