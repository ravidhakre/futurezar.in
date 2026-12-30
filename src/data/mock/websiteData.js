import { images } from '../../assets/images';

export const HERO_SLIDES = [
  {
    id: 'industrial-ai',
    eyebrow: 'Industrial AI & Robotics Training',
    heading: 'Training AI for the Real World.',
    description:
      'Building intelligent machines through real-world human activity data and structured training workflows.',
    ctaLabel: 'Explore Our Solutions',
    ctaTo: '/solutions',
    secondaryLabel: 'Corporate Solutions',
    secondaryTo: '/corporate',
    image: images.heroIndustrialAi,
    imageAlt: 'Modern manufacturing facility with industrial robotic automation and human collaboration',
    highlightTag: 'Structured Industrial Workflows',
  },
  {
    id: 'household-ai',
    eyebrow: 'Household Activity Intelligence',
    heading: 'Everyday Actions. Smarter AI.',
    description:
      'Transforming real-life household activities into valuable learning experiences for intelligent robots.',
    ctaLabel: 'Become a Candidate',
    ctaTo: '/register?role=candidate',
    secondaryLabel: 'How It Works',
    secondaryTo: '/how-it-works',
    image: images.heroHouseholdAi,
    imageAlt: 'Bright contemporary home kitchen and household setting for everyday AI activity training',
    highlightTag: 'Home & Field Activity Capture',
  },
  {
    id: 'workforce-network',
    eyebrow: 'Pan-India Workforce Ecosystem',
    heading: 'Build the Workforce Behind Future AI.',
    description:
      'Connecting candidates, workforce partners, and businesses to power the next generation of intelligent technology.',
    ctaLabel: 'Become a Partner',
    ctaTo: '/become-a-vendor',
    secondaryLabel: 'Preview Portals',
    secondaryTo: '/management/dashboard',
    image: images.heroWorkforceNetwork,
    imageAlt: 'Logistics and warehouse workforce sorting and handling packages in a fulfillment center',
    highlightTag: 'Managed Multi-Role Operations',
  },
];

export const SOLUTIONS = [
  {
    id: 'household-activity',
    title: 'Household Activity Training',
    shortDesc:
      'Structured everyday home routines—organizing, cooking prep, folding, and object interaction—captured to train domestic assistant robots.',
    image: images.solutionHousehold,
    category: 'Home & Domestic AI',
    deliverables: ['POV Activity Recordings', 'Object Manipulation Sequences', 'Multi-Environment Coverage', 'QA-Verified Clips'],
    workModes: 'Remote / Home-Based',
  },
  {
    id: 'manufacturing-data',
    title: 'Manufacturing Data Collection',
    shortDesc:
      'Step-by-step assembly, part inspection, and equipment handling workflows documented across shop-floor environments.',
    image: images.solutionManufacturing,
    category: 'Industrial Automation',
    deliverables: ['Precision Assembly Datasets', 'Defect Recognition Samples', 'Ergonomic Task Logs', 'SOP Compliance Metadata'],
    workModes: 'On-Site Facility',
  },
  {
    id: 'logistics-warehouse',
    title: 'Logistics & Warehouse Training',
    shortDesc:
      'Parcel sorting, barcode scanning, shelving, and dispatch routines captured to advance autonomous fulfillment and warehouse robotics.',
    image: images.solutionLogistics,
    category: 'Supply Chain AI',
    deliverables: ['Pick-and-Place Sequences', 'Package Orientation Data', 'Dock Operations Telemetry', 'Shift QA Audits'],
    workModes: 'On-Site Warehouse',
  },
  {
    id: 'retail-commerce',
    title: 'Retail & Commerce Activities',
    shortDesc:
      'Shelf replenishment, planogram verification, checkout interactions, and store auditing workflows for smart retail vision systems.',
    image: images.solutionRetail,
    category: 'Retail Vision & Ops',
    deliverables: ['Shelf Restocking Footage', 'SKU Placement Verification', 'Checkout Flow Datasets', 'Store Readiness Reports'],
    workModes: 'On-Site Retail',
  },
  {
    id: 'industrial-workflow',
    title: 'Industrial Workflow Training',
    shortDesc:
      'Multi-stage operational procedures, safety verification routines, and machinery interaction datasets designed for industrial AI models.',
    image: images.solutionIndustrial,
    category: 'Heavy & Smart Industry',
    deliverables: ['SOP Step-by-Step Logs', 'Equipment Checklists', 'Safety Protocol Capture', 'Supervisor QA Sign-off'],
    workModes: 'On-Site / Hybrid',
  },
  {
    id: 'custom-corporate',
    title: 'Custom Corporate AI Projects',
    shortDesc:
      'Bespoke real-world activity capture, domain-specific task execution, and managed multi-city workforce deployments tailored to enterprise AI teams.',
    image: images.solutionCorporate,
    category: 'Enterprise Managed Ops',
    deliverables: ['Dedicated Project Design', 'Custom SOP & Training Modules', 'Multi-Tier Quality Assurance', 'Executive Reporting Portal'],
    workModes: 'Custom Deployment',
  },
];

