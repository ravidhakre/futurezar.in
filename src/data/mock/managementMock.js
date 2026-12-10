export const managementProfile = {
  id: 'ADM-001',
  name: 'Siddharth Mehta',
  role: 'VP — Platform Operations (Demo)',
  email: 'siddharth.m@futurezar-demo.in',
  department: 'Central Workforce Command',
};

export const managementKpis = [
  { id: 'candidates', label: 'Total Candidates', value: '12,480', delta: '+14.2%', sub: 'Demo sample registry', tone: 'sky' },
  { id: 'vendors', label: 'Total Vendors', value: '146', delta: '+9.0%', sub: '28 cities covered', tone: 'navy' },
  { id: 'clients', label: 'Corporate Clients', value: '38', delta: '+4 new', sub: 'Enterprise & AI labs', tone: 'sky' },
  { id: 'activeProjects', label: 'Active Projects', value: '64', delta: '+11.5%', sub: 'Across 9 industries', tone: 'orange' },
  { id: 'assignedWorkers', label: 'Total Assigned Workers', value: '3,842', delta: '+18.4%', sub: '88% attendance avg', tone: 'emerald' },
  { id: 'tasksCompleted', label: 'Tasks Completed', value: '94,210', delta: '+22.1%', sub: '96.8% QA pass rate', tone: 'navy' },
  { id: 'pendingApprovals', label: 'Pending Approvals', value: '47', delta: '19 KYC, 28 QA', sub: 'Requires ops review', tone: 'amber' },
  { id: 'projectValue', label: 'Total Project Value', value: '₹4.82 Cr', delta: '+16.8%', sub: 'Fictional demo volume', tone: 'orange' },
];

export const managementCharts = {
  '6M': {
    monthlyProjectGrowth: [
      { month: 'Jul', projects: 34, completed: 19, valueLakhs: 54 },
      { month: 'Aug', projects: 41, completed: 24, valueLakhs: 66 },
      { month: 'Sep', projects: 47, completed: 28, valueLakhs: 74 },
      { month: 'Oct', projects: 53, completed: 33, valueLakhs: 85 },
      { month: 'Nov', projects: 59, completed: 38, valueLakhs: 96 },
      { month: 'Dec', projects: 64, completed: 42, valueLakhs: 107 },
    ],
    candidateRegistrationGrowth: [
      { month: 'Jul', candidates: 1420, vendors: 14 },
      { month: 'Aug', candidates: 1690, vendors: 18 },
      { month: 'Sep', candidates: 1950, vendors: 21 },
      { month: 'Oct', candidates: 2210, vendors: 24 },
      { month: 'Nov', candidates: 2480, vendors: 29 },
      { month: 'Dec', candidates: 2730, vendors: 34 },
    ],
    workforcePerformance: [
      { industry: 'Household', qaScore: 97, utilization: 89 },
      { industry: 'Manufacturing', qaScore: 96, utilization: 92 },
      { industry: 'Logistics', qaScore: 98, utilization: 94 },
      { industry: 'Retail', qaScore: 95, utilization: 86 },
      { industry: 'Hospitality', qaScore: 94, utilization: 81 },
      { industry: 'Automotive', qaScore: 97, utilization: 90 },
    ],
    projectCompletionRate: [
      { month: 'Jul', rate: 89, slaTarget: 92 },
      { month: 'Aug', rate: 91, slaTarget: 92 },
      { month: 'Sep', rate: 93, slaTarget: 92 },
      { month: 'Oct', rate: 94, slaTarget: 93 },
      { month: 'Nov', rate: 96, slaTarget: 94 },
      { month: 'Dec', rate: 97, slaTarget: 95 },
    ],
  },
  '3M': {
    monthlyProjectGrowth: [
      { month: 'Oct', projects: 53, completed: 33, valueLakhs: 85 },
      { month: 'Nov', projects: 59, completed: 38, valueLakhs: 96 },
      { month: 'Dec', projects: 64, completed: 42, valueLakhs: 107 },
    ],
    candidateRegistrationGrowth: [
      { month: 'Oct', candidates: 2210, vendors: 24 },
      { month: 'Nov', candidates: 2480, vendors: 29 },
      { month: 'Dec', candidates: 2730, vendors: 34 },
    ],
    workforcePerformance: [
      { industry: 'Household', qaScore: 98, utilization: 91 },
      { industry: 'Manufacturing', qaScore: 97, utilization: 93 },
      { industry: 'Logistics', qaScore: 98, utilization: 95 },
      { industry: 'Retail', qaScore: 96, utilization: 88 },
      { industry: 'Hospitality', qaScore: 95, utilization: 84 },
      { industry: 'Automotive', qaScore: 97, utilization: 91 },
    ],
    projectCompletionRate: [
      { month: 'Oct', rate: 94, slaTarget: 93 },
      { month: 'Nov', rate: 96, slaTarget: 94 },
      { month: 'Dec', rate: 97, slaTarget: 95 },
    ],
  },
};

