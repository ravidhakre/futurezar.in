import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  FIRESTORE_SAFE_BATCH_SIZE,
  analyzeImportRows,
  autoDetectColumnMapping,
  buildCandidateMatchIndex,
  buildDeterministicReportDocId,
  buildDuplicateKey,
  chunkArray,
  matchCandidateForRow,
  normalizeMobileNumber,
  parseSpreadsheetBuffer,
} from '../../src/services/workReportImportService';
import {
  SCHEDULED_INDIAN_LANGUAGES,
  SUPPORTED_LANGUAGES,
  getLanguageMeta,
  isRtlLanguage,
} from '../../src/data/indianLanguages';
import {
  getDeviceDownloadOptions,
  resolveInstructionForLanguage,
} from '../../src/services/recordingAppAndInstructionsService';
import {
  computeCandidateDashboardMetrics,
  normalizeWorkReport,
} from '../../src/services/candidatePortalSparkService';

const SAMPLE_CANDIDATES = [
  {
    uid: 'uid-aarav-001',
    candidateId: 'FZ-CAN-000001',
    externalUserId: '6b0a6c60f600a0ee2466bf00',
    fullName: 'Aarav Kulkarni',
    email: 'aarav@example.in',
    mobile: '9820451290',
  },
  {
    uid: 'uid-meera-002',
    candidateId: 'FZ-CAN-000002',
    fullName: 'Meera Nair',
    email: 'meera@example.in',
    mobile: '+91 98765-43210',
  },
];

function makeXlsxBuffer(rows) {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return out;
}

