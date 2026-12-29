import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LEGACY_ADMIN_TAB_IDS,
  TAB_ALIAS_TO_PRIMARY,
  buildAdminNavGroups,
  findNavBreadcrumb,
  resolvePrimaryNavTabId,
} from '../../src/lib/adminNavigationConfig';
import { TAB_TO_RBAC_MODULE, filterNavGroupsByRole } from '../../src/lib/adminRbacMatrix';
import {
  classifySearchQuery,
  clearDirectorySearchCache,
  filterDirectoryPeopleLocal,
} from '../../src/services/directorySearchService';

describe('FutureZar — Admin Command Center Navigation, Fast Search & UID Privacy Suite', () => {
  it('organizes navigation into all 8 categories, consolidates duplicate internal tabs, and preserves 100% of all 34 legacy menus', () => {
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

    // Strictly unique IDs (zero duplicate sidebar links)
    expect(new Set(allIds).size).toBe(allIds.length);

    // 100% of all 34 legacy Super Admin tab IDs MUST be preserved in the primary sidebar tree
    for (const legacyId of LEGACY_ADMIN_TAB_IDS) {
      expect(allIds, `Missing legacy menu ID: ${legacyId}`).toContain(legacyId);
    }

    // Consolidated internal-tab aliases MUST NOT repeat in the main sidebar, yet MUST resolve cleanly
    for (const [aliasId, meta] of Object.entries(TAB_ALIAS_TO_PRIMARY)) {
      expect(allIds).not.toContain(aliasId);
      expect(allIds).toContain(meta.primaryId);
      expect(resolvePrimaryNavTabId(aliasId)).toBe(meta.primaryId);
      expect(TAB_TO_RBAC_MODULE[aliasId]).toBeTruthy();
      const aliasCrumb = findNavBreadcrumb(groups, aliasId);
      expect(aliasCrumb.primaryTabId).toBe(meta.primaryId);
      expect(aliasCrumb.itemLabel).toBe(meta.label);
    }

    // Every primary menu item MUST have an explicit RBAC module mapping
    for (const id of allIds) {
      expect(TAB_TO_RBAC_MODULE[id], `Missing RBAC mapping for tab: ${id}`).toBeTruthy();
    }

    // In-house Projects & Client Projects remain cleanly separated under Projects & Operations
    const projectsGroup = groups.find((g) => g.id === 'projects-operations');
    expect(projectsGroup.items.find((i) => i.id === 'dataset-projects')?.section).toContain('In-house Projects');
    expect(projectsGroup.items.find((i) => i.id === 'client-dataset-projects')?.section).toContain('Client Projects');

    // Live pending badges format accurately
    expect(groups.find((g) => g.id === 'overview-dashboard')?.badge).toBe('10');
    expect(groups.find((g) => g.id === 'people-workforce')?.badge).toBe('4');
    expect(groups.find((g) => g.id === 'support-helpdesk')?.badge).toBe('1');
  });

  it('strictly enforces role-based menu visibility without leaking Finance, KYC, or System Admin to HR or other roles', () => {
    const groups = buildAdminNavGroups();

    expect(filterNavGroupsByRole(groups, 'super_admin')).toHaveLength(8);

    const hrIds = filterNavGroupsByRole(groups, 'hr_executive').flatMap((g) => g.items.map((i) => i.id));
    expect(hrIds).toContain('candidates');
    expect(hrIds).toContain('staff');
    expect(hrIds).toContain('careers');
    expect(hrIds).not.toContain('finance');
    expect(hrIds).not.toContain('finance-reconciliation');
    expect(hrIds).not.toContain('payments-access');
    expect(hrIds).not.toContain('kyc');
    expect(hrIds).not.toContain('compliance-hub');
    expect(hrIds).not.toContain('corporate');
    expect(hrIds).not.toContain('vendors');
    expect(hrIds).not.toContain('settings');
    expect(hrIds).not.toContain('logs');

    const finIds = filterNavGroupsByRole(groups, 'finance_executive').flatMap((g) => g.items.map((i) => i.id));
    expect(finIds).toContain('finance');
    expect(finIds).toContain('finance-reconciliation');
    expect(finIds).toContain('kyc');
    expect(finIds).toContain('payments-access');
    expect(finIds).not.toContain('dataset-projects');
    expect(finIds).not.toContain('staff');
    expect(finIds).not.toContain('settings');

    const qaIds = filterNavGroupsByRole(groups, 'quality_analyst').flatMap((g) => g.items.map((i) => i.id));
    expect(qaIds).toContain('dataset-projects');
    expect(qaIds).toContain('video-qc');
    expect(qaIds).not.toContain('finance');
    expect(qaIds).not.toContain('kyc');
    expect(qaIds).not.toContain('staff');

    for (const r of ['candidate', 'vendor', 'corporate']) {
      expect(filterNavGroupsByRole(groups, r)).toHaveLength(0);
    }
  });

  it('ranks instant local candidate/user search accurately with case-insensitive, whitespace-tolerant matching and smart query routing', () => {
    clearDirectorySearchCache();

    // Smart query classification avoids firing unnecessary Firestore queries
    expect(classifySearchQuery('ravi@example.com').looksLikeEmail).toBe(true);
    expect(classifySearchQuery('+91 98765 43210').looksLikePhone).toBe(true);
    expect(classifySearchQuery('FZ-CAND-042').looksLikeCandidateId).toBe(true);
    const nameShape = classifySearchQuery('  ravi   dhakre  ');
    expect(nameShape.clean).toBe('ravi dhakre');
    expect(nameShape.title).toBe('Ravi Dhakre');
    expect(nameShape.looksLikeEmail).toBe(false);
    expect(nameShape.looksLikePhone).toBe(false);

    // Deduplication + relevance ranking (exact/prefix name beats substring match)
    const pool = [
      { uid: 'u-1', fullName: 'Aarav Ravi', email: 'aarav@example.com', mobile: '+919800000001', city: 'Delhi' },
      { uid: 'u-2', fullName: 'Ravi Dhakre', email: 'ravi.dhakre@example.com', mobile: '+919876543210', candidateId: 'FZ-CAND-002', city: 'Pune' },
      { uid: 'u-2', displayName: 'ravi_user', email: 'ravi.dhakre@example.com' }, // duplicate UID from users collection
      { uid: 'u-3', fullName: 'Meera Kapoor', email: 'meera@example.com', mobile: '+919811112222', city: 'Mumbai' },
    ];

    const nameHits = filterDirectoryPeopleLocal(pool, '  ravi  ', 15);
    expect(nameHits).toHaveLength(2); // u-2 deduplicated cleanly
    expect(nameHits[0].uid).toBe('u-2'); // prefix match "Ravi Dhakre" ranked above "Aarav Ravi"

    const multiToken = filterDirectoryPeopleLocal(pool, 'ravi pune', 15);
    expect(multiToken.map((x) => x.uid)).toEqual(['u-2']);

    const phoneHits = filterDirectoryPeopleLocal(pool, '98765 43210', 15);
    expect(phoneHits.map((x) => x.uid)).toEqual(['u-2']);

    const idHits = filterDirectoryPeopleLocal(pool, 'fz-cand-002', 15);
    expect(idHits.map((x) => x.uid)).toEqual(['u-2']);
  });

  it('hides Firebase Auth UID from normal Staff forms/results while preserving internal UID linking, stale-request guards, and Command UX', () => {
    const root = process.cwd();
    const staffSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/StaffAndRolesPanel.jsx'), 'utf8');
    const pickerSrc = fs.readFileSync(path.join(root, 'src/components/common/AsyncPersonSearchPicker.jsx'), 'utf8');
    const shellSrc = fs.readFileSync(path.join(root, 'src/components/layout/DashboardShell.jsx'), 'utf8');
    const dashSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'), 'utf8');

    // Normal form no longer displays a visible "Firebase Auth UID" input or raw UID labels in table rows
    expect(staffSrc).not.toContain('label="Firebase Auth UID"');
    expect(staffSrc).not.toContain('UID: {u.uid');
    expect(staffSrc).not.toContain('UID: {selectedProfile.uid');
    // Internal UID linking + restricted collapsed recovery remain intact
    expect(staffSrc).toContain('Registered account linked internally.');
    expect(staffSrc).toContain('Advanced Account Recovery (Restricted)');
    expect(staffSrc).toContain('quickFillPool');

    // Picker implements progressive local results, stale-response sequence guard, and highlights matches
    expect(pickerSrc).toContain('filterDirectoryPeopleLocal');
    expect(pickerSrc).toContain('requestSeqRef');
    expect(pickerSrc).toContain('HighlightedText');

    // Command UX & breadcrumbs wired cleanly
    expect(shellSrc).toContain('aria-expanded={isOpen}');
    expect(shellSrc).toContain('Find menu or module... (Ctrl+K)');
    expect(shellSrc).toContain('resolvePrimaryNavTabId');
    expect(dashSrc).toContain('candidates={workspace.candidates}');
    expect(dashSrc).toContain('enableCommandNavigation');
  });

  it('removes technical security cards from Platform Settings, moves policy controls to Finance & Project Config, and shows Audit Change Reason only when modified', () => {
    const root = process.cwd();
    const govSrc = fs.readFileSync(path.join(root, 'src/pages/management/AdminGovernancePanel.jsx'), 'utf8');
    const finTabsSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/SuperAdminFinanceKycTabs.jsx'), 'utf8');
    const projSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/DatasetProjectsTasksPanel.jsx'), 'utf8');
    const hrAdminSvcSrc = fs.readFileSync(path.join(root, 'src/services/hrAndAdminService.js'), 'utf8');

    // Technical infrastructure status cards MUST NOT appear in normal Platform Settings UI
    expect(govSrc).not.toContain('Bank Vault KMS Envelope');
    expect(govSrc).not.toContain('OTP HMAC Secret Pepper');
    expect(govSrc).not.toContain('KYC Malware Approval Gate');
    expect(govSrc).not.toContain('AGREEMENT_OTP_HMAC_PEPPER');

    // Policy controls are NOT duplicated in Platform Settings form
    expect(govSrc).not.toContain('label="Min Withdrawal');
    expect(govSrc).not.toContain('label="Default Training Days"');
    expect(govSrc).not.toContain('label="Min Training Hours"');

    // Policy controls live in their proper functional homes with dirty-only Audit Change Reason
    expect(govSrc).toContain('{isSuperAdmin && isEmailDirty && (');
    expect(finTabsSrc).toContain('Minimum Withdrawal');
    expect(finTabsSrc).toContain('{isPolicyDirty && (');
    expect(finTabsSrc).toContain('Audit Change Reason (Mandatory)');
    expect(projSrc).toContain('label="Default Training Days"');
    expect(projSrc).toContain('label="Minimum Training Hours"');
    expect(projSrc).toContain('{isTrainingPolicyDirty && (');
    expect(projSrc).toContain('Audit Change Reason (Mandatory)');

    // Audit logging preserves actor, timestamp, previousValues, newValues, and reason
    expect(hrAdminSvcSrc).toContain('previousValues');
    expect(hrAdminSvcSrc).toContain('newValues');
    expect(hrAdminSvcSrc).toContain('actorEmail');
    expect(hrAdminSvcSrc).toContain('SYSTEM_CONFIG_UPDATED');
  });
});
