import { LineJob, LineTargetConfig, NextJob, ProductionEntryRecord } from '../types';
import { hourNoOfSlot } from '../data/masterData';

/** A job with the target it gives in one hour */
export interface PlannedJob extends LineJob {
  hourly: number;
}

type JobName = { jobNo?: string; styleNo?: string };

const sum = <T>(list: T[], pick: (x: T) => number): number => list.reduce((a, x) => a + pick(x), 0);
const round = (v: number, digits: number) => Number(v.toFixed(digits));

export const crewOf = (j: LineJob): number => j.operators + j.helpers + j.finishing;

/** Hourly target = total manpower x 60 x target % / SMV, in whole pieces. 0 when something is missing. */
export function autoHourlyTarget(total: number, smv: number, effPct: number): number {
  if (!(total > 0) || !(smv > 0) || !(effPct > 0)) return 0;
  return Math.round((total * 60 * (effPct / 100)) / smv);
}

export const planJob = (j: LineJob): PlannedJob => ({ ...j, hourly: autoHourlyTarget(crewOf(j), j.smv, j.targetPct) });

/** The same job number with two styles is two jobs. A style that is not typed yet matches any. */
export const sameJob = (a: JobName, b: JobName): boolean =>
  (a.jobNo || '') === (b.jobNo || '') && (!a.styleNo || !b.styleNo || a.styleNo === b.styleNo);

/** The day's jobs in running order. A set-up saved without a job list (older ones, the Android app) is one job for the whole day. */
export function jobsOf(setup: LineTargetConfig): PlannedJob[] {
  const planned = (setup.jobs || []).map(planJob);
  // The Android app changes the totals and leaves the job list, so an outdated list is not used.
  if (planned.length > 0 && sum(planned, j => j.hourly * j.hours) === setup.dailyTargetPcs) return planned;
  const hours = setup.totalShiftHours || 8;
  return [{
    jobNo: setup.jobNo || '', buyer: setup.buyer || '', styleNo: setup.styleNo || '', item: setup.styleNumber || '',
    smv: setup.smv, hours, targetPct: setup.targetEfficiencyPct ?? 0,
    operators: setup.operatorsCount, helpers: setup.helpersCount, finishing: setup.finishingStaffCount ?? 0, reqOperators: 0, reqHelpers: 0,
    orderQty: setup.orderQty || 0, inputQty: setup.inputQty || 0, earlierOutputQty: setup.earlierOutputQty || 0,
    hourly: setup.hourlyTargetPcs || Math.round(setup.dailyTargetPcs / hours)
  }];
}

/** The job written down as next for a line, from its newest set-up that says anything about it. A job the line already has is not next. */
export function nextJobOf(lineId: string, date: string, setups: LineTargetConfig[], has: JobName[]): NextJob | null {
  const newest = setups.filter(t => t.lineId === lineId && t.date <= date && t.nextJob !== undefined).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const next = newest?.nextJob;
  return next?.jobNo && !has.some(j => sameJob(j, next)) ? next : null;
}

/** The job planned for an hour. Overtime past the plan belongs to the last job. */
export function plannedJobAt<J extends LineJob>(jobs: J[], hourNo: number): J {
  let end = 0;
  return jobs.find(j => hourNo <= (end += j.hours)) || jobs[jobs.length - 1];
}

/** The job sewn in an hour: the one the reporter chose, otherwise the planned one. */
export function jobInHour<J extends LineJob>(jobs: J[], hourNo: number, entry?: JobName): J {
  return (entry?.jobNo && jobs.find(j => sameJob(j, entry))) || plannedJobAt(jobs, hourNo);
}

/** The job to expect in an hour with no entry. When the hour before did not follow the plan, its job is taken to go on. */
export function expectedJobAt<J extends LineJob>(jobs: J[], hourNo: number, before?: JobName): J {
  const planned = plannedJobAt(jobs, hourNo);
  if (hourNo <= 1 || !before?.jobNo) return planned;
  const last = jobInHour(jobs, hourNo - 1, before);
  return last === plannedJobAt(jobs, hourNo - 1) ? planned : last;
}

