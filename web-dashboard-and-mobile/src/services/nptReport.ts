import type { IncidentRecord } from '../types';
import { lineDisplayName, nptName } from '../data/masterData';
import { isRepair, machineOf, reasonOf, responsibleOf } from '../data/nptData';
import { dhakaDate } from './calculationEngine';
import { Cell, Sheet } from './excelFile';

/**
 * The figures of the NPT report. Lost time is minutes stopped x people who stopped, the factory's own formula,
 * so ten people waiting 5 minutes weigh the same as one person waiting 50.
 */

const minutesBetween = (from: number, to: number) => Math.max(0, Math.round((to - from) / 60000));
export const stoppedMin = (i: IncidentRecord, now = Date.now()) => minutesBetween(i.startTimeMillis, i.endTimeMillis || (i.status === 'RESOLVED' ? i.startTimeMillis : now));
export const lostMin = (i: IncidentRecord, now = Date.now()) => stoppedMin(i, now) * Math.max(1, i.affectedManpower || 0);
/** From the start until the mechanic was at the machine. null when nobody recorded the arrival. */
export const waitingMin = (i: IncidentRecord) => (isRepair(i.category) && i.repairStartMillis ? minutesBetween(i.startTimeMillis, i.repairStartMillis) : null);
/** From the mechanic's arrival until the machine ran again. null while it is not over, or when the arrival is not known. */
export const repairMin = (i: IncidentRecord) =>
  (isRepair(i.category) && i.repairStartMillis && i.status === 'RESOLVED' && i.endTimeMillis ? minutesBetween(i.repairStartMillis, i.endTimeMillis) : null);

const sum = (list: number[]) => list.reduce((a, n) => a + n, 0);
const average = (list: Array<number | null>): number | null => {
  const known = list.filter((n): n is number => n !== null);
  return known.length ? sum(known) / known.length : null;
};

export interface NptGroup {
  name: string;
  count: number;
  /** Minutes stopped */
  minutes: number;
  /** Minutes stopped x people */
  lost: number;
  /** Part of all lost time, 0 to 100 */
  sharePct: number;
  avgMin: number;
  records: IncidentRecord[];
}

export function groupNpt(list: IncidentRecord[], nameOf: (i: IncidentRecord) => string, now = Date.now()): NptGroup[] {
  const all = sum(list.map(i => lostMin(i, now)));
  const by = new Map<string, IncidentRecord[]>();
  list.forEach(i => { const name = nameOf(i); by.set(name, [...(by.get(name) || []), i]); });
  return Array.from(by, ([name, records]) => {
    const lost = sum(records.map(i => lostMin(i, now)));
    const minutes = sum(records.map(i => stoppedMin(i, now)));
    return { name, count: records.length, minutes, lost, sharePct: all > 0 ? (lost / all) * 100 : 0, avgMin: minutes / records.length, records };
  }).sort((a, b) => b.lost - a.lost || b.count - a.count || a.name.localeCompare(b.name));
}

