import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FlaskConical,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Search,
  Settings,
  Star,
  User,
  X,
} from 'lucide-react';
import Logo from '../common/Logo';
import LiveStatusBadge from '../common/LiveStatusBadge';
import { useAuth } from '../../context/AuthContext';
import { findNavBreadcrumb, resolvePrimaryNavTabId } from '../../lib/adminNavigationConfig';

const ROLE_SWITCHER_OPTIONS = [
  { id: 'candidate', label: 'Candidate Portal', path: '/candidate/dashboard' },
  { id: 'hr', label: 'HR Portal', path: '/hr/dashboard' },
  { id: 'vendor', label: 'Vendor Portal', path: '/vendor/dashboard' },
  { id: 'corporate', label: 'Corporate Portal', path: '/corporate/dashboard' },
  { id: 'management', label: 'Management / Admin', path: '/management/dashboard' },
];

const CATEGORY_ACCENT_STYLES = {
  navy: {
    iconBg: 'bg-[#16324F]/10 text-[#16324F]',
    iconBgActive: 'bg-[#16324F] text-white',
    dot: 'bg-[#16324F]',
    badge: 'bg-[#16324F]/10 text-[#16324F]',
    label: 'text-[#16324F]',
  },
  sky: {
    iconBg: 'bg-[#E6F5FD] text-[#0E76A8]',
    iconBgActive: 'bg-[#159BD7] text-white',
    dot: 'bg-[#159BD7]',
    badge: 'bg-[#E6F5FD] text-[#0B74A6]',
    label: 'text-[#0B74A6]',
  },
  orange: {
    iconBg: 'bg-[#FFF3E8] text-[#D96814]',
    iconBgActive: 'bg-[#FF8A35] text-white',
    dot: 'bg-[#FF8A35]',
    badge: 'bg-[#FFF3E8] text-[#C85A0E]',
    label: 'text-[#C85A0E]',
  },
  emerald: {
    iconBg: 'bg-emerald-50 text-emerald-700',
    iconBgActive: 'bg-emerald-600 text-white',
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-50 text-emerald-700',
    label: 'text-emerald-800',
  },
  indigo: {
    iconBg: 'bg-indigo-50 text-indigo-700',
    iconBgActive: 'bg-indigo-600 text-white',
    dot: 'bg-indigo-500',
    badge: 'bg-indigo-50 text-indigo-700',
    label: 'text-indigo-800',
  },
  teal: {
    iconBg: 'bg-teal-50 text-teal-700',
    iconBgActive: 'bg-teal-600 text-white',
    dot: 'bg-teal-500',
    badge: 'bg-teal-50 text-teal-700',
    label: 'text-teal-800',
  },
  amber: {
    iconBg: 'bg-amber-50 text-amber-700',
    iconBgActive: 'bg-amber-600 text-white',
    dot: 'bg-amber-500',
    badge: 'bg-amber-50 text-amber-800',
    label: 'text-amber-800',
  },
  slate: {
    iconBg: 'bg-slate-100 text-slate-700',
    iconBgActive: 'bg-slate-700 text-white',
    dot: 'bg-slate-500',
    badge: 'bg-slate-100 text-slate-700',
    label: 'text-slate-700',
  },
  default: {
    iconBg: 'bg-slate-100 text-slate-600',
    iconBgActive: 'bg-[#16324F] text-white',
    dot: 'bg-slate-400',
    badge: 'bg-slate-100 text-slate-600',
    label: 'text-[#475569]',
  },
};

