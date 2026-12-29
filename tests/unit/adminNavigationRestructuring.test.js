import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LEGACY_ADMIN_TAB_IDS,
  buildAdminNavGroups,
  findNavBreadcrumb,
} from '../../src/lib/adminNavigationConfig';
import { TAB_TO_RBAC_MODULE, filterNavGroupsByRole } from '../../src/lib/adminRbacMatrix';

describe('FutureZar — Admin Command Center 8-Category Navigation & RBAC Preservation Suite', () => {
  it('organizes navigation into all 8 enterprise categories with unique IDs and 100% preservation of all 34 legacy menus', () => {
    const groups = buildAdminNavGroups({
      pendingCandidates: 4,
      pendingKyc: 2,
      pendingSupport: 1,
      unmatchedReports: 3,
    });

    expect(groups).toHaveLength(8);
    expect(groups.map((g) => g.id)).toEqual([
      'overview-dashboard',
      'people-workforce',
      'projects-operations',
      'clients-vendors',
      'finance-management',
      'support-helpdesk',
      'partners-compliance',
      'platform-admin',
    ]);

    const allItems = groups.flatMap((g) => g.items);
    const allIds = allItems.map((i) => i.id);

    // Every menu ID must be unique (no accidental duplicates)
    expect(new Set(allIds).size).toBe(allIds.length);

    // 100% of all 34 legacy Super Admin tab IDs MUST be preserved
    for (const legacyId of LEGACY_ADMIN_TAB_IDS) {
      expect(allIds, `Missing legacy menu ID: ${legacyId}`).toContain(legacyId);
    }

    // Every menu item MUST have an explicit RBAC module mapping
    for (const id of allIds) {
      expect(TAB_TO_RBAC_MODULE[id], `Missing RBAC mapping for tab: ${id}`).toBeTruthy();
    }

    // In-house Projects & Client Projects are cleanly separated under Projects & Operations
    const projectsGroup = groups.find((g) => g.id === 'projects-operations');
    const inHouseItem = projectsGroup.items.find((i) => i.id === 'dataset-projects');
    const clientItem = projectsGroup.items.find((i) => i.id === 'client-dataset-projects');
    expect(inHouseItem?.section).toContain('In-house Projects');
    expect(clientItem?.section).toContain('Client Projects');

    // Live pending badges format accurately
    expect(groups.find((g) => g.id === 'overview-dashboard')?.badge).toBe('10');
    expect(groups.find((g) => g.id === 'people-workforce')?.badge).toBe('4');
    expect(groups.find((g) => g.id === 'support-helpdesk')?.badge).toBe('1');
  });

  it('strictly enforces role-based menu visibility without leaking Finance, KYC, or System Admin to HR or other roles', () => {
    const groups = buildAdminNavGroups();

    // Super Admin sees all 8 categories
    const saGroups = filterNavGroupsByRole(groups, 'super_admin');
    expect(saGroups).toHaveLength(8);

    // HR Executive MUST NOT see Finance, KYC/Compliance, Client Payments, Vendors/Corporate, or Platform Settings
    const hrGroups = filterNavGroupsByRole(groups, 'hr_executive');
    const hrIds = hrGroups.flatMap((g) => g.items.map((i) => i.id));
    expect(hrIds).toContain('candidates');
    expect(hrIds).toContain('candidates-pending');
    expect(hrIds).toContain('staff');
    expect(hrIds).toContain('staff-invite');
    expect(hrIds).toContain('careers');
    expect(hrIds).not.toContain('finance');
    expect(hrIds).not.toContain('finance-ledger');
    expect(hrIds).not.toContain('finance-reconciliation');
    expect(hrIds).not.toContain('payments-access');
    expect(hrIds).not.toContain('payments-refunds');
    expect(hrIds).not.toContain('payments-gateway');
    expect(hrIds).not.toContain('kyc');
    expect(hrIds).not.toContain('kyc-bank');
    expect(hrIds).not.toContain('compliance-hub');
    expect(hrIds).not.toContain('corporate');
    expect(hrIds).not.toContain('vendors');
    expect(hrIds).not.toContain('settings');
    expect(hrIds).not.toContain('logs');

    // Finance Executive sees Finance + KYC + Orders, NOT Dataset Projects or Staff Management
    const finIds = filterNavGroupsByRole(groups, 'finance_executive').flatMap((g) =>
      g.items.map((i) => i.id)
    );
    expect(finIds).toContain('finance');
    expect(finIds).toContain('finance-ledger');
    expect(finIds).toContain('kyc');
    expect(finIds).toContain('kyc-bank');
    expect(finIds).toContain('payments-access');
    expect(finIds).not.toContain('dataset-projects');
    expect(finIds).not.toContain('staff');
    expect(finIds).not.toContain('settings');

    // Quality Analyst sees Dataset/QC only, NOT Finance or Staff
    const qaIds = filterNavGroupsByRole(groups, 'quality_analyst').flatMap((g) =>
      g.items.map((i) => i.id)
    );
    expect(qaIds).toContain('dataset-projects');
    expect(qaIds).toContain('video-qc');
    expect(qaIds).not.toContain('finance');
    expect(qaIds).not.toContain('kyc');
    expect(qaIds).not.toContain('staff');

    // Non-admin portals see zero Admin Command Center categories
    for (const r of ['candidate', 'vendor', 'corporate']) {
      expect(filterNavGroupsByRole(groups, r)).toHaveLength(0);
    }
  });

  it('resolves multi-level breadcrumbs and wires all collapsible UX features and tab handlers in DashboardShell & SuperAdminDashboard', () => {
    const groups = buildAdminNavGroups();
    const crumb = findNavBreadcrumb(groups, 'client-dataset-projects');
    expect(crumb.categoryTitle).toBe('Projects & Operations');
    expect(crumb.section).toBe('Client Projects');
    expect(crumb.itemLabel).toBe('Client Dataset Projects');

    const root = process.cwd();
    const shellSrc = fs.readFileSync(path.join(root, 'src/components/layout/DashboardShell.jsx'), 'utf8');
    const dashSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'),
      'utf8'
    );

    // Verify collapsible categories, global search, pinned, recent, and breadcrumbs exist
    expect(shellSrc).toContain('aria-expanded={isOpen}');
    expect(shellSrc).toContain('Find menu or module... (Ctrl+K)');
    expect(shellSrc).toContain('Pinned');
    expect(shellSrc).toContain('Recent');
    expect(shellSrc).toContain('aria-label="Breadcrumb"');

    // Verify SuperAdminDashboard enables command navigation & wires all new sub-views
    expect(dashSrc).toContain('enableCommandNavigation');
    expect(dashSrc).toContain("activeTab === 'pending-approvals'");
    expect(dashSrc).toContain("activeTab === 'client-dataset-projects'");
    expect(dashSrc).toContain("activeTab === 'customer-enquiries'");
    expect(dashSrc).toContain("activeTab === 'compliance-hub'");
    expect(dashSrc).toContain('AdminSupportHelpDeskPanel');
  });
});
