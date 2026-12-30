import type {
  AlertComment, DefectiveOperatorItem, FloorManpowerRecord, IncidentCategory, IncidentRecord, LineJob, LineMasterItem, LineTargetConfig,
  MonthlyTargetConfig, PhysicalFloor, ProductionEntryRecord, QualityEntryRecord, UserAccount, WeeklyQualityRecord
} from '../types';
import { jobInHour, PlannedJob, planJob, setupFromJobs } from '../services/lineJobs';
import { alertKeyOf, isFailedAudit, TAKEN_TEXT } from '../services/lineAlerts';
import { OperatorList, listOf } from '../services/operatorList';
import { monthlyKey } from '../services/firebaseLiveSync';
import { designationFields } from './designations';
import { generateRecentIsoWeeks, hourOptionsForLine, isDepartmentFloor, isFinishingUnit, lineDisplayName, lineShiftType, normalHours, nptName, parseSlotHours24, SEWING_FLOORS } from './masterData';

/**
 * Made-up figures for demo mode: every kind of record the app knows, from the first day of last month up to today.
 * The same day always gives the same figures. No buyer, person or job in here is real.
 */

const DAY = 86400000;
const MINUTE = 60000;

/** Random numbers from 0 to 1 that are the same every time for the same name */
function dice(name: string): () => number {
  let a = 2166136261;
  for (let i = 0; i < name.length; i++) a = Math.imul(a ^ name.charCodeAt(i), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r: () => number, low: number, high: number) => low + r() * (high - low);
const pick = <T,>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)];
const isoOf = (dayNo: number) => new Date(dayNo * DAY).toISOString().slice(0, 10);
const dayNoOf = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);

const BUYERS = ['Nordic Kids', 'Baltic Wear', 'Alpine Basics', 'Harbour Street', 'Maple & Co'];
const ITEMS: Array<{ item: string; smv: number; operators: number; helpers: number }> = [
  { item: 'T-shirt', smv: 6.5, operators: 22, helpers: 5 },
  { item: 'Polo shirt', smv: 12.4, operators: 30, helpers: 6 },
  { item: 'Hoodie', smv: 17.8, operators: 38, helpers: 8 },
  { item: 'Leggings', smv: 5.6, operators: 18, helpers: 4 },
  { item: 'Bodysuit', smv: 8.2, operators: 24, helpers: 5 },
  { item: 'Pant', smv: 13.6, operators: 32, helpers: 6 },
  { item: 'Sweatshirt', smv: 11.2, operators: 28, helpers: 6 }
];
const DEFECTS = ['Broken Stitch', 'Skip Stitch', 'Open Seam', 'Uncut Thread', 'Part Up Down / Uneven', 'Pleat', 'Puckering / Roping', 'Dirty Spot', 'Oil Spot', 'Rawedge'];
const OPERATORS = ['Shirin Akter', 'Rubina Begum', 'Jahanara Khatun', 'Moushumi Akter', 'Selina Parvin', 'Kohinur Begum', 'Sohel Rana', 'Nazma Akter', 'Taslima Khatun', 'Rokeya Begum', 'Alamin Hossain', 'Parul Akter'];
const PROCESSES = ['Neck join', 'Side seam', 'Sleeve join', 'Bottom hem', 'Shoulder join', 'Cuff attach', 'Label attach', 'Zipper attach'];

const demoOperatorId = (no: number) => String(810001 + no);
/** The made-up operators with their IDs */
export const demoOperators = (): OperatorList => listOf(OPERATORS.map((name, i) => ({ id: demoOperatorId(i), name, process: PROCESSES[i % PROCESSES.length] })));

