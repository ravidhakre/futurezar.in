export const candidateProfile = {
  id: 'CND-20481',
  name: 'Aarav Kulkarni',
  email: 'aarav.kulkarni@example.in',
  mobile: '+91 98204 51290',
  city: 'Pune',
  state: 'Maharashtra',
  pinCode: '411045',
  education: 'B.Sc. Computer Science',
  workPreference: 'Hybrid (Home & Field)',
  preferredIndustry: 'Household & Logistics',
  joinedDate: '14 Aug 2026',
  profileCompletion: 86,
  verificationStatus: 'Demo Profile Active',
  rating: 4.8,
};

export const candidateKpis = [
  { id: 'apps', label: 'Total Applications', value: 14, change: '+3 this month', tone: 'sky' },
  { id: 'active', label: 'Active Projects', value: 3, change: '2 remote, 1 on-site', tone: 'orange' },
  { id: 'completed', label: 'Completed Tasks', value: 128, change: '96.4% QA pass rate', tone: 'navy' },
  { id: 'pending', label: 'Pending Reviews', value: 6, change: 'Avg. 24h turnaround', tone: 'amber' },
  { id: 'earnings', label: 'Total Earnings', value: '₹42,650', change: 'Sample demo payout data', tone: 'emerald' },
];

export const candidateAvailableProjects = [
  {
    id: 'PRJ-FZ-401',
    name: 'Smart Kitchen & Utensil Sorting Dataset',
    industry: 'Household',
    workType: 'POV Video Activity Capture',
    location: 'Pan-India',
    workMode: 'Work From Home',
    duration: '4 Weeks',
    status: 'Open',
    payoutRange: '₹450 / approved task batch',
    description:
      'Capture natural kitchen organization, utensil placement, and countertop tidying tasks using standard mounting instructions in well-lit indoor home environments.',
    requirements: ['Smartphone with 1080p camera', 'Basic chest/head strap (guidance provided)', 'Quiet, well-lit kitchen workspace'],
  },
  {
    id: 'PRJ-FZ-402',
    name: 'Fulfillment Center Parcel Orientation Training',
    industry: 'Logistics',
    workType: 'On-Site Sorting & Scanning',
    location: 'Pune, Maharashtra',
    workMode: 'On-Site',
    duration: '6 Weeks',
    status: 'Open',
    payoutRange: '₹850 / shift',
    description:
      'Perform standardized parcel alignment, barcode scanning, and tote placement routines at our partner fulfillment facility under supervisor QA.',
    requirements: ['Available for 6-hour weekday shifts', 'Safety briefing completion', 'Basic handheld scanner familiarity'],
  },
  {
    id: 'PRJ-FZ-403',
    name: 'Supermarket Shelf Planogram Verification',
    industry: 'Retail',
    workType: 'Shelf Restocking & Photo Logging',
    location: 'Mumbai & Pune',
    workMode: 'Field-Based',
    duration: '3 Weeks',
    status: 'Open',
    payoutRange: '₹620 / store audit',
    description:
      'Document structured restocking sequences and shelf-facing alignment across participating modern retail aisles.',
    requirements: ['Local transit access', 'Attention to visual guidelines', 'Completion of Retail SOP Module 1'],
  },
  {
    id: 'PRJ-FZ-404',
    name: 'Garment Folding & Wardrobe Organization AI',
    industry: 'Household',
    workType: 'Home Activity Recording',
    location: 'Pan-India',
    workMode: 'Work From Home',
    duration: '2 Weeks',
    status: 'Limited Slots',
    payoutRange: '₹380 / approved session',
    description:
      'Demonstrate repeatable folding and sorting techniques for everyday garments to help domestic robotic arms learn deformable-object handling.',
    requirements: ['Clear tabletop space', 'Consistent overhead lighting', 'Complete 15-minute orientation'],
  },
  {
    id: 'PRJ-FZ-405',
    name: 'Precision Component Kitting Workflow',
    industry: 'Manufacturing',
    workType: 'Assembly Sequence Capture',
    location: 'Chakan Industrial Belt, Pune',
    workMode: 'On-Site',
    duration: '8 Weeks',
    status: 'Upcoming',
    payoutRange: '₹950 / shift',
    description:
      'Follow documented kitting and sub-assembly steps for light electronic housings in a supervised smart-factory bay.',
    requirements: ['ITI / Diploma or technical aptitude', 'Adherence to ESD & floor SOPs', 'Weekday availability'],
  },
  {
    id: 'PRJ-FZ-406',
    name: 'Hospitality Table Setting & Room Readiness',
    industry: 'Hospitality',
    workType: 'Service Workflow Capture',
    location: 'Bengaluru & Pune',
    workMode: 'On-Site',
    duration: '4 Weeks',
    status: 'Open',
    payoutRange: '₹780 / shift',
    description:
      'Record structured dining table arrangement and linen folding workflows at partner training suites.',
    requirements: ['Neat hospitality etiquette', 'Completion of Service SOP brief', 'Flexible morning slots'],
  },
];

