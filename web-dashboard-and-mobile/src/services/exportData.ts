import { FloorManpowerRecord, IncidentRecord, LineTargetConfig, MonthlyTargetConfig, ProductionEntryRecord, QualityEntryRecord, WeeklyQualityRecord } from '../types';
import { auditResultOf, floorMatches, hourLabelOfSlot, hourNoOfSlot, isFinishingUnit, lineDisplayName, nptName, qualityKindOf } from '../data/masterData';
import { CalculationEngine, dhakaDate } from './calculationEngine';
import { jobInHour, jobsOf, setupFromJobs } from './lineJobs';
import { Cell, Sheet } from './excelFile';

export interface ExportRecords {
  productions: ProductionEntryRecord[];
  qualities: QualityEntryRecord[];
  setups: LineTargetConfig[];
  incidents: IncidentRecord[];
  floorManpower: FloorManpowerRecord[];
  weekly: WeeklyQualityRecord[];
  monthly: MonthlyTargetConfig[];
}

export interface ExportChoice {
  from: string;
  to: string;
  floor: string;
  /** Empty for every line of the floor */
  lineId: string;
  /** Older targets, for a day whose own target was not saved */
  olderSetups: LineTargetConfig[];
}

const QUALITY_NAME = { END: 'End line', INLINE: 'In line', AUDIT: 'Audit' } as const;
const DATE = { title: 'Date', kind: 'date', width: 13 } as const;
const wide = (title: string, width: number) => ({ title, width });
const plain = (...titles: string[]) => titles.map(title => ({ title }));

const timeOf = (millis?: number | null): string =>
  millis ? `${dhakaDate(millis)} ${new Date(millis + 6 * 3600000).toISOString().slice(11, 16)}` : '';