const PEOPLE: Array<[name: string, designation: string, floor: string]> = [
  ['Mahbub Alam', 'GM (Production)', 'SEW_1'], ['Farzana Haque', 'GM (Quality)', 'SEW_1'], ['Tanvir Ahmed', 'IEM', 'SEW_1'],
  ['Imran Kabir', 'IE', 'SEW_1'], ['Nusrat Jahan', 'IE', 'SEW_2'], ['Shakil Mia', 'IE', 'SEW_3'],
  ['Rakib Hasan', 'PM (Production Manager)', 'SEW_2'], ['Kamal Uddin', 'Production In-charge', 'SEW_1'], ['Jasim Uddin', 'Production Officer', 'SEW_3'],
  ['Sumi Akter', 'Reporter', 'SEW_1'], ['Rina Khatun', 'Reporter', 'SEW_2'], ['Babul Mia', 'Reporter', 'SEW_3'],
  ['Lipi Begum', 'Line Quality', 'SEW_1'], ['Mita Rani', 'Line Quality', 'SEW_2'], ['Ruma Akter', 'Finishing Quality', 'SEW_3'],
  ['Arif Hossain', 'Audit QI', 'SEW_1'], ['Salma Sultana', 'Audit QI', 'SEW_2'], ['Delwar Hossain', 'Mechanic', 'SEW_2'],
  ['Monir Hossain', 'Cutting Supervisor', 'Cutting'], ['Habib Rahman', 'Print Supervisor', 'Print'], ['Shapla Khatun', 'Embroidery Supervisor', 'Embroidery'],
  ['Shafiqul Islam', 'Mechanic', 'SEW_1'], ['Rubel Mia', 'Mechanic', 'SEW_2'], ['Nazrul Haque', 'Mechanic', 'SEW_3']
];
const CHECKERS = { END: 'Ruma Akter', INLINE: 'Lipi Begum', AUDIT: 'Arif Hossain' } as const;
const REPORTERS: Record<PhysicalFloor, string> = { 'Sew 1': 'Sumi Akter', 'Sew 2': 'Rina Khatun', 'Sew 3': 'Babul Mia', Cutting: 'Monir Hossain', Print: 'Habib Rahman', Embroidery: 'Shapla Khatun' };

/** Breakdowns: machine, its usual problem, what was done, minutes of a usual repair */
const BREAKS: Array<[machine: string, problem: string, solution: string, minutes: number]> = [
  ['4T O/L — 4-Thread Overlock', 'Skip stitch', 'Needle changed, looper timing set', 9],
  ['4T O/L — 4-Thread Overlock', 'Looper / hook / bobbin case damaged', 'Looper changed', 16],
  ['Flatlock — Cylinder Bed (Top & Bottom Cover)', 'Skip stitch', 'Looper timing set', 13],
  ['Flatlock — Cylinder Bed (Top & Bottom Cover)', 'Thread breakage', 'Tension and thread path corrected', 8],
  ['SNLS — Single Needle Lockstitch', 'Needle breakage', 'Needle changed, hook timing set', 6],
  ['SNLS — Single Needle Lockstitch', 'Belt / pulley problem', 'Belt changed', 10],
  ['Kansai — Multi-Needle Chainstitch', 'Skip stitch', 'Needles changed', 15],
  ['Button Attach Machine', 'Sensor / control panel error', 'Sensor cleaned', 12]
];
/** The mechanics of each sewing floor, with how fast they are on overlock and flatlock */
const MECHANICS: Record<string, Array<[name: string, overlock: number, flatlock: number]>> = {
  'Sew 1': [['Shafiqul Islam', 0.8, 1]], 'Sew 2': [['Delwar Hossain', 0.9, 1.7], ['Rubel Mia', 1.5, 0.7]], 'Sew 3': [['Nazrul Haque', 1, 0.9]]
};
const STOP_REASONS: Partial<Record<IncidentCategory, string>> = {
  INPUT_MATERIAL: 'Cut panels late', LINE_BALANCING: 'Operator absent', QUALITY_PROBLEM: 'Skip stitch', FABRIC_ISSUE: 'Fabric received late', MARKER_PATTERN: 'Marker not ready', CHANGEOVER: 'Thread or colour change',
  DRYER_CURING: 'Temperature low', THREAD_NEEDLE: 'Thread breakage', DESIGN_FILE: 'File not ready'
};
/** The parts of a stoppage that came with the machine and mechanic fields. Dice of their own keep every other figure as it was. */
function repairOf(category: IncidentCategory, floor: string, seed: string): Partial<IncidentRecord> & { minutes?: number; waited?: number } {
  if (category !== 'MACHINE_BREAKDOWN' || !MECHANICS[floor]) return { reportedCause: STOP_REASONS[category] || '' };
  const r = dice(`repair ${seed}`);
  const [machineType, reportedCause, resolutionNote, usual] = pick(r, BREAKS);
  const [mechanicName, overlock, flatlock] = pick(r, MECHANICS[floor]);
  const speed = /O\/L/.test(machineType) ? overlock : /Flatlock/.test(machineType) ? flatlock : 1;
  const machineNo = `${machineType.replace(/[^A-Z0-9]/g, '').slice(0, 3)}-${String(1 + Math.floor(r() * r() * 40)).padStart(3, '0')}`;
  const waited = Math.round(between(r, 1, 8));
  return { machineType, machineNo, machineRef: `${machineType} (${machineNo})`, reportedCause, description: 'Machine breakdown', resolutionNote, mechanicName, mechanicId: mechanicIdOf(mechanicName), waited, minutes: waited + Math.max(2, Math.round(usual * speed * between(r, 0.8, 1.25))) };
}
const mechanicIdOf = (name: string) => String(900101 + PEOPLE.findIndex(p => p[0] === name));

