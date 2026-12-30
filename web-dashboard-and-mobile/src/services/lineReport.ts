import { machineLabel } from '../data/nptData';
import { LineTargetConfig, QualityEntryRecord } from '../types';
import { QualityKind, auditResultOf, floorMatches, hourLabelOfSlot, hourNoOfSlot, hourOptionsForLine, lineDisplayName, nptName, qualityKindOf } from '../data/masterData';
import { CalculationEngine, dhakaDate } from './calculationEngine';
import { ExportRecords } from './exportData';
import { Cell, Look, PageCell, PageRow, pageFile } from './excelFile';
import { jobInHour, jobsOf, setupFromJobs, summarizeJobs } from './lineJobs';

/** One line's whole day on one page: production, in line, end line, audit, defects, operators and NPT together. */
export interface LineReportChoice {
  lineId: string;
  floor: LineTargetConfig['floor'];
  day: string;
  /** Older targets, for a day whose own target was not saved */
  olderSetups: LineTargetConfig[];
  preparedBy: string;
  demo?: boolean;
}

const NAVY = '002D62';
const BOX: Look = { boxed: true, across: 'center' };
const TEXT: Look = { boxed: true, across: 'left' };
const HEAD: Look = { boxed: true, across: 'center', bold: true, size: 9, fill: 'DCE6F2' };
const TOTAL: Look = { ...BOX, bold: true, fill: 'E2E8F0' };
const GROUPS = { production: 'C7DBF5', INLINE: 'D9EAD3', END: 'FCE8C5', AUDIT: 'E5DAF3' };
const RED = 'B91C1C';
const GREEN = '15803D';
const WIDTHS = [9.5, 8, 8, 8, 8.5, 9.5, 8, 7.5, 8.5, 9.5, 8, 7.5, 8, 8, 9.5, 8, 7.5];