describe('Work Report Excel Import, Matching & Duplicate Safeguards', () => {
  it('1. parses real Excel (.xlsx) external dump format and auto-maps columns', () => {
    const buffer = makeXlsxBuffer([
      {
        userId: '6b0a6c60f600a0ee2466bf00',
        username: 'kick03_03',
        email: 'kick03_03@leadzar.com',
        totalHours: 18.039256,
        billableHours: 12.68475,
        rejectedHours: 5.354506,
      },
      {
        userId: '6b0a509b16ae3a7a2a353057',
        username: 'kvr43_01',
        email: 'kvr43_01@leadzar.com',
        totalHours: 12.335528,
        billableHours: 6.365142,
        rejectedHours: 5.970386,
      },
    ]);

    const parsed = parseSpreadsheetBuffer(buffer, 'KVR_Demo_Report.xlsx');
    expect(parsed.totalRows).toBe(2);
    expect(parsed.suggestedMapping.candidateId).toBe('userId');
    expect(parsed.suggestedMapping.recordingHours).toBe('totalHours');
    expect(parsed.suggestedMapping.approvedHours).toBe('billableHours');
    expect(parsed.suggestedMapping.rejectedHours).toBe('rejectedHours');
    expect(parsed.suggestedMapping.externalUsername).toBe('username');
    expect(parsed.suggestedMapping.externalEmail).toBe('email');

    const analysis = analyzeImportRows({
      rows: parsed.rows,
      mapping: parsed.suggestedMapping,
      candidates: SAMPLE_CANDIDATES,
      existingReports: [],
      defaults: {
        reportDate: '2026-12-12',
        project: 'KVR External Recording',
        approvalStatus: 'Approved',
        ratePerHour: 200,
      },
    });

    expect(analysis.counts.validMatched).toBe(1);
    expect(analysis.counts.unmatched).toBe(1);
    expect(analysis.rows[0].candidate.uid).toBe('uid-aarav-001');
    expect(analysis.rows[0].normalized.approvedHours).toBeCloseTo(12.6848, 3);
    expect(analysis.rows[0].normalized.rejectedHours).toBeCloseTo(5.3545, 3);
  });

  it('2. supports custom column mapping when Excel headers differ', () => {
    const headers = ['Worker Code', 'Phone No', 'Day', 'Logged Hrs', 'OK Hrs', 'Bad Hrs'];
    const autoMap = autoDetectColumnMapping(headers);
    expect(autoMap.candidateId).toBe(''); // Custom non-standard header

    const customMapping = {
      ...autoMap,
      candidateId: 'Worker Code',
      mobileNumber: 'Phone No',
      reportDate: 'Day',
      recordingHours: 'Logged Hrs',
      approvedHours: 'OK Hrs',
      rejectedHours: 'Bad Hrs',
    };

    const analysis = analyzeImportRows({
      rows: [
        {
          __rowNumber: 2,
          'Worker Code': 'FZ-CAN-000001',
          'Phone No': '+91 98204 51290',
          Day: '12/12/2026',
          'Logged Hrs': '5',
          'OK Hrs': '4.5',
          'Bad Hrs': '0.5',
        },
      ],
      mapping: customMapping,
      candidates: SAMPLE_CANDIDATES,
      existingReports: [],
      defaults: { project: 'Household QA', approvalStatus: 'Approved', ratePerHour: 300 },
    });

    expect(analysis.counts.validMatched).toBe(1);
    expect(analysis.rows[0].normalized.reportDate).toBe('2026-12-12');
    expect(analysis.rows[0].normalized.approvedAmount).toBe(1350);
  });

  it('3-6. enforces exact Candidate ID, normalized Mobile matching, conflict detection, and blocks name-only matching', () => {
    const index = buildCandidateMatchIndex(SAMPLE_CANDIDATES);

    // Priority 1: Exact Candidate ID
    const mId = matchCandidateForRow({ candidateIdRaw: 'fz-can-000001' }, index);
    expect(mId.status).toBe('MATCHED');
    expect(mId.candidate.uid).toBe('uid-aarav-001');

    // Priority 2: Normalized mobile number (+91, 0-prefix, spaces)
    expect(normalizeMobileNumber('+91 98765-43210').canonical10).toBe('9876543210');
    expect(normalizeMobileNumber('09876543210').canonical10).toBe('9876543210');
    const mMob = matchCandidateForRow({ mobileRaw: '09876543210' }, index);
    expect(mMob.status).toBe('MATCHED');
    expect(mMob.candidate.uid).toBe('uid-meera-002');
    expect(mMob.matchMethod).toBe('mobile_number');

    // Conflicting Candidate ID (Aarav) + Mobile (Meera) -> CONFLICT
    const conflict = matchCandidateForRow(
      { candidateIdRaw: 'FZ-CAN-000001', mobileRaw: '9876543210' },
      index
    );
    expect(conflict.status).toBe('CONFLICT');
    expect(conflict.candidate).toBeNull();

    // Unmatched -> UNMATCHED (and never matches by name!)
    const unmatched = matchCandidateForRow({ candidateIdRaw: 'Aarav Kulkarni' }, index);
    expect(unmatched.status).toBe('UNMATCHED');
  });

  it('7. detects same-file duplicates and prevents overwriting existing approved reports', () => {
    const dupKey = buildDuplicateKey({
      candidateUid: 'uid-aarav-001',
      externalReportRef: 'EXT-9001',
    });
    const existingReports = [
      {
        id: buildDeterministicReportDocId(dupKey),
        candidateUid: 'uid-aarav-001',
        externalReportRef: 'EXT-9001',
        duplicateKey: dupKey,
        approvalStatus: 'Approved',
      },
    ];

    const mapping = {
      candidateId: 'Candidate ID',
      reportDate: 'Report Date',
      recordingHours: 'Hours',
      approvedHours: 'Approved',
      externalReportRef: 'Ref',
    };

    const analysis = analyzeImportRows({
      rows: [
        { __rowNumber: 2, 'Candidate ID': 'FZ-CAN-000001', 'Report Date': '2026-12-12', Hours: 4, Approved: 4, Ref: 'EXT-9001' },
        { __rowNumber: 3, 'Candidate ID': 'FZ-CAN-000001', 'Report Date': '2026-12-12', Hours: 3, Approved: 3, Ref: 'EXT-9002' },
        { __rowNumber: 4, 'Candidate ID': 'FZ-CAN-000001', 'Report Date': '2026-12-12', Hours: 3, Approved: 3, Ref: 'EXT-9002' },
      ],
      mapping,
      candidates: SAMPLE_CANDIDATES,
      existingReports,
      defaults: { approvalStatus: 'Pending', ratePerHour: 250 },
    });

    expect(analysis.counts.validMatched).toBe(1);
    expect(analysis.counts.duplicate).toBe(2);
    expect(analysis.rows[0].reason).toContain('APPROVED');
    expect(analysis.rows[2].reason).toContain('within this uploaded file');
  });

  it('10. calculates approved earnings strictly from approved records and tracks rejected hours', () => {
    const reports = [
      normalizeWorkReport({
        id: 'r1',
        candidateUid: 'uid-aarav-001',
        reportDate: '2026-12-12',
        recordingHours: 6,
        approvedHours: 5,
        rejectedHours: 1,
        pendingHours: 0,
        ratePerHour: 250,
        approvalStatus: 'Approved',
      }),
      normalizeWorkReport({
        id: 'r2',
        candidateUid: 'uid-aarav-001',
        reportDate: '2026-12-12',
        recordingHours: 4,
        approvedHours: 0,
        rejectedHours: 0,
        pendingHours: 4,
        ratePerHour: 250,
        approvalStatus: 'Pending',
        calculatedAmount: 99999, // Untrusted value on unapproved row must be ignored!
      }),
    ];

    expect(reports[0].calculatedAmount).toBe(1250);
    expect(reports[1].calculatedAmount).toBe(0);

    const metrics = computeCandidateDashboardMetrics(
      { workReports: reports, walletAccount: null, withdrawalRequests: [] },
      new Date('2026-12-12T10:00:00')
    );

    expect(metrics.todayWorkingHours).toBe(10);
    expect(metrics.totalApprovedHours).toBe(5);
    expect(metrics.totalRejectedHours).toBe(1);
    expect(metrics.pendingApprovalHours).toBe(4);
    expect(metrics.totalApprovedEarnings).toBe(1250);
    expect(metrics.pendingEarnings).toBe(1000);
  });

  it('12. includes all 22 Scheduled Indian Languages, supports Urdu RTL, and never disguises English as a missing translation', () => {
    expect(SCHEDULED_INDIAN_LANGUAGES.length).toBe(22);
    expect(SUPPORTED_LANGUAGES.length).toBe(23); // English + 22 Scheduled
    expect(isRtlLanguage('ur')).toBe(true);
    expect(getLanguageMeta('ur').dir).toBe('rtl');
    expect(isRtlLanguage('hi')).toBe(false);

    const bilingualInstruction = {
      category: 'Video Recording Guidelines',
      translations: {
        en: { title: 'Recording Guide', summary: 'Stay steady', steps: ['Keep lighting bright'] },
        hi: { title: 'रिकॉर्डिंग गाइड', summary: 'स्थिर रहें', steps: ['रोशनी अच्छी रखें'] },
        ur: { title: 'ریکارڈنگ گائیڈ', summary: 'کیمرہ مستحکم رکھیں', steps: ['روشنی اچھی رکھیں'] },
      },
    };

    const urResolved = resolveInstructionForLanguage(bilingualInstruction, 'ur');
    expect(urResolved.isAvailable).toBe(true);
    expect(urResolved.dir).toBe('rtl');
    expect(urResolved.content.title).toBe('ریکارڈنگ گائیڈ');

    // Tamil translation missing -> MUST report isAvailable: false and NEVER pretend English is Tamil
    const taResolved = resolveInstructionForLanguage(bilingualInstruction, 'ta');
    expect(taResolved.isAvailable).toBe(false);
    expect(taResolved.content).toBeNull();
    expect(taResolved.unavailableMessage).toContain('Tamil');
    expect(taResolved.englishReference.title).toBe('Recording Guide');
  });

  it('13. filters Recording App download links strictly by registered device and never invents URLs', () => {
    const config = {
      availabilityStatus: 'AVAILABLE',
      androidDownloadUrl: 'https://downloads.futurezar.ai/app.apk',
      googlePlayUrl: 'https://play.google.com/store/apps/details?id=ai.futurezar.rec',
      appleAppStoreUrl: 'https://apps.apple.com/app/id123456',
    };

    const androidOpts = getDeviceDownloadOptions(config, { deviceType: 'Android', brand: 'Samsung' });
    expect(androidOpts.options.map((o) => o.id)).toEqual(['android_apk', 'google_play']);
    expect(androidOpts.options.some((o) => o.platform === 'IOS')).toBe(false);

    const iosOpts = getDeviceDownloadOptions(config, { deviceType: 'iPhone', brand: 'Apple' });
    expect(iosOpts.options.map((o) => o.id)).toEqual(['apple_app_store']);
    expect(iosOpts.options.some((o) => o.platform === 'ANDROID')).toBe(false);

    // Unconfigured links -> Download link coming soon
    const emptyOpts = getDeviceDownloadOptions({ availabilityStatus: 'AVAILABLE' }, { deviceType: 'Android' });
    expect(emptyOpts.comingSoon).toBe(true);
    expect(emptyOpts.message).toBe('Download link coming soon');
    expect(emptyOpts.options).toEqual([]);
  });

  it('15. splits large Excel imports into safe Firestore batch chunks', () => {
    const rows = Array.from({ length: 650 }, (_, i) => ({ rowNumber: i + 2 }));
    const chunks = chunkArray(rows, FIRESTORE_SAFE_BATCH_SIZE);
    expect(chunks.length).toBe(4);
    expect(chunks[0].length).toBe(200);
    expect(chunks[3].length).toBe(50);
  });
});