export const recentCandidateRegistrations = [
  { id: 'CND-20512', name: 'Ritika Deshpande', city: 'Pune, MH', industry: 'Household', mode: 'Work From Home', registeredOn: '10 Dec 2026', status: 'Pending' },
  { id: 'CND-20511', name: 'Harshvardhan Rao', city: 'Hyderabad, TS', industry: 'Logistics', mode: 'On-Site', registeredOn: '10 Dec 2026', status: 'Verified' },
  { id: 'CND-20509', name: 'Snehalatha Krishnan', city: 'Chennai, TN', industry: 'Manufacturing', mode: 'On-Site', registeredOn: '09 Dec 2026', status: 'Verified' },
  { id: 'CND-20506', name: 'Mohit Agarwal', city: 'Noida, UP', industry: 'Retail', mode: 'Field-Based', registeredOn: '09 Dec 2026', status: 'Under Review' },
  { id: 'CND-20501', name: 'Farida Khan', city: 'Mumbai, MH', industry: 'Corporate Ops', mode: 'Hybrid', registeredOn: '08 Dec 2026', status: 'Verified' },
  { id: 'CND-20498', name: 'Pranav Sharma', city: 'Bengaluru, KA', industry: 'Automotive', mode: 'On-Site', registeredOn: '08 Dec 2026', status: 'Verified' },
];

export const recentVendorRegistrations = [
  { id: 'VND-1102', company: 'Vanguard Field Ops LLP', owner: 'Karanvir Gill', city: 'Gurugram, HR', teamSize: 65, specialty: 'Logistics & Retail', status: 'Pending' },
  { id: 'VND-1101', company: 'Deccan Workforce Solutions', owner: 'Meenakshi Iyer', city: 'Hyderabad, TS', teamSize: 42, specialty: 'Manufacturing & Auto', status: 'Approved' },
  { id: 'VND-1099', company: 'SwiftServe Talent Network', owner: 'Rohan Banerjee', city: 'Kolkata, WB', teamSize: 30, specialty: 'Hospitality & Retail', status: 'Under Review' },
  { id: 'VND-1094', company: 'ApexField Workforce Services', owner: 'Rajeshwar Nair', city: 'Bengaluru, KA', teamSize: 48, specialty: 'Multi-Industry', status: 'Approved' },
  { id: 'VND-1091', company: 'WestCoast Ops Partners', owner: 'Nitin Patil', city: 'Pune, MH', teamSize: 55, specialty: 'Industrial & Warehouse', status: 'Approved' },
];

