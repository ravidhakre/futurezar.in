export const vendorProfile = {
  id: 'VND-1094',
  companyName: 'ApexField Workforce Services Pvt. Ltd.',
  ownerName: 'Rajeshwar Nair',
  email: 'ops@apexfield-demo.in',
  mobile: '+91 98451 77210',
  businessType: 'Private Limited Staffing & Field Ops',
  gstNumber: '29AABCA4821M1Z5 (Sample)',
  city: 'Bengaluru',
  state: 'Karnataka',
  teamSize: 48,
  experience: '6 Years (Logistics, Retail & Industrial)',
};

export const vendorKpis = [
  { id: 'team', label: 'Total Team Members', value: 48, change: '+6 added this month', tone: 'sky' },
  { id: 'activeWorkers', label: 'Active Workers', value: 41, change: '85.4% deployment rate', tone: 'emerald' },
  { id: 'assigned', label: 'Assigned Projects', value: 6, change: '4 on-site, 2 hybrid', tone: 'navy' },
  { id: 'completed', label: 'Completed Projects', value: 19, change: '97.2% SLA score', tone: 'sky' },
  { id: 'approvals', label: 'Pending Approvals', value: 5, change: '3 worker docs, 2 reports', tone: 'amber' },
  { id: 'earnings', label: 'Total Earnings', value: '₹6,84,500', change: 'Sample demo billing', tone: 'orange' },
];

export const vendorTeamMembers = [
  { id: 'WRK-301', name: 'Deepak Verma', role: 'Field Data Associate', city: 'Bengaluru', project: 'Smart Warehouse Sorting', attendance: '98%', qaScore: '97%', status: 'Active' },
  { id: 'WRK-302', name: 'Kavitha Raman', role: 'Retail Audit Specialist', city: 'Bengaluru', project: 'Retail Planogram Capture', attendance: '96%', qaScore: '98%', status: 'Active' },
  { id: 'WRK-303', name: 'Manoj Deshmukh', role: 'Shop-Floor Coordinator', city: 'Hosur', project: 'EV Sub-Assembly Workflow', attendance: '94%', qaScore: '95%', status: 'Active' },
  { id: 'WRK-304', name: 'Priya Menon', role: 'Household QA Reviewer', city: 'Bengaluru', project: 'Domestic Robotics Capture', attendance: '99%', qaScore: '99%', status: 'Active' },
  { id: 'WRK-305', name: 'Suresh Gowda', role: 'Warehouse Operator', city: 'Nelamangala', project: 'Smart Warehouse Sorting', attendance: '91%', qaScore: '93%', status: 'Active' },
  { id: 'WRK-306', name: 'Neha Joshi', role: 'Field Data Associate', city: 'Mysuru', project: 'Greenhouse Produce Grading', attendance: '89%', qaScore: '94%', status: 'Onboarding' },
  { id: 'WRK-307', name: 'Imran Shaikh', role: 'Industrial Technician', city: 'Peenya', project: 'Manufacturing Inspection SOP', attendance: '95%', qaScore: '96%', status: 'Active' },
];

export const vendorProjects = [
  { id: 'PRJ-V-201', name: 'Smart Warehouse Sorting — Phase II', client: 'LogiBot Systems (Demo)', industry: 'Logistics', allocated: 14, required: 15, location: 'Bengaluru North', progress: 78, status: 'Active' },
  { id: 'PRJ-V-202', name: 'Retail Planogram Capture — South', client: 'OmniMart Vision (Demo)', industry: 'Retail', allocated: 10, required: 10, location: 'Bengaluru Metro', progress: 64, status: 'Active' },
  { id: 'PRJ-V-203', name: 'EV Sub-Assembly Workflow Study', client: 'VoltDrive Mobility (Demo)', industry: 'Automotive', allocated: 8, required: 10, location: 'Hosur Plant', progress: 52, status: 'Active' },
  { id: 'PRJ-V-204', name: 'Manufacturing Inspection SOP', client: 'PrecisionMech AI (Demo)', industry: 'Manufacturing', allocated: 6, required: 6, location: 'Peenya Industrial Area', progress: 88, status: 'Active' },
  { id: 'PRJ-V-205', name: 'Greenhouse Produce Grading Data', client: 'AgriSense Labs (Demo)', industry: 'Agriculture', allocated: 3, required: 6, location: 'Mysuru Cluster', progress: 25, status: 'Pending' },
];

export const vendorPerformanceChart = {
  '6M': [
    { month: 'Jul', tasks: 410, qaRate: 93, revenue: 88000 },
    { month: 'Aug', tasks: 485, qaRate: 94, revenue: 102000 },
    { month: 'Sep', tasks: 530, qaRate: 96, revenue: 114500 },
    { month: 'Oct', tasks: 590, qaRate: 95, revenue: 121000 },
    { month: 'Nov', tasks: 640, qaRate: 97, revenue: 129000 },
    { month: 'Dec', tasks: 682, qaRate: 98, revenue: 130000 },
  ],
  '3M': [
    { month: 'Oct', tasks: 590, qaRate: 95, revenue: 121000 },
    { month: 'Nov', tasks: 640, qaRate: 97, revenue: 129000 },
    { month: 'Dec', tasks: 682, qaRate: 98, revenue: 130000 },
  ],
};

export const vendorDailyReports = [
  { id: 'RPT-712', date: '10 Dec 2026', project: 'Smart Warehouse Sorting', workersPresent: '14 / 14', tasksLogged: 112, qaIssues: 1, status: 'Approved' },
  { id: 'RPT-711', date: '10 Dec 2026', project: 'Retail Planogram Capture', workersPresent: '9 / 10', tasksLogged: 74, qaIssues: 2, status: 'Pending Review' },
  { id: 'RPT-710', date: '09 Dec 2026', project: 'EV Sub-Assembly Workflow', workersPresent: '8 / 8', tasksLogged: 64, qaIssues: 0, status: 'Approved' },
  { id: 'RPT-709', date: '09 Dec 2026', project: 'Manufacturing Inspection SOP', workersPresent: '6 / 6', tasksLogged: 49, qaIssues: 0, status: 'Approved' },
];

export const vendorStatements = [
  { id: 'STM-4410', period: 'Nov 2026 Settlement', project: 'Smart Warehouse Sorting', workers: 14, amount: 184000, status: 'Paid' },
  { id: 'STM-4392', period: 'Nov 2026 Settlement', project: 'Retail Planogram Capture', workers: 10, amount: 112500, status: 'Paid' },
  { id: 'STM-4428', period: 'Dec 2026 Milestone 1', project: 'EV Sub-Assembly Workflow', workers: 8, amount: 96000, status: 'Processing' },
  { id: 'STM-4435', period: 'Dec 2026 Milestone 1', project: 'Manufacturing Inspection SOP', workers: 6, amount: 78500, status: 'Pending' },
];

export const vendorNotifications = [
  { id: 1, title: 'Allocation Request: 3 Workers Needed', detail: 'Greenhouse Produce Grading Data requires 3 additional members in Mysuru.', time: '1h ago', unread: true },
  { id: 2, title: 'Daily Report RPT-712 Verified', detail: 'QA team approved 112 logged warehouse tasks with 99.1% compliance.', time: '4h ago', unread: true },
  { id: 3, title: 'Statement STM-4410 Settled', detail: 'Demo settlement of ₹1,84,000 processed for Nov 2026.', time: '2d ago', unread: false },
];