/** The name that comes most often, with how often */
export function most(names: string[]): { name: string; count: number } | null {
  const by = new Map<string, number>();
  names.forEach(n => by.set(n, (by.get(n) || 0) + 1));
  const [first] = [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return first ? { name: first[0], count: first[1] } : null;
}

/** Repairs needed, of this mechanic and of the others, before the two averages are compared */
export const ENOUGH_REPAIRS = 3;
const SLOWER = 1.25;
const FASTER = 0.8;

export interface MechanicMachine {
  machine: string;
  jobs: number;
  avgRepair: number | null;
  /** Average of the other mechanics on the same machine type */
  othersAvg: number | null;
  verdict: 'slower' | 'faster' | 'same' | null;
}
export interface MechanicFigures {
  key: string;
  id: string;
  name: string;
  jobs: number;
  avgWaiting: number | null;
  avgRepair: number | null;
  machines: MechanicMachine[];
}

const mechanicKey = (i: IncidentRecord) => (i.mechanicId || i.mechanicName || '').trim().toLowerCase();
const machineTypeOf = (i: IncidentRecord) => machineOf(i).type || 'Machine not given';

/** Every mechanic with the time they need for each machine type, beside what the others need for the same type. */
export function mechanicFigures(list: IncidentRecord[]): MechanicFigures[] {
  const repairs = list.filter(i => isRepair(i.category) && i.status === 'RESOLVED');
  const by = new Map<string, IncidentRecord[]>();
  repairs.forEach(i => { const key = mechanicKey(i); if (key) by.set(key, [...(by.get(key) || []), i]); });
  return Array.from(by, ([key, own]) => {
    const machines = groupNpt(own, machineTypeOf).map((g): MechanicMachine => {
      const mine = g.records.map(repairMin).filter((n): n is number => n !== null);
      const others = repairs.filter(i => mechanicKey(i) && mechanicKey(i) !== key && machineTypeOf(i) === g.name).map(repairMin).filter((n): n is number => n !== null);
      const [avgRepair, othersAvg] = [average(mine), average(others)];
      const enough = mine.length >= ENOUGH_REPAIRS && others.length >= ENOUGH_REPAIRS && othersAvg! > 0;
      const ratio = enough ? avgRepair! / othersAvg! : null;
      return { machine: g.name, jobs: g.count, avgRepair, othersAvg, verdict: ratio === null ? null : ratio >= SLOWER ? 'slower' : ratio <= FASTER ? 'faster' : 'same' };
    }).sort((a, b) => b.jobs - a.jobs || a.machine.localeCompare(b.machine));
    const newest = [...own].sort((a, b) => b.startTimeMillis - a.startTimeMillis)[0];
    return { key, id: newest.mechanicId || '', name: newest.mechanicName || newest.mechanicId || '', jobs: own.length, avgWaiting: average(own.map(waitingMin)), avgRepair: average(own.map(repairMin)), machines };
  }).sort((a, b) => b.jobs - a.jobs || a.name.localeCompare(b.name));
}

export type NptReport = ReturnType<typeof nptReport>;

export function nptReport(list: IncidentRecord[], now = Date.now()) {
  const repairs = list.filter(i => isRepair(i.category));
  const withNo = repairs.filter(i => machineOf(i).no);
  return {
    count: list.length,
    running: list.filter(i => i.status !== 'RESOLVED').length,
    minutes: sum(list.map(i => stoppedMin(i, now))),
    lost: sum(list.map(i => lostMin(i, now))),
    avgWaiting: average(repairs.map(waitingMin)),
    avgRepair: average(repairs.map(repairMin)),
    responsibles: groupNpt(list, responsibleOf, now),
    types: groupNpt(list, i => nptName(i.category), now),
    machines: groupNpt(repairs, machineTypeOf, now).sort((a, b) => b.count - a.count || b.minutes - a.minutes),
    problems: groupNpt(repairs, reasonOf, now).sort((a, b) => b.count - a.count || b.minutes - a.minutes),
    /** Single machines that broke down more than once */
    again: groupNpt(withNo, i => `${machineTypeOf(i)}|${machineOf(i).no}`, now).filter(g => g.count > 1).sort((a, b) => b.count - a.count || b.minutes - a.minutes),
    mechanics: mechanicFigures(list),
    /** Repairs that are over but name no mechanic */
    noMechanic: repairs.filter(i => i.status === 'RESOLVED' && !mechanicKey(i)).length
  };
}

// ---------- Excel ----------

const wide = (title: string, width: number) => ({ title, width });
const plain = (...titles: string[]) => titles.map(title => ({ title }));
const one = (n: number | null): Cell => (n === null ? null : Number(n.toFixed(1)));
const clock = (millis?: number | null): Cell => (millis ? `${dhakaDate(millis)} ${new Date(millis + 6 * 3600000).toISOString().slice(11, 16)}` : null);

/** One row for each stoppage. The export of all data and the NPT report both use it. */
export const nptSheet = (list: IncidentRecord[]): Sheet => ({
  name: 'NPT',
  columns: [
    { title: 'Date', kind: 'date', width: 13 }, ...plain('Floor', 'Line'), wide('Cause', 24), wide('Responsible', 22), wide('Reason', 30), wide('Machine type', 34), ...plain('Machine no'), wide('Description', 32),
    wide('Started', 18), wide('Mechanic came', 18), wide('Ended', 18), ...plain('Minutes', 'People affected', 'Lost minutes (all people)', 'Waiting min', 'Repair min', 'Mechanic ID'), wide('Mechanic', 22),
    ...plain('Status'), wide('Reported by', 20), wide('Solved by', 20), wide('Solution', 32)
  ],
  rows: [...list].sort((a, b) => a.startTimeMillis - b.startTimeMillis).map(i => {
    const machine = machineOf(i);
    return [
      dhakaDate(i.startTimeMillis), i.floor, lineDisplayName(i.lineId), nptName(i.category), responsibleOf(i), i.reportedCause, machine.type, machine.no, i.description === nptName(i.category) ? '' : i.description,
      clock(i.startTimeMillis), clock(i.repairStartMillis), clock(i.endTimeMillis), stoppedMin(i), i.affectedManpower, lostMin(i), waitingMin(i), repairMin(i), i.mechanicId, i.mechanicName,
      i.status, i.reportedBy, i.resolvedBy, i.resolutionNote
    ];
  })
});

export function nptReportSheets(list: IncidentRecord[]): Sheet[] {
  const r = nptReport(list);
  const shares = (name: string, title: string, groups: NptGroup[]): Sheet => ({
    name, columns: [wide(title, 34), ...plain('Times', 'Minutes stopped', 'Lost minutes (all people)', 'Share of lost time %', 'Average minutes')],
    rows: groups.map(g => [g.name, g.count, g.minutes, g.lost, one(g.sharePct), one(g.avgMin)])
  });
  const repairs = (name: string, title: string, other: string, groups: NptGroup[], pick: (i: IncidentRecord) => string): Sheet => ({
    name, columns: [wide(title, 36), ...plain('Times', 'Minutes stopped', 'Average waiting min', 'Average repair min'), wide(other, 34), ...plain('Times of that')],
    rows: groups.map(g => { const top = most(g.records.map(pick)); return [g.name, g.count, g.minutes, one(average(g.records.map(waitingMin))), one(average(g.records.map(repairMin))), top?.name, top?.count]; })
  });
  return [
    shares('By responsible', 'Responsible', r.responsibles),
    shares('By type', 'NPT type', r.types),
    repairs('Machine types', 'Machine type', 'Most frequent problem', r.machines, reasonOf),
    repairs('Problems', 'Problem', 'Most often on', r.problems, machineTypeOf),
    {
      name: 'Mechanics', columns: [...plain('Mechanic ID'), wide('Mechanic', 24), wide('Machine type', 36), ...plain('Repairs', 'Average waiting min', 'Average repair min', 'Average of the others', 'Compared with the others')],
      rows: r.mechanics.flatMap(m => [
        [m.id, m.name, 'All machines', m.jobs, one(m.avgWaiting), one(m.avgRepair), null, null] as Cell[],
        ...m.machines.map((x): Cell[] => [m.id, m.name, x.machine, x.jobs, null, one(x.avgRepair), one(x.othersAvg), x.verdict === null ? null : x.verdict === 'same' ? 'About the same' : x.verdict === 'slower' ? 'Slower' : 'Faster'])
      ])
    },
    {
      name: 'Same machine again', columns: [wide('Machine type', 36), ...plain('Machine no', 'Times', 'Minutes stopped'), wide('Most frequent problem', 34)],
      rows: r.again.map(g => { const [type, no] = g.name.split('|'); return [type, no, g.count, g.minutes, most(g.records.map(reasonOf))?.name]; })
    },
    nptSheet(list)
  ];
}