export const candidateApplications = [
  { id: 'APP-881', project: 'Smart Kitchen & Utensil Sorting Dataset', industry: 'Household', appliedOn: '02 Dec 2026', stage: 'Approved', status: 'Active' },
  { id: 'APP-874', project: 'Fulfillment Center Parcel Orientation Training', industry: 'Logistics', appliedOn: '26 Nov 2026', stage: 'Allocated', status: 'Active' },
  { id: 'APP-862', project: 'Supermarket Shelf Planogram Verification', industry: 'Retail', appliedOn: '19 Nov 2026', stage: 'SOP Review', status: 'Pending' },
  { id: 'APP-849', project: 'Precision Component Kitting Workflow', industry: 'Manufacturing', appliedOn: '10 Nov 2026', stage: 'Shortlisted', status: 'Under Review' },
];

export const candidateTasks = [
  { id: 'TSK-9104', title: 'Kitchen Utensil Drawer Organization — Batch 12', project: 'Smart Kitchen & Utensil Sorting Dataset', due: '11 Dec 2026', mode: 'Remote', status: 'In Progress' },
  { id: 'TSK-9098', title: 'Parcel Barcode Alignment — Zone B Shift 4', project: 'Fulfillment Center Parcel Orientation Training', due: '10 Dec 2026', mode: 'On-Site', status: 'Approved' },
  { id: 'TSK-9085', title: 'Dishwasher Rack Loading Sequence — Set 08', project: 'Smart Kitchen & Utensil Sorting Dataset', due: '09 Dec 2026', mode: 'Remote', status: 'Pending Review' },
  { id: 'TSK-9072', title: 'Tote Sorting & Label Scan — Shift 3', project: 'Fulfillment Center Parcel Orientation Training', due: '07 Dec 2026', mode: 'On-Site', status: 'Approved' },
  { id: 'TSK-9061', title: 'Countertop Wipe & Object Placement — Set 05', project: 'Smart Kitchen & Utensil Sorting Dataset', due: '05 Dec 2026', mode: 'Remote', status: 'Approved' },
];

export const candidateTrainingModules = [
  { id: 'TRN-01', title: 'FutureZar Data Privacy & Recording Ethics', duration: '18 mins', progress: 100, status: 'Completed' },
  { id: 'TRN-02', title: 'POV Wearable Camera Framing & Lighting SOP', duration: '24 mins', progress: 100, status: 'Completed' },
  { id: 'TRN-03', title: 'Household Object Manipulation Guidelines', duration: '30 mins', progress: 80, status: 'In Progress' },
  { id: 'TRN-04', title: 'Warehouse Floor Safety & Parcel Handling Basics', duration: '22 mins', progress: 100, status: 'Completed' },
  { id: 'TRN-05', title: 'Retail Shelf Audit Quality Checklist', duration: '15 mins', progress: 0, status: 'Pending' },
];

