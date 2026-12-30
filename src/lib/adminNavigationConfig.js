import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  ClipboardCheck,
  CreditCard,
  Database,
  FileBarChart2,
  FileCheck2,
  FileSpreadsheet,
  FolderArchive,
  FolderKanban,
  HelpCircle,
  History,
  IndianRupee,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  Mail,
  MessageSquare,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  User,
  UserCheck,
  UserCog,
  Users,
  UsersRound,
  Video,
  Wallet,
} from 'lucide-react';

/**
 * Exhaustive list of all 34 pre-restructuring Super Admin tab IDs.
 * Every single ID MUST remain reachable in the 8-category Command Center
 * navigation and via `?tab=<id>` direct URLs.
 */
export const LEGACY_ADMIN_TAB_IDS = Object.freeze([
  'overview',
  'staff',
  'roles',
  'dataset-projects',
  'video-qc',
  'qc-team',
  'dataset-library',
  'report-upload',
  'upload-history',
  'unmatched-reports',
  'candidate-reports',
  'recording-app',
  'instructions',
  'candidates',
  'hr',
  'teams',
  'careers',
  'vendors',
  'corporate',
  'marketplace-ops',
  'meetings',
  'payments-access',
  'finance',
  'kyc',
  'support',
  'email-comms',
  'settings',
  'logs',
  'reports',
  'account-overview',
  'account-profile',
  'account-security',
  'account-activity',
  'account-management',
]);

/**
 * Maps internal-tab deep-link aliases (used by KPI cards, URLs, and Pending Approvals)
 * back to their canonical primary sidebar item so breadcrumbs and active highlighting
 * stay accurate without repeating internal tabs in the main sidebar.
 */
export const TAB_ALIAS_TO_PRIMARY = Object.freeze({
  'candidates-pending': { primaryId: 'candidates', label: 'Verification & Profile Review' },
  'candidates-suspended': { primaryId: 'candidates', label: 'Suspended / Blocked Candidates' },
  'staff-invite': { primaryId: 'staff', label: 'Add / Invite Staff' },
  'careers-applications': { primaryId: 'careers', label: 'Recruitment Applications' },
  'vendors-applications': { primaryId: 'vendors', label: 'Vendor Applications' },
  'finance-ledger': { primaryId: 'finance', label: 'Payout & Ledger History' },
  'payments-refunds': { primaryId: 'payments-access', label: 'Refunds & Adjustments' },
  'payments-gateway': { primaryId: 'payments-access', label: 'Payment Gateway Settings' },
  'kyc-bank': { primaryId: 'kyc', label: 'Candidate Bank Verification' },
});

function fmtBadge(n) {
  const count = Number(n || 0);
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}

/**
 * Builds the 8-Category Enterprise Admin Command Center navigation tree.
 * - Preserves 100% (34/34) of all legacy Super Admin tab IDs.
 * - Keeps ONE primary sidebar entry per module (internal tabs stay inside panels).
 * - Keeps In-house Projects and Client Projects clearly separated.
 */