const STOPS: Record<'SEWING' | 'Cutting' | 'Print' | 'Embroidery', Array<[category: IncidentCategory, description: string, machine: string, solution: string]>> = {
  SEWING: [
    ['MACHINE_BREAKDOWN', 'Overlock machine stopped, looper broken', '4T O/L — 4-Thread Overlock', 'Looper changed'],
    ['INPUT_MATERIAL', 'Waiting for cut panels', '', 'Panels came from Cutting'],
    ['LINE_BALANCING', 'Two operators absent, work moved around', '', 'Two helpers given to the line'],
    ['QUALITY_PROBLEM', 'Skip stitch at the neck, pieces held', 'Flatlock — Cylinder Bed (Top & Bottom Cover)', 'Needle and tension corrected'],
    ['MACHINE_BREAKDOWN', 'Motor belt loose', 'SNLS — Single Needle Lockstitch', 'Belt changed']
  ],
  Cutting: [['FABRIC_ISSUE', 'Fabric roll came late', '', 'Roll received'], ['MARKER_PATTERN', 'Marker not ready', '', 'Marker printed']],
  Print: [['CHANGEOVER', 'Colour change', '', 'New screens fitted'], ['DRYER_CURING', 'Dryer temperature low', 'Dryer', 'Heater reset']],
  Embroidery: [['THREAD_NEEDLE', 'Thread breaks again and again', '', 'Needles changed'], ['DESIGN_FILE', 'Design file not ready', '', 'File loaded']]
};

const DEPARTMENT_WORK: Record<string, { item: string; smv: number; operators: number; helpers: number }> = {
  Cutting: { item: 'Body panels', smv: 1.4, operators: 10, helpers: 4 },
  Print: { item: 'Chest print', smv: 1.1, operators: 6, helpers: 3 },
  Embroidery: { item: 'Logo embroidery', smv: 2.6, operators: 5, helpers: 2 }
};

/** The jobs of one line, one after another. A line stays on a job for `days` days. */
function jobAt(line: LineMasterItem, index: number, days: number): LineJob {
  const r = dice(`job ${line.id} ${index}`);
  const work = isDepartmentFloor(line.floor) ? DEPARTMENT_WORK[line.floor] : pick(r, ITEMS);
  const job = {
    jobNo: String(48000 + Math.floor(r() * 1900)), buyer: pick(r, BUYERS), styleNo: `ST-${2100 + Math.floor(r() * 800)}`, item: work.item, smv: work.smv,
    hours: 8, targetPct: pick(r, [60, 65, 70]), operators: work.operators, helpers: work.helpers, finishing: isDepartmentFloor(line.floor) ? 0 : 4,
    reqOperators: work.operators, reqHelpers: work.helpers, orderQty: 0, inputQty: 0, earlierOutputQty: 0
  };
  return { ...job, orderQty: Math.ceil((planJob(job).hourly * 8 * days * 0.95) / 500) * 500 };
}