const dotted = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)}`;
const clock = (millis?: number | null) => (millis ? new Date(millis + 6 * 3600000).toISOString().slice(11, 16) : '');
const pct = (part: number, total: number): Cell => (total > 0 ? (part / total) * 100 : null);
const sum = <T>(list: T[], pick: (x: T) => number) => list.reduce((a, x) => a + (pick(x) || 0), 0);

/** Makes the page as an Excel file. Returns null when the line has nothing on that day. */
export function lineReport(all: ExportRecords, choice: LineReportChoice): { name: string; file: Uint8Array<ArrayBuffer> } | null {
  const { lineId, day, floor } = choice;
  const own = <T extends { lineId: string; floor: string }>(r: T) => r.lineId === lineId && floorMatches(r.floor, floor);
  const productions = all.productions.filter(p => own(p) && p.date === day);
  const qualities = all.qualities.filter(q => own(q) && q.date === day);
  const incidents = all.incidents.filter(i => own(i) && dhakaDate(i.startTimeMillis) === day).sort((a, b) => a.startTimeMillis - b.startTimeMillis);
  if (productions.length + qualities.length + incidents.length === 0) return null;

  const saved = [...all.setups, ...choice.olderSetups].filter(s => s.lineId === lineId && s.date <= day && s.dailyTargetPcs > 0).sort((a, b) => b.date.localeCompare(a.date))[0];
  const setup = saved || setupFromJobs({ lineId, floor, date: day }, []);
  const jobs = saved ? jobsOf(saved) : [];
  // The same calculation as the dashboard, so that both always agree
  const [line] = CalculationEngine.computeLineSummaries([setup], productions, qualities, [], day, 'Today', [], [setup]);

  const rows: PageRow[] = [];
  /** Room for a text that needs more than one line */
  const lines = (cells: PageCell[]) => {
    let at = 0;
    return Math.max(1, ...cells.map(c => {
      const wide = sum(WIDTHS.slice(at, at += c.span || 1), w => w);
      return typeof c.value === 'string' ? Math.ceil((c.value.length * (c.look?.size === 9 ? 0.8 : 1)) / (wide - (c.look?.across === 'left' ? 1.5 : 0.7))) : 1;
    }));
  };
  const add = (cells: PageCell[], height?: number) => rows.push({ cells, height: height || 2 + 13 * lines(cells) });
  const gap = () => add([{ value: null }], 8);
  const section = (title: string) => {
    gap();
    add([{ value: title, span: 17, look: { bold: true, size: 11, colour: 'FFFFFF', fill: NAVY } }], 17);
  };
  /** A table whose columns are some cells wide */
  const table = (title: string, columns: Array<[title: string, span: number, across?: 'left']>, body: Cell[][]) => {
    section(title);
    add(columns.map(([value, span]) => ({ value, span, look: HEAD })));
    body.forEach(row => add(row.map((value, i) => ({ value, span: columns[i][1], look: columns[i][2] ? TEXT : typeof value === 'number' && !Number.isInteger(value) ? { ...BOX, decimals: true } : BOX }))));
  };

  // ---------- heading ----------
  add([{ value: 'Northern Fashions Ltd.', span: 17, look: { bold: true, size: 16, across: 'center' } }], 22);
  add([{ value: `Daily Line Report${choice.demo ? ' (DEMO)' : ''}`, span: 17, look: { bold: true, size: 12, across: 'center' } }], 17);
  add([
    { value: `Line : ${lineDisplayName(lineId)}  (${floor})`, span: 6, look: { bold: true, size: 13 } },
    { value: choice.preparedBy.trim() ? `Prepared By- ${choice.preparedBy.trim()}` : '', span: 5, look: { bold: true, across: 'center' } },
    { value: `Production Date : ${dotted(day)}`, span: 6, look: { bold: true, size: 13, across: 'right' } }
  ], 20);

  // ---------- the day in eight numbers ----------
  const of = (kind: QualityKind) => qualities.filter(q => qualityKindOf(q) === kind);
  const minutes = (i: (typeof incidents)[number]) => Math.max(0, Math.round(((i.endTimeMillis || Date.now()) - i.startTimeMillis) / 60000));
  const dhu = (list: QualityEntryRecord[]) => pct(sum(list, q => q.totalDefects), sum(list, q => q.checkedGarments));
  const audits = of('AUDIT').length > 0;
  const numbers: Array<[string, Cell]> = [
    ['Output / target', productions.length > 0 ? `${line.output ?? 0} / ${line.target || '-'}` : null], ['Achieved %', line.achievementPct], ['Efficiency %', line.efficiencyPct], ['NPT minutes', incidents.length > 0 ? sum(incidents, minutes) : null],
    ['In line DHU %', dhu(of('INLINE'))], ['End line DHU %', dhu(of('END'))], ['Audit pass / fail', audits ? `${line.auditPassCount ?? 0} / ${line.auditFailCount ?? 0}` : null], ['Audit OQL %', line.todayOqlPct]
  ];
  gap();
  add(numbers.map(([value], i) => ({ value, span: i === 0 ? 3 : 2, look: HEAD })));
  add(numbers.map(([, value], i) => ({ value: value ?? '-', span: i === 0 ? 3 : 2, look: { ...BOX, bold: true, size: 14, decimals: typeof value === 'number' && !Number.isInteger(value) } })), 22);

  if (jobs.length > 0) {
    table('Job', [['Job no', 2], ['Buyer', 2], ['Style', 2], ['Item', 3], ['SMV', 1], ['Operators', 1], ['Helpers', 1], ['Hours', 1], ['Target / hour', 1], ['Day target', 2], ['Order qty', 1]],
      jobs.map(j => [j.jobNo, j.buyer, j.styleNo, j.item, j.smv || null, j.operators || null, j.helpers || null, j.hours, j.hourly || null, j.hourly * j.hours || null, j.orderQty || null]));
  }

  // ---------- hour by hour ----------
  section('Hour by hour');
  add([
    { value: 'Hour', look: HEAD }, { value: 'Production', span: 3, look: { ...HEAD, fill: GROUPS.production } }, { value: 'In line', span: 4, look: { ...HEAD, fill: GROUPS.INLINE } },
    { value: 'End line', span: 4, look: { ...HEAD, fill: GROUPS.END } }, { value: 'Audit', span: 5, look: { ...HEAD, fill: GROUPS.AUDIT } }
  ]);
  const checks = ['Checked', 'Defective', 'Defects', 'DHU %'];
  add(['', 'Target', 'Output', '+ / -', ...checks, ...checks, 'Lot size', 'Sample', 'Defective', 'Result', 'OQL %'].map(value => ({ value, look: HEAD })));
  const planned = jobs.length > 0 ? summarizeJobs(jobs).hours : 0;
  const numberOf = (r: { hourSlot: string }) => hourNoOfSlot(lineId, r.hourSlot);
  const last = Math.max(planned, ...[...productions, ...qualities].map(r => numberOf(r) ?? 0));
  const names = hourOptionsForLine(lineId);
  const slots: Array<{ label: string; no: number | null; has: (r: { hourSlot: string }) => boolean }> = Array.from({ length: last }, (_, i) => ({ label: names[i]?.label || `${i + 1}`, no: i + 1, has: r => numberOf(r) === i + 1 }));
  // Older audits cover two hours and stand in a row of their own.
  Array.from(new Set([...productions, ...qualities].filter(r => numberOf(r) === null).map(r => hourLabelOfSlot(lineId, r.hourSlot)))).sort().forEach(label => slots.push({ label, no: null, has: r => numberOf(r) === null && hourLabelOfSlot(lineId, r.hourSlot) === label }));
  const n = (value: Cell, look: Look = BOX): PageCell => ({ value, look });
  const rate = (value: Cell, look: Look = BOX): PageCell => ({ value, look: { ...look, decimals: true } });
  const checked = (list: QualityEntryRecord[], look?: Look): PageCell[] => list.length === 0 ? checks.map(() => n(null, look)) :
    [n(sum(list, q => q.checkedGarments), look), n(sum(list, q => q.defectiveGarments), look), n(sum(list, q => q.totalDefects), look), rate(dhu(list), look)];
  const signed = (v: number, look: Look = BOX): PageCell => n(v, { ...look, colour: v < 0 ? RED : GREEN });
  slots.forEach(slot => {
    const made = productions.filter(slot.has);
    const target = slot.no !== null && jobs.length > 0 && slot.no <= Math.max(planned, made.length > 0 ? slot.no : 0) ? jobInHour(jobs, slot.no, made[0]).hourly || null : null;
    const output = made.length > 0 ? sum(made, p => p.outputQty) : null;
    const audit = of('AUDIT').filter(slot.has);
    const results = audit.map(q => auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult));
    const result = results.includes('FAIL') ? 'FAIL' : results.includes('PASS') ? 'PASS' : null;
    add([
      n(slot.label, { ...BOX, bold: true }), n(target), n(output), output !== null && target !== null ? signed(output - target) : n(null),
      ...checked(of('INLINE').filter(slot.has)), ...checked(of('END').filter(slot.has)),
      ...(audit.length === 0 ? Array.from({ length: 5 }, () => n(null)) : [
        n(sum(audit, q => q.lotSize || 0) || null), n(sum(audit, q => q.checkedGarments)), n(sum(audit, q => q.defectiveGarments)),
        n(result, { ...BOX, bold: true, colour: result === 'FAIL' ? RED : GREEN }), rate(pct(sum(audit, q => q.defectiveGarments), sum(audit, q => q.checkedGarments)))
      ])
    ]);
  });
  const audit = of('AUDIT');
  add([
    n('Total', TOTAL), n(productions.length > 0 ? line.target || null : null, TOTAL), n(productions.length > 0 ? line.output : null, TOTAL), productions.length > 0 && line.target ? signed(line.gap, TOTAL) : n(null, TOTAL),
    ...checked(of('INLINE'), TOTAL), ...checked(of('END'), TOTAL),
    n(sum(audit, q => q.lotSize || 0) || null, TOTAL), n(audits ? sum(audit, q => q.checkedGarments) : null, TOTAL), n(audits ? sum(audit, q => q.defectiveGarments) : null, TOTAL),
    n(audits ? `${line.auditPassCount ?? 0} / ${line.auditFailCount ?? 0}` : null, TOTAL), rate(line.todayOqlPct, TOTAL)
  ]);
  if (productions.length > 0 && line.target) add([{ value: 'The total target counts the hours with an output entry.', span: 17, look: { size: 8, colour: '475569' } }], 12);

  // ---------- defects, operators, NPT and remarks ----------
  const kinds: QualityKind[] = ['INLINE', 'END', 'AUDIT'];
  const defects = new Map<string, number[]>();
  kinds.forEach((kind, i) => of(kind).forEach(q => q.defects.filter(d => d.count > 0).forEach(d => {
    const counts = defects.get(d.defectType) || [0, 0, 0];
    counts[i] += d.count;
    defects.set(d.defectType, counts);
  })));
  if (defects.size > 0) {
    const found = Array.from(defects, ([name, counts]) => ({ name, counts, total: sum(counts, c => c) })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    // Two beside each other, so that the page stays short
    const half = Math.ceil(found.length / 2);
    const cells = (f?: (typeof found)[number]): Cell[] => (f ? [f.name, ...f.counts.map(c => c || null), f.total] : [null, null, null, null, null]);
    const numbers: Array<[string, number]> = [['In line', 1], ['End line', 1], ['Audit', 1], ['Total', 1]];
    table('Defects', [['Defect', 4, 'left'], ...numbers, ['Defect', 5, 'left'], ...numbers], found.slice(0, half).map((f, i) => [...cells(f), ...cells(found[half + i])]));
  }
  const kindName = { INLINE: 'In line', END: 'End line', AUDIT: 'Audit' };
  const label = (r: { hourSlot: string }) => hourLabelOfSlot(lineId, r.hourSlot);
  const inOrder = [...qualities].sort((a, b) => a.hourSlot.localeCompare(b.hourSlot));
  const operators = inOrder.flatMap(q => (q.defectiveOperators || []).map((o): Cell[] => [o.name, o.employeeId, o.process, o.defectType, `${kindName[qualityKindOf(q)]}, ${label(q)}`, o.defects]));
  if (operators.length > 0) table('Operators of the defects', [['Operator', 4, 'left'], ['ID', 2], ['Process', 4, 'left'], ['Defect', 4, 'left'], ['Found at', 2], ['Defects', 1]], operators);
  if (incidents.length > 0) {
    table('NPT', [['Started', 1], ['Ended', 1], ['Minutes', 1], ['Cause', 3, 'left'], ['Machine', 2], ['Description', 4, 'left'], ['People', 1], ['Status', 2], ['Solved by', 2]],
      incidents.map(i => [clock(i.startTimeMillis), clock(i.endTimeMillis), minutes(i), nptName(i.category), machineLabel(i), [i.description, i.reportedCause, i.resolutionNote].filter(Boolean).join(' / '), i.affectedManpower || null, i.status.charAt(0) + i.status.slice(1).toLowerCase().replace(/_/g, ' '), i.mechanicName || i.resolvedBy]));
  }
  const remarks = [...productions.map(p => ({ ...p, where: 'Production' })), ...inOrder.map(q => ({ ...q, where: kindName[qualityKindOf(q)] }))].filter(r => r.remarks?.trim());
  if (remarks.length > 0) table('Remarks', [['Hour', 2], ['Entry', 2], ['Remark', 10, 'left'], ['Entered by', 3]], remarks.map(r => [label(r), r.where, r.remarks, r.reportedBy]));

  return { name: `${choice.demo ? 'DEMO ' : ''}Line ${lineDisplayName(lineId)} Daily Report, ${dotted(day)}.xlsx`, file: pageFile(`Line ${lineDisplayName(lineId)}`.slice(0, 31).replace(/[[\]:*?/\\]/g, ' '), WIDTHS, rows, 3) };
}