/** Every sheet of the export. The day figures come from the dashboard's own calculation, so both always agree. */
export function exportSheets(all: ExportRecords, choice: ExportChoice): Sheet[] {
  const { from, to, floor, lineId } = choice;
  const within = (date: string) => date >= from && date <= to;
  const chosen = (r: { floor: string; lineId: string }) => floorMatches(r.floor, floor) && (!lineId || r.lineId === lineId);
  const order = <T extends { date: string; lineId: string; hourSlot?: string }>(list: T[]) =>
    [...list].sort((a, b) => a.date.localeCompare(b.date) || a.lineId.localeCompare(b.lineId, 'en', { numeric: true }) || (a.hourSlot || '').localeCompare(b.hourSlot || ''));

  const productions = order(all.productions.filter(p => within(p.date) && chosen(p)));
  const qualities = order(all.qualities.filter(q => within(q.date) && chosen(q)));
  const setups = order(all.setups.filter(s => within(s.date) && chosen(s)));
  const incidents = all.incidents.filter(i => within(dhakaDate(i.startTimeMillis)) && chosen(i)).sort((a, b) => a.startTimeMillis - b.startTimeMillis);

  // ---------- one row per line and day ----------
  const days = new Map<string, { date: string; lineId: string; floor: string; productions: ProductionEntryRecord[]; qualities: QualityEntryRecord[] }>();
  const dayOf = (r: { date: string; lineId: string; floor: string }) => {
    const key = `${r.date}|${r.lineId}`;
    if (!days.has(key)) days.set(key, { date: r.date, lineId: r.lineId, floor: r.floor, productions: [], qualities: [] });
    return days.get(key)!;
  };
  setups.forEach(dayOf);
  productions.forEach(p => dayOf(p).productions.push(p));
  qualities.filter(q => qualityKindOf(q) !== 'INLINE').forEach(q => dayOf(q).qualities.push(q));
  const targetsOf = new Map<string, LineTargetConfig[]>();
  [...setups, ...choice.olderSetups.filter(s => s.date < from)].forEach(s => targetsOf.set(s.lineId, [...(targetsOf.get(s.lineId) || []), s]));
  /** The target a line worked to on a day: its own, else the latest one before */
  const targetOn = (line: string, date: string) =>
    (targetsOf.get(line) || []).filter(s => s.date <= date && s.dailyTargetPcs > 0).sort((a, b) => b.date.localeCompare(a.date))[0];
  const daily: Cell[][] = order(Array.from(days.values())).map(d => {
    const setup = targetOn(d.lineId, d.date) || setupFromJobs({ lineId: d.lineId, floor: d.floor as LineTargetConfig['floor'], date: d.date }, []);
    const [line] = CalculationEngine.computeLineSummaries([setup], d.productions, d.qualities, [], d.date, 'Today', [], [setup]);
    const jobs = jobsOf(setup);
    const names = (pick: (j: (typeof jobs)[number]) => string) => Array.from(new Set(jobs.map(pick).filter(Boolean))).join(' + ');
    return [
      d.date, d.floor, lineDisplayName(d.lineId), names(j => j.jobNo), names(j => j.styleNo), names(j => j.item), setup.smv || null,
      setup.operatorsCount || null, setup.helpersCount || null, setup.dailyTargetPcs || null, d.productions.length || null, d.productions.length ? line.target || null : null,
      line.output, d.productions.length && line.target ? line.gap : null, line.achievementPct, line.efficiencyPct,
      line.checkedGarments || null, line.checkedGarments ? line.defectiveGarments : null, line.checkedGarments ? line.totalDefects : null, line.dhu,
      line.auditPassCount || line.auditFailCount ? line.auditPassCount ?? 0 : null, line.auditPassCount || line.auditFailCount ? line.auditFailCount ?? 0 : null, line.todayOqlPct
    ];
  });

  const place = (r: { date: string; floor: string; lineId: string }): Cell[] => [r.date, r.floor, lineDisplayName(r.lineId)];
  const checkOf = (q: QualityEntryRecord): Cell[] => [...place(q), hourLabelOfSlot(q.lineId, q.hourSlot), QUALITY_NAME[qualityKindOf(q)]];
  const share = (part: number, total: number) => (total > 0 ? Number(((part / total) * 100).toFixed(2)) : null);

  const sheets: Sheet[] = [
    {
      name: 'Daily summary',
      columns: [DATE, ...plain('Floor', 'Line', 'Job no'), wide('Style', 18), wide('Item', 20), ...plain('SMV', 'Operators', 'Helpers', 'Day target', 'Hours entered', 'Target of those hours', 'Output', 'Ahead / behind', 'Achieved %', 'Efficiency %', 'Checked', 'Defective', 'Defects', 'DHU %', 'Audit pass', 'Audit fail', 'OQL %')],
      rows: daily
    },
    {
      name: 'Targets',
      columns: [DATE, ...plain('Floor', 'Line', 'Job no', 'Buyer'), wide('Style', 18), wide('Item', 20), ...plain('SMV', 'Operators', 'Helpers', 'Finishing', 'Total manpower', 'Hours', 'Target %', 'Hourly target', 'Target of the job', 'Order qty', 'Input qty', 'Output before the app', 'Next job no', 'Next style', 'Next item', 'Next order qty')],
      rows: setups.flatMap(s => jobsOf(s).map(j => [
        ...place(s), j.jobNo, j.buyer, j.styleNo, j.item, j.smv || null, j.operators, j.helpers, j.finishing, j.operators + j.helpers + j.finishing, j.hours, j.targetPct || null,
        j.hourly, j.hourly * j.hours, j.orderQty || null, j.inputQty || null, j.earlierOutputQty || null,
        s.nextJob?.jobNo, s.nextJob?.styleNo, s.nextJob?.item, s.nextJob?.orderQty || null
      ]))
    },
    {
      name: 'Hourly production',
      columns: [DATE, ...plain('Floor', 'Line', 'Hour', 'Work', 'Job no'), wide('Style', 18), wide('Item', 20), ...plain('Output'), wide('Remarks', 28), wide('Entered by', 20), wide('Entered at', 18)],
      rows: productions.map(p => {
        const target = targetOn(p.lineId, p.date);
        const job = target && jobInHour(jobsOf(target), hourNoOfSlot(p.lineId, p.hourSlot) ?? 1, p);
        return [...place(p), hourLabelOfSlot(p.lineId, p.hourSlot), isFinishingUnit(p.lineId) ? 'Finishing' : 'Production', p.jobNo || job?.jobNo, p.styleNo || job?.styleNo, job?.item || p.styleNumber, p.outputQty, p.remarks, p.reportedBy, timeOf(p.timestamp)];
      })
    },
    {
      name: 'Hourly quality',
      columns: [DATE, ...plain('Floor', 'Line', 'Hour', 'Check', 'Checked', 'Defective', 'Defects', 'DHU %', 'Defective %', 'Audit result', 'Lot size', 'Sent for sewing repair', 'Received from sewing', 'Sent for spot', 'Received from spot'), wide('Remarks', 28), wide('Entered by', 20), wide('Entered at', 18)],
      rows: qualities.map(q => {
        const audit = qualityKindOf(q) === 'AUDIT';
        return [
          ...checkOf(q), q.checkedGarments, q.defectiveGarments, q.totalDefects, audit ? null : share(q.totalDefects, q.checkedGarments), share(q.defectiveGarments, q.checkedGarments),
          audit ? auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult) : null, q.lotSize, q.defectSent || null, q.defectReceived || null, q.spotSent || null, q.spotReceived || null, q.remarks, q.reportedBy, timeOf(q.timestamp)
        ];
      })
    },
    {
      name: 'Defects',
      columns: [DATE, ...plain('Floor', 'Line', 'Hour', 'Check'), wide('Defect', 30), ...plain('Quantity')],
      rows: qualities.flatMap(q => q.defects.filter(d => d.count > 0).map(d => [...checkOf(q), d.defectType, d.count]))
    },
    {
      name: 'Defective operators',
      columns: [DATE, ...plain('Floor', 'Line', 'Hour', 'Check'), wide('Operator', 24), wide('Operator ID', 14), wide('Process', 24), wide('Defect', 30), ...plain('Defects')],
      rows: qualities.flatMap(q => (q.defectiveOperators || []).map(o => [...checkOf(q), o.name, o.employeeId, o.process, o.defectType, o.defects]))
    },
    {
      name: 'NPT',
      columns: [DATE, ...plain('Floor', 'Line'), wide('Cause', 24), ...plain('Machine'), wide('Description', 32), wide('Started', 18), wide('Ended', 18), ...plain('Minutes', 'People affected', 'Status'), wide('Reported by', 20), wide('Solved by', 20), wide('Solution', 32)],
      rows: incidents.map(i => [
        dhakaDate(i.startTimeMillis), i.floor, lineDisplayName(i.lineId), nptName(i.category), i.machineRef, [i.description, i.reportedCause].filter(Boolean).join(' / '), timeOf(i.startTimeMillis), timeOf(i.endTimeMillis),
        Math.max(0, Math.round(((i.endTimeMillis || Date.now()) - i.startTimeMillis) / 60000)), i.affectedManpower, i.status, i.reportedBy, i.resolvedBy, i.resolutionNote
      ])
    }
  ];
  if (lineId) return sheets;

  // ---------- figures of a whole floor or the factory ----------
  const weekEnd = (start: string) => new Date(Date.parse(start) + 6 * 86400000).toISOString().slice(0, 10);
  sheets.push(
    {
      name: 'Floor manpower',
      columns: [DATE, ...plain('Floor', 'Machines', 'Machines running', 'Operators present', 'Helpers present', 'Operators on handwork'), wide('Entered by', 20)],
      rows: all.floorManpower.filter(m => within(m.date) && floorMatches(m.floor, floor)).sort((a, b) => a.date.localeCompare(b.date) || a.floor.localeCompare(b.floor))
        .map(m => [m.date, m.floor, m.totalMachines, m.machinesRunning, m.operatorsPresent, m.helpersPresent, m.operatorsOnHandwork, m.updatedBy])
    },
    {
      name: 'Weekly OQL',
      columns: [...plain('Week'), { title: 'Week starts', kind: 'date', width: 14 }, ...plain('BS OQL %', 'AQC OQL %', 'BS pass rate %', 'AQC pass rate %'), wide('Entered by', 20)],
      rows: all.weekly.filter(w => w.weekStartIso && w.weekStartIso <= to && weekEnd(w.weekStartIso) >= from).sort((a, b) => a.weekStartIso.localeCompare(b.weekStartIso))
        .map(w => [w.weekKey, w.weekStartIso, w.bsOqlPct, w.nflAqcPct, w.bsPassRatePct, w.nflAqcPassRatePct, w.lastUpdatedBy])
    },
    {
      name: 'Monthly data',
      columns: plain('Month', 'Floor', 'Line', 'Target efficiency %', 'Actual efficiency %', 'Target achieved %', 'Actual achieved %', 'Target DHU %', 'Actual DHU %', 'Target OQL %', 'Actual OQL %'),
      rows: all.monthly.filter(m => m.monthYear >= from.slice(0, 7) && m.monthYear <= to.slice(0, 7) && floorMatches(m.floor, floor)).sort((a, b) => a.monthYear.localeCompare(b.monthYear) || a.floor.localeCompare(b.floor) || a.lineId.localeCompare(b.lineId, 'en', { numeric: true }))
        .map(m => [m.monthYear, m.floor, m.lineId ? lineDisplayName(m.lineId) : 'Whole floor', m.targetEfficiencyPct, m.actualEfficiencyPct, m.targetAchievePct, m.actualAchievePct, m.targetDhuPct, m.actualDhuPct, m.targetOqlPct, m.actualOqlPct])
    }
  );
  return sheets;
}
