import { describe, expect, it } from 'vitest';
import { CANDIDATE_PRIMARY_NAV } from '../../src/pages/candidate/CandidatePortal';
import { VENDOR_NAV_ITEMS } from '../../src/pages/vendor/VendorDashboard';
import {
  MINIMUM_WITHDRAWAL_INR,
  buildCandidateReportsCsv,
  computeCandidateDashboardMetrics,
  filterWorkReports,
  maskBankAccountNumber,
  maskPanNumber,
  validateBankTransferForm,
  validatePanNumber,
  validateWithdrawalRequest,
} from '../../src/services/candidatePortalSparkService';
import {
  buildVendorEarningsBreakdowns,
  buildVendorReportsCsv,
  computeVendorOverviewMetrics,
  filterVendorReports,
} from '../../src/services/vendorPortalService';

describe('FutureZar Candidate & Vendor Portal Simplification — Unit Tests', () => {
  it('exposes the core sections in Candidate Portal (including Recording App & My Recording Tasks) and 6 sections in Vendor Portal', () => {
    expect(CANDIDATE_PRIMARY_NAV.map((n) => n.label)).toEqual([
      'Dashboard',
      'Recording App & Instructions',
      'My Recording Tasks',
      'Reports',
      'Wallet',
      'My Profile',
    ]);
    expect(VENDOR_NAV_ITEMS.map((n) => n.label)).toEqual([
      'Dashboard',
      'My Team',
      'Work Management',
      'Team Earnings',
      'Reports',
      'My Profile',
    ]);
  });

  it('computes real Candidate dashboard metrics accurately across date buckets and withdrawals', () => {
    const refDate = new Date(2026, 11, 12); // Sat 12 Dec 2026
    const workReports = [
      {
        id: 'R1',
        date: '2026-12-12',
        project: 'Household POV',
        industry: 'Household Activities',
        workingHours: 4,
        submittedHours: 4,
        approvedHours: 4,
        ratePerHour: 300,
        calculatedAmount: 1200,
        workStatus: 'Completed',
        approvalStatus: 'Approved',
      },
      {
        id: 'R2',
        date: '2026-12-11',
        project: 'Retail Audit',
        industry: 'Retail & Commerce',
        workingHours: 5,
        submittedHours: 5,
        approvedHours: 0,
        ratePerHour: 250,
        calculatedAmount: 0,
        workStatus: 'Submitted',
        approvalStatus: 'Pending',
      },
      {
        id: 'R3',
        date: '2026-11-28',
        project: 'Household POV',
        industry: 'Household Activities',
        workingHours: 6,
        submittedHours: 6,
        approvedHours: 6,
        ratePerHour: 300,
        calculatedAmount: 1800,
        workStatus: 'Completed',
        approvalStatus: 'Approved',
      },
    ];
    const walletAccount = {
      availableBalancePaise: 200000,
      totalEarningsPaise: 300000,
      pendingAmountPaise: 125000,
    };
    const withdrawalRequests = [
      { id: 'W1', amountInr: 1000, status: 'Paid' },
      { id: 'W2', amountInr: 1200, status: 'Requested' },
      { id: 'W3', amountInr: 1500, status: 'Rejected' },
    ];

    const m = computeCandidateDashboardMetrics(
      { workReports, walletAccount, withdrawalRequests },
      refDate
    );

    expect(m.totalWorkingHours).toBe(15);
    expect(m.todayWorkingHours).toBe(4);
    expect(m.thisWeekWorkingHours).toBe(9);
    expect(m.thisMonthWorkingHours).toBe(9);
    expect(m.totalApprovedHours).toBe(10);
    expect(m.pendingApprovalHours).toBe(5);
    expect(m.totalApprovedEarnings).toBe(3000);
    expect(m.pendingEarnings).toBe(1250);
    expect(m.availableWalletBalance).toBe(2000);
    expect(m.totalAmountWithdrawn).toBe(1000);
    expect(m.pendingWithdrawalAmount).toBe(1200);
    expect(m.rejectedWithdrawalAmount).toBe(1500);
  });

  it('filters Candidate work reports by Today, Yesterday, This Week, Last Month, Custom Range, Project, Industry, and Status + CSV export', () => {
    const refDate = new Date(2026, 11, 12); // 2026-12-12
    const reports = [
      { id: 'R1', date: '2026-12-12', project: 'Alpha', industry: 'Household', workStatus: 'Completed', approvalStatus: 'Approved', workingHours: 4, submittedHours: 4, approvedHours: 4, ratePerHour: 300, calculatedAmount: 1200, remarks: 'Clean' },
      { id: 'R2', date: '2026-12-11', project: 'Beta', industry: 'Retail', workStatus: 'Submitted', approvalStatus: 'Pending', workingHours: 3, submittedHours: 3, approvedHours: 0, ratePerHour: 200, calculatedAmount: 0, remarks: 'Reviewing' },
      { id: 'R3', date: '2026-11-15', project: 'Alpha', industry: 'Household', workStatus: 'Completed', approvalStatus: 'Approved', workingHours: 6, submittedHours: 6, approvedHours: 6, ratePerHour: 300, calculatedAmount: 1800, remarks: 'Last month' },
    ];

    expect(filterWorkReports(reports, { datePreset: 'today' }, refDate).map((r) => r.id)).toEqual(['R1']);
    expect(filterWorkReports(reports, { datePreset: 'yesterday' }, refDate).map((r) => r.id)).toEqual(['R2']);
    expect(filterWorkReports(reports, { datePreset: 'last_month' }, refDate).map((r) => r.id)).toEqual(['R3']);
    expect(
      filterWorkReports(reports, { datePreset: 'custom', customStart: '2026-12-01', customEnd: '2026-12-11' }, refDate).map((r) => r.id)
    ).toEqual(['R2']);
    expect(
      filterWorkReports(reports, { project: 'Alpha', industry: 'Household', approvalStatus: 'Approved' }, refDate).map((r) => r.id)
    ).toEqual(['R1', 'R3']);

    const csv = buildCandidateReportsCsv(reports);
    expect(csv).toContain('Report ID,Date,Project / Work');
    expect(csv).toContain('R1,2026-12-12,Alpha,Household');
  });

  it('validates optional PAN (TDS-only) & masks PAN and Bank account numbers properly', () => {
    expect(validatePanNumber('').valid).toBe(true); // optional
    expect(validatePanNumber('ABCDE1234F').valid).toBe(true);
    expect(validatePanNumber('INVALID123').valid).toBe(false);
    expect(maskPanNumber('ABCDE1234F')).toBe('ABXXXXXX4F');
    expect(maskBankAccountNumber('123456789012')).toBe('XXXX XXXX 9012');

    const badMatch = validateBankTransferForm({
      accountHolderName: 'Aarav Kulkarni',
      bankName: 'State Bank of India',
      accountNumber: '123456789012',
      confirmAccountNumber: '123456789999',
      ifscCode: 'SBIN0001234',
      accountType: 'Savings',
      bankConsentAccepted: true,
    });
    expect(badMatch.valid).toBe(false);
    expect(badMatch.errors.confirmAccountNumber).toMatch(/match/i);

    const goodBank = validateBankTransferForm({
      accountHolderName: 'Aarav Kulkarni',
      bankName: 'State Bank of India',
      accountNumber: '123456789012',
      confirmAccountNumber: '123456789012',
      ifscCode: 'sbin0001234',
      accountType: 'Savings',
      bankConsentAccepted: true,
    });
    expect(goodBank.valid).toBe(true);
    expect(goodBank.normalized.maskedAccountNumber).toBe('XXXX XXXX 9012');
    expect(goodBank.normalized.ifscCode).toBe('SBIN0001234');
  });

  it('enforces ₹1,000 minimum withdrawal, balance ceiling, bank readiness, and duplicate prevention', () => {
    expect(MINIMUM_WITHDRAWAL_INR).toBe(1000);

    expect(
      validateWithdrawalRequest({ amountInr: 999, availableBalanceInr: 5000, bankReady: true, hasActivePendingWithdrawal: false }).valid
    ).toBe(false);
    expect(
      validateWithdrawalRequest({ amountInr: 5500, availableBalanceInr: 5000, bankReady: true, hasActivePendingWithdrawal: false }).valid
    ).toBe(false);
    expect(
      validateWithdrawalRequest({ amountInr: 1000, availableBalanceInr: 5000, bankReady: false, hasActivePendingWithdrawal: false }).valid
    ).toBe(false);
    expect(
      validateWithdrawalRequest({ amountInr: 1000, availableBalanceInr: 5000, bankReady: true, hasActivePendingWithdrawal: true }).valid
    ).toBe(false);

    const ok = validateWithdrawalRequest({
      amountInr: 1250,
      availableBalanceInr: 5000,
      bankReady: true,
      hasActivePendingWithdrawal: false,
    });
    expect(ok.valid).toBe(true);
    expect(ok.amountPaise).toBe(125000);
  });

  it('computes Vendor team overview metrics, member/project/date breakdowns, and report filters', () => {
    const refDate = new Date(2026, 11, 12);
    const teamMembers = [
      { id: 'm1', fullName: 'Rohan', status: 'ACTIVE' },
      { id: 'm2', fullName: 'Sneha', status: 'DISABLED' },
    ];
    const tasks = [
      { id: 't1', memberId: 'm1', status: 'In Progress' },
      { id: 't2', memberId: 'm1', status: 'Submitted' },
      { id: 't3', memberId: 'm2', status: 'Completed' },
    ];
    const workReports = [
      { id: 'vr1', memberId: 'm1', memberName: 'Rohan', project: 'Retail', date: '2026-12-12', workHours: 5, approvedHours: 5, ratePerHour: 250, earningAmount: 1250, workStatus: 'Completed', approvalStatus: 'Approved' },
      { id: 'vr2', memberId: 'm2', memberName: 'Sneha', project: 'Warehouse', date: '2026-12-11', workHours: 4, approvedHours: 0, ratePerHour: 200, earningAmount: 800, workStatus: 'Submitted', approvalStatus: 'Pending' },
    ];

    const metrics = computeVendorOverviewMetrics({ teamMembers, tasks, workReports });
    expect(metrics.totalTeamMembers).toBe(2);
    expect(metrics.activeTeamMembers).toBe(1);
    expect(metrics.disabledTeamMembers).toBe(1);
    expect(metrics.totalAssignedWork).toBe(3);
    expect(metrics.workInProgress).toBe(1);
    expect(metrics.completedWork).toBe(1);
    expect(metrics.pendingApprovals).toBe(2);
    expect(metrics.approvedEarnings).toBe(1250);
    expect(metrics.pendingEarnings).toBe(800);
    expect(metrics.totalTeamEarnings).toBe(2050);

    const breakdowns = buildVendorEarningsBreakdowns(workReports);
    expect(breakdowns.byMember).toHaveLength(2);
    expect(breakdowns.byProject).toHaveLength(2);
    expect(breakdowns.byDate).toHaveLength(2);

    expect(filterVendorReports(workReports, { memberId: 'm1' }, refDate).map((r) => r.id)).toEqual(['vr1']);
    expect(filterVendorReports(workReports, { datePreset: 'yesterday' }, refDate).map((r) => r.id)).toEqual(['vr2']);

    const csv = buildVendorReportsCsv(workReports);
    expect(csv).toContain('Team Member,Project,Work Hours');
    expect(csv).toContain('Rohan,Retail,5');
  });
});
