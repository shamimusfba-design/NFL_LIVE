import { IncidentRecord, LineTargetConfig, NextJob, ProductionEntryRecord, QualityEntryRecord } from '../types';
import { PlannedJob, crewOf, dayActuals, expectedJobAt, jobInHour, jobsOf, nextJobOf, sameJob } from './lineJobs';
import { alertKeyOf, lineAlerts } from './lineAlerts';
import { aqlAcceptNumber, auditResultOf, hourNoOfSlot, hourOptionsForLine, normalHours, qualityKindOf, QualityKind } from '../data/masterData';

/** The day's plan when no target is set. */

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
  /** `made` names what the person did wrong, most often first */
  topOperators: Array<{ name: string; process: string; made: string[]; defects: number; dhuPct: number }>;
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
  /** The day's average, weighted by pieces when the line sews more than one job */
  smv: number | null;
  /** SMV of the running job */
  jobSmv: number | null;
  /** Manpower of the running job */
  manpower: number | null;
  /** Today's jobs in running order. Empty when no target is set. */
  jobs: Array<{ jobNo: string; styleNo: string; smv: number; hours: number; target: number; running: boolean }>;
  /** The job after the running one: the next of today's jobs, otherwise the one IE wrote down */
  nextJob: NextJob | null;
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
  /** Quality problems that are still the latest news: the last audit failed, or the last checked hour had a high DHU */
  qualityProblems: Array<{ key: string; title: string; detail: string }>;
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

/** DHU comes from hourly QC checks only, OQL from audits only. The two are never mixed. */
const dhuOf = (qc: QualityEntryRecord[]) => pct(sum(qc, q => q.totalDefects), sum(qc, q => q.checkedGarments));
const oqlOf = (audits: QualityEntryRecord[]) => pct(sum(audits, q => q.defectiveGarments), sum(audits, q => q.checkedGarments));

/** A problem stays on the line's TV until the next audit or check of the same kind is better. */
function latestProblems(checks: QualityEntryRecord[], todayIso: string): LineTvStats['qualityProblems'] {
  const latest = new Map<QualityKind, QualityEntryRecord>();
  const hour = (q: QualityEntryRecord) => hourNoOfSlot(q.lineId, q.hourSlot) ?? 0;
  checks.forEach(q => {
    const other = latest.get(qualityKindOf(q));
    if (!other || hour(q) >= hour(other)) latest.set(qualityKindOf(q), q);
  });
  const keys = new Set([...latest.values()].map(alertKeyOf));
  return lineAlerts({ incidents: [], qualities: checks, comments: [], todayIso })
    .filter(a => keys.has(a.key))
    .map(({ key, title, detail }) => ({ key, title, detail }));
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}

type DayPlan = { date: string; jobs: PlannedJob[] };

/** Earned minutes / available minutes over many days, added up first and divided once. */
function efficiencyOver(plans: DayPlan[], lineId: string, productions: ProductionEntryRecord[], only?: (j: PlannedJob) => boolean): number | null {
  const days = plans.map(d => dayActuals(d.jobs, lineId, productions.filter(p => p.date === d.date), only));
  return pct(sum(days, d => d.earned), sum(days, d => d.available));
}

