import { IncidentRecord, LineTargetConfig, ProductionEntryRecord, QualityEntryRecord } from '../types';
import { aqlAcceptNumber, auditResultOf, hourNoOfSlot, hourOptionsForLine, qualityKindOf, QualityKind } from '../data/masterData';

/** The day's plan when no target is set. */
const NORMAL_HOURS = 8;

export interface LineHourRow {
  no: number;
  label: string;
  /** Production was entered for this hour (a typed 0 counts) */
  reported: boolean;
  target: number | null;
  output: number | null;
  efficiencyPct: number | null;
  performancePct: number | null;
  /** An end-line check was entered for this hour */
  checkedIn: boolean;
  dhuPct: Record<LineStation, number | null>;
  oqlPct: number | null;
  audit: HourAudit | null;
  defectSent: number | null;
  defectReceived: number | null;
  /** Pieces still out for repair at the end of this hour, counted from the first hour */
  defectBalance: number | null;
  spotSent: number | null;
  spotReceived: number | null;
  spotBalance: number | null;
  /** Sent for repair from the first hour up to the end of this one */
  defectSentSoFar: number;
  spotSentSoFar: number;
}

/** One hourly audit, judged by AQL 1.5 */
export interface HourAudit {
  result: 'PASS' | 'FAIL';
  sample: number;
  defective: number;
  /** Most defective pieces this sample may have and still pass */
  accept: number;
}

/** One place where the line's pieces are checked */
export type LineStation = 'INLINE' | 'END' | 'AUDIT';

export interface StationStats {
  todayDhuPct: number | null;
  weeklyDhuPct: number | null;
  topDefects: Array<{ name: string; count: number; dhuPct: number }>;
  topOperators: Array<{ name: string; process: string; defects: number; dhuPct: number }>;
}

export interface LineTvStats {
  lineId: string;
  floor: string;
  hasTargetToday: boolean;
  jobNo: string;
  styleNo: string;
  item: string;
  orderQty: number | null;
  inputQty: number | null;
  /** Pieces of the running job made by this line up to now. Null until a Job No is set. */
  outputQty: number | null;
  todayOutput: number | null;
  /** Target of the hours reported so far */
  todayTargetDue: number | null;
  dayTarget: number | null;
  /** Pieces per hour needed in the hours left to reach the day target. Null when the day is over. */
  neededPerHour: number | null;
  /** Day total if the line keeps today's average hour */
  expectedDayOutput: number | null;
  smv: number | null;
  manpower: number | null;
  checkedPcs: number | null;
  defectivePcs: number | null;
  qcPassPct: number | null;
  auditPass: number;
  auditFail: number;
  /** Hours planned for today in Target Setting */
  plannedHours: number;
  hoursReported: number;
  /** Minutes stopped today, all stoppages added up */
  stoppedMinutes: number;
  /** Lost operator minutes (minutes x people affected) as a share of the operator minutes worked so far */
  nptPct: number | null;
  /** Today's causes of lost time, worst first. sharePct is the cause's part of all lost operator minutes. */
  topNpt: Array<{ category: string; minutes: number; sharePct: number; ofWorkPct: number | null }>;
  openStoppages: Array<{ id: string; category: string; description: string; minutes: number }>;
  targetEfficiencyPct: number | null;
  todayEfficiencyPct: number | null;
  todayPerformancePct: number | null;
  upToDateEfficiencyPct: number | null;
  /** What "up to date" covers: the running job, or this month when no Job No is set */
  upToDateScope: 'JOB' | 'MONTH';
  stations: Record<LineStation, StationStats>;
  todayOqlPct: number | null;
  weeklyOqlPct: number | null;
  defectSent: number;
  defectReceived: number;
  defectBalance: number;
  spotSent: number;
  spotReceived: number;
  spotBalance: number;
  hours: LineHourRow[];
  /** The last 7 days, oldest first. A day without entries has nulls. */
  days: Array<{ label: string; efficiencyPct: number | null; dhuInline: number | null; dhuEnd: number | null; oql: number | null }>;
}

const sum = <T>(list: T[], pick: (x: T) => number | undefined): number => list.reduce((a, x) => a + (pick(x) || 0), 0);
const pct = (part: number, whole: number): number | null => (whole > 0 ? (part / whole) * 100 : null);
const manpowerOf = (t: LineTargetConfig) => t.operatorsCount + t.helpersCount + (t.finishingStaffCount ?? 0);