/** What a line really did in one day, each hour measured against the job sewn in it. */
export function dayActuals(jobs: PlannedJob[], lineId: string, dayProductions: ProductionEntryRecord[], only: (j: PlannedJob) => boolean = () => true) {
  const total = { output: 0, hours: 0, targetDue: 0, earned: 0, available: 0 };
  const counted = new Set<string>();
  dayProductions.forEach(p => {
    const j = jobInHour(jobs, hourNoOfSlot(lineId, p.hourSlot) ?? 1, p);
    if (!only(j)) return;
    total.output += p.outputQty;
    const measured = j.smv > 0 && crewOf(j) > 0;
    if (measured) total.earned += p.outputQty * j.smv;
    if (counted.has(p.hourSlot)) return;
    counted.add(p.hourSlot);
    total.hours += 1;
    total.targetDue += j.hourly;
    if (measured) total.available += crewOf(j) * 60;
  });
  return total;
}

/** Day totals and averages of a line, weighted the right way for any number of jobs. */
export function summarizeJobs(jobs: PlannedJob[]) {
  const hours = sum(jobs, j => j.hours);
  const target = sum(jobs, j => j.hourly * j.hours);
  const spent = sum(jobs, j => crewOf(j) * j.hours * 60);
  // The minutes the target % asks for, before the hourly target is rounded to whole pieces
  const asked = sum(jobs, j => (crewOf(j) * j.hours * 60 * j.targetPct) / 100);
  const produced = sum(jobs, j => j.hourly * j.hours * j.smv);
  const perHour = (pick: (j: PlannedJob) => number) => (hours > 0 ? Math.round(sum(jobs, j => pick(j) * j.hours) / hours) : 0);
  const smv = target > 0 ? produced / target : 0;
  const effPct = spent > 0 ? (asked / spent) * 100 : 0;
  return {
    hours, target, spent, produced,
    hourly: hours > 0 ? Math.round(target / hours) : 0,
    smv: round(smv, 2),
    effPct: round(effPct, 1),
    operators: perHour(j => j.operators), helpers: perHour(j => j.helpers), finishing: perHour(j => j.finishing)
  };
}

/** The set-up saved for a line's day. The first job also fills the single-job fields that older screens read. */
export function setupFromJobs(line: Pick<LineTargetConfig, 'lineId' | 'floor' | 'date'>, jobs: LineJob[]): LineTargetConfig {
  const day = summarizeJobs(jobs.map(planJob));
  const first = jobs[0];
  return {
    ...line,
    dailyTargetPcs: day.target,
    hourlyTargetPcs: day.hourly,
    targetEfficiencyPct: day.effPct,
    buyer: first?.buyer || '',
    styleNumber: Array.from(new Set(jobs.map(j => j.item).filter(Boolean))).join(' + '),
    smv: day.smv,
    operatorsCount: day.operators,
    machinesCount: day.operators,
    helpersCount: day.helpers,
    finishingStaffCount: day.finishing,
    includeHelpersInEfficiency: true,
    workingHoursSoFar: day.hours,
    totalShiftHours: day.hours,
    jobNo: first?.jobNo || '',
    styleNo: first?.styleNo || '',
    orderQty: first?.orderQty || 0,
    inputQty: first?.inputQty || 0,
    earlierOutputQty: first?.earlierOutputQty || 0,
    jobs,
    isDemo: false
  };
}

/** The same set-up with a new total input for one of its jobs */
export function withInput(setup: LineTargetConfig, job: LineJob, inputQty: number): LineTargetConfig {
  const isFirst = sameJob(job, { jobNo: setup.jobNo, styleNo: setup.styleNo });
  return {
    ...setup,
    ...(isFirst ? { inputQty } : {}),
    ...(setup.jobs ? { jobs: setup.jobs.map(j => (sameJob(j, job) ? { ...j, inputQty } : j)) } : {})
  };
}