/** Defects per 100 pieces, worst defects and worst operators of one check point. `week` holds the last 7 days. */
function stationStats(week: QualityEntryRecord[], todayIso: string): StationStats {
  const checks = week.filter(q => q.date === todayIso);
  const checked = sum(checks, q => q.checkedGarments);
  const byDefect = new Map<string, number>();
  const byOperator = new Map<string, { name: string; process: string; defects: number; types: Map<string, number> }>();
  checks.forEach(q => {
    q.defects.forEach(d => {
      if (d.count > 0) byDefect.set(d.defectType, (byDefect.get(d.defectType) || 0) + d.count);
    });
    // An older entry does not say who made what, but with one kind of defect there is no doubt.
    const kinds = q.defects.filter(d => d.count > 0);
    const onlyKind = kinds.length === 1 ? kinds[0].defectType : undefined;
    (q.defectiveOperators || []).forEach(o => {
      if (!o.name || !(o.defects > 0)) return;
      // Without an ID on the form, the same name on the same process is taken as the same person.
      const key = `${o.name}|${o.process}`.toLowerCase().replace(/\s+/g, ' ');
      const cur = byOperator.get(key) || { name: o.name, process: o.process, defects: 0, types: new Map<string, number>() };
      const type = o.defectType || onlyKind;
      if (type) cur.types.set(type, (cur.types.get(type) || 0) + o.defects);
      byOperator.set(key, { ...cur, defects: cur.defects + o.defects });
    });
  });
  return {
    todayDhuPct: dhuOf(checks),
    weeklyDhuPct: dhuOf(week),
    topDefects: Array.from(byDefect, ([name, count]) => ({ name, count, dhuPct: pct(count, checked) ?? 0 }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
    topOperators: Array.from(byOperator.values(), ({ types, ...o }) => ({ ...o, made: Array.from(types).sort((a, b) => b[1] - a[1]).map(([name]) => name), dhuPct: pct(o.defects, checked) ?? 0 })).sort((a, b) => b.defects - a.defects).slice(0, 5)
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
  // ---- every day's jobs, oldest day first. The Android form knows nothing about jobs, so a day without a Job No keeps the last one. ----
  let lastJob: PlannedJob | undefined;
  const plans: DayPlan[] = [...setups].reverse().map(t => {
    const before = lastJob;
    const jobs = jobsOf(t).map(j => (j.jobNo || !before ? j : { ...j, jobNo: before.jobNo, styleNo: before.styleNo, orderQty: before.orderQty, inputQty: before.inputQty, earlierOutputQty: before.earlierOutputQty }));
    if (jobs[jobs.length - 1].jobNo) lastJob = jobs[jobs.length - 1];
    return { date: t.date, jobs };
  });
  const month = todayIso.slice(0, 7);

  // ---- today, hour by hour ----
  const prods = productions.filter(p => p.date === todayIso);
  const ofKind = (kind: QualityKind) => week.filter(q => qualityKindOf(q) === kind);
  const onToday = (list: QualityEntryRecord[]) => list.filter(q => q.date === todayIso);
  // Rectification, checked pieces and pass rate come from the end-line check.
  const checks = onToday(ofKind('END'));
  const inline = onToday(ofKind('INLINE'));
  const audits = onToday(ofKind('AUDIT'));
  const todayJobs = (today && plans.find(d => d.date === todayIso)?.jobs) || [];
  const entryAt = (no: number) => prods.find(p => hourNoOfSlot(lineId, p.hourSlot) === no);
  const jobAt = (no: number): PlannedJob | undefined => {
    if (todayJobs.length === 0) return undefined;
    const entry = entryAt(no);
    return entry ? jobInHour(todayJobs, no, entry) : expectedJobAt(todayJobs, no, entryAt(no - 1));
  };

  const plannedHours = today?.totalShiftHours || normalHours(lineId, todayIso);

  const options = hourOptionsForLine(lineId);
  const lastWorked = Math.max(0, ...[...prods, ...checks, ...inline, ...audits].map(r => hourNoOfSlot(lineId, r.hourSlot) ?? 0));
  const rowCount = Math.min(options.length, Math.max(Math.ceil(plannedHours), lastWorked));

  const lastEntered = Math.max(0, ...prods.map(p => hourNoOfSlot(lineId, p.hourSlot) ?? 0));
  const running = jobAt(lastEntered < plannedHours ? lastEntered + 1 : lastEntered) || lastJob;
  const jobNo = running?.jobNo || '';
  const ofRunning = (j: { jobNo?: string; styleNo?: string }) => Boolean(running) && sameJob(j, running!);
  /** Pieces of the running job. A day without a set-up counts for the job of the day before it. */
  const jobPieces = () => {
    const byDate = new Map(plans.map(d => [d.date, d.jobs]));
    return Array.from(new Set(productions.map(p => p.date))).reduce((a, date) => {
      const day = productions.filter(p => p.date === date);
      const jobs = byDate.get(date) || plans.filter(d => d.date < date).slice(-1).map(d => d.jobs[d.jobs.length - 1]);
      return jobs.length > 0 ? a + dayActuals(jobs, lineId, day, ofRunning).output : a;
    }, 0);
  };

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
    const job = jobAt(opt.no);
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
      target: job?.hourly || null,
      output: reported ? output : null,
      efficiencyPct: reported && job && job.smv > 0 ? pct(output * job.smv, crewOf(job) * 60) : null,
      performancePct: reported ? pct(output, job?.hourly || 0) : null,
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
  const workedMinutes = sum(hours.filter(h => h.reported), h => { const j = jobAt(h.no); return j ? crewOf(j) * 60 : 0; });

  const days = Array.from({ length: 7 }, (_, i) => {
    const at = new Date(Date.parse(`${todayIso}T00:00:00Z`) - (6 - i) * 86400000);
    const date = at.toISOString().slice(0, 10);
    const on = (kind: QualityKind) => ofKind(kind).filter(q => q.date === date);
    return {
      label: at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      efficiencyPct: efficiencyOver(plans.filter(d => d.date === date), lineId, productions),
      dhuInline: dhuOf(on('INLINE')),
      dhuEnd: dhuOf(on('END')),
      oql: oqlOf(on('AUDIT'))
    };
  });

  const dayTarget = today ? today.dailyTargetPcs || today.hourlyTargetPcs * plannedHours : null;
  const targetDue = sum(hours, h => (h.reported ? h.target || 0 : 0));
  const hoursLeft = plannedHours - hoursReported;
  const auditResults = audits.map(q => auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult));

  return {
    lineId,
    floor,
    hasTargetToday: Boolean(today),
    jobNo,
    styleNo: running?.styleNo || '',
    item: running?.item || setups[0]?.styleNumber || '',
    orderQty: running?.orderQty || null,
    inputQty: running?.inputQty || null,
    outputQty: jobNo ? running!.earlierOutputQty + jobPieces() : null,
    todayOutput: hoursReported > 0 ? totalOutput : null,
    todayTargetDue: targetDue > 0 ? targetDue : null,
    dayTarget,
    neededPerHour: dayTarget !== null && hoursLeft > 0 ? Math.max(0, Math.ceil((dayTarget - totalOutput) / hoursLeft)) : null,
    expectedDayOutput: hoursReported > 0 ? Math.round((totalOutput / hoursReported) * Math.max(plannedHours, hoursReported)) : null,
    smv: today?.smv || null,
    jobSmv: (today && running?.smv) || null,
    manpower: (today && running && crewOf(running)) || null,
    jobs: todayJobs.map(j => ({ jobNo: j.jobNo, styleNo: j.styleNo, smv: j.smv, hours: j.hours, target: j.hourly * j.hours, running: j === running })),
    nextJob: todayJobs[todayJobs.indexOf(running!) + 1] || nextJobOf(lineId, todayIso, setups, running ? [...todayJobs, running] : todayJobs),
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
    qualityProblems: latestProblems(week.filter(q => q.date === todayIso), todayIso),
    targetEfficiencyPct: today?.targetEfficiencyPct ?? null,
    todayEfficiencyPct: efficiencyOver(plans.filter(d => d.date === todayIso && today), lineId, prods),
    todayPerformancePct: hoursReported > 0 ? pct(totalOutput, targetDue) : null,
    upToDateEfficiencyPct: jobNo
      ? efficiencyOver(plans, lineId, productions, ofRunning)
      : efficiencyOver(plans.filter(d => d.date.startsWith(month)), lineId, productions),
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