export function buildAdminNavGroups(counts = {}) {
  const pendingCandidates = Number(counts.pendingCandidates || 0);
  const pendingKyc = Number(counts.pendingKyc || 0);
  const pendingSupport = Number(counts.pendingSupport || 0);
  const unmatchedReports = Number(counts.unmatchedReports || 0);
  const pendingVendors = Number(counts.pendingVendors || 0);
  const pendingCorporate = Number(counts.pendingCorporate || 0);
  const totalPendingApprovals =
    pendingCandidates +
    pendingKyc +
    pendingSupport +
    unmatchedReports +
    pendingVendors +
    pendingCorporate;

  return [
    // =========================================================================
    // CATEGORY 1: OVERVIEW & DASHBOARD
    // =========================================================================
    {
      id: 'overview-dashboard',
      title: 'Overview & Dashboard',
      shortTitle: 'Overview',
      icon: LayoutDashboard,
      accent: 'navy',
      defaultOpen: true,
      badge: fmtBadge(totalPendingApprovals),
      items: [
        {
          id: 'overview',
          label: 'Admin Dashboard',
          icon: LayoutDashboard,
          keywords: ['home', 'command center', 'overview', 'business overview', 'kpi'],
        },
        {
          id: 'reports',
          label: 'Platform Analytics & Reports',
          icon: BarChart3,
          keywords: ['analytics', 'metrics', 'performance', 'reports', 'business overview'],
        },
        {
          id: 'pending-approvals',
          label: 'Pending Approvals',
          icon: ClipboardCheck,
          badge: fmtBadge(totalPendingApprovals),
          keywords: ['approvals', 'alerts', 'notifications', 'queue', 'pending'],
        },
      ],
    },

    // =========================================================================
    // CATEGORY 2: PEOPLE & WORKFORCE
    // =========================================================================
    {
      id: 'people-workforce',
      title: 'People & Workforce',
      shortTitle: 'People',
      icon: Users,
      accent: 'emerald',
      defaultOpen: true,
      badge: fmtBadge(pendingCandidates),
      items: [
        {
          id: 'candidates',
          label: 'Candidate Management',
          section: 'Candidates',
          icon: UserCheck,
          badge: fmtBadge(pendingCandidates),
          keywords: [
            'candidates',
            'contributors',
            'pending verification',
            'profile review',
            'suspended',
            'blocked',
            'assignments',
            'directory',
          ],
        },
        {
          id: 'staff',
          label: 'Staff Management & Invitations',
          section: 'Staff & Teams',
          icon: Users,
          keywords: [
            'staff',
            'invite staff',
            'add staff',
            'departments',
            'employees',
            'existing users',
            'staff performance',
          ],
        },
        {
          id: 'roles',
          label: 'Roles & Permissions',
          section: 'Staff & Teams',
          icon: KeyRound,
          keywords: ['rbac', 'roles', 'permissions', 'access control'],
        },
        {
          id: 'teams',
          label: 'Team Management',
          section: 'Staff & Teams',
          icon: UsersRound,
          keywords: ['teams', 'team leaders', 'assign members', 'team performance', 'team reports'],
        },
        {
          id: 'hr',
          label: 'HR Management',
          section: 'HR & Recruitment',
          icon: Briefcase,
          keywords: ['hr', 'hr executives', 'employee records', 'onboarding', 'screening'],
        },
        {
          id: 'careers',
          label: 'Careers & Recruitment',
          section: 'HR & Recruitment',
          icon: FileCheck2,
          keywords: ['careers', 'recruitment', 'job openings', 'applications', 'interviews', 'resumes'],
        },
      ],
    },

    // =========================================================================
    // CATEGORY 3: PROJECTS & OPERATIONS
    // =========================================================================
    {
      id: 'projects-operations',
      title: 'Projects & Operations',
      shortTitle: 'Projects',
      icon: FolderKanban,
      accent: 'sky',
      defaultOpen: false,
      badge: fmtBadge(unmatchedReports),
      items: [
        // In-house Projects (FutureZar Owned)
        {
          id: 'dataset-projects',
          label: 'In-house Dataset Projects & Recording',
          section: 'In-house Projects (FutureZar)',
          icon: Database,
          keywords: [
            'in-house',
            'futurezar owned',
            'dataset projects',
            'ai video recording',
            'tasks',
            'targets',
            'instructions',
            'recording restrictions',
          ],
        },
        {
          id: 'assignment-engine',
          label: 'Assignment & Eligibility Engine',
          section: 'In-house Projects (FutureZar)',
          icon: SlidersHorizontal,
          keywords: [
            'candidate assignment',
            'eligibility engine',
            'auto assignment',
            'rule builder',
            'preview candidates',
            'reusable rules',
            'capacity limits',
          ],
        },

        // Client Projects
        {
          id: 'client-dataset-projects',
          label: 'Client Dataset Projects',
          section: 'Client Projects',
          icon: FolderKanban,
          keywords: ['client projects', 'client requirements', 'client tasks', 'progress'],
        },
        {
          id: 'report-upload',
          label: 'Excel Upload Center',
          section: 'Client Projects',
          icon: FileSpreadsheet,
          keywords: ['excel', 'csv', 'work reports', 'client upload', 'import'],
        },
        {
          id: 'upload-history',
          label: 'Upload History',
          section: 'Client Projects',
          icon: History,
          keywords: ['batches', 'upload logs', 'history', 'excel'],
        },
        {
          id: 'unmatched-reports',
          label: 'Unmatched Reports',
          section: 'Client Projects',
          icon: AlertTriangle,
          badge: fmtBadge(unmatchedReports),
          keywords: ['conflicts', 'unmatched', 'reconcile', 'excel'],
        },
        {
          id: 'recording-app',
          label: 'Recording App Settings',
          section: 'Client Projects',
          icon: Smartphone,
          keywords: ['external recording app', 'apk', 'download link', 'client app'],
        },
        {
          id: 'instructions',
          label: '22-Language Guides',
          section: 'Client Projects',
          icon: BookOpen,
          keywords: ['guides', 'instructions', 'sop', 'languages', 'tutorials'],
        },

        // Common Operations & QC
        {
          id: 'video-qc',
          label: 'Video QC Review',
          section: 'Quality Control & Library',
          icon: Video,
          keywords: ['qc', 'quality control', 'video review', 'rework', 'approval', 'submissions'],
        },
        {
          id: 'qc-team',
          label: 'QC Team Management',
          section: 'Quality Control & Library',
          icon: UsersRound,
          keywords: ['qc team', 'auto assignment', 'reviewers', 'bulk assign'],
        },
        {
          id: 'dataset-library',
          label: 'Dataset Library & Export',
          section: 'Quality Control & Library',
          icon: FolderArchive,
          keywords: ['dataset library', 'export', 'approved videos', 'b2', 'archive'],
        },
        {
          id: 'candidate-reports',
          label: 'Candidate Work Reports',
          section: 'Quality Control & Library',
          icon: FileBarChart2,
          keywords: ['work reports', 'approved hours', 'candidate reports', 'revisions'],
        },
      ],
    },

    // =========================================================================
    // CATEGORY 4: CLIENTS, CUSTOMERS & VENDORS
    // =========================================================================
    {
      id: 'clients-vendors',
      title: 'Clients, Customers & Vendors',
      shortTitle: 'Clients & Vendors',
      icon: Building2,
      accent: 'orange',
      defaultOpen: false,
      badge: fmtBadge(pendingVendors + pendingCorporate),
      items: [
        {
          id: 'corporate',
          label: 'Corporate Clients',
          section: 'Clients & Customers',
          icon: ShieldCheck,
          badge: fmtBadge(pendingCorporate),
          keywords: ['clients', 'corporate', 'client access', 'client onboarding', 'client agreements'],
        },
        {
          id: 'customer-enquiries',
          label: 'Customer Enquiries',
          section: 'Clients & Customers',
          icon: MessageSquare,
          keywords: ['customers', 'enquiries', 'inquiries', 'leads', 'follow-ups', 'profiles'],
        },
        {
          id: 'marketplace-ops',
          label: 'Marketplace & Quotes',
          section: 'Clients & Customers',
          icon: Database,
          keywords: ['marketplace', 'quotations', 'quotes', 'samples', 'catalog', 'pricing'],
        },
        {
          id: 'vendors',
          label: 'Vendor Management',
          section: 'Vendors & Partners',
          icon: Building2,
          badge: fmtBadge(pendingVendors),
          keywords: [
            'vendors',
            'partners',
            'vendor applications',
            'vendor verification',
            'vendor performance',
            'agreements',
          ],
        },
      ],
    },

    // =========================================================================
    // CATEGORY 5: FINANCE MANAGEMENT
    // =========================================================================
    {
      id: 'finance-management',
      title: 'Finance Management',
      shortTitle: 'Finance',
      icon: IndianRupee,
      accent: 'indigo',
      defaultOpen: false,
      items: [
        {
          id: 'finance',
          label: 'Candidate Finance & Withdrawals',
          icon: Wallet,
          keywords: [
            'finance dashboard',
            'candidate payments',
            'withdrawals',
            'payouts',
            'wallets',
            'ledger',
            'transactions',
          ],
        },
        {
          id: 'payments-access',
          label: 'Client Billing & Orders',
          icon: CreditCard,
          keywords: [
            'orders',
            'client billing',
            'payments',
            'refunds',
            'entitlements',
            'invoices',
            'payment gateway',
          ],
        },
        {
          id: 'finance-reconciliation',
          label: 'Finance Operations, Tax & Reconciliation',
          icon: SlidersHorizontal,
          keywords: [
            'finance operations',
            'tds',
            'tax',
            'reconciliation',
            'payouts',
            'client billing',
            'revenue reports',
            'payment gateway',
            'finance settings',
          ],
        },
      ],
    },

    // =========================================================================
    // CATEGORY 6: SUPPORT & HELP DESK
    // =========================================================================
    {
      id: 'support-helpdesk',
      title: 'Support & Help Desk',
      shortTitle: 'Support',
      icon: LifeBuoy,
      accent: 'teal',
      defaultOpen: false,
      badge: fmtBadge(pendingSupport),
      items: [
        {
          id: 'support',
          label: 'Support Dashboard & Tickets',
          icon: HelpCircle,
          badge: fmtBadge(pendingSupport),
          keywords: [
            'support',
            'help desk',
            'tickets',
            'enquiries',
            'complaints',
            'grievances',
            'escalations',
            'technical issues',
            'payment queries',
            'login issues',
            'faqs',
          ],
        },
      ],
    },

    // =========================================================================
    // CATEGORY 7: PARTNERS & COMPLIANCE
    // =========================================================================
    {
      id: 'partners-compliance',
      title: 'Partners & Compliance',
      shortTitle: 'Compliance',
      icon: ShieldCheck,
      accent: 'amber',
      defaultOpen: false,
      badge: fmtBadge(pendingKyc),
      items: [
        {
          id: 'kyc',
          label: 'KYC & Bank Verification',
          icon: ShieldAlert,
          badge: fmtBadge(pendingKyc),
          keywords: ['kyc', 'pan verification', 'bank verification', 'candidate kyc', 'tds pan', 'ifsc'],
        },
        {
          id: 'compliance-hub',
          label: 'Legal, Agreements & Compliance',
          icon: FileCheck2,
          keywords: [
            'legal governance',
            'agreements',
            'contracts',
            'nda',
            'dpa',
            'legal policies',
            'privacy policy',
            'terms',
            'dpdp',
            'data protection',
            'consent',
            'grievances',
            'legal notices',
            'compliance calendar',
          ],
        },
      ],
    },

    // =========================================================================
    // CATEGORY 8: PLATFORM & SYSTEM ADMINISTRATION
    // =========================================================================
    {
      id: 'platform-admin',
      title: 'Platform & System Admin',
      shortTitle: 'System Admin',
      icon: Settings,
      accent: 'slate',
      defaultOpen: false,
      items: [
        {
          id: 'email-comms',
          label: 'Email & Communications',
          section: 'Communications & Integrations',
          icon: Mail,
          keywords: ['email', 'resend', 'smtp', 'templates', 'notifications', 'broadcast'],
        },
        {
          id: 'meetings',
          label: 'Meetings & Calendly',
          section: 'Communications & Integrations',
          icon: Calendar,
          keywords: ['calendly', 'meetings', 'consultations', 'schedule', 'webhooks'],
        },
        {
          id: 'settings',
          label: 'Platform Settings & Integrations',
          section: 'Communications & Integrations',
          icon: Settings,
          keywords: ['platform settings', 'integrations', 'api', 'webhooks', 'storage', 'system health', 'workflow'],
        },
        {
          id: 'logs',
          label: 'Security & Audit Logs',
          section: 'Security & Activity',
          icon: ScrollText,
          keywords: ['audit logs', 'security logs', 'activity logs', 'staff activity', 'system logs'],
        },
        {
          id: 'account-overview',
          label: 'My Account',
          section: 'Account Management',
          icon: User,
          keywords: ['my account', 'profile', 'super admin'],
        },
        {
          id: 'account-profile',
          label: 'Personal Information',
          section: 'Account Management',
          icon: UserCog,
          keywords: ['edit profile', 'personal information'],
        },
        {
          id: 'account-security',
          label: 'Password & Security',
          section: 'Account Management',
          icon: Lock,
          keywords: ['password', 'change password', 'security'],
        },
        {
          id: 'account-activity',
          label: 'Login Activity',
          section: 'Account Management',
          icon: Activity,
          keywords: ['login history', 'sessions', 'activity'],
        },
        {
          id: 'account-management',
          label: 'Account Lifecycle & Data Control',
          section: 'Account Management',
          icon: ShieldAlert,
          keywords: [
            'account lifecycle',
            'data control',
            'account management',
            'ownership transfer',
            'data export',
            'deactivation',
            'deletion',
            'root security',
          ],
        },
      ],
    },
  ];
}

/**
 * Resolves the canonical primary sidebar item ID for any tab (including deep-link aliases).
 */
export function resolvePrimaryNavTabId(tabId = '') {
  return TAB_ALIAS_TO_PRIMARY[tabId]?.primaryId || tabId;
}

/**
 * Resolves the full breadcrumb path for an active tab ID (including deep-link aliases).
 */
export function findNavBreadcrumb(navGroups = [], activeTab = '') {
  const alias = TAB_ALIAS_TO_PRIMARY[activeTab];
  const lookupId = alias?.primaryId || activeTab;
  for (const group of navGroups) {
    for (const item of group.items || []) {
      if (item.id === lookupId) {
        return {
          categoryId: group.id || group.title,
          categoryTitle: group.title || '',
          section: item.section || '',
          itemLabel: alias?.label || item.label || activeTab,
          primaryTabId: item.id,
          item,
          group,
        };
      }
    }
  }
  return {
    categoryId: '',
    categoryTitle: '',
    section: '',
    itemLabel: 'Overview',
    primaryTabId: activeTab,
    item: null,
    group: null,
  };
}
