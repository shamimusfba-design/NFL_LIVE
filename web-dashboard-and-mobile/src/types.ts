/** Physical floors (where data is entered) */
export type PhysicalFloor = 'Sew 1' | 'Sew 2' | 'Sew 3' | 'Cutting' | 'Print' | 'Embroidery';
/** What the dashboard can show: one floor, all sewing, or the whole factory */
export type FloorId = PhysicalFloor | 'All Sewing' | 'Print & Embroidery' | 'Factory';
export type PeriodId = 'Today' | 'Yesterday' | 'Week' | 'Month';

export type UserRole =
  | 'ADMIN'
  | 'AUDITOR'
  | 'PRODUCTION_REPORTER'
  | 'QUALITY_REPORTER'
  | 'SUPERVISOR'
  | 'PRODUCTION_MANAGER'
  | 'QUALITY_MANAGER'
  | 'MECHANIC'
  | 'IE'
  | 'INPUT_MATERIAL'
  | 'MANAGEMENT_VIEW';

export interface UserAccount {
  id: string;
  name: string;
  username: string;
  role: UserRole;
  floor?: FloorId;
  assignedLine?: string;
  designation?: string;
  department?: string;
  accountStatus?: string;
  isActive?: boolean;
  /** Admin-set entry modules this person may write. null = the role's defaults. */
  permissions?: string[] | null;
  /** Admin-set lines this person may enter for. null or empty = all lines of the floor. */
  allowedLines?: string[] | null;
  /** Admin-set lines this person gets alerts of. null or empty = the lines they enter for, or else their whole floor. */
  alertLines?: string[] | null;
  firebaseUid?: string;
  authVersion?: number;
  authorizedDeviceId?: string;
  authorizedDeviceName?: string;
  rejectionReason?: string;
  updatedAtMillis?: number;
}

export interface LineMasterItem {
  id: string;
  floor: PhysicalFloor;
  aliases?: string[];
  isActive: boolean;
  /** The day the line was closed. A target saved for a later day opens it again. */
  closedOn?: string;
  notes?: string;
}

/** One job in a sewing line's day. Jobs run one after another, each for its own hours. */
export interface LineJob {
  jobNo: string;
  buyer: string;
  /** Buyer style number */
  styleNo: string;
  item: string;
  smv: number;
  hours: number;
  targetPct: number;
  operators: number;
  helpers: number;
  finishing: number;
  reqOperators: number;
  reqHelpers: number;
  orderQty: number;
  /** Total pieces of this job given to the line up to now */
  inputQty: number;
  /** Pieces this line had already made of the job before its Job No was first entered here */
  earlierOutputQty: number;
}

/** The job a line starts after the ones it has now */
export type NextJob = Pick<LineJob, 'jobNo' | 'styleNo' | 'item' | 'orderQty'>;

export interface LineTargetConfig {
  lineId: string;
  floor: PhysicalFloor;
  date: string;
  dailyTargetPcs: number;
  hourlyTargetPcs: number;
  targetEfficiencyPct?: number;
  buyer: string;
  styleNumber: string;
  smv: number;
  operatorsCount: number;
  machinesCount: number;
  helpersCount: number;
  includeHelpersInEfficiency: boolean;
  /** Finishing staff of the line. Efficiency counts operators + helpers + finishing staff. */
  finishingStaffCount?: number;
  workingHoursSoFar: number;
  totalShiftHours: number;
  /** The job running on the line. Shown on the line's own TV and carried forward to the next day's form. */
  jobNo?: string;
  /** Buyer style number. styleNumber above holds the item name (Hoodie, Pant...). */
  styleNo?: string;
  orderQty?: number;
  /** Total pieces of this job given to the line up to now */
  inputQty?: number;
  /** Pieces this line had already made of the job before its Job No was first entered here */
  earlierOutputQty?: number;
  /** Every job of the day in running order. The fields above then hold the day's totals and averages. */
  jobs?: LineJob[];
  /** Null when IE left it empty. Undefined when the set-up says nothing about it (older ones, the Android app). */
  nextJob?: NextJob | null;
  isDemo?: boolean;
}

