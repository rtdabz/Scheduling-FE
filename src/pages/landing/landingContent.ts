/**
 * Copy and data for the public landing page. Kept apart from the layout so the team, screenshots
 * and wording can be updated without touching the page components.
 */
import {
  BarChart3,
  CalendarCog,
  CalendarRange,
  ClipboardCheck,
  FileCheck2,
  GitPullRequestArrow,
  ListChecks,
  ShieldAlert,
  Sparkles,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

/**
 * Real screenshots of the system, picked up by file name from src/assets/landing/
 * (e.g. dashboard.webp). Until a file exists its frame shows a labelled placeholder.
 * Capture the full application window and export at 1600px wide as WebP.
 */
const screenshotFiles = import.meta.glob<string>('../../assets/landing/*.{webp,png,jpg,jpeg}', { eager: true, import: 'default' });

const screenshot = (name: string): string | null => {
  const match = Object.entries(screenshotFiles).find(([path]) => path.replace(/^.*\//, '').replace(/\.[^.]+$/, '') === name);
  return match ? match[1] : null;
};

/** The one sign-in route. Every Get Started and Login link points here. */
export const LOGIN_PATH = '/login';

export const NAV_LINKS = [
  { href: '#home', label: 'Home' },
  { href: '#features', label: 'Features' },
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#about', label: 'About' },
  { href: '#team', label: 'Meet the Team' },
] as const;

export interface ScreenshotView {
  /** Tab label when a screen has several views, e.g. one dashboard per role. */
  label: string;
  /** Null until the screenshot file is added. */
  src: string | null;
  /** Path shown in the mock browser address bar. */
  path: string;
  /** Render the complete screenshot and reserve its space before it loads. */
  height?: number;
  /** Details for the selected view. */
  caption?: string;
  /** Frame title for this view; defaults to "<label> <screen label>", e.g. "VPAA Dashboard". */
  name?: string;
}

export interface Screenshot {
  id: string;
  label: string;
  title: string;
  caption: string;
  /** At least one. Several views show a switcher, e.g. the three role dashboards. */
  views: ScreenshotView[];
}

const singleView = (file: string, path: string): ScreenshotView[] => [{ label: '', src: screenshot(file), path }];

export const SCREENSHOTS: Screenshot[] = [
  {
    id: 'dashboard',
    label: 'Dashboards',
    title: 'A dashboard for every role',
    caption: 'See the scheduling tasks, progress, and approvals each office works with.',
    views: [
      {
        label: 'VPAA',
        src: screenshot('dashboard-vpaa'),
        path: '/dashboard',
        height: 783,
        caption: 'Institution-wide view of every department’s scheduling and approval progress.',
      },
      {
        label: 'Dean',
        src: screenshot('dashboard-dean'),
        path: '/dean/dashboard',
        caption: 'See schedules awaiting review, scheduling progress, and the department timetable.',
      },
      {
        label: 'Secretary · Program Head · Director',
        src: screenshot('dashboard-department'),
        path: '/secretary/dashboard',
        caption: 'The department dashboard shows pending tasks, room alerts, drafting progress, and the department timetable.',
      },
    ],
  },
  {
    id: 'schedule',
    label: 'Schedule Management',
    title: 'Build section timetables in one workspace',
    caption: 'Place classes manually or generate a timetable, track section progress, and submit schedules to the Dean for review. Instructor loading follows final approval.',
    views: singleView('schedule-management', '/secretary/schedule-management'),
  },
  {
    id: 'conflicts',
    label: 'Conflict Detection',
    title: 'Catch clashes before they are saved',
    caption: 'TCCSched checks for conflicts during class placement and instructor assignment.',
    views: [
      {
        label: 'Class placement',
        name: 'Conflict Detection · Class placement',
        src: screenshot('conflict-placement'),
        path: '/secretary/schedule-management',
        caption: 'See why a placement was blocked, such as a room already booked at that time, and review available alternatives.',
      },
      {
        label: 'Instructor assignment',
        name: 'Conflict Detection · Instructor assignment',
        src: screenshot('conflict-detection'),
        path: '/secretary/schedule-management',
        caption: 'See overlaps with an instructor’s existing classes and flags for assignments above their teaching limit.',
      },
    ],
  },
  {
    id: 'recommendations',
    label: 'Recommendations',
    title: 'Review suggested rooms and time slots',
    caption: 'Suggested Alternatives ranks available rooms and times for each meeting. Choose an option to preview it in the form before saving.',
    views: singleView('recommendations', '/secretary/schedule-management'),
  },
  {
    id: 'reports',
    label: 'Reports',
    title: 'Reports built only from approved schedules',
    caption: 'Preview term reports based on VPAA-approved schedules and officially assigned workloads.',
    views: [
      {
        label: 'Department Schedule',
        name: 'Reports · Department Schedule',
        src: screenshot('reports-department-schedule'),
        path: '/reports',
        caption: 'See class schedules by department and which sections are ready to report after VPAA approval.',
      },
      {
        label: 'Teaching Load',
        name: 'Reports · Teaching Load',
        src: screenshot('reports-teaching-load'),
        path: '/reports',
        caption: 'Review instructor assignments, basic loads, deload units, and overload capacity.',
      },
      {
        label: 'Room Utilization',
        name: 'Reports · Room Utilization',
        src: screenshot('reports-room-utilization'),
        path: '/reports',
        caption: 'Review occupancy, lecture and laboratory capacity, and booked hours from approved sections.',
      },
    ],
  },
];

export interface Feature {
  icon: LucideIcon;
  title: string;
  description: string;
}

export const FEATURES: Feature[] = [
  {
    icon: CalendarCog,
    title: 'Academic Schedule Planning',
    description: 'Organize courses, sections, instructors, and room assignments in one place.',
  },
  {
    icon: ShieldAlert,
    title: 'Rule-Based Conflict Detection',
    description: 'Automatically identify scheduling conflicts involving instructors, rooms, and class assignments.',
  },
  {
    icon: Sparkles,
    title: 'CSP-Based Schedule Generation',
    description: 'Find suitable room and time-slot combinations based on scheduling rules and constraints.',
  },
  {
    icon: CalendarRange,
    title: 'Schedule Management',
    description: 'Create, review, and manage academic schedules throughout the semester.',
  },
  {
    icon: BarChart3,
    title: 'Room Utilization Monitoring',
    description: 'Monitor room usage and identify available spaces for better planning.',
  },
  {
    icon: GitPullRequestArrow,
    title: 'Structured Approval Workflow',
    description: 'Submit, review, and approve department schedules through an organized process.',
  },
];

export interface Step {
  icon: LucideIcon;
  title: string;
  description: string;
}

export const STEPS: Step[] = [
  { icon: ListChecks, title: 'Prepare Scheduling Information', description: 'Organize courses, sections, instructors, and room information for the semester.' },
  { icon: ClipboardCheck, title: 'Validate Requirements', description: 'Check scheduling requirements, instructor availability, and room assignments.' },
  { icon: Sparkles, title: 'Generate Recommendations', description: 'Let the system identify suitable scheduling options based on defined rules and constraints.' },
  { icon: ShieldAlert, title: 'Review and Resolve Conflicts', description: 'Examine scheduling results and address any detected conflicts.' },
  { icon: FileCheck2, title: 'Submit and Approve', description: 'Forward the department schedule for review and final approval.' },
];

export interface RoleCard {
  role: string;
  summary: string;
}

export const ROLES: RoleCard[] = [
  {
    role: 'VPAA',
    summary: 'Reviews and approves department schedules and oversees academic scheduling.',
  },
  {
    role: 'Dean',
    summary: 'Reviews department schedules and submits them for final approval.',
  },
  {
    role: 'Program Head',
    summary: 'Prepares and manages course schedules for the assigned program.',
  },
  {
    role: 'Secretary',
    summary: 'Maintains department scheduling information and assists with schedule preparation.',
  },
];

export const ABOUT_POINTS: { icon: LucideIcon; title: string; description: string }[] = [
  { icon: Workflow, title: 'Shared Schedule Data', description: 'Department offices, Deans, and the VPAA work from the same schedules.' },
  { icon: ClipboardCheck, title: 'Schedule History', description: 'Review recorded submissions, returns, approvals, and feedback.' },
  { icon: ListChecks, title: 'Consistent Rule Checks', description: 'Schedules are checked against academic rules and departmental requirements.' },
  { icon: BarChart3, title: 'Data for Planning', description: 'Use approved schedules to inform room, faculty, and semester planning.' },
];

export interface TeamMember {
  name: string;
  role: string;
  /** What they were responsible for in the project, one item per line. */
  responsibilities?: string[];
  /** Their specific contribution to TCCSched. */
  contribution?: string;
  github?: string;
  linkedin?: string;
}

/** Shown above the development team. */
export const ADVISER: TeamMember = {
  name: 'Kay Rejoice C. Waga',
  role: 'Project Adviser',
  responsibilities: [
    'Guides the team, reviews their progress, and asks to see the demo right after someone says, "Trust me, it works."',
  ],
  contribution: 'Helped shape TCCSched into a scheduling system the team could build and defend. Every time the team called a feature "self-explanatory," she asked them to explain it.',
};

export const MENTOR: TeamMember = {
  name: 'Kent Russell Casiño',
  role: 'Project Mentor',
};

/** Preserve the team's display order and the spelling and initials they provided. */
export const TEAM: TeamMember[] = [
  {
    name: 'Cardinez, Dessa Mae Krism B.',
    role: 'Project Manager',
    responsibilities: [
      'Overthinking project decisions, pretending everything is under control, and reminding everyone about deadlines while silently questioning his life choices.',
    ],
    contribution: 'Provided emotional support to the team through dark aesthetics, questionable decisions, and the occasional "kaya pa ba?" while making sure the project actually gets done.',
  },
  {
    name: 'Bacarro, Rexyl Ann A.',
    role: 'Technical Writer',
    responsibilities: [
      "Writing, editing, and documenting everything the developers don't want to explain. Making sure even the most confusing system features sound like they make sense.",
    ],
    contribution: "Turned countless technical headaches into beautifully written documentation. Basically the team's translator between developer chaos and human language.",
  },
  {
    name: 'Villarosa, John Carlo T.',
    role: 'System Analyst 1',
    responsibilities: [
      'Questioning requirements, analyzing workflows, identifying problems, and asking developers why something that looks simple suddenly needs three meetings.',
    ],
    contribution: 'Made sure the system had a purpose, the requirements made sense, and the developers had enough questions to keep them awake at night.',
  },
  {
    name: 'Salcedo, Carrex Lawren M.',
    role: 'System Analyst 2',
    responsibilities: [
      'Analyzing system requirements, reviewing workflows, suggesting improvements, and occasionally entering power-saving mode without warning. Expert in deep thinking, especially when nobody is asking.',
    ],
    contribution: 'Contributed brilliant ideas, system analysis, and valuable insights whenever his brain decided to clock in. Proof that even the most relaxed person can help build a functioning system.',
  },
  {
    name: 'Vestal, Lochinvar Kyle C.',
    role: 'Programmer 1',
    responsibilities: [
      'Writing code, breaking things that were perfectly fine, fixing bugs he accidentally introduced, and staring at the screen for 30 minutes just to discover he forgot one semicolon.',
    ],
    contribution: 'Turned coffee, confusion, and questionable coding decisions into actual system features. Responsible for making TCCSCHED work, one Google search and Stack Overflow visit at a time.',
  },
  {
    name: 'Dadubo, Richie T.',
    role: 'Programmer 2',
    responsibilities: [
      'Builds APIs, keeps the database in line, and reminds the timetable that one instructor cannot teach in three rooms at 8 a.m., even if the spreadsheet says so.',
    ],
    contribution: 'Helped build the backend that catches scheduling conflicts. Gave double-booked rooms an error message, which was cheaper than building another classroom.',
  },
];

/** Shown in the footer only when set. */
export const SUPPORT_EMAIL: string | null = null;