export const candidateAttendance = {
  summary: { presentDays: 21, totalScheduled: 23, onTimeRate: '95.6%', totalHours: 134 },
  records: [
    { date: '10 Dec 2026', project: 'Smart Kitchen Dataset', mode: 'Remote Session', hours: '4.5 hrs', status: 'Present' },
    { date: '09 Dec 2026', project: 'Fulfillment Parcel Training', mode: 'On-Site (Pune)', hours: '6.0 hrs', status: 'Present' },
    { date: '08 Dec 2026', project: 'Fulfillment Parcel Training', mode: 'On-Site (Pune)', hours: '6.0 hrs', status: 'Present' },
    { date: '07 Dec 2026', project: 'Smart Kitchen Dataset', mode: 'Remote Session', hours: '3.5 hrs', status: 'Present' },
    { date: '06 Dec 2026', project: 'Fulfillment Parcel Training', mode: 'On-Site (Pune)', hours: '0 hrs', status: 'Scheduled Off' },
  ],
};

export const candidateSubmissions = [
  { id: 'SUB-5501', task: 'Dishwasher Rack Loading Sequence — Set 08', submittedAt: '09 Dec 2026, 17:42', qaScore: 'Pending', status: 'Pending Review' },
  { id: 'SUB-5489', task: 'Parcel Barcode Alignment — Zone B Shift 4', submittedAt: '09 Dec 2026, 14:15', qaScore: '98%', status: 'Approved' },
  { id: 'SUB-5472', task: 'Tote Sorting & Label Scan — Shift 3', submittedAt: '07 Dec 2026, 16:05', qaScore: '96%', status: 'Approved' },
  { id: 'SUB-5458', task: 'Countertop Wipe & Object Placement — Set 05', submittedAt: '05 Dec 2026, 11:30', qaScore: '95%', status: 'Approved' },
  { id: 'SUB-5440', task: 'Kitchen Spice Rack Sorting — Set 02', submittedAt: '03 Dec 2026, 19:10', qaScore: '72%', status: 'Flagged' },
];

export const candidateEarningsChart = {
  '6M': [
    { month: 'Jul', amount: 4200, tasks: 14 },
    { month: 'Aug', amount: 6150, tasks: 19 },
    { month: 'Sep', amount: 7400, tasks: 23 },
    { month: 'Oct', amount: 6900, tasks: 21 },
    { month: 'Nov', amount: 8800, tasks: 26 },
    { month: 'Dec', amount: 9200, tasks: 25 },
  ],
  '3M': [
    { month: 'Oct', amount: 6900, tasks: 21 },
    { month: 'Nov', amount: 8800, tasks: 26 },
    { month: 'Dec', amount: 9200, tasks: 25 },
  ],
};

export const candidatePayments = [
  { id: 'PAY-3021', period: 'Nov 16 – Nov 30, 2026', project: 'Fulfillment Parcel Training', tasks: 14, amount: 9250, status: 'Paid' },
  { id: 'PAY-2984', period: 'Nov 01 – Nov 15, 2026', project: 'Smart Kitchen Dataset', tasks: 12, amount: 5400, status: 'Paid' },
  { id: 'PAY-2940', period: 'Oct 16 – Oct 31, 2026', project: 'Smart Kitchen Dataset', tasks: 15, amount: 6900, status: 'Paid' },
  { id: 'PAY-3058', period: 'Dec 01 – Dec 10, 2026', project: 'Combined Active Projects', tasks: 11, amount: 6150, status: 'Processing' },
];

export const candidateNotifications = [
  { id: 1, title: 'Batch SUB-5489 Approved', detail: 'Your submission passed QA review with a 98% accuracy score.', time: '2h ago', unread: true },
  { id: 2, title: 'New Project Match in Pune', detail: 'Supermarket Shelf Planogram Verification is open for applications.', time: '6h ago', unread: true },
  { id: 3, title: 'Payout Statement Generated', detail: 'Demo statement PAY-3021 (₹9,250) marked settled.', time: '1d ago', unread: false },
];