export interface MonthlyTargetConfig {
  id: string;
  floor: FloorId;
  lineId: string; // blank for floor-level target, or lineId for specific line
  monthYear: string; // e.g. "2026-11"
  targetEfficiencyPct: number;
  targetAchievePct?: number;
  targetDhuPct: number;
  targetOqlPct: number;
  bsQaOqlPct: number;
  friPassRatePct: number;
  actualEfficiencyPct?: number;
  actualAchievePct?: number;
  actualOqlPct?: number;
  actualDhuPct?: number;
}

export interface WeeklyQualityRecord {
  weekKey: string; // e.g. "2026-W43"
  weekStartIso: string; // Monday ISO date
  bsOqlPct: number | null;
  nflAqcPct: number | null;
  bsPassRatePct?: number | null;
  nflAqcPassRatePct?: number | null;
  lastUpdatedBy: string;
  lastUpdatedMillis: number;
  isDemo?: boolean;
}

export interface ProductionEntryRecord {
  id: string;
  submissionId: string;
  lineId: string;
  floor: PhysicalFloor;
  date: string;
  hourSlot: string;
  styleNumber: string;
  outputQty: number;
  /** The job sewn in this hour, when the line has more than one today */
  jobNo?: string;
  styleNo?: string;
  isConfirmedZero: boolean;
  remarks?: string;
  reportedBy: string;
  timestamp: number;
  revision: number;
  isDemo?: boolean;
}

export interface QualityDefectItem {
  defectType: string;
  count: number;
}

/** An operator whose work was found defective in one hour's QC check. */
export interface DefectiveOperatorItem {
  name: string;
  /** The person's ID number of the factory. Entries saved before 29 Dec 2026 and the Android app do not have it. */
  employeeId?: string;
  /** The operation the person sews, e.g. "Neck join" */
  process: string;
  defects: number;
  /** The defect this person made. Entries saved before 24 Dec 2026 and the Android app do not have it. */
  defectType?: string;
}

export interface QualityEntryRecord {
  id: string;
  submissionId: string;
  lineId: string;
  floor: PhysicalFloor;
  date: string;
  hourSlot: string;
  styleNumber: string;
  checkedGarments: number;
  defectiveGarments: number;
  defects: QualityDefectItem[];
  totalDefects: number;
  defectiveOperators?: DefectiveOperatorItem[];
  defectSent?: number;
  defectReceived?: number;
  spotSent?: number;
  spotReceived?: number;
  isConfirmedZero: boolean;
  remarks?: string;
  reportedBy: string;
  timestamp: number;
  revision: number;
  isDemo?: boolean;
  auditResult?: 'PASS' | 'FAIL';
  /** Audits only: how many pieces the lot had from which the sample was taken */
  lotSize?: number;
  /** 'AUDIT' = hourly OQL audit, 'INLINE' = hourly in-line DHU check, 'DHU' (or missing) = hourly end-line DHU check. */
  entryType?: 'DHU' | 'AUDIT' | 'INLINE';
}

export type IncidentCategory =
  | 'MACHINE_BREAKDOWN'
  | 'QUALITY_PROBLEM'
  | 'LINE_BALANCING'
  | 'INPUT_MATERIAL'
  | 'LOW_PRODUCTION'
  // Cutting
  | 'FABRIC_ISSUE' | 'MARKER_PATTERN' | 'FABRIC_FAULT' | 'APPROVAL_WAIT'
  // Print
  | 'CHANGEOVER' | 'SCREEN_PREP' | 'INK_COLOR' | 'DRYER_CURING'
  // Embroidery
  | 'MACHINE_SETTING' | 'DESIGN_FILE' | 'THREAD_NEEDLE' | 'FRAME_HOOP'
  // Cutting / Print / Embroidery
  | 'WAITING_CUT_PANELS' | 'POWER_FAILURE' | 'MANPOWER_SHORTAGE'
  | 'OTHER';

export type IncidentStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';

export interface IncidentRecord {
  id: string;
  floor: PhysicalFloor;
  lineId: string;
  category: IncidentCategory;
  machineRef?: string;
  description: string;
  reportedCause?: string;
  impactLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'FULL_LINE';
  affectedManpower: number;
  startTimeMillis: number;
  acknowledgedTimeMillis?: number | null;
  acknowledgedBy?: string | null;
  endTimeMillis?: number | null;
  resolvedBy?: string | null;
  resolutionNote?: string;
  /** What the machine is and its own number. `machineRef` keeps both in one text for the old Android app. */
  machineType?: string;
  machineNo?: string;
  /** The department that answers for the lost time. Empty on old records: it then follows from the category. */
  responsible?: string;
  /** Who repaired it. Waiting is from the start until `repairStartMillis`, repair from there until the end. */
  mechanicId?: string;
  mechanicName?: string;
  repairStartMillis?: number | null;
  status: IncidentStatus;
  isMutedOnCurrentDevice?: boolean;
  reportedBy: string;
  isDemo?: boolean;
}

