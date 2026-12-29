import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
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
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  Mail,
  MailPlus,
  MessageSquare,
  Receipt,
  RotateCcw,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  User,
  UserCheck,
  UserCog,
  UserX,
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

function fmtBadge(n) {
  const count = Number(n || 0);
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}

/**
 * Builds the 8-Category Enterprise Admin Command Center navigation tree.
 * Every existing menu (34/34) is preserved under its canonical category and
 * supplemented with targeted deep-link submenus that open real working modules.
 */
export function buildAdminNavGroups(counts = {}) {
  const pendingCandidates = Number(counts.pendingCandidates || 0);
  const pendingKyc = Number(counts.pendingKyc || 0);
  const pendingSupport = Number(counts.pendingSupport || 0);
  const unmatchedReports = Number(counts.unmatchedReports || 0);
  const totalPendingApprovals =
    pendingCandidates +
    pendingKyc +
    pendingSupport +
    unmatchedReports +
    Number(counts.pendingVendors || 0) +
    Number(counts.pendingCorporate || 0);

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
        // Candidate Management
        {
          id: 'candidates',
          label: 'All Candidates',
          section: 'Candidate Management',
          icon: UserCheck,
          keywords: ['contributors', 'candidates', 'assignments', 'performance', 'directory'],
        },
        {
          id: 'candidates-pending',
          label: 'Verification & Profile Review',
          section: 'Candidate Management',
          icon: Clock,
          badge: fmtBadge(pendingCandidates),
          keywords: ['pending verification', 'candidate applications', 'profile review', 'onboarding'],
        },
        {
          id: 'candidates-suspended',
          label: 'Suspended / Blocked Candidates',
          section: 'Candidate Management',
          icon: UserX,
          keywords: ['suspended', 'blocked', 'rejected', 'candidates'],
        },

        // Staff Management
        {
          id: 'staff',
          label: 'All Staff & Departments',
          section: 'Staff Management',
          icon: Users,
          keywords: ['staff', 'employees', 'departments', 'attendance', 'staff performance', 'existing users'],
        },
        {
          id: 'staff-invite',
          label: 'Add / Invite Staff',
          section: 'Staff Management',
          icon: MailPlus,
          keywords: ['invite staff', 'add staff', 'staff invitation', 'onboarding'],
        },
        {
          id: 'roles',
          label: 'Staff Roles & Permissions',
          section: 'Staff Management',
          icon: KeyRound,
          keywords: ['rbac', 'roles', 'permissions', 'access control'],
        },

        // Team & HR Management
        {
          id: 'teams',
          label: 'Team Management',
          section: 'Team & HR Management',
          icon: UsersRound,
          keywords: ['teams', 'team leaders', 'assign members', 'team performance', 'team reports'],
        },
        {
          id: 'hr',
          label: 'HR Management',
          section: 'Team & HR Management',
          icon: Briefcase,
          keywords: ['hr', 'hr executives', 'employee records', 'onboarding', 'screening'],
        },
        {
          id: 'careers',
          label: 'Careers & Job Openings',
          section: 'Team & HR Management',
          icon: Briefcase,
          keywords: ['careers', 'recruitment', 'job openings', 'hiring'],
        },
        {
          id: 'careers-applications',
          label: 'Recruitment Applications',
          section: 'Team & HR Management',
          icon: FileCheck2,
          keywords: ['applications', 'interviews', 'resumes', 'candidates', 'recruitment'],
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
          label: 'In-house Dataset Projects & Tasks',
          section: 'In-house Projects (FutureZar)',
          icon: Database,
          keywords: ['in-house', 'futurezar owned', 'dataset projects', 'tasks', 'targets', 'instructions', 'recording'],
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
          section: 'Common Operations & QC',
          icon: Video,
          keywords: ['qc', 'quality control', 'video review', 'rework', 'approval', 'submissions'],
        },
        {
          id: 'qc-team',
          label: 'QC Team Management',
          section: 'Common Operations & QC',
          icon: UsersRound,
          keywords: ['qc team', 'auto assignment', 'reviewers', 'bulk assign'],
        },
        {
          id: 'dataset-library',
          label: 'Dataset Library & Export',
          section: 'Common Operations & QC',
          icon: FolderArchive,
          keywords: ['dataset library', 'export', 'approved videos', 'b2', 'archive'],
        },
        {
          id: 'candidate-reports',
          label: 'Candidate Work Reports',
          section: 'Common Operations & QC',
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
      badge: fmtBadge(Number(counts.pendingVendors || 0) + Number(counts.pendingCorporate || 0)),
      items: [
        // Client & Customer Management
        {
          id: 'corporate',
          label: 'Corporate Clients',
          section: 'Client & Customer Management',
          icon: ShieldCheck,
          badge: fmtBadge(counts.pendingCorporate),
          keywords: ['clients', 'corporate', 'client access', 'client onboarding', 'client agreements'],
        },
        {
          id: 'customer-enquiries',
          label: 'Customer Enquiries & Follow-ups',
          section: 'Client & Customer Management',
          icon: MessageSquare,
          keywords: ['customers', 'enquiries', 'inquiries', 'leads', 'follow-ups', 'profiles'],
        },
        {
          id: 'marketplace-ops',
          label: 'Marketplace & Quotes',
          section: 'Client & Customer Management',
          icon: Database,
          keywords: ['marketplace', 'quotations', 'quotes', 'samples', 'catalog', 'pricing'],
        },

        // Vendor Management
        {
          id: 'vendors',
          label: 'All Vendors & Performance',
          section: 'Vendor Management',
          icon: Building2,
          keywords: ['vendors', 'partners', 'vendor management', 'vendor performance', 'agreements'],
        },
        {
          id: 'vendors-applications',
          label: 'Vendor Applications & Verification',
          section: 'Vendor Management',
          icon: CheckCircle2,
          badge: fmtBadge(counts.pendingVendors),
          keywords: ['vendor applications', 'vendor verification', 'approve vendor'],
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
          section: 'Candidate Payouts & Wallets',
          icon: Wallet,
          keywords: ['finance dashboard', 'candidate payments', 'withdrawals', 'payouts', 'wallets', 'approvals'],
        },
        {
          id: 'finance-ledger',
          label: 'Payout & Ledger History',
          section: 'Candidate Payouts & Wallets',
          icon: Receipt,
          keywords: ['transactions', 'ledger', 'failed transactions', 'invoices', 'receipts', 'payroll'],
        },
        {
          id: 'finance-reconciliation',
          label: 'Tax, TDS & Reconciliation',
          section: 'Candidate Payouts & Wallets',
          icon: SlidersHorizontal,
          keywords: ['tds', 'tax', 'compliance', 'reconciliation', 'commission', 'finance settings', 'kyc api'],
        },
        {
          id: 'payments-access',
          label: 'Client Orders & Billing',
          section: 'Client Billing & Gateway',
          icon: CreditCard,
          keywords: ['orders', 'client billing', 'payments', 'entitlements', 'invoices', 'deliveries'],
        },
        {
          id: 'payments-refunds',
          label: 'Refunds & Adjustments',
          section: 'Client Billing & Gateway',
          icon: RotateCcw,
          keywords: ['refunds', 'adjustments', 'chargebacks', 'disputes'],
        },
        {
          id: 'payments-gateway',
          label: 'Payment Gateway Settings',
          section: 'Client Billing & Gateway',
          icon: Landmark,
          keywords: ['payment gateway', 'razorpay', 'stripe', 'sandbox', 'finance config'],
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
          label: 'Candidate PAN KYC Queue',
          section: 'KYC & Verification',
          icon: ShieldAlert,
          badge: fmtBadge(pendingKyc),
          keywords: ['kyc', 'pan verification', 'candidate kyc', 'tds pan', 'verification'],
        },
        {
          id: 'kyc-bank',
          label: 'Candidate Bank Verification',
          section: 'KYC & Verification',
          icon: Landmark,
          keywords: ['bank kyc', 'bank verification', 'ifsc', 'account match'],
        },
        {
          id: 'compliance-hub',
          label: 'Partners, Agreements & Compliance',
          section: 'Governance & Records',
          icon: FileCheck2,
          keywords: ['partner management', 'agreements', 'contracts', 'consent', 'documents', 'compliance reports', 'verification history'],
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
          keywords: ['platform settings', 'integrations', 'api', 'webhooks', 'storage', 'system health', 'backup', 'workflow'],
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
          section: 'Super Admin Account',
          icon: User,
          keywords: ['my account', 'profile', 'super admin'],
        },
        {
          id: 'account-profile',
          label: 'Personal Information',
          section: 'Super Admin Account',
          icon: UserCog,
          keywords: ['edit profile', 'personal information'],
        },
        {
          id: 'account-security',
          label: 'Password & Security',
          section: 'Super Admin Account',
          icon: Lock,
          keywords: ['password', 'change password', 'security'],
        },
        {
          id: 'account-activity',
          label: 'Login Activity',
          section: 'Super Admin Account',
          icon: Activity,
          keywords: ['login history', 'sessions', 'activity'],
        },
        {
          id: 'account-management',
          label: 'Account Management',
          section: 'Super Admin Account',
          icon: ShieldAlert,
          keywords: ['account management', 'root security'],
        },
      ],
    },
  ];
}

/**
 * Resolves the full breadcrumb path for an active tab ID.
 */
export function findNavBreadcrumb(navGroups = [], activeTab = '') {
  for (const group of navGroups) {
    for (const item of group.items || []) {
      if (item.id === activeTab) {
        return {
          categoryId: group.id || group.title,
          categoryTitle: group.title || '',
          section: item.section || '',
          itemLabel: item.label || activeTab,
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
    item: null,
    group: null,
  };
}