export const INDUSTRIES = [
  {
    id: 'household',
    name: 'Household',
    fullTitle: 'Household Activities',
    description: 'Kitchen prep, laundry organization, tidying, and natural indoor object handling for embodied home robotics.',
    image: images.industryHousehold,
    sampleTasks: ['Dish & utensil sorting', 'Surface cleaning patterns', 'Garment folding workflows'],
  },
  {
    id: 'manufacturing',
    name: 'Manufacturing',
    fullTitle: 'Manufacturing',
    description: 'Precision assembly, tool handling, component kitting, and quality inspection datasets on modern production floors.',
    image: images.industryManufacturing,
    sampleTasks: ['Component assembly steps', 'Visual defect inspection', 'Workstation material handling'],
  },
  {
    id: 'logistics',
    name: 'Logistics',
    fullTitle: 'Logistics & Warehousing',
    description: 'High-volume sorting, palletizing, scanning, and parcel movement workflows for intelligent fulfillment systems.',
    image: images.industryLogistics,
    sampleTasks: ['Conveyor parcel sorting', 'Handheld scan & bin placement', 'Inventory cycle checks'],
  },
  {
    id: 'retail',
    name: 'Retail',
    fullTitle: 'Retail & Commerce',
    description: 'Merchandising, stock auditing, checkout flows, and aisle organization to power next-gen retail vision AI.',
    image: images.industryRetail,
    sampleTasks: ['Shelf replenishment', 'Planogram verification', 'Checkout scanning workflows'],
  },
  {
    id: 'hospitality',
    name: 'Hospitality',
    fullTitle: 'Hospitality',
    description: 'Room preparation, dining setup, front-desk coordination, and facility service workflows for service robotics.',
    image: images.industryHospitality,
    sampleTasks: ['Table setting sequences', 'Linen & room readiness', 'Guest welcome operations'],
  },
  {
    id: 'agriculture',
    name: 'Agriculture',
    fullTitle: 'Agriculture',
    description: 'Greenhouse crop inspection, produce grading, sorting, and field observation workflows for agri-tech intelligence.',
    image: images.industryAgriculture,
    sampleTasks: ['Produce sorting & grading', 'Greenhouse inspection logs', 'Irrigation & tool routines'],
  },
  {
    id: 'automotive',
    name: 'Automotive',
    fullTitle: 'Automotive & Industrial Operations',
    description: 'Sub-assembly routines, torque verification, harness routing, and quality checks for automotive manufacturing AI.',
    image: images.industryAutomotive,
    sampleTasks: ['Chassis & trim checks', 'Component fitting sequences', 'Bay inspection documentation'],
  },
  {
    id: 'corporate',
    name: 'Corporate Operations',
    fullTitle: 'Corporate & Professional Activities',
    description: 'Document handling, workspace operations, facility coordination, and structured enterprise workflow capture.',
    image: images.industryCorporate,
    sampleTasks: ['Document digitization flows', 'Mailroom & asset tracking', 'Office workflow benchmarking'],
  },
  {
    id: 'healthcare-non-clinical',
    name: 'Healthcare Support',
    fullTitle: 'Healthcare-Related Non-Clinical Activities',
    description: 'Hospital supply room logistics, reception workflow coordination, and equipment staging (strictly non-clinical).',
    image: images.industryHealthcare,
    sampleTasks: ['Supply inventory restocking', 'Non-clinical tray logistics', 'Facility hygiene checkpoints'],
  },
];

export const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Project Requirement',
    description: 'Businesses define their real-world AI training requirements, target environments, SOP instructions, and quality benchmarks.',
    iconName: 'ClipboardList',
  },
  {
    step: '02',
    title: 'Workforce Allocation',
    description: 'FutureZar connects suitable individual candidates and verified workforce vendor partners to matched project scopes.',
    iconName: 'Users',
  },
  {
    step: '03',
    title: 'Data Collection & Training',
    description: 'Participants complete assigned real-world activities under structured guidelines, checklists, and clear recording instructions.',
    iconName: 'Cpu',
  },
  {
    step: '04',
    title: 'Quality Review & Reporting',
    description: 'Submitted tasks undergo multi-stage quality verification before structured project reports and analytics are delivered.',
    iconName: 'ShieldCheck',
  },
];

export const WHY_CHOOSE_FEATURES = [
  {
    title: 'Real-World Activity Data',
    description: 'Authentic human activity captured across real homes, factories, warehouses, retail floors, and enterprise sites—not synthetic simulations.',
    iconName: 'Globe',
  },
  {
    title: 'Multi-Industry Workforce',
    description: 'Access domain-aligned contributors and vendor teams across nine distinct physical-world industries throughout India.',
    iconName: 'Layers',
  },
  {
    title: 'Structured Project Management',
    description: 'Every engagement runs on documented SOPs, clear milestones, attendance logs, and milestone-based task allocation.',
    iconName: 'Workflow',
  },
  {
    title: 'Quality Control',
    description: 'Layered review workflows verify task completeness, capture clarity, and guideline compliance before final acceptance.',
    iconName: 'CheckCircle2',
  },
  {
    title: 'Transparent Reporting',
    description: 'Dedicated dashboards give corporate teams, vendors, and candidates clear visibility into task status, attendance, and payouts.',
    iconName: 'BarChart3',
  },
  {
    title: 'Scalable Workforce Network',
    description: 'Ramp from pilot data batches of 20 contributors to multi-city deployments of hundreds of coordinated field participants.',
    iconName: 'TrendingUp',
  },
];