export const adminActiveProjects = [
  { id: 'PRJ-901', name: 'Domestic Kitchen Manipulation Dataset v3', client: 'Kinetix Robotics (Demo)', industry: 'Household', workers: 52, completion: '68%', value: '₹18.5L', status: 'Active' },
  { id: 'PRJ-902', name: 'Automated Fulfillment Bin-Picking Study', client: 'Kinetix Robotics (Demo)', industry: 'Logistics', workers: 40, completion: '86%', value: '₹14.2L', status: 'Active' },
  { id: 'PRJ-903', name: 'Smart Factory Assembly Vision Pilot', client: 'MechaCore India (Demo)', industry: 'Manufacturing', workers: 64, completion: '54%', value: '₹24.0L', status: 'Active' },
  { id: 'PRJ-904', name: 'Modern Retail Shelf Replenishment AI', client: 'OmniMart Vision (Demo)', industry: 'Retail', workers: 45, completion: '71%', value: '₹11.8L', status: 'Active' },
  { id: 'PRJ-905', name: 'EV Chassis Inspection Workflow Corpus', client: 'VoltDrive Mobility (Demo)', industry: 'Automotive', workers: 38, completion: '43%', value: '₹19.6L', status: 'Active' },
  { id: 'PRJ-906', name: 'Precision Greenhouse Produce Sorting', client: 'AgriSense Labs (Demo)', industry: 'Agriculture', workers: 22, completion: '29%', value: '₹8.4L', status: 'Onboarding' },
];

export const pendingKycReviews = [
  { id: 'KYC-7741', entity: 'Ritika Deshpande', type: 'Candidate', document: 'Sample ID & Address Form', submittedOn: '10 Dec 2026', city: 'Pune', status: 'Pending' },
  { id: 'KYC-7738', entity: 'Vanguard Field Ops LLP', type: 'Vendor', document: 'Business Reg. & GST Demo', submittedOn: '10 Dec 2026', city: 'Gurugram', status: 'Pending' },
  { id: 'KYC-7734', entity: 'SwiftServe Talent Network', type: 'Vendor', document: 'Partner Compliance Packet', submittedOn: '09 Dec 2026', city: 'Kolkata', status: 'Under Review' },
  { id: 'KYC-7729', entity: 'Mohit Agarwal', type: 'Candidate', document: 'Sample ID Verification', submittedOn: '09 Dec 2026', city: 'Noida', status: 'Pending' },
];

export const recentWorkSubmissions = [
  { id: 'SUB-9921', contributor: 'Aarav Kulkarni (Candidate)', project: 'Domestic Kitchen Dataset v3', items: '18 POV clips', qaScore: '98%', submittedAt: '10 Dec 2026, 11:20', status: 'Approved' },
  { id: 'SUB-9918', contributor: 'ApexField Team (Vendor)', project: 'Fulfillment Bin-Picking Study', items: '112 scan tasks', qaScore: '97%', submittedAt: '10 Dec 2026, 10:05', status: 'Pending Review' },
  { id: 'SUB-9914', contributor: 'Deccan Workforce (Vendor)', project: 'Smart Factory Assembly Pilot', items: '84 SOP logs', qaScore: '95%', submittedAt: '09 Dec 2026, 18:40', status: 'Approved' },
  { id: 'SUB-9909', contributor: 'WestCoast Ops (Vendor)', project: 'EV Chassis Inspection Corpus', items: '46 inspection sets', qaScore: '76%', submittedAt: '09 Dec 2026, 16:15', status: 'Flagged' },
];

export const recentPaymentRequests = [
  { id: 'REQ-5104', recipient: 'ApexField Workforce Services', role: 'Vendor', project: 'Fulfillment Bin-Picking Study', amount: 184000, requestedOn: '10 Dec 2026', status: 'Pending' },
  { id: 'REQ-5102', recipient: 'Deccan Workforce Solutions', role: 'Vendor', project: 'Smart Factory Assembly Pilot', amount: 142500, requestedOn: '09 Dec 2026', status: 'Approved' },
  { id: 'REQ-5098', recipient: 'Candidate Batch #44 (82 Workers)', role: 'Candidates', project: 'Domestic Kitchen Dataset v3', amount: 218400, requestedOn: '09 Dec 2026', status: 'Processing' },
  { id: 'REQ-5093', recipient: 'WestCoast Ops Partners', role: 'Vendor', project: 'EV Chassis Inspection Corpus', amount: 116000, requestedOn: '08 Dec 2026', status: 'Paid' },
];