export function demoUsers(): UserAccount[] {
  return [
    ...PEOPLE.map(([name, designation, floorKey], i): UserAccount => {
      const f = designationFields(designation, floorKey);
      const id = String(900101 + i);
      const central = f.authorizedFloorScope === 'ALL';
      return {
        id, username: id, name, role: f.role, designation: f.designation, department: f.department, accountStatus: 'APPROVED', isActive: true,
        floor: central ? 'Factory' : (f.assignedFloor as PhysicalFloor), permissions: null, allowedLines: null, alertLines: null
      };
    }),
    { id: '900190', username: '900190', name: 'Sabbir Rahman', role: 'PRODUCTION_REPORTER', designation: 'Reporter', department: 'IE & Planning', floor: 'Sew 1', accountStatus: 'PENDING_APPROVAL', isActive: false }
  ];
}

export function demoRecords(lines: LineMasterItem[], todayIso: string, now = Date.now()) {
  const setups: LineTargetConfig[] = [];
  const productions: ProductionEntryRecord[] = [];
  const qualities: QualityEntryRecord[] = [];
  const incidents: IncidentRecord[] = [];
  const floorTotals: FloorManpowerRecord[] = [];
  const today = dayNoOf(todayIso);
  const lastMonth = isoOf(dayNoOf(`${todayIso.slice(0, 7)}-01`) - 1).slice(0, 7);
  const first = dayNoOf(`${lastMonth}-01`);
  const active = lines.filter(l => l.isActive !== false);
  const makers = active.filter(l => !isFinishingUnit(l.id));
  /** Sewn pieces of a floor's day, hour by hour. Iron and packing follow them. */
  const sewn = new Map<string, number[]>();

  /** When an hour was typed in: a few minutes after it ended. An hour of today that is still to come counts as just typed. */
  const typedAt = (day: number, slot: string, back: number, r: () => number) => {
    const end = parseSlotHours24(slot)![1];
    return Math.round(Math.min(day * DAY + (end - 6) * 60 * MINUTE + between(r, 3, 12) * MINUTE, now - (back * 25 + between(r, 1, 9)) * MINUTE));
  };
  /** Hours entered so far. Today's last hour is left open, so that an entry can be shown; two lines are an hour late. */
  const entered = (at: number, planned: number, day: number) => (day < today ? planned : planned - (at % 29 === 11 ? 2 : 1));

  const checkOf = (line: LineMasterItem, day: number, slot: string, at: number, style: string, kind: 'END' | 'INLINE' | 'AUDIT', checked: number, defects: number, r: () => number): QualityEntryRecord => {
    const defective = kind === 'AUDIT' ? defects : Math.round(defects * 0.85);
    const found = new Map<string, number>();
    for (let i = 0; i < defects; i++) {
      // Low numbers come up more often, so every line has its usual defects.
      const type = DEFECTS[Math.floor(r() * r() * DEFECTS.length)];
      found.set(type, (found.get(type) || 0) + 1);
    }
    const crew = Math.floor(dice(`crew ${line.id}`)() * OPERATORS.length);
    const people: DefectiveOperatorItem[] = Array.from(found).slice(0, 3).map(([defectType, count]) => {
      const who = Math.floor(r() * r() * 6);
      const no = (crew + who) % OPERATORS.length;
      return { employeeId: demoOperatorId(no), name: OPERATORS[no], process: PROCESSES[(crew + who) % PROCESSES.length], defects: count, defectType };
    });
    const sent = kind === 'END' ? Math.round(defective * 0.8) : 0;
    const spots = kind === 'END' ? defective - sent : 0;
    const id = `demo-${kind}-${line.id}-${isoOf(day)}-${slot.slice(0, 2)}`;
    return {
      id, submissionId: id, lineId: line.id, floor: line.floor, date: isoOf(day), hourSlot: slot, styleNumber: style, entryType: kind === 'END' ? 'DHU' : kind,
      checkedGarments: checked, defectiveGarments: defective, totalDefects: defects, defects: Array.from(found, ([defectType, count]) => ({ defectType, count })),
      defectiveOperators: people, defectSent: sent, defectReceived: Math.max(0, sent - (r() < 0.3 ? 1 : 0)), spotSent: spots, spotReceived: Math.max(0, spots - (r() < 0.2 ? 1 : 0)),
      isConfirmedZero: defects === 0, remarks: '', reportedBy: CHECKERS[kind], timestamp: at, revision: 1
    };
  };

  makers.forEach((line, at) => {
    const own = dice(`line ${line.id}`);
    const sewing = !isDepartmentFloor(line.floor);
    /** How well the line works against its target, and how many defects it makes in 100 pieces */
    const skill = between(own, 0.84, 1.1);
    const dhu = between(own, 1.4, 5.2);
    const jobDays = 12 + Math.floor(own() * 9);
    const shift = Math.floor(own() * jobDays);
    let onJob = 0;
    let jobNow = -1;

    for (let day = first; day <= today; day++) {
      const date = isoOf(day);
      const r = dice(`${line.id} ${date}`);
      const normal = normalHours(line.id, date);
      const hours = day < today && lineShiftType(line.id) === 'GENERAL' && r() < 0.2 ? 10 : normal;
      const index = Math.floor((day + shift) / jobDays);
      const started = day + shift === index * jobDays;
      const job = jobAt(line, index, jobDays);
      if (index !== jobNow) { jobNow = index; onJob = 0; }

      // On the day of a change the line first finishes the old job.
      const old = sewing && started ? { ...jobAt(line, index - 1, jobDays), hours: 3 } : null;
      const input = Math.min(job.orderQty, Math.ceil((onJob + planJob(job).hourly * 18) / 100) * 100);
      const jobs: LineJob[] = [...(old ? [{ ...old, inputQty: old.orderQty, earlierOutputQty: 0 }] : []), { ...job, hours: hours - (old ? 3 : 0), inputQty: input }];
      const next = jobAt(line, index + 1, jobDays);
      setups.push({ ...setupFromJobs({ lineId: line.id, floor: line.floor, date }, jobs), nextJob: { jobNo: next.jobNo, styleNo: next.styleNo, item: next.item, orderQty: next.orderQty } });

      const planned: PlannedJob[] = jobs.map(planJob);
      const done = entered(at, hours, day);
      const form = skill * between(r, 0.94, 1.05);
      const badHour = day === today && sewing && at % 19 === 6 ? done : 0;
      const badAudit = (day === today ? at % 17 === 3 : r() < 0.06) ? 3 : 0;

      hourOptionsForLine(line.id).slice(0, done).forEach(h => {
        const now1 = jobInHour(planned, h.no);
        const start = h.no === 1 ? 0.84 : h.no === 2 ? 0.94 : old && h.no === 4 ? 0.7 : 1;
        const pieces = Math.round(now1.hourly * form * start * between(r, 0.93, 1.07));
        const time = typedAt(day, h.key, done - h.no, r);
        const id = `demo-prod-${line.id}-${date}-${h.no}`;
        productions.push({
          id, submissionId: id, lineId: line.id, floor: line.floor, date, hourSlot: h.key, styleNumber: now1.item, outputQty: pieces, jobNo: now1.jobNo, styleNo: now1.styleNo,
          isConfirmedZero: false, remarks: h.no === 1 && r() < 0.3 ? 'Slow start, new operators' : '', reportedBy: REPORTERS[line.floor], timestamp: time, revision: 1
        });
        if (now1.jobNo === job.jobNo) onJob += pieces;
        if (sewing) {
          const key = `${line.floor} ${date}`;
          const floor = sewn.get(key) || [];
          floor[h.no] = (floor[h.no] || 0) + pieces;
          sewn.set(key, floor);
        }

        // The last week has every hourly check, the days before it only some: nobody looks at their single hours.
        const recent = today - day < 7;
        const add = (kind: 'END' | 'INLINE' | 'AUDIT', checked: number, defects: number) => qualities.push(checkOf(line, day, h.key, time, now1.item, kind, checked, defects, r));
        const checked = Math.max(20, Math.round(pieces * 0.97));
        if (recent || h.no % 8 === 1) add('END', checked, Math.round((checked * (h.no === badHour ? 12.4 : dhu * between(r, 0.6, 1.4))) / 100));
        if (sewing && (recent || h.no % 8 === 2)) add('INLINE', 40, Math.round((40 * dhu * between(r, 0.5, 1.7)) / 100));
        // 32 pieces may have one defective one and still pass AQL 1.5.
        if (h.no % 2 === 1 && (recent || h.no % 8 === 3)) add('AUDIT', 32, h.no === badAudit ? 2 + Math.floor(r() * 3) : r() < 0.55 ? 1 : 0);
      });

      // ---- stoppages that are over ----
      const stops = day === today || day === today - 1 ? 1 + Math.floor(r() * 2) : r() < 0.35 ? 1 : 0;
      const dayStart = day * DAY - 6 * 60 * MINUTE;
      const open = Math.min(now, dayStart + DAY) - dayStart;
      for (let i = 0; i < stops; i++) {
        const [category, description, machineRef, resolutionNote] = pick(r, STOPS[sewing ? 'SEWING' : (line.floor as 'Cutting')]);
        const { minutes: repairMinutes, waited, ...repair } = repairOf(category, line.floor, `${line.id} ${date} ${i}`);
        const usualMinutes = Math.round(between(r, 5, 24));
        const minutes = repairMinutes ?? usualMinutes;
        // Inside the working hours on a past day, and before now on this one
        const from = day === today ? dayStart + open * between(r, 0.35 + i * 0.3, 0.6 + i * 0.3) - minutes * MINUTE : dayStart + between(r, 8 + i * 4, 11 + i * 4) * 60 * MINUTE;
        const startTimeMillis = Math.round(Math.max(dayStart, from));
        incidents.push({
          id: `demo-npt-${line.id}-${date}-${i}`, floor: line.floor, lineId: line.id, category, machineRef, description, reportedCause: '', impactLevel: minutes > 15 ? 'HIGH' : 'MEDIUM',
          affectedManpower: Math.round(between(r, 2, 10)), startTimeMillis, endTimeMillis: Math.min(now, startTimeMillis + minutes * MINUTE), status: 'RESOLVED', resolvedBy: 'Delwar Hossain', resolutionNote,
          reportedBy: line.floor === 'Sew 1' ? 'Imran Kabir' : line.floor === 'Sew 2' ? 'Nusrat Jahan' : line.floor === 'Sew 3' ? 'Shakil Mia' : REPORTERS[line.floor],
          ...repair, ...(repair.mechanicName ? { resolvedBy: repair.mechanicName, repairStartMillis: startTimeMillis + waited! * MINUTE } : {})
        });
      }
    }
  });

  // ---- iron and packing of each sewing floor, a little behind sewing ----
  active.filter(l => isFinishingUnit(l.id)).forEach((unit, at) => {
    const iron = unit.id.startsWith('IRON');
    for (let day = first; day <= today; day++) {
      const date = isoOf(day);
      const r = dice(`${unit.id} ${date}`);
      const made = sewn.get(`${unit.floor} ${date}`) || [];
      const planned = setups.filter(t => t.date === date && t.floor === unit.floor && !isFinishingUnit(t.lineId)).reduce((a, t) => a + t.hourlyTargetPcs, 0);
      if (planned === 0) continue;
      const smv = iron ? 0.9 : 1.2;
      const operators = Math.max(4, Math.round((planned * 0.95 * smv) / (60 * 0.7)));
      setups.push(setupFromJobs({ lineId: unit.id, floor: unit.floor, date }, [{
        jobNo: '', buyer: '', styleNo: '', item: iron ? 'Iron' : 'Packing', smv, hours: normalHours(unit.id, date), targetPct: 70,
        operators, helpers: 0, finishing: 0, reqOperators: 0, reqHelpers: 0, orderQty: 0, inputQty: 0, earlierOutputQty: 0
      }]));
      const done = entered(at, normalHours(unit.id, date), day);
      hourOptionsForLine(unit.id).slice(0, done).forEach(h => {
        const id = `demo-prod-${unit.id}-${date}-${h.no}`;
        productions.push({
          id, submissionId: id, lineId: unit.id, floor: unit.floor, date, hourSlot: h.key, styleNumber: '', outputQty: Math.round((made[h.no] || planned * 0.8) * (iron ? 0.96 : 0.92) * between(r, 0.95, 1.03)),
          isConfirmedZero: false, remarks: '', reportedBy: REPORTERS[unit.floor], timestamp: typedAt(day, h.key, done - h.no, r), revision: 1
        });
      });
    }
  });

  // ---- people and machines of each floor ----
  const people = new Map<string, { floor: PhysicalFloor; date: string; operators: number; helpers: number }>();
  setups.forEach(t => {
    const key = `${t.floor} ${t.date}`;
    const sum = people.get(key) || { floor: t.floor, date: t.date, operators: 0, helpers: 0 };
    people.set(key, { ...sum, operators: sum.operators + t.operatorsCount, helpers: sum.helpers + t.helpersCount });
  });
  people.forEach(p => {
    const r = dice(`people ${p.floor} ${p.date}`);
    const operatorsPresent = Math.round(p.operators * between(r, 0.93, 0.98));
    floorTotals.push({
      floor: p.floor, date: p.date, totalMachines: Math.round(p.operators * 1.06), machinesRunning: operatorsPresent, operatorsPresent, helpersPresent: Math.round(p.helpers * between(r, 0.92, 1)),
      operatorsOnHandwork: Math.round(p.operators * 0.02), updatedBy: 'Tanvir Ahmed', updatedMillis: Math.min(now, dayNoOf(p.date) * DAY + 3 * 60 * MINUTE)
    });
  });

  // ---- what is wrong right now, with what people wrote about it ----
  const comments: AlertComment[] = [];
  const say = (targetId: string, name: string, text: string, ago: number, parentId: string | null = null) => {
    const who = demoUsers().find(u => u.name === name)!;
    const id = `demo-comment-${comments.length + 1}`;
    comments.push({ id, targetId, parentId, authorId: who.id, authorName: who.name, authorRole: who.designation!, authorDesignation: who.designation!, text, createdMillis: now - ago * MINUTE });
    return id;
  };
  const stopNow = (floor: PhysicalFloor, nth: number, ago: number, takenBy: string | null, kind: number, reason: string) => {
    const line = makers.filter(l => l.floor === floor)[nth];
    if (!line) return;
    const [category, , machineRef] = STOPS[isDepartmentFloor(floor) ? (floor as 'Print') : 'SEWING'][kind];
    const machine = category === 'MACHINE_BREAKDOWN' ? { machineType: machineRef, machineNo: 'OL-014', machineRef: `${machineRef} (OL-014)` } : { machineRef };
    const arrived = takenBy && category === 'MACHINE_BREAKDOWN' ? { mechanicName: takenBy, mechanicId: mechanicIdOf(takenBy), repairStartMillis: now - (ago - 9) * MINUTE } : {};
    const id = `demo-npt-open-${line.id}`;
    incidents.push({
      id, floor, lineId: line.id, category, description: nptName(category), reportedCause: reason, ...machine, ...arrived, impactLevel: 'HIGH', affectedManpower: 6, startTimeMillis: now - ago * MINUTE,
      status: takenBy ? 'ACKNOWLEDGED' : 'OPEN', acknowledgedBy: takenBy, acknowledgedTimeMillis: takenBy ? now - (ago - 3) * MINUTE : null, reportedBy: 'Nusrat Jahan'
    });
    return id;
  };
  // A comment younger than an hour opens as a card on top of the page, so these are older.
  const broken = stopNow('Sew 2', 2, 78, 'Delwar Hossain', 0, 'Looper / hook / bobbin case damaged');
  if (broken) {
    const asked = say(broken, 'Rakib Hasan', 'When can the line run again?', 70);
    say(broken, 'Delwar Hossain', 'The spare part is on its way from the store.', 66, asked);
  }
  stopNow('Sew 1', 5, 6, null, 1, 'Cut panels late');
  stopNow('Sew 1', 9, 11, null, 0, 'Skip stitch');
  stopNow('Sew 3', 3, 4, null, 0, 'Thread breakage');
  stopNow('Sew 2', 8, 17, 'Rakib Hasan', 3, 'Skip stitch');
  stopNow('Print', 1, 21, 'Habib Rahman', 0, 'Thread or colour change');
  const failed = qualities.find(q => q.date === todayIso && isFailedAudit(q));
  if (failed) {
    const ago = Math.round((now - failed.timestamp) / MINUTE);
    say(alertKeyOf(failed), 'Farzana Haque', `Check the last two hours of ${lineDisplayName(failed.lineId)} again, 100%.`, ago - 8);
    say(alertKeyOf(failed), 'Salma Sultana', TAKEN_TEXT, ago - 11);
  }

  // ---- weekly and monthly figures ----
  const weekly = generateRecentIsoWeeks(24).map((w, i): WeeklyQualityRecord => {
    const r = dice(`week ${w.weekKey}`);
    const two = (low: number, high: number) => Number(between(r, low, high).toFixed(2));
    return {
      ...w, bsOqlPct: two(5.2 - i * 0.05, 5.9 - i * 0.05), nflAqcPct: two(7.2 - i * 0.07, 7.9 - i * 0.07), bsPassRatePct: two(97, 100), nflAqcPassRatePct: two(95, 98),
      lastUpdatedBy: 'Arif Hossain', lastUpdatedMillis: now - (24 - i) * 7 * DAY
    };
  });

  const monthly: MonthlyTargetConfig[] = [lastMonth, todayIso.slice(0, 7)].flatMap(monthYear => {
    const of = (floor: MonthlyTargetConfig['floor'], lineId: string): MonthlyTargetConfig => {
      const r = dice(`month ${floor} ${lineId} ${monthYear}`);
      const one = (low: number, high: number) => Number(between(r, low, high).toFixed(1));
      const month = {
        id: '', floor, lineId, monthYear, targetEfficiencyPct: 65, targetAchievePct: 95, targetDhuPct: 4, targetOqlPct: 4.5, bsQaOqlPct: one(3.8, 4.6), friPassRatePct: one(96, 99.5),
        actualEfficiencyPct: one(55, 67), actualAchievePct: one(86, 99), actualDhuPct: one(2.2, 4.4), actualOqlPct: one(1.6, 3.4)
      };
      return { ...month, id: monthlyKey(month) };
    };
    return [
      ...(['Factory', 'All Sewing', ...SEWING_FLOORS, 'Cutting', 'Print', 'Embroidery'] as const).map(floor => of(floor, '')),
      ...makers.map(l => of(l.floor, l.id))
    ];
  });

  productions.sort((a, b) => b.timestamp - a.timestamp);
  qualities.sort((a, b) => b.timestamp - a.timestamp);
  incidents.sort((a, b) => b.startTimeMillis - a.startTimeMillis);
  return { setups, productions, qualities, incidents, floorTotals, comments, weekly, monthly };
}