export const FAQS = [
  {
    question: 'What is FutureZar?',
    answer:
      'FutureZar is an AI training and real-world workforce platform connecting individuals, workforce vendor partners, and enterprise organizations to collect structured human activity data that trains intelligent AI systems and robotics.',
  },
  {
    question: 'What is AI Training Work?',
    answer:
      'AI training work involves performing defined everyday or workplace tasks—such as household organizing, warehouse parcel sorting, retail shelf checks, or assembly steps—following clear project instructions so robotics and AI models can learn real-world human dexterity and workflows.',
  },
  {
    question: 'Who can register as a candidate?',
    answer:
      'Adults aged 18 and above who meet the basic eligibility, language, and equipment guidelines for specific projects can register as candidates. Project selection depends on project requirements, location, and availability.',
  },
  {
    question: 'How can I become a vendor?',
    answer:
      'Workforce agencies, staffing partners, and regional operations teams can apply through our Vendor Registration page. Once approved during onboarding, vendors can manage teams, receive project allocations, track attendance, and access project-level statements.',
  },
  {
    question: 'What types of projects are available?',
    answer:
      'FutureZar hosts project-based opportunities across Household Activities, Manufacturing, Logistics & Warehousing, Retail & Commerce, Hospitality, Agriculture, Automotive, Corporate Operations, and non-clinical Healthcare support.',
  },
  {
    question: 'Can I work from home?',
    answer:
      'Yes, selected Household Activity Training and remote digital annotation projects can be performed from home, while industrial, retail, and warehouse projects are conducted on-site at designated partner facilities.',
  },
  {
    question: 'How are projects assigned?',
    answer:
      'Projects are matched based on your registered location, industry preference, completed onboarding guidelines, and project capacity. Participation is project-based and subject to project availability and quality review.',
  },
  {
    question: 'How can companies work with FutureZar?',
    answer:
      'AI labs, robotics manufacturers, and enterprise technology teams can submit project requirements through our Corporate Solutions page or Corporate Dashboard. Our operations team scopes the SOPs, allocates vetted workforce teams, and manages quality-checked delivery.',
  },
];

// All 28 Indian States + 8 Union Territories (36 total)
export const INDIAN_STATES = [
  // 28 States
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  // 8 Union Territories
  'Andaman and Nicobar Islands (UT)',
  'Chandigarh (UT)',
  'Dadra and Nagar Haveli and Daman and Diu (UT)',
  'Delhi (NCT / UT)',
  'Jammu and Kashmir (UT)',
  'Ladakh (UT)',
  'Lakshadweep (UT)',
  'Puducherry (UT)',
];

export const CAREER_OPENINGS = [
  {
    id: 'CAR-101',
    title: 'AI Operations Project Manager',
    department: 'Operations',
    location: 'Bengaluru, Karnataka (Hybrid)',
    type: 'Full-Time',
    experience: '4–7 years',
    summary: 'Lead end-to-end execution of multi-city robotics data collection and human activity training programs for enterprise clients.',
  },
  {
    id: 'CAR-102',
    title: 'Quality Assurance Lead — Robotics Data',
    department: 'Quality Control',
    location: 'Pune, Maharashtra (On-Site)',
    type: 'Full-Time',
    experience: '3–5 years',
    summary: 'Design SOP rubrics, audit video and workflow submissions, and oversee regional QA reviewers to maintain dataset integrity.',
  },
  {
    id: 'CAR-103',
    title: 'Vendor Network Growth Manager',
    department: 'Workforce Partnerships',
    location: 'Gurugram, Haryana (Hybrid)',
    type: 'Full-Time',
    experience: '3–6 years',
    summary: 'Onboard, train, and scale regional workforce vendor partners across industrial corridors and metro hubs.',
  },
  {
    id: 'CAR-104',
    title: 'Frontend Platform Engineer (React)',
    department: 'Engineering',
    location: 'Bengaluru / Remote (India)',
    type: 'Full-Time',
    experience: '2–5 years',
    summary: 'Build high-reliability web portals for candidates, vendors, corporate clients, and internal operations teams.',
  },
  {
    id: 'CAR-105',
    title: 'Field Training Coordinator',
    department: 'Field Operations',
    location: 'Chennai, Tamil Nadu (On-Site)',
    type: 'Full-Time',
    experience: '2–4 years',
    summary: 'Conduct on-site SOP briefings, wearable kit orientation, and shift coordination for manufacturing and warehouse AI projects.',
  },
];
