/**
 * FutureZar Candidate Portal — English (en) Base Locale Pack
 * Covers navigation, overview, projects, tasks, instructions, recording studio,
 * upload status, profile/settings, work reports, wallet, training guides, and alerts.
 */
const en = {
  // Brand & Shell
  portalTitle: 'Candidate Portal',
  navSectionTitle: 'CANDIDATE PORTAL',
  navDashboard: 'Dashboard',
  navRecordingApp: 'Recording App & Instructions',
  navRecordingTasks: 'My Recording Tasks',
  navReports: 'Reports',
  navWallet: 'Wallet',
  navProfile: 'My Profile',
  menuMyProfile: 'My Profile',
  menuMyTasks: 'My Recording Tasks',
  menuRecordingGuides: 'Recording App & Guides',
  menuWalletWithdrawals: 'Wallet & Withdrawals',
  menuWorkReports: 'Work Reports',
  portalLanguage: 'Portal Language',
  changeLanguage: 'Change Language',

  // Language Onboarding Modal (Existing Candidates First Login)
  langModalBadge: 'MULTILINGUAL CANDIDATE PORTAL',
  langModalTitle: 'Choose Your Preferred Language',
  langModalSubtitle:
    'Select the language you are most comfortable reading. Portal menus and English-authored recording tasks will be shown in your chosen language.',
  langModalSave: 'Save & Continue',
  langModalSkip: 'Continue in English for now',
  langModalHint: 'You can change your language anytime from My Profile or the top bar.',
  langSavedSuccess: 'Preferred language updated to {{language}}.',

  // Registration Field
  regPreferredLanguageLabel: 'Preferred Portal Language',
  regPreferredLanguageHelper: 'Portal menus and task instructions will appear in your selected language.',

  // Overview Dashboard
  welcomeUser: 'Welcome, {{name}}',
  overviewSubtitle:
    'Your real-time FutureZar dashboard — work reports, wallet payouts, recording tasks, and training guides update automatically.',
  btnOpenRecordingTasks: 'Open My Recording Tasks',
  btnViewReports: 'View Work Reports',
  btnOpenWallet: 'Open Wallet',
  btnUpdateProfile: 'Update Profile',
  kpiApprovedHours: 'Approved Hours',
  kpiPendingHours: 'Pending Hours',
  kpiWalletBalance: 'Available Wallet Balance',
  kpiTotalEarned: 'Total Earned',
  kpiWorkDays: 'Reported Work Days',
  recentWorkReports: 'Recent Work Reports',
  recentPayments: 'Recent Wallet & Payout Activity',
  noWorkReportsYet: 'No work reports uploaded for your account yet.',
  noPaymentsYet: 'No wallet transactions or withdrawal requests yet.',
  recordingAppCardTitle: 'Recording App & Training Guides',
  recordingAppCardSubtitle: 'Download instructions and guides for your registered device.',
  openGuides: 'Open Guides',

  // Projects & Recording Tasks Page
  tasksHeroBadge: 'My Recording Tasks',
  tasksProjectsHeading: 'Assigned Dataset Projects',
  tasksProjectsSubtitle:
    'Select a project to view its guidelines, open assigned recording tasks, and submit your recordings.',
  searchProjectsPlaceholder: 'Search projects or categories...',
  searchTasksPlaceholder: 'Search tasks by title or language...',
  totalAssigned: 'Total Assigned',
  availableTasks: 'Available',
  submittedTasks: 'Submitted',
  completedTasks: 'Completed',
  revisionRequested: 'Revision Requested',
  rejected: 'Rejected',
  inProgress: 'In Progress',
  assigned: 'Assigned',
  pending: 'Pending',
  openProjectTasks: 'Open Project Tasks',
  backToProjects: 'Back to Assigned Projects',
  projectGuidelinesTitle: 'Project Instructions & Guidelines',
  openTaskInstructions: 'Open Task & Instructions',
  continueRecording: 'Continue Recording',
  reRecordRevision: 'Re-Record Revision',
  viewSubmittedTask: 'View Submission Status',
  noProjectsAssigned: 'No Recording Projects Assigned Yet',
  noProjectsAssignedDesc:
    'When FutureZar assigns a dataset recording project to your account, it will appear here automatically.',
  requiredDurationLabel: 'Required Duration',

  // Task Instructions & Translation Controls
  backToProject: 'Back to Project Tasks',
  taskInstructionsTitle: 'Task Instructions & Requirements',
  stepByStepTitle: 'Step-by-Step Instructions',
  technicalSpecsTitle: 'Technical Recording Specifications',
  qualityChecklistTitle: 'Pre-Recording Quality Checklist',
  safetyNotesTitle: 'Safety & Privacy Guidelines',
  deviceCheckTitle: 'Device Compatibility Check',
  runDeviceCheck: 'Run Device Compatibility Check',
  reRunDeviceCheck: 'Re-Run Compatibility Check',
  checkingDevice: 'Checking camera & microphone...',
  acknowledgeInstructionsLabel:
    'I have read and understood the project and task recording instructions.',
  startRecordingCta: 'Start Recording',
  taskLockedNotice: 'This task has already been submitted and is locked for QC review.',
  loadingTranslation: 'Loading {{language}} translation...',
  viewingTranslatedBadge: 'Translated to {{language}}',
  viewingOriginalBadge: 'Viewing Original English',
  switchToOriginalEnglish: 'View Original English',
  switchToTranslated: 'View in {{language}}',
  translationFallbackNotice:
    'Automatic translation to {{language}} is currently unavailable ({{reason}}). Showing the original English task instructions below.',
  translationOriginalPreservedNote:
    'Task ID, duration limits, recording specifications, and QC rules remain identical to the original English task.',

  // Recording Studio & Upload
  recordingControlsHint: 'Full-screen camera studio • Paused time does not count toward duration',
  btnPause: 'Pause',
  btnResume: 'Resume',
  btnStopRecording: 'Stop',
  btnRetake: 'Retake Recording',
  btnConfirmSubmit: 'Confirm & Submit Recording',
  btnSaveLocalCopy: 'Save Local Copy',
  reviewRecordingTitle: 'Review Your Recording Before Submission',
  uploadInProgress: 'Uploading directly to private secure storage...',
  uploadCompleteSuccess: 'Recording uploaded and submitted for QC review!',
  uploadErrorFallback: 'Upload could not complete. Your recorded video is safely preserved.',
  validationMinDurationError: 'Recording is shorter than the required task duration.',

  // Profile & Settings
  profileHeading: 'My Profile & Account Settings',
  profileSubtitle: 'Manage your personal details, preferred portal language, payout details, and password.',
  profileLanguageSectionTitle: 'Preferred Portal Language',
  profileLanguageSectionDesc:
    'Choose your preferred Indian language for portal menus and automatic task instruction translations. Saved across all your devices.',
  btnSaveLanguage: 'Save Language',
  btnSaving: 'Saving...',
  btnEdit: 'Edit',
  btnSaveChanges: 'Save Changes',
  btnCancel: 'Cancel',

  // Reports, Wallet & Recording App Pages
  reportsHeading: 'Work Reports & Hours',
  reportsSubtitle: 'Track daily approved work hours, QC status, and historical report uploads.',
  walletHeading: 'Wallet & Withdrawals',
  walletSubtitle: 'Review credited earnings, pending balances, and bank withdrawal requests.',
  recordingAppHeading: 'Recording App & Training Guides',
  recordingAppSubtitle: 'Official app download status and step-by-step multilingual training guides.',
  helpAndGuidance: 'Need help? Contact FutureZar support or review the training guides.',
};

export default en;