/** DHU comes from hourly QC checks only, OQL from audits only. The two are never mixed. */
const dhuOf = (qc: QualityEntryRecord[]) => pct(sum(qc, q => q.totalDefects), sum(qc, q => q.checkedGarments));
const oqlOf = (audits: QualityEntryRecord[]) => pct(sum(audits, q => q.defectiveGarments), sum(audits, q => q.checkedGarments));

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}

/** Earned minutes / available minutes over many days, added up first and divided once. */
function efficiencyOver(setups: LineTargetConfig[], productions: ProductionEntryRecord[]): number | null {
  let earned = 0;
  let available = 0;
  setups.forEach(t => {
    const day = productions.filter(p => p.date === t.date);
    const manpower = manpowerOf(t);
    if (day.length === 0 || !(t.smv > 0) || !(manpower > 0)) return;
    earned += sum(day, p => p.outputQty) * t.smv;
    available += manpower * 60 * new Set(day.map(p => p.hourSlot)).size;
  });
  return pct(earned, available);
}

/** Defects per 100 pieces, worst defects and worst operators of one check point. `week` holds the last 7 days. */
function stationStats(week: QualityEntryRecord[], todayIso: string): StationStats {
  const checks = week.filter(q => q.date === todayIso);
  const checked = sum(checks, q => q.checkedGarments);
  const byDefect = new Map<string, number>();
  const byOperator = new Map<string, { name: string; process: string; defects: number }>();
  checks.forEach(q => {
    q.defects.forEach(d => {
      if (d.count > 0) byDefect.set(d.defectType, (byDefect.get(d.defectType) || 0) + d.count);
    });
    (q.defectiveOperators || []).forEach(o => {
      if (!o.name || !(o.defects > 0)) return;
      // Without an ID on the form, the same name on the same process is taken as the same person.
      const key = `${o.name}|${o.process}`.toLowerCase().replace(/\s+/g, ' ');
      const cur = byOperator.get(key) || { name: o.name, process: o.process, defects: 0 };
      byOperator.set(key, { ...cur, defects: cur.defects + o.defects });
    });
  });
  return {
    todayDhuPct: dhuOf(checks),
    weeklyDhuPct: dhuOf(week),
    topDefects: Array.from(byDefect, ([name, count]) => ({ name, count, dhuPct: pct(count, checked) ?? 0 }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
    topOperators: Array.from(byOperator.values(), o => ({ ...o, dhuPct: pct(o.defects, checked) ?? 0 })).sort((a, b) => b.defects - a.defects).slice(0, 5)
  };
}

function hourAudit(q: QualityEntryRecord | undefined): HourAudit | null {
  const result = q ? auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult) : null;
  return q && result ? { result, sample: q.checkedGarments, defective: q.defectiveGarments, accept: aqlAcceptNumber(q.checkedGarments) } : null;
}

export function computeLineTvStats(
  lineId: string,
  floor: string,
  todayIso: string,
  allSetups: LineTargetConfig[],
  allProductions: ProductionEntryRecord[],
  allQualities: QualityEntryRecord[],
  allIncidents: IncidentRecord[],
  nowMillis: number
): LineTvStats {
  const setups = allSetups
    .filter(t => t.lineId === lineId && t.date <= todayIso)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const productions = allProductions.filter(p => p.lineId === lineId && p.date <= todayIso);
  const week = allQualities.filter(q => {
    if (q.lineId !== lineId) return false;
    const age = daysBetween(q.date, todayIso);
    return age >= 0 && age <= 6;
  });

  const today = setups.find(t => t.date === todayIso && (t.hourlyTargetPcs > 0 || t.dailyTargetPcs > 0));
  // The Android form knows nothing about jobs, so a set-up without a Job No keeps the last one.
  const job = setups.find(t => t.jobNo);
  const jobNo = job?.jobNo || '';

  // ---- the running job: every day back to the last day that had a different job ----
  let jobSetups: LineTargetConfig[] = [];
  let jobProductions: ProductionEntryRecord[] = [];
  if (jobNo) {
    const previousJob = setups.find(t => t.jobNo && t.jobNo !== jobNo);
    const firstDay = setups
      .filter(t => t.jobNo === jobNo && (!previousJob || t.date > previousJob.date))
      .reduce((min, t) => (t.date < min ? t.date : min), todayIso);
    jobSetups = setups.filter(t => t.date >= firstDay);
    jobProductions = productions.filter(p => p.date >= firstDay);
  }
  const month = todayIso.slice(0, 7);

  // ---- today, hour by hour ----
  const prods = productions.filter(p => p.date === todayIso);
  const ofKind = (kind: QualityKind) => week.filter(q => qualityKindOf(q) === kind);
  const onToday = (list: QualityEntryRecord[]) => list.filter(q => q.date === todayIso);
  // Rectification, checked pieces and pass rate come from the end-line check.
  const checks = onToday(ofKind('END'));
  const inline = onToday(ofKind('INLINE'));
  const audits = onToday(ofKind('AUDIT'));
  const hourly = today ? today.hourlyTargetPcs || Math.round(today.dailyTargetPcs / (today.totalShiftHours || NORMAL_HOURS)) : 0;
  const manpower = today ? manpowerOf(today) : 0;
  const hourEfficiency = (output: number, hours: number) =>
    today && today.smv > 0 ? pct(output * today.smv, manpower * 60 * hours) : null;

  const plannedHours = today?.totalShiftHours || NORMAL_HOURS;

  const options = hourOptionsForLine(lineId);
  const lastWorked = Math.max(0, ...[...prods, ...checks, ...inline, ...audits].map(r => hourNoOfSlot(lineId, r.hourSlot) ?? 0));
  const rowCount = Math.min(options.length, Math.max(Math.ceil(plannedHours), lastWorked));

  let hoursReported = 0;
  let totalOutput = 0;
  let defectBalance = 0;
  let spotBalance = 0;
  let defectSentSoFar = 0;
  let spotSentSoFar = 0;
  const hours = options.slice(0, rowCount).map((opt): LineHourRow => {
    const inHour = <T extends { hourSlot: string }>(list: T[]) => list.filter(r => hourNoOfSlot(lineId, r.hourSlot) === opt.no);
    const p = inHour(prods);
    const q = inHour(checks);
    const reported = p.length > 0;
    const checkedIn = q.length > 0;
    const output = sum(p, x => x.outputQty);
    if (reported) {
      hoursReported += 1;
      totalOutput += output;
    }
    const defectSent = sum(q, x => x.defectSent);
    const defectReceived = sum(q, x => x.defectReceived);
    const spotSent = sum(q, x => x.spotSent);
    const spotReceived = sum(q, x => x.spotReceived);
    defectSentSoFar += defectSent;
    spotSentSoFar += spotSent;
    defectBalance += defectSent - defectReceived;
    spotBalance += spotSent - spotReceived;
    return {
      no: opt.no,
      label: opt.label,
      reported,
      target: hourly > 0 ? hourly : null,
      output: reported ? output : null,
      efficiencyPct: reported ? hourEfficiency(output, 1) : null,
      performancePct: reported ? pct(output, hourly) : null,
      checkedIn,
      dhuPct: { INLINE: dhuOf(inHour(inline)), END: dhuOf(q), AUDIT: dhuOf(inHour(audits)) },
      oqlPct: oqlOf(inHour(audits)),
      audit: hourAudit(inHour(audits)[0]),
      defectSent: checkedIn ? defectSent : null,
      defectReceived: checkedIn ? defectReceived : null,
      defectBalance: checkedIn ? defectBalance : null,
      spotSent: checkedIn ? spotSent : null,
      spotReceived: checkedIn ? spotReceived : null,
      spotBalance: checkedIn ? spotBalance : null,
      defectSentSoFar,
      spotSentSoFar
    };
  });

  const checked = sum(checks, q => q.checkedGarments);
  const defectSent = sum(checks, q => q.defectSent);
  const defectReceived = sum(checks, q => q.defectReceived);
  const spotSent = sum(checks, q => q.spotSent);
  const spotReceived = sum(checks, q => q.spotReceived);

  // ---- stoppages: only the minutes that fall inside today (Bangladesh time) ----
  const dayStart = Date.parse(`${todayIso}T00:00:00+06:00`);
  const incidents = allIncidents.filter(i => i.lineId === lineId);
  const byCause = new Map<string, { minutes: number; lost: number }>();
  const minutesFrom = (start: number, i: IncidentRecord) =>
    Math.max(0, Math.round(((i.endTimeMillis || nowMillis) - start) / 60000));

  incidents.forEach(i => {
    const minutes = minutesFrom(Math.max(dayStart, i.startTimeMillis), i);
    if (minutes === 0) return;
    const cur = byCause.get(i.category) || { minutes: 0, lost: 0 };
    byCause.set(i.category, { minutes: cur.minutes + minutes, lost: cur.lost + minutes * Math.max(1, i.affectedManpower || 0) });
  });
  const lostMinutes = sum(Array.from(byCause.values()), c => c.lost);
  const workedMinutes = manpower * 60 * hoursReported;

  const days = Array.from({ length: 7 }, (_, i) => {
    const at = new Date(Date.parse(`${todayIso}T00:00:00Z`) - (6 - i) * 86400000);
    const date = at.toISOString().slice(0, 10);
    const on = (kind: QualityKind) => ofKind(kind).filter(q => q.date === date);
    return {
      label: at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      efficiencyPct: efficiencyOver(setups.filter(t => t.date === date), productions),
      dhuInline: dhuOf(on('INLINE')),
      dhuEnd: dhuOf(on('END')),
      oql: oqlOf(on('AUDIT'))
    };
  });

  const dayTarget = today ? today.dailyTargetPcs || hourly * plannedHours : null;
  const hoursLeft = plannedHours - hoursReported;
  const auditResults = audits.map(q => auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult));

  return {
    lineId,
    floor,
    hasTargetToday: Boolean(today),
    jobNo,
    styleNo: job?.styleNo || '',
    item: (today || setups[0])?.styleNumber || '',
    orderQty: job?.orderQty || null,
    inputQty: job?.inputQty || null,
    outputQty: jobNo ? (job?.earlierOutputQty || 0) + sum(jobProductions, p => p.outputQty) : null,
    todayOutput: hoursReported > 0 ? totalOutput : null,
    todayTargetDue: hoursReported > 0 && hourly > 0 ? hourly * hoursReported : null,
    dayTarget,
    neededPerHour: dayTarget !== null && hoursLeft > 0 ? Math.max(0, Math.ceil((dayTarget - totalOutput) / hoursLeft)) : null,
    expectedDayOutput: hoursReported > 0 ? Math.round((totalOutput / hoursReported) * Math.max(plannedHours, hoursReported)) : null,
    smv: today?.smv || null,
    manpower: manpower || null,
    checkedPcs: checks.length > 0 ? checked : null,
    defectivePcs: checks.length > 0 ? sum(checks, q => q.defectiveGarments) : null,
    qcPassPct: pct(checked - sum(checks, q => q.defectiveGarments), checked),
    auditPass: auditResults.filter(r => r === 'PASS').length,
    auditFail: auditResults.filter(r => r === 'FAIL').length,
    plannedHours,
    hoursReported,
    stoppedMinutes: sum(Array.from(byCause.values()), c => c.minutes),
    nptPct: pct(lostMinutes, workedMinutes),
    topNpt: Array.from(byCause, ([category, c]) => ({ category, minutes: c.minutes, sharePct: pct(c.lost, lostMinutes) ?? 0, ofWorkPct: pct(c.lost, workedMinutes) }))
      .sort((a, b) => b.sharePct - a.sharePct)
      .slice(0, 5),
    openStoppages: incidents
      .filter(i => i.status !== 'RESOLVED')
      .map(i => ({ id: i.id, category: i.category, description: i.description, minutes: minutesFrom(i.startTimeMillis, i) })),
    targetEfficiencyPct: today?.targetEfficiencyPct ?? null,
    todayEfficiencyPct: hoursReported > 0 ? hourEfficiency(totalOutput, hoursReported) : null,
    todayPerformancePct: hoursReported > 0 ? pct(totalOutput, hourly * hoursReported) : null,
    upToDateEfficiencyPct: jobNo
      ? efficiencyOver(jobSetups, jobProductions)
      : efficiencyOver(setups.filter(t => t.date.startsWith(month)), productions),
    upToDateScope: jobNo ? 'JOB' : 'MONTH',
    stations: {
      INLINE: stationStats(ofKind('INLINE'), todayIso),
      END: stationStats(ofKind('END'), todayIso),
      AUDIT: stationStats(ofKind('AUDIT'), todayIso)
    },
    todayOqlPct: oqlOf(audits),
    weeklyOqlPct: oqlOf(ofKind('AUDIT')),
    defectSent,
    defectReceived,
    defectBalance: defectSent - defectReceived,
    spotSent,
    spotReceived,
    spotBalance: spotSent - spotReceived,
    hours,
    days
  };
}
