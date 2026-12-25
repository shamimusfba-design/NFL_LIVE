import type { FloorKpis, IncidentRecord, LinePerformanceSummary, PeriodId, WeeklyQualityRecord } from '../types';
import type { FinishingFloorSummary, HourlyWallboardBucket } from './calculationEngine';
import type { HoursByLine } from './enteredHours';
import type { OperatorFigures } from './topOperators';
import { linesBehindInEntry } from './enteredHours';
import { lineDisplayName, nptName, ordinalHr } from '../data/masterData';
import { DHU_LIMIT, OQL_LIMIT, Tone, auditsTone, dhuTone, effToneFor, num, oqlTone, outputTone, pc, pc1, pc2, perfTone } from '../components/lineTvTones';
import type { News } from '../components/LineTvTicker';

/** What every page of the dashboard is made from. */
export interface BoardData {
  /** The view's name: Sew 2, Cutting, Factory... */
  place: string;
  period: PeriodId;
  kpis: FloorKpis;
  /** Every active line, table or machine of the floors shown */
  lines: LinePerformanceSummary[];
  hours: HourlyWallboardBucket[];
  finishing: FinishingFloorSummary[];
  topDefects: Array<{ defect: string; count: number; dhu: number }>;
  /** Highest DHU first, out of every line shown */
  topOperators: OperatorFigures[];
  audits: { done: number; passed: number; failed: number };
  /** Oldest week first. null = this person sees one floor only, and the weekly figure is the whole factory's. */
  weekly: WeeklyQualityRecord[] | null;
  incidents: IncidentRecord[];
  todayIso: string;
  /** Up to which hour each line's entries have come. Empty when the period is not one day. */
  entered: HoursByLine;
  /** Only on the Factory view: the departments beside sewing, and the quality of the whole factory */
  factory: FactoryStrip | null;
  onOpenLine: (line: LinePerformanceSummary) => void;
  /** The dashboard's own magnification, taken back out of the measured size */
  zoom: number;
  /** TV fit: the whole page must stay inside the window */
  fits: boolean;
}

export interface FactoryStrip {
  departments: Array<{ name: string; units: number; output: number; target: number; onOpen: () => void }>;
  checked: number;
  passed: number;
  defects: number;
  auditChecked: number;
  auditDefective: number;
}

export const add = <T,>(list: T[], pick: (x: T) => number) => list.reduce((a, x) => a + pick(x), 0);
export const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
export const minutesOf = (i: IncidentRecord) => Math.max(1, Math.round(((i.endTimeMillis || Date.now()) - i.startTimeMillis) / 60000));
/** Pieces that passed the check, out of 100 */
export const passTone = (pct: number | null): Tone => (pct === null ? '' : pct >= 97 ? 'good' : pct >= 95 ? 'fair' : pct >= 93 ? 'warn' : 'bad');
export const weekName = (w: WeeklyQualityRecord) => w.weekKey.replace(/^\d{4}-/, '');
/** Weeks without a new weekly record before the figure is called old */
const OLD_WEEK_DAYS = 14;

export type FloorFigures = ReturnType<typeof floorFigures>;

/** The totals behind the tiles. Every page takes them from here, so a number is the same wherever it is shown. */
export function floorFigures({ period, kpis, lines, finishing, incidents }: BoardData) {
  const today = period === 'Today';
  const running = lines.filter(l => l.dayPlan || l.output !== null || l.checkedGarments > 0 || l.auditChecked > 0);
  const reported = running.filter(l => l.output !== null);
  const planned = running.filter(l => l.dayPlan);
  const made = reported.length > 0 ? add(reported, l => l.output || 0) : null;
  const due = add(reported, l => l.target);
  const plan = add(lines, l => l.dayPlan?.target || 0);

  // A line that goes on at today's average hour ends the day here. A line without entries adds nothing.
  const expected = today && reported.length > 0
    ? Math.round(add(reported, l => ((l.output || 0) / Math.max(1, l.hoursReported || 1)) * Math.max(l.dayPlan?.hours || 0, l.hoursReported || 0)))
    : null;
  // Pieces an hour in the hours left, over the lines that still have hours left
  const open = today ? planned.map(l => ({ l, left: (l.dayPlan?.hours || 0) - (l.hoursReported || 0) })).filter(x => x.left > 0) : [];
  const needed = open.length > 0 ? Math.round(add(open, x => Math.max(0, x.l.dayPlan!.target - (x.l.output || 0)) / x.left)) : null;
  const neededNormal = add(open, x => x.l.hourlyTarget);

  const efficiency = add(reported, l => l.availableMinutes) > 0 ? kpis.todayEfficiencyPct : null;
  const pieces = add(reported, l => (l.smv > 0 ? l.output || 0 : 0));
  const smv = pieces > 0 ? add(reported, l => (l.smv > 0 ? (l.output || 0) * l.smv : 0)) / pieces : null;

  const by = new Map<string, number>();
  incidents.forEach(i => by.set(i.category, (by.get(i.category) || 0) + minutesOf(i)));
  return {
    today,
    word: today ? 'Today' : period === 'Yesterday' ? 'Yesterday' : `This ${period.toLowerCase()}`,
    /** Hour columns of several days are added together, so one day's hourly target does not fit them. */
    oneDay: today || period === 'Yesterday',
    running, reported, planned, made, due, plan, expected, needed, neededNormal, efficiency, smv,
    // A line whose hours were all entered as 0 has reported, but it has no output.
    working: reported.filter(l => (l.output || 0) > 0).length,
    performance: made === null ? null : share(made, due),
    behind: reported.filter(l => l.achievementPct !== null && l.achievementPct < 100),
    silent: planned.filter(l => l.output === null),
    stopped: incidents.filter(i => i.status !== 'RESOLVED'),
    effTone: effToneFor(smv, kpis.targetEfficiencyPct),
    dhu: kpis.checkedGarments > 0 ? kpis.todayDhuPct : null,
    causes: Array.from(by, ([category, minutes]) => ({ category, minutes })).sort((a, b) => b.minutes - a.minutes).slice(0, 5),
    lost: add(incidents, minutesOf),
    workMinutes: add(planned, l => (l.dayPlan?.hours || 0) * 60),
    iron: { output: add(finishing, f => f.iron.output), target: add(finishing, f => f.iron.target) },
    packing: { output: add(finishing, f => f.packing.output), target: add(finishing, f => f.packing.target) }
  };
}