export interface LinePerformanceSummary {
  lineId: string;
  floor: PhysicalFloor;
  styleNumber: string;
  smv: number;
  hourlyTarget: number;
  /** Target of each hour of today, first hour first. Differs from hourlyTarget when the line changes job. */
  hourTargets?: number[];
  target: number;
  dailyTarget?: number;
  hoursReported?: number;
  targetDue: number;
  output: number | null;
  /** Minutes of work in the pieces made, and minutes the people were there for */
  earnedMinutes: number;
  availableMinutes: number;
  /** Target of the whole day and its hours. Null when no target is set for that day. */
  dayPlan: { target: number; hours: number } | null;
  isConfirmedZero: boolean;
  gap: number;
  achievementPct: number | null;
  efficiencyPct: number | null;
  targetEfficiencyPct: number;
  todayOqlPct: number | null;
  /** This month's typed figures. Null when nobody has typed them. */
  monthlyOqlPct: number | null;
  monthlyEfficiencyPct: number | null;
  monthlyDhuPct: number | null;
  auditPassCount?: number;
  auditFailCount?: number;
  dhu: number | null;
  /** Pieces of the hourly checks. Audits are counted apart and give the OQL. */
  auditChecked: number;
  auditDefective: number;
  checkedGarments: number;
  defectiveGarments: number;
  totalDefects: number;
  sewSent: number;
  sewRecv: number;
  sewBal: number;
  spotSent: number;
  spotRecv: number;
  spotBal: number;
  operators: number;
  machines: number;
  helpers: number;
  finishing: number;
  reportingStatus: 'Complete' | 'Not reported' | 'In Progress';
  openIncidentsCount: number;
  lastUpdate: string;
}

export interface FloorKpis {
  todayEfficiencyPct: number;
  targetEfficiencyPct: number;
  /** This month's typed figures. Null when nobody has typed them. */
  monthlyEfficiencyPct: number | null;
  monthlyDhuPct: number | null;
  monthlyOqlPct: number | null;
  todayOutputPcs: number;
  todayTargetPcs: number;
  todayTargetDuePcs: number;
  achievementPct: number;
  operatorsCount: number;
  machinesCount: number;
  helpersCount: number;
  todayDhuPct: number;
  dhuLimitPct: number;
  /** From audits only. Null when there was no audit. */
  todayOqlPct: number | null;
  oqlCommitmentPct: number;
  bsQaOqlPct: number | null;
  auditChecked: number;
  auditDefective: number;
  checkedGarments: number;
  defectiveGarments: number;
  totalDefects: number;
  defectsPending: number;
  sewSent: number;
  sewRecv: number;
  sewPending: number;
  spotSent: number;
  spotRecv: number;
  spotPending: number;
  reportingCoveragePct: number;
  reportedLinesCount: number;
  targetedLinesCount: number;
  totalFloorLinesCount: number;
  openIncidentsCount: number;
  downtimeMinutes: number;
}

/** Floor totals typed once a day under the line-wise target set-up (same record as the Android app). */
export interface FloorManpowerRecord {
  floor: PhysicalFloor;
  date: string;
  totalMachines: number;
  machinesRunning: number;
  operatorsPresent: number;
  helpersPresent: number;
  /** Operators doing handwork (usually because helpers are short). They are part of operatorsPresent. */
  operatorsOnHandwork: number;
  updatedBy: string;
  updatedMillis: number;
}

/** A comment, or a reply (parentId set), under an NPT incident or a high-OQL alert. */
export interface AlertComment {
  id: string;
  /** The incident id, or "oql|<line>|<date>" for a high-OQL alert. */
  targetId: string;
  parentId: string | null;
  authorId: string;
  authorName: string;
  authorRole: string;
  authorDesignation?: string;
  text: string;
  createdMillis: number;
}
