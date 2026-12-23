import { LineTargetConfig, ProductionEntryRecord, QualityEntryRecord } from '../types';
import { hourNoOfSlot, hourOptionsForLine, isAuditEntry } from '../data/masterData';

/** A normal working day. Hours after this are overtime and get a row only once they are worked. */
const NORMAL_HOURS = 8;

export interface LineHourRow {
  no: number;
  label: string;
  /** Production was entered for this hour (a typed 0 counts) */
  reported: boolean;
  target: number | null;
  output: number | null;
  totalTarget: number | null;
  totalOutput: number | null;
  efficiencyPct: number | null;
  performancePct: number | null;
  /** A quality check was entered for this hour */
  checkedIn: boolean;
  dhuPct: number | null;
  oqlPct: number | null;
  defectSent: number | null;
  defectReceived: number | null;
  /** Pieces still out for repair at the end of this hour, counted from the first hour */
  defectBalance: number | null;
  spotSent: number | null;
  spotReceived: number | null;
  spotBalance: number | null;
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
  todayTargetDue: number | null;
  targetEfficiencyPct: number | null;
  todayEfficiencyPct: number | null;
  todayPerformancePct: number | null;
  upToDateEfficiencyPct: number | null;
  /** What "up to date" covers: the running job, or this month when no Job No is set */
  upToDateScope: 'JOB' | 'MONTH';
  todayDhuPct: number | null;
  todayOqlPct: number | null;
  weeklyDhuPct: number | null;
  weeklyOqlPct: number | null;
  topDefects: Array<{ name: string; count: number; dhuPct: number }>;
  topOperators: Array<{ id: string; name: string; defects: number }>;
  defectSent: number;
  defectReceived: number;
  defectBalance: number;
  spotSent: number;
  spotReceived: number;
  spotBalance: number;
  hours: LineHourRow[];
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

export function computeLineTvStats(
  lineId: string,
  floor: string,
  todayIso: string,
  allSetups: LineTargetConfig[],
  allProductions: ProductionEntryRecord[],
  allQualities: QualityEntryRecord[]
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
  const checks = week.filter(q => q.date === todayIso && !isAuditEntry(q));
  const audits = week.filter(q => q.date === todayIso && isAuditEntry(q));
  const hourly = today ? today.hourlyTargetPcs || Math.round(today.dailyTargetPcs / NORMAL_HOURS) : 0;
  const manpower = today ? manpowerOf(today) : 0;
  const hourEfficiency = (output: number, hours: number) =>
    today && today.smv > 0 ? pct(output * today.smv, manpower * 60 * hours) : null;

  const options = hourOptionsForLine(lineId);
  const lastWorked = Math.max(0, ...[...prods, ...checks, ...audits].map(r => hourNoOfSlot(lineId, r.hourSlot) ?? 0));
  const rowCount = Math.min(options.length, Math.max(NORMAL_HOURS, lastWorked));

  let hoursReported = 0;
  let totalOutput = 0;
  let defectBalance = 0;
  let spotBalance = 0;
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
    defectBalance += defectSent - defectReceived;
    spotBalance += spotSent - spotReceived;
    return {
      no: opt.no,
      label: opt.label,
      reported,
      target: hourly > 0 ? hourly : null,
      output: reported ? output : null,
      totalTarget: reported && hourly > 0 ? hourly * hoursReported : null,
      totalOutput: reported ? totalOutput : null,
      efficiencyPct: reported ? hourEfficiency(output, 1) : null,
      performancePct: reported ? pct(output, hourly) : null,
      checkedIn,
      dhuPct: dhuOf(q),
      oqlPct: oqlOf(inHour(audits)),
      defectSent: checkedIn ? defectSent : null,
      defectReceived: checkedIn ? defectReceived : null,
      defectBalance: checkedIn ? defectBalance : null,
      spotSent: checkedIn ? spotSent : null,
      spotReceived: checkedIn ? spotReceived : null,
      spotBalance: checkedIn ? spotBalance : null
    };
  });

  // ---- today's worst defects and operators ----
  const checked = sum(checks, q => q.checkedGarments);
  const byDefect = new Map<string, number>();
  const byOperator = new Map<string, { id: string; name: string; defects: number }>();
  checks.forEach(q => {
    q.defects.forEach(d => {
      if (d.count > 0) byDefect.set(d.defectType, (byDefect.get(d.defectType) || 0) + d.count);
    });
    (q.defectiveOperators || []).forEach(o => {
      if (!o.operatorId || !(o.defects > 0)) return;
      const cur = byOperator.get(o.operatorId) || { id: o.operatorId, name: '', defects: 0 };
      byOperator.set(o.operatorId, { ...cur, name: cur.name || o.name || '', defects: cur.defects + o.defects });
    });
  });

  const defectSent = sum(checks, q => q.defectSent);
  const defectReceived = sum(checks, q => q.defectReceived);
  const spotSent = sum(checks, q => q.spotSent);
  const spotReceived = sum(checks, q => q.spotReceived);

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
    targetEfficiencyPct: today?.targetEfficiencyPct ?? null,
    todayEfficiencyPct: hoursReported > 0 ? hourEfficiency(totalOutput, hoursReported) : null,
    todayPerformancePct: hoursReported > 0 ? pct(totalOutput, hourly * hoursReported) : null,
    upToDateEfficiencyPct: jobNo
      ? efficiencyOver(jobSetups, jobProductions)
      : efficiencyOver(setups.filter(t => t.date.startsWith(month)), productions),
    upToDateScope: jobNo ? 'JOB' : 'MONTH',
    todayDhuPct: dhuOf(checks),
    todayOqlPct: oqlOf(audits),
    weeklyDhuPct: dhuOf(week.filter(q => !isAuditEntry(q))),
    weeklyOqlPct: oqlOf(week.filter(q => isAuditEntry(q))),
    topDefects: Array.from(byDefect, ([name, count]) => ({ name, count, dhuPct: pct(count, checked) ?? 0 }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
    topOperators: Array.from(byOperator.values()).sort((a, b) => b.defects - a.defects).slice(0, 5),
    defectSent,
    defectReceived,
    defectBalance: defectSent - defectReceived,
    spotSent,
    spotReceived,
    spotBalance: spotSent - spotReceived,
    hours
  };
}