/** Print and embroidery both have a machine 1, so views that hold more than one department say whose it is. */
export const unitName = (lineId: string, place: string): string => {
  const dept = ({ CUT: 'Cutting', PRT: 'Print', EMB: 'Emb.' } as Record<string, string>)[lineId.slice(0, 3)];
  const name = lineDisplayName(lineId);
  return dept && lineId[3] === '-' && (place === 'Print & Embroidery' || place === 'Factory') ? `${dept} ${name.replace(/^Machine /, 'M').replace(/^(Table|Manual)/, w => w.toLowerCase())}` : name;
};

const someOf = (names: string[]) => `${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`;

/** The running text at the foot of every page, most urgent first. `unit` is Line, Table or Machine. */
export function floorNews(d: BoardData, f: FloorFigures, unit: string): News[] {
  const name = (lineId: string) => unitName(lineId, d.place);
  const { kpis, audits, topDefects, weekly, todayIso } = d;
  const { made, due, plan, expected, iron, packing } = f;
  const sewing = unit === 'Line';
  const list: News[] = [];
  const tell = (text: string, tone: Tone = '') => list.push({ text, tone });

  f.stopped.forEach(i => tell(`${/^(CUT|PRT|EMB|IRON|PACK)-/.test(i.lineId) ? '' : 'Line '}${name(i.lineId)} stopped for ${num(minutesOf(i))} min: ${nptName(i.category)}`, 'bad'));
  if (made !== null && due > 0) tell(`${sewing ? 'Sewing' : 'Output'} ${num(made)} of ${num(due)}, ${made < due ? `${num(due - made)} behind target` : 'on target'}`, outputTone(made, due));
  if (expected !== null && plan > 0) tell(`At this pace the day ends at ${num(expected)} of ${num(plan)}`, outputTone(expected, plan));
  const ranked = f.reported.filter(l => l.achievementPct !== null).sort((a, b) => b.achievementPct! - a.achievementPct!);
  if (ranked.length > 1) {
    const [best, low] = [ranked[0], ranked[ranked.length - 1]];
    tell(`Best ${unit.toLowerCase()} ${name(best.lineId)}: ${pc(0)(best.achievementPct)} of target`, perfTone(best.achievementPct));
    tell(`Lowest ${unit.toLowerCase()} ${name(low.lineId)}: ${pc(0)(low.achievementPct)} of target`, perfTone(low.achievementPct));
  }
  if (f.today) {
    if (f.silent.length > 0) tell(`No output entered yet: ${someOf(f.silent.map(l => name(l.lineId)))}`, 'warn');
    const late = linesBehindInEntry(d.entered, f.reported);
    if (late.length > 0) tell(`Entries still at an earlier hour: ${someOf(late.map(l => `${name(l.lineId)} (${ordinalHr(l.hour)})`))}`, 'warn');
  }
  if (sewing && f.efficiency !== null) tell(`Efficiency ${pc1(f.efficiency)}, target ${pc(0)(kpis.targetEfficiencyPct)}`, f.effTone(f.efficiency));
  if (f.dhu !== null) tell(`DHU ${pc2(f.dhu)}, limit ${DHU_LIMIT}%`, dhuTone(f.dhu));
  if (kpis.todayOqlPct !== null) tell(`OQL ${pc2(kpis.todayOqlPct)}, limit ${OQL_LIMIT}%`, oqlTone(kpis.todayOqlPct));
  if (audits.done > 0) tell(`Audits: ${audits.passed} passed, ${audits.failed} failed`, auditsTone(audits.passed, audits.failed));
  if (topDefects[0]) tell(`Top defect: ${topDefects[0].defect}, ${num(topDefects[0].count)}`);
  if (iron.target > 0) tell(`Iron ${num(iron.output)} of ${num(iron.target)}`, outputTone(iron.output, iron.target));
  if (packing.target > 0) tell(`Packing ${num(packing.output)} of ${num(packing.target)}`, outputTone(packing.output, packing.target));
  const lastWeek = weekly?.[weekly.length - 1];
  if (lastWeek && Math.round((Date.parse(todayIso) - Date.parse(lastWeek.weekStartIso)) / 86400000) > OLD_WEEK_DAYS) tell(`Weekly OQL has not been entered since ${weekName(lastWeek)}`, 'warn');
  return list;
}