export const corporateClientsTable = [
  { id: 'CRP-308', company: 'Kinetix Robotics & AI Labs', contact: 'Ananya Chatterjee', industry: 'Robotics & AI', activeProjects: 5, totalSpend: '₹1.48 Cr', status: 'Active' },
  { id: 'CRP-312', company: 'MechaCore Automation India', contact: 'Vikramjit Oberoi', industry: 'Manufacturing', activeProjects: 3, totalSpend: '₹86.5L', status: 'Active' },
  { id: 'CRP-319', company: 'OmniMart Vision Technologies', contact: 'Shruti Kulkarni', industry: 'Retail Tech', activeProjects: 2, totalSpend: '₹54.0L', status: 'Active' },
  { id: 'CRP-325', company: 'VoltDrive Mobility Systems', contact: 'Arjun Subramanian', industry: 'Automotive', activeProjects: 2, totalSpend: '₹62.4L', status: 'Active' },
  { id: 'CRP-331', company: 'AgriSense Intelligence Labs', contact: 'Dr. Pallavi Rao', industry: 'AgriTech', activeProjects: 1, totalSpend: '₹22.8L', status: 'Onboarding' },
];

export const internalTeamList = [
  { id: 'INT-01', name: 'Siddharth Mehta', role: 'VP — Platform Operations', region: 'National', status: 'Online' },
  { id: 'INT-02', name: 'Nandini Verma', role: 'Head of Quality Assurance', region: 'West & South', status: 'Online' },
  { id: 'INT-03', name: 'Raghavendra Pai', role: 'Senior Vendor Ops Manager', region: 'Karnataka & TN', status: 'Online' },
  { id: 'INT-04', name: 'Tanya Malhotra', role: 'Enterprise Account Lead', region: 'NCR & West', status: 'Online' },
  { id: 'INT-05', name: 'Devansh Joshi', role: 'Finance & Settlements Lead', region: 'Central', status: 'Online' },
];

export const supportTickets = [
  { id: 'TKT-3312', requester: 'ApexField Workforce', role: 'Vendor', subject: 'Shift roster adjustment for Hosur bay', priority: 'High', updated: '40 mins ago', status: 'Open' },
  { id: 'TKT-3308', requester: 'Aarav Kulkarni', role: 'Candidate', subject: 'Clarification on lighting angle in Kitchen Batch 12', priority: 'Medium', updated: '2h ago', status: 'In Progress' },
  { id: 'TKT-3301', requester: 'Kinetix Robotics', role: 'Corporate', subject: 'Request additional 15 remote participants in Pune', priority: 'High', updated: '5h ago', status: 'Open' },
  { id: 'TKT-3294', requester: 'Deccan Workforce', role: 'Vendor', subject: 'Invoice GST metadata check (Demo)', priority: 'Low', updated: '1d ago', status: 'Resolved' },
];

export const activityLogs = [
  { id: 'LOG-01', actor: 'Nandini Verma (QA Lead)', action: 'Approved 18 POV submissions in Domestic Kitchen Dataset v3', time: '10 Dec 2026, 11:45' },
  { id: 'LOG-02', actor: 'Raghavendra Pai (Vendor Ops)', action: 'Allocated 6 workers from ApexField to Manufacturing Inspection SOP', time: '10 Dec 2026, 10:30' },
  { id: 'LOG-03', actor: 'Tanya Malhotra (Enterprise)', action: 'Published weekly QA report CR-901 to Kinetix Robotics portal', time: '09 Dec 2026, 17:15' },
  { id: 'LOG-04', actor: 'Devansh Joshi (Finance)', action: 'Queued demo payout batch REQ-5098 for 82 candidates', time: '09 Dec 2026, 15:05' },
];

export const managementNotifications = [
  { id: 1, title: '19 Demo KYC Records Awaiting Review', detail: 'Includes 2 new regional workforce vendor applications.', time: '15m ago', unread: true },
  { id: 2, title: 'Submission SUB-9909 Flagged by QA', detail: 'EV Chassis Inspection Corpus batch scored 76% (below 85% threshold).', time: '1h ago', unread: true },
  { id: 3, title: 'New Corporate Enquiry Logged', detail: 'AgriSense Intelligence Labs submitted a greenhouse training request.', time: '3h ago', unread: false },
];