function readStoredIds(key, fallback = []) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredIds(key, list) {
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Ignore private-mode storage quota failures
  }
}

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
  enableCommandNavigation = false,
  children,
}) {
  const navigate = useNavigate();
  const { user, isAuthenticated, logout } = useAuth();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [menuSearch, setMenuSearch] = useState('');

  const pinnedStorageKey = `fz_nav_pinned_${roleId || 'portal'}`;
  const recentStorageKey = `fz_nav_recent_${roleId || 'portal'}`;

  const [pinnedIds, setPinnedIds] = useState(() =>
    enableCommandNavigation ? readStoredIds(pinnedStorageKey, []) : []
  );
  const [recentIds, setRecentIds] = useState(() =>
    enableCommandNavigation ? readStoredIds(recentStorageKey, []) : []
  );

  // Track open/collapsed state per category (keyed by group.id || group.title)
  const [openCategories, setOpenCategories] = useState(() => {
    const init = {};
    for (const g of navGroups || []) {
      const key = g.id || g.title || 'default';
      const containsActive = (g.items || []).some((it) => it.id === activeTab);
      init[key] = Boolean(g.defaultOpen || containsActive || !enableCommandNavigation);
    }
    return init;
  });

  const effectiveProfile =
    isAuthenticated && user && roleId === 'candidate'
      ? {
          name: user.displayName || userProfile?.name,
          subtitle: user.email,
          email: user.email,
        }
      : userProfile;

  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifList, setNotifList] = useState(notifications);

  const notifRef = useRef(null);
  const profileRef = useRef(null);
  const searchInputRef = useRef(null);

  // Build lookup of RBAC-permitted items so Pinned & Recent NEVER surface unauthorized items
  const permittedItemMap = useMemo(() => {
    const map = new Map();
    for (const group of navGroups || []) {
      for (const item of group.items || []) {
        map.set(item.id, { ...item, categoryTitle: group.title, categoryId: group.id || group.title });
      }
    }
    return map;
  }, [navGroups]);

  const breadcrumb = useMemo(() => findNavBreadcrumb(navGroups, activeTab), [navGroups, activeTab]);
  const highlightedTabId = useMemo(() => resolvePrimaryNavTabId(activeTab), [activeTab]);

  // Auto-expand the category containing the active tab & track recently visited menus
  useEffect(() => {
    if (!activeTab) return;
    if (breadcrumb.categoryId) {
      setOpenCategories((prev) =>
        prev[breadcrumb.categoryId] ? prev : { ...prev, [breadcrumb.categoryId]: true }
      );
    }
    if (enableCommandNavigation && permittedItemMap.has(activeTab)) {
      setRecentIds((prev) => {
        const next = [activeTab, ...prev.filter((id) => id !== activeTab)].slice(0, 5);
        writeStoredIds(recentStorageKey, next);
        return next;
      });
    }
  }, [activeTab, breadcrumb.categoryId, enableCommandNavigation, permittedItemMap, recentStorageKey]);

  // Global Ctrl+K / Cmd+K menu search shortcut for Command Center
  useEffect(() => {
    if (!enableCommandNavigation) return undefined;
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        e.preventDefault();
        if (window.innerWidth < 1024) {
          setMobileOpen(true);
          setTimeout(() => searchInputRef.current?.focus(), 80);
        } else {
          if (sidebarCollapsed) setSidebarCollapsed(false);
          setTimeout(() => searchInputRef.current?.focus(), 40);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableCommandNavigation, sidebarCollapsed]);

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

  const handleSelectNav = (id) => {
    onSelectTab(id);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggleCategory = (catKey) => {
    setOpenCategories((prev) => ({ ...prev, [catKey]: !prev[catKey] }));
  };

  const togglePin = (e, id) => {
    e.stopPropagation();
    setPinnedIds((prev) => {
      const exists = prev.includes(id);
      const next = exists ? prev.filter((x) => x !== id) : [id, ...prev].slice(0, 6);
      writeStoredIds(pinnedStorageKey, next);
      return next;
    });
  };

  const pinnedItems = useMemo(
    () => pinnedIds.map((id) => permittedItemMap.get(id)).filter(Boolean),
    [pinnedIds, permittedItemMap]
  );

  const recentItems = useMemo(
    () =>
      recentIds
        .filter((id) => id !== activeTab && !pinnedIds.includes(id))
        .map((id) => permittedItemMap.get(id))
        .filter(Boolean)
        .slice(0, 4),
    [recentIds, activeTab, pinnedIds, permittedItemMap]
  );

  // Instant menu search across category titles, sections, labels & keywords
  const normalizedSearch = menuSearch.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!normalizedSearch) return navGroups;
    return (navGroups || [])
      .map((group) => {
        const groupMatches = String(group.title || '').toLowerCase().includes(normalizedSearch);
        const matchedItems = (group.items || []).filter((item) => {
          if (groupMatches) return true;
          const haystack = [
            item.label,
            item.section,
            item.id,
            ...(Array.isArray(item.keywords) ? item.keywords : []),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return haystack.includes(normalizedSearch);
        });
        return { ...group, items: matchedItems };
      })
      .filter((g) => g.items.length > 0);
  }, [navGroups, normalizedSearch]);

  const allExpanded = useMemo(
    () => (navGroups || []).every((g) => openCategories[g.id || g.title || 'default']),
    [navGroups, openCategories]
  );

  const toggleExpandAll = () => {
    const nextState = !allExpanded;
    const next = {};
    for (const g of navGroups || []) {
      next[g.id || g.title || 'default'] = nextState;
    }
    setOpenCategories(next);
  };

  const openQuickSearch = () => {
    if (window.innerWidth < 1024) {
      setMobileOpen(true);
      setTimeout(() => searchInputRef.current?.focus(), 80);
    } else {
      if (sidebarCollapsed) setSidebarCollapsed(false);
      setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  };

  const renderSidebarContent = (isMobile = false) => {
    const expanded = !sidebarCollapsed || isMobile;

    return (
      <div className="fz-glass-sidebar flex h-full flex-col text-[#16324F]">
        {/* Sidebar Brand Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#16324F]/[0.08] px-4">
          {expanded ? (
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

        {/* Workspace Tag & Global Menu Search */}
        {expanded && (
          <div className="shrink-0 space-y-2.5 border-b border-[#16324F]/[0.07] px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#159BD7]/20 bg-gradient-to-r from-[#EAF7FF]/90 via-white/80 to-white/60 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#0E76A8]">
                  Workspace Portal
                </div>
                <div className="truncate text-xs font-extrabold text-[#16324F]">{roleLabel}</div>
              </div>
              {enableCommandNavigation && (
                <button
                  type="button"
                  onClick={toggleExpandAll}
                  className="shrink-0 rounded-lg border border-slate-200/80 bg-white/90 px-2 py-1 text-[10px] font-semibold text-[#475569] transition hover:border-[#159BD7]/50 hover:text-[#0E76A8]"
                  title={allExpanded ? 'Collapse all categories' : 'Expand all categories'}
                >
                  {allExpanded ? 'Collapse' : 'Expand'}
                </button>
              )}
            </div>

            {enableCommandNavigation && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={menuSearch}
                  onChange={(e) => setMenuSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setMenuSearch('');
                      e.currentTarget.blur();
                    } else if (e.key === 'Enter' && filteredGroups[0]?.items?.[0]) {
                      handleSelectNav(filteredGroups[0].items[0].id);
                      setMenuSearch('');
                    }
                  }}
                  placeholder="Find menu or module... (Ctrl+K)"
                  aria-label="Search navigation menus"
                  className="w-full rounded-xl border border-slate-200/90 bg-white/90 py-1.5 pl-8 pr-7 text-xs text-[#16324F] placeholder-[#64748B]/80 transition focus:border-[#159BD7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#159BD7]/15"
                />
                {menuSearch && (
                  <button
                    type="button"
                    onClick={() => setMenuSearch('')}
                    aria-label="Clear menu search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#16324F]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Scrollable Navigation Body */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-2" aria-label="Dashboard Sidebar">
          {/* Pinned & Recently Visited Quick Strips (Command Center only, hidden during active search) */}
          {enableCommandNavigation && expanded && !normalizedSearch && (pinnedItems.length > 0 || recentItems.length > 0) && (
            <div className="space-y-2 border-b border-slate-200/70 pb-2.5 mb-1">
              {pinnedItems.length > 0 && (
                <div>
                  <div className="mb-1 flex items-center gap-1 px-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-700">
                    <Pin className="h-2.5 w-2.5" /> Pinned
                  </div>
                  <div className="space-y-0.5">
                    {pinnedItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <div
                          key={`pin-${item.id}`}
                          className={`group flex items-center gap-1 rounded-lg pr-1 transition ${
                            isActive ? 'bg-[#159BD7] text-white' : 'hover:bg-slate-100/80'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectNav(item.id)}
                            className={`flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs font-medium ${
                              isActive ? 'text-white font-semibold' : 'text-[#1E293B]'
                            }`}
                          >
                            <Icon className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-white' : 'text-[#0E76A8]'}`} />
                            <span className="truncate">{item.label}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => togglePin(e, item.id)}
                            title="Unpin menu"
                            aria-label={`Unpin ${item.label}`}
                            className={`rounded p-1 transition ${
                              isActive ? 'text-white/85 hover:text-white' : 'text-amber-500 hover:bg-amber-50'
                            }`}
                          >
                            <Star className="h-3 w-3 fill-current" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {recentItems.length > 0 && (
                <div>
                  <div className="mb-1 flex items-center gap-1 px-1.5 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                    <Clock className="h-2.5 w-2.5" /> Recent
                  </div>
                  <div className="flex flex-wrap gap-1 px-1">
                    {recentItems.map((item) => (
                      <button
                        key={`rec-${item.id}`}
                        type="button"
                        onClick={() => handleSelectNav(item.id)}
                        className="max-w-full truncate rounded-lg border border-slate-200/80 bg-white/85 px-2 py-0.5 text-[11px] font-medium text-[#475569] transition hover:border-[#159BD7]/50 hover:bg-[#EAF7FF]/70 hover:text-[#16324F]"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Empty search state */}
          {normalizedSearch && filteredGroups.length === 0 && expanded && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white/70 px-3 py-6 text-center text-xs text-[#64748B]">
              No matching menu found for &ldquo;{menuSearch}&rdquo;.
            </div>
          )}

          {/* Category Accordions */}
          {filteredGroups.map((group) => {
            const catKey = group.id || group.title || 'default';
            const accent = CATEGORY_ACCENT_STYLES[group.accent || 'default'] || CATEGORY_ACCENT_STYLES.default;
            const CategoryIcon = group.icon;
            const hasActiveChild = (group.items || []).some(
              (it) => it.id === activeTab || it.id === highlightedTabId
            );
            const isOpen =
              !enableCommandNavigation || Boolean(normalizedSearch) || Boolean(openCategories[catKey]);

            // Track rendered section labels inside each category
            let lastSection = '';

            return (
              <div
                key={catKey}
                className={
                  enableCommandNavigation && expanded
                    ? 'rounded-xl border border-slate-200/65 bg-white/65 transition-colors'
                    : ''
                }
              >
                {/* Category Header */}
                {group.title && expanded && (
                  enableCommandNavigation ? (
                    <button
                      type="button"
                      onClick={() => toggleCategory(catKey)}
                      aria-expanded={isOpen}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                        hasActiveChild
                          ? 'bg-white/95 text-[#16324F]'
                          : 'hover:bg-white/90 text-[#334155]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {CategoryIcon ? (
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors ${
                              hasActiveChild ? accent.iconBgActive : accent.iconBg
                            }`}
                          >
                            <CategoryIcon className="h-3.5 w-3.5" />
                          </span>
                        ) : (
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${accent.dot}`} />
                        )}
                        <span className="truncate text-[12px] font-bold tracking-tight text-[#16324F]">
                          {group.title}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {group.badge && !isOpen && (
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${accent.badge}`}>
                            {group.badge}
                          </span>
                        )}
                        <ChevronDown
                          className={`h-3.5 w-3.5 text-[#64748B] transition-transform duration-150 ${
                            isOpen ? 'rotate-0' : '-rotate-90'
                          }`}
                        />
                      </div>
                    </button>
                  ) : (
                    <div className="mb-1.5 flex items-center justify-between gap-1 px-2 pt-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${accent.dot}`} />
                        <span className={`truncate text-[10px] font-bold uppercase tracking-wider ${accent.label}`}>
                          {group.title}
                        </span>
                      </div>
                      {group.badge && (
                        <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[9.5px] font-bold ${accent.badge}`}>
                          {group.badge}
                        </span>
                      )}
                    </div>
                  )
                )}

                {/* Category Items */}
                {(isOpen || !expanded) && (
                  <div
                    className={
                      enableCommandNavigation && expanded
                        ? 'space-y-0.5 border-t border-slate-100 px-1.5 pb-1.5 pt-1'
                        : 'space-y-0.5'
                    }
                  >
                    {(group.items || []).map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id || highlightedTabId === item.id;
                      const isPinned = pinnedIds.includes(item.id);
                      const showSectionHeader =
                        enableCommandNavigation && expanded && item.section && item.section !== lastSection;
                      if (item.section) lastSection = item.section;

                      return (
                        <React.Fragment key={item.id}>
                          {showSectionHeader && (
                            <div className="px-2 pt-2 pb-0.5 text-[9.5px] font-bold uppercase tracking-wider text-[#64748B]/90 first:pt-1">
                              {item.section}
                            </div>
                          )}
                          <div
                            className={`group relative flex items-center rounded-lg transition-all ${
                              isActive
                                ? 'bg-[#159BD7] text-white shadow-sm shadow-[#159BD7]/20'
                                : 'text-[#334155] hover:bg-slate-100/85 hover:text-[#16324F]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleSelectNav(item.id)}
                              title={!expanded ? `${group.title ? `${group.title}: ` : ''}${item.label}` : undefined}
                              className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] transition ${
                                isActive ? 'font-semibold text-white' : 'font-medium'
                              } ${!expanded ? 'justify-center px-2 py-2' : ''}`}
                            >
                              <Icon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  isActive ? 'text-white' : 'text-[#64748B] group-hover:text-[#0E76A8]'
                                }`}
                              />
                              {expanded && <span className="truncate">{item.label}</span>}
                              {expanded && item.badge && (
                                <span
                                  className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                                    isActive ? 'bg-white/25 text-white' : 'bg-[#FF8A35] text-white'
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </button>

                            {enableCommandNavigation && expanded && (
                              <button
                                type="button"
                                onClick={(e) => togglePin(e, item.id)}
                                title={isPinned ? 'Unpin from favorites' : 'Pin to favorites'}
                                aria-label={isPinned ? `Unpin ${item.label}` : `Pin ${item.label}`}
                                className={`mr-1 shrink-0 rounded p-1 transition ${
                                  isPinned
                                    ? isActive
                                      ? 'text-amber-200 opacity-100'
                                      : 'text-amber-500 opacity-100'
                                    : isActive
                                      ? 'text-white/70 opacity-0 group-hover:opacity-100 hover:text-white'
                                      : 'text-[#94A3B8] opacity-0 group-hover:opacity-100 hover:text-amber-500'
                                }`}
                              >
                                <Star className={`h-3 w-3 ${isPinned ? 'fill-current' : ''}`} />
                              </button>
                            )}
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer */}
        <div className="shrink-0 border-t border-[#16324F]/[0.08] p-2.5">
          <Link
            to="/"
            className={`flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-[#475569] hover:bg-white/85 hover:text-[#16324F] ${
              !expanded ? 'justify-center px-2' : ''
            }`}
            title="Return to Public Website"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
            {expanded && <span>Public Website</span>}
          </Link>
        </div>
      </div>
    );
  };

  return (
    <div className="fz-glass-canvas flex min-h-screen text-[#16324F]">
      {/* Desktop Sticky Enterprise Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-all duration-200 ${
          sidebarCollapsed ? 'w-[68px]' : 'w-[280px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile / Tablet Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#16324F]/45 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 h-full w-80 max-w-[86vw] shadow-2xl">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Right Main Workspace Column */}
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

        {/* Sticky Top Header with Multi-Level Breadcrumbs */}
        <header className="fz-glass-topbar sticky top-0 z-30 flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex lg:hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#16324F]/10 bg-white/85 text-[#16324F] hover:bg-white"
              aria-label="Open dashboard menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Breadcrumbs */}
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs sm:text-[13px] min-w-0">
              <span className="hidden xl:inline font-medium text-[#64748B] truncate">{roleLabel}</span>
              {breadcrumb.categoryTitle && (
                <>
                  <ChevronRight className="hidden xl:inline h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                  <span className="hidden sm:inline font-medium text-[#475569] truncate">
                    {breadcrumb.categoryTitle}
                  </span>
                </>
              )}
              {breadcrumb.section && (
                <>
                  <ChevronRight className="hidden md:inline h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                  <span className="hidden md:inline font-medium text-[#64748B] truncate">
                    {breadcrumb.section}
                  </span>
                </>
              )}
              <ChevronRight className="hidden sm:inline h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
              <span className="font-display font-bold text-[#16324F] truncate">
                {breadcrumb.itemLabel || 'Overview'}
              </span>
            </nav>
          </div>

          {/* Right Header Controls */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            {enableCommandNavigation && (
              <button
                type="button"
                onClick={openQuickSearch}
                className="hidden sm:inline-flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white/85 px-2.5 py-1.5 text-xs font-medium text-[#64748B] shadow-xs transition hover:border-[#159BD7]/50 hover:text-[#16324F]"
                title="Search Admin Menus (Ctrl+K)"
              >
                <Search className="h-3.5 w-3.5 text-[#159BD7]" />
                <span className="hidden md:inline">Jump to menu...</span>
                <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#64748B]">
                  Ctrl K
                </kbd>
              </button>
            )}

            {syncStatus && <LiveStatusBadge status={syncStatus} />}

            {/* Notifications Popover */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                }}
                className="relative flex h-8 w-8 items-center justify-center rounded-xl border border-white/80 bg-white/80 text-[#16324F] shadow-sm backdrop-blur-md hover:border-[#159BD7]/40 hover:text-[#159BD7]"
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
                className="flex items-center gap-2 rounded-xl border border-white/80 bg-white/85 px-2 py-1 text-left shadow-sm backdrop-blur-md hover:border-[#159BD7]/40"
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
