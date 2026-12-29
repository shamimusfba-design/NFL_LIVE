import { unzipSync } from 'fflate';
import { LineTargetConfig, QualityEntryRecord } from '../types';
import { STANDARD_DEFECT_TYPES, auditResultOf, hourNoOfSlot, qualityKindOf } from '../data/masterData';
import { jobInHour, jobsOf } from './lineJobs';
import { CellValue, ReportBook, ReportSheet, columnName, readWorkbook } from './reportFile';

/**
 * The factory's own quality reports, filled from what is entered in the app: the daily end line inspection, the daily
 * end line OQL audit and the daily end line audit report. The empty formats are in public/report-formats, made from
 * the factory's files by tools/make-report-formats.py.
 */
export type CompanyReport = 'inspection' | 'oql' | 'audit';

export const COMPANY_REPORTS: Array<{ id: CompanyReport; label: string; note: string }> = [
  { id: 'inspection', label: 'End line inspection', note: 'Daily End-line Inspection Report, from the End line entries' },
  { id: 'oql', label: 'End line OQL audit', note: 'Daily End-line (OQL) Audit Report, from the Audit entries' },
  { id: 'audit', label: 'End line audit', note: 'Daily End-Line Audit Report, from the Audit entries and Target Setting' }
];

const FLOOR_LINES = [
  ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1A', 'D2A', 'D1B', 'D2B', 'E1A', 'E2A', 'E1B', 'E2B', 'F1A', 'F1B', 'G1A', 'G2A', 'G1B', 'G2B', 'H1A', 'H2A', 'H1B', 'H2B'],
  ['J1', 'J2', 'K1', 'K2', 'L1', 'L2', 'M1', 'M2', 'N1', 'N2', 'O1', 'O2', 'P1', 'P2', 'Q1A', 'Q1B', 'R1', 'R2'],
  ['S1', 'S2', 'T1', 'T2', 'U1A', 'U1B', 'V1A', 'V1B', 'W1A', 'W2A', 'W1B', 'W2B', 'X1', 'X2', 'Y1', 'Y2', 'Z1', 'Z2', 'ZA1A', 'ZA2A', 'ZA1B', 'ZA2B']
];
/** The same line under another name in the reports */
const OTHER_NAME: Record<string, string> = { B: 'B1', C: 'C1', FA: 'F1A', FB: 'F1B', UA: 'U1A', UB: 'U1B' };
/** Lines the reports have no row for. They take this row on a day its own line has nothing. */
const STANDS_IN: Record<string, string> = { U1: 'U1A', U2: 'U1B', Q1: 'Q1A', Q2: 'Q1B' };

const rowsFrom = (...starts: number[]) => new Map(FLOOR_LINES.flatMap((lines, f) => lines.map((line, i): [string, number] => [line, starts[f] + i])));
const GRID_ROWS = rowsFrom(5, 31, 51);
const AUDIT_ROWS = rowsFrom(4, 29, 48);
/** Sub total rows of the three floors, then the grand total */
const TOTALS = [29, 49, 73, 76];
const DEFECT_COLUMNS = STANDARD_DEFECT_TYPES.map((_, i) => columnName(i + 3));
const OTHERS = STANDARD_DEFECT_TYPES.length - 1;
const plainName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const DEFECT_AT = new Map(STANDARD_DEFECT_TYPES.map((d, i) => [plainName(d), i]));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dotted = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)}`;
const nextDay = (iso: string) => new Date(Date.parse(iso) + 86400000).toISOString().slice(0, 10);
const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]}'${month.slice(2, 4)}`;
const monthBefore = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
const excelDay = (iso: string) => Date.parse(iso) / 86400000 + 25569;

/** What a line did in one day, for its row */
interface LineDay {
  defects: number[];
  checked: number;
  defective: number;
  lot: number;
  audits: number;
  pass: number;
  first: { checked: number; defects: number } | null;
  last: { hour: number; dhu: number } | null;
  buyers: Set<string>;
  styles: Set<string>;
}

export interface CompanyReportChoice {
  report: CompanyReport;
  /** Every day of the file. One day makes the daily sheet alone, a month makes the whole workbook. */
  days: string[];
  month: boolean;
  today: string;
  preparedBy: string;
  qualities: QualityEntryRecord[];
  setups: LineTargetConfig[];
  earlier?: EarlierMonths | null;
  /** Name of the only line in the file. Empty for every line. The records must be that line's already. */
  line?: string;
  demo?: boolean;
}

export interface CompanyReportFile {
  name: string;
  file: Uint8Array<ArrayBuffer>;
  /** Days that have entries */
  days: string[];
  /** Things the person should know before sending the report on */
  notes: string[];
}

/** Collects one day's records under the report's own line names. */
function dayOf(choice: CompanyReportChoice, date: string, note: (kind: string, item: string, count?: number) => void): Map<string, LineDay> {
  const wanted = choice.report === 'inspection' ? 'END' : 'AUDIT';
  const records = choice.qualities.filter(q => q.date === date && /^Sew/.test(q.floor) && qualityKindOf(q) === wanted && q.checkedGarments > 0);
  const own = new Set(records.map(q => OTHER_NAME[q.lineId] || q.lineId));
  const lines = new Map<string, LineDay>();
  records.forEach(q => {
    let line = OTHER_NAME[q.lineId] || q.lineId;
    const instead = STANDS_IN[line];
    if (instead && !own.has(instead)) {
      note('instead', `${line} is in the row of ${instead}`);
      line = instead;
    }
    if (!GRID_ROWS.has(line)) {
      note('noRow', line, q.checkedGarments);
      return;
    }
    if (!lines.has(line)) lines.set(line, { defects: DEFECT_COLUMNS.map(() => 0), checked: 0, defective: 0, lot: 0, audits: 0, pass: 0, first: null, last: null, buyers: new Set(), styles: new Set() });
    const day = lines.get(line)!;
    day.checked += q.checkedGarments;
    day.defective += q.defectiveGarments;
    q.defects.forEach(d => { day.defects[DEFECT_AT.get(plainName(d.defectType)) ?? OTHERS] += d.count; });
    const named = q.defects.reduce((a, d) => a + d.count, 0);
    const found = Math.max(q.totalDefects, q.defectiveGarments, named);
    if (found > named) {
      day.defects[OTHERS] += found - named;
      note('unnamed', line, found - named);
    }
    if (wanted !== 'AUDIT') return;
    const hour = hourNoOfSlot(q.lineId, q.hourSlot);
    day.audits += 1;
    if (auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult) === 'PASS') day.pass += 1;
    if (hour === 1) day.first = { checked: q.checkedGarments, defects: found };
    if (hour !== null && (!day.last || hour > day.last.hour)) day.last = { hour, dhu: (found / q.checkedGarments) * 100 };
    if (choice.report !== 'audit') return;
    if (q.lotSize) day.lot += q.lotSize;
    else note('noLot', line);
    const setup = choice.setups.filter(s => s.lineId === q.lineId && s.date <= date).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const job = setup && jobInHour(jobsOf(setup), hour ?? 1);
    if (job?.buyer) day.buyers.add(job.buyer.trim());
    if (job?.styleNo || job?.jobNo) day.styles.add((job.styleNo || job.jobNo).trim());
    if (!job?.buyer || !job.styleNo) note('noStyle', line);
  });
  return lines;
}

/** A style such as 421 is a number in the report, 0421 or AB-12 is text. */
const asNumber = (text: string): CellValue => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : text || null);

function fillDay(sheet: ReportSheet, report: CompanyReport, lines: Map<string, LineDay>): void {
  const zeroAsEmpty = (n: number) => n || null;
  lines.forEach((d, line) => {
    if (report === 'audit') {
      const r = AUDIT_ROWS.get(line)!;
      sheet.set(`C${r}`, Array.from(d.buyers).join('/') || null);
      sheet.set(`D${r}`, asNumber(Array.from(d.styles).join('/')));
      sheet.set(`E${r}`, zeroAsEmpty(d.lot));
      sheet.set(`F${r}`, d.checked);
      sheet.set(`G${r}`, d.defects.reduce((a, c) => a + c, 0));
      sheet.set(`I${r}`, d.audits);
      sheet.set(`J${r}`, d.pass);
      sheet.set(`N${r}`, d.last?.dhu ?? null);
      sheet.set(`P${r}`, d.first?.checked ?? null);
      sheet.set(`Q${r}`, zeroAsEmpty(d.first?.defects ?? 0));
      return;
    }
    const r = GRID_ROWS.get(line)!;
    d.defects.forEach((count, i) => { if (count > 0) sheet.set(`${DEFECT_COLUMNS[i]}${r}`, count); });
    sheet.set(`AC${r}`, d.checked);
    sheet.set(`AD${r}`, d.defective);
  });
}

/** Copies a table to where a chart reads it, the largest first. */
function sorted(book: ReportBook, sheet: ReportSheet, from: string[], first: number, last: number, to: string[], at: number): void {
  const rows: CellValue[][] = [];
  for (let r = first; r <= last; r++) rows.push(from.map(c => book.value(sheet.name, `${c}${r}`)));
  rows.sort((a, b) => Number(b[1]) - Number(a[1])).forEach((row, i) => row.forEach((v, n) => sheet.set(`${to[n]}${at + i}`, v)));
}

const total = (book: ReportBook, sheet: string, ref: string) => Number(book.value(sheet, ref)) || 0;

// ---------- earlier months, from last month's report file ----------

/** 23 defects, pieces inspected and defective pieces */
type MonthFigures = number[];
export interface EarlierMonths {
  report: CompanyReport;
  fileName: string;
  year: number;
  /** "floor|month" (both from 0) */
  months: Record<string, MonthFigures>;
  /** The month the file itself is about */
  own: { month: string; totals: MonthFigures[]; lines: Record<string, number> } | null;
}

const FIGURES = [...DEFECT_COLUMNS, 'AC', 'AD'];
const YEAR_ROWS = [5, 31, 57];

export function readEarlierMonths(report: CompanyReport, fileName: string, file: Uint8Array): EarlierMonths {
  let book: ReturnType<typeof readWorkbook>;
  try {
    book = readWorkbook(file, name => /^(yearly|summary$|total summary$)/i.test(name.trim()));
  } catch {
    throw new Error('This is not an Excel file (.xlsx).');
  }
  const pages = Array.from(book);
  const yearly = pages.find(([name]) => /^yearly/i.test(name))?.[1];
  const title = String(yearly?.get('A2') || '');
  if (!yearly || (report === 'oql') !== /oql/i.test(title)) throw new Error(`This is not the ${COMPANY_REPORTS.find(r => r.id === report)!.label} report: its "Yearly" sheet was not found.`);
  const summary = pages.find(([name]) => /summary$/i.test(name.trim()))?.[1];
  const figures = (cells: Map<string, CellValue>, row: number): MonthFigures => FIGURES.map(c => Number(cells.get(`${c}${row}`)) || 0);
  const months: EarlierMonths['months'] = {};
  YEAR_ROWS.forEach((start, f) => MONTHS.forEach((_, m) => {
    const row = figures(yearly, start + 2 * m);
    if (row[OTHERS + 1] >= 1) months[`${f}|${m}`] = row;
  }));
  const named = /([A-Z][a-z]+)\s*'\s*(\d\d)/.exec(String(summary?.get('A2') || ''));
  const at = named ? MONTHS.indexOf(named[1]) : -1;
  const lines: Record<string, number> = {};
  if (summary) GRID_ROWS.forEach((row, line) => { if (Number(summary.get(`AC${row}`)) >= 1) lines[line] = Number(summary.get(`AH${row}`)) || 0; });
  return {
    report, fileName, months,
    year: 2000 + Number(/-\s*(\d\d)$/.exec(String(yearly.get('B5') || '').trim())?.[1] || named?.[2] || 0),
    own: summary && named && at >= 0 ? { month: `20${named[2]}-${String(at + 1).padStart(2, '0')}`, totals: TOTALS.map(r => figures(summary, r)), lines } : null
  };
}

/** A month's figures of a floor (0 to 2) or the factory (3) out of the earlier file */
function earlierFigures(earlier: EarlierMonths | null | undefined, month: string, floor: number): MonthFigures | null {
  if (!earlier) return null;
  if (earlier.own?.month === month && earlier.own.totals[floor][OTHERS + 1] >= 1) return earlier.own.totals[floor];
  if (earlier.year !== Number(month.slice(0, 4))) return null;
  const parts = (floor === 3 ? [0, 1, 2] : [floor]).map(f => earlier.months[`${f}|${Number(month.slice(5, 7)) - 1}`]).filter(Boolean);
  return parts.length > 0 ? FIGURES.map((_, i) => parts.reduce((a, p) => a + p[i], 0)) : null;
}

// ---------- the month's own sheets ----------

function fillYearly(book: ReportBook, summary: ReportSheet, month: string, earlier: EarlierMonths | null | undefined, title: string): void {
  const sheet = book.add('yearly', title);
  const at = Number(month.slice(5, 7)) - 1;
  const name = summary.name.includes(' ') ? `'${summary.name}'` : summary.name;
  YEAR_ROWS.forEach((start, f) => {
    if (total(book, summary.name, `AC${TOTALS[f]}`) >= 1) FIGURES.forEach(c => sheet.setFormula(`${c}${start + 2 * at}`, `${name}!${c}${TOTALS[f]}`));
    for (let m = 0; m < at; m++) {
      const figures = earlierFigures(earlier, `${month.slice(0, 4)}-${String(m + 1).padStart(2, '0')}`, f);
      if (figures) FIGURES.forEach((c, i) => sheet.set(`${c}${start + 2 * m}`, figures[i]));
    }
  });
  sorted(book, sheet, ['C', 'D'], 122, 144, ['H', 'I'], 123);
}

/** Factory and Sewing-1 to 3 of the OQL report: day by day, the highest defects and line by line, against last month */
function fillFloorCharts(book: ReportBook, summary: ReportSheet, days: string[], month: string, earlier: EarlierMonths | null | undefined): void {
  const before = monthBefore(month);
  const [thisMonth, lastMonth] = [month, before].map(m => MONTHS[Number(m.slice(5, 7)) - 1]);
  const twoDigits = (sheet: string, ref: string) => Number(total(book, sheet, ref).toFixed(2));
  const daily = (sheet: ReportSheet, floor: number, columns: [string, string], start: number): number => {
    let r = start;
    days.forEach(day => {
      const pieces = total(book, dotted(day), `AC${TOTALS[floor]}`);
      if (pieces < 1) return;
      sheet.set(`${columns[0]}${r}`, excelDay(day), `${columns[0]}${start}`);
      sheet.set(`${columns[1]}${r}`, twoDigits(dotted(day), `AH${TOTALS[floor]}`), `${columns[1]}${start}`);
      r += 1;
    });
    sheet.set(`${columns[0]}${r}`, 'AVG', `${columns[0]}${start}`);
    sheet.set(`${columns[1]}${r}`, twoDigits(summary.name, `AH${TOTALS[floor]}`), `${columns[1]}${start}`);
    return r;
  };
  const end = daily(summary, 3, ['K', 'L'], 95);
  // The Summary's own chart shows the days without the average.
  summary.chartRanges = ['K', 'L'].map((c): [string, string] => [`$${c}$94:$${c}$110`, `$${c}$95:$${c}$${Math.max(95, end - 1)}`]);

  ['Factory', 'Sewing-1', 'Sewing-2', 'Sewing-3'].forEach((title, i) => {
    const floor = i === 0 ? 3 : i - 1;
    const sheet = book.add(i === 0 ? 'factory' : `sewing${i}`, title);
    if (i === 0) sheet.chartRanges = ['K', 'L'].map((c): [string, string] => [`$${c}$95:$${c}$113`, `$${c}$95:$${c}$${end}`]);
    else {
      const last = daily(sheet, floor, ['Q', 'R'], 12);
      sheet.chartRanges = ['Q', 'R'].map((c): [string, string] => [`$${c}$12:$${c}$30`, `$${c}$12:$${c}$${last}`]);
    }
    const compare = (at: number, now: Array<[string, number]>, then: Array<[string, number]>) => {
      sheet.set(`R${at - 1}`, thisMonth);
      sheet.set(`T${at - 1}`, then.length > 0 ? lastMonth : null);
      const largest = (list: Array<[string, number]>) => [...list].sort((a, b) => b[1] - a[1]);
      largest(now).forEach(([name, v], n) => {
        sheet.set(`Q${at + n}`, name, `Q${at}`);
        sheet.set(`R${at + n}`, v, `R${at}`);
        sheet.set(`T${at + n}`, then.find(([b]) => b === name)?.[1] ?? null, `T${at}`);
      });
    };
    const names = DEFECT_COLUMNS.map(c => String(book.value(summary.name, `${c}4`)));
    const old = earlierFigures(earlier, before, floor);
    compare(57, names.map((n, d) => [n, Number(book.value(summary.name, `${DEFECT_COLUMNS[d]}${TOTALS[floor] + 1}`))]), old ? names.map((n, d) => [n, (old[d] / old[OTHERS + 1]) * 100]) : []);
    if (i === 0) return;
    const lines = FLOOR_LINES[floor].filter(l => total(book, summary.name, `AC${GRID_ROWS.get(l)}`) >= 1);
    const oldLines = earlier?.own?.month === before ? Object.entries(earlier.own.lines) : [];
    compare(95, lines.map(l => [l, Number(book.value(summary.name, `AH${GRID_ROWS.get(l)}`))]), oldLines);
    const last = 94 + Math.max(1, lines.length);
    const formatEnd = [111, 107, 114][floor];
    ['Q', 'R', 'S', 'T'].forEach(c => sheet.chartRanges.push([`$${c}$95:$${c}$${formatEnd}`, `$${c}$95:$${c}$${last}`]));
  });
}

const FILE_NAMES: Record<CompanyReport, (when: string) => string> = {
  inspection: when => `Daily End Line Inspection Report, ${when}`,
  oql: when => `Daily End-line (OQL) Audit Report ${when}`,
  audit: when => `Daily End-Line Audit Report, ${when}`
};

/** Fills the format. Returns null when nothing was entered on these days. */
export function companyReport(format: Uint8Array, choice: CompanyReportChoice): CompanyReportFile | null {
  const { report, today } = choice;
  const found = new Map<string, Map<string, number>>();
  const note = (kind: string, item: string, count = 1) => {
    if (!found.has(kind)) found.set(kind, new Map());
    const items = found.get(kind)!;
    items.set(item, (items.get(item) || 0) + count);
  };
  const entered = choice.days.map((day): [string, Map<string, LineDay>] => [day, dayOf(choice, day, note)]).filter(([, lines]) => lines.size > 0);
  if (entered.length === 0) return null;
  const days = entered.map(([day]) => day).sort();
  const latest = days[days.length - 1];
  const month = latest.slice(0, 7);

  const book = new ReportBook(unzipSync(format));
  const signed = (text: string) => (/^\s*prepared by/i.test(text) && choice.preparedBy.trim() ? `${text}${text.endsWith(' ') ? '' : ' '}${choice.preparedBy.trim()}` : text);
  /** A page of one line says so beside the company's name, so that nobody takes it for the factory's report. */
  const titled = (text: string) => (choice.line ? text.replace(/^\s*(Northern Fashions Ltd\.?)\s*$/i, `$1 - Line ${choice.line}`) : text);
  /** Puts the right dates into a text of the format */
  const dated = (production: string, reported: string) => (text: string) => titled(signed(text))
    .replace(/(Production Date\s*:\s*)\d\d\.\d\d\.\d\d/, `$1${dotted(production)}`)
    .replace(/((?:Report|Last Up) Date[\s:-]*)\d\d\.\d\d\.\d\d/, `$1${dotted(reported)}`)
    .replace(new RegExp(`(${MONTHS.join('|')})'\\s?\\d\\d`), monthName(month))
    .replace(new RegExp(`^(${MONTHS.join('|')})-\\d\\d$`), `$1-${month.slice(2, 4)}`);

  // The newest day comes first, as in the factory's file.
  [...entered].sort((a, b) => (a[0] < b[0] ? 1 : -1)).forEach(([day, lines]) => {
    const sheet = book.add('day', dotted(day));
    sheet.rewrite(dated(day, day === today ? today : nextDay(day)));
    fillDay(sheet, report, lines);
    if (report === 'audit') return;
    const up = report === 'oql' ? 3 : 0;
    sorted(book, sheet, ['C', 'D'], 96 - up, 118 - up, ['F', 'G'], 96 - up);
    sorted(book, sheet, ['V', 'W', 'X'], 96 - up, 159 - up, ['Z', 'AA', 'AB'], 96 - up);
    sorted(book, sheet, ['D', 'E'], 122 - up, 144 - up, ['G', 'H'], 122 - up);
    sorted(book, sheet, ['C', 'D'], 168 - up, 190 - up, ['F', 'G'], 168 - up);
    sorted(book, sheet, ['R', 'S'], 168 - up, 190 - up, ['U', 'V'], 168 - up);
  });

  if (choice.month) {
    const summary = book.add('summary', report === 'inspection' ? 'Total Summary' : 'Summary');
    const everyDay = (ref: string, join: string) => days.map(d => `'${dotted(d)}'!${ref}`).join(join);
    summary.rows.forEach((row, r) => row.cells.forEach((cell, c) => { if (cell.formula === '#DAYS') cell.formula = everyDay(`${columnName(c)}${r}`, '+'); }));
    summary.rewrite(dated(latest, latest));
    if (report === 'audit') AUDIT_ROWS.forEach(r => summary.setFormula(`N${r}`, `IFERROR(AVERAGE(${everyDay(`N${r}`, ',')}),"")`));
    if (report === 'inspection') {
      sorted(book, summary, ['C', 'D'], 94, 116, ['I', 'J'], 94);
      sorted(book, summary, ['X', 'Y', 'Z'], 93, 156, ['R', 'S', 'T'], 95);
      sorted(book, summary, ['C', 'D'], 163, 185, ['H', 'I'], 163);
      sorted(book, summary, ['C', 'D'], 195, 217, ['H', 'I'], 195);
      if (!choice.line) fillYearly(book, summary, month, choice.earlier, 'Yearly End-Line Inspection');
    }
    if (report === 'oql') {
      sorted(book, summary, ['C', 'D'], 93, 115, ['F', 'G'], 93);
      sorted(book, summary, ['V', 'W', 'X'], 93, 156, ['Z', 'AA', 'AB'], 93);
      sorted(book, summary, ['C', 'D'], 163, 185, ['F', 'G'], 163);
      sorted(book, summary, ['R', 'S'], 163, 185, ['U', 'V'], 163);
      // The yearly sheet and the floors' charts are about the whole factory.
      if (!choice.line) {
        fillYearly(book, summary, month, choice.earlier, 'Yearly End-Line OQL Audit Repor');
        fillFloorCharts(book, summary, days, month, choice.earlier);
      }
    }
    book.sheets.filter(s => s.page === 'yearly').forEach(s => s.rewrite(dated(latest, latest)));
  }
  book.months = [monthName(month), monthName(monthBefore(month))];

  const list = (kind: string, show: (item: string, count: number) => string = item => item) => Array.from(found.get(kind) || [], ([item, count]) => show(item, count)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(', ');
  const sum = (kind: string) => Array.from(found.get(kind)?.values() || []).reduce((a, c) => a + c, 0);
  const notes = [
    found.has('noRow') && `The company format has no row for ${list('noRow', (line, pieces) => `line ${line} (${pieces} pieces)`)}. It is not in this file.`,
    found.has('instead') && `Line ${list('instead')}.`,
    found.has('unnamed') && `${sum('unnamed')} defects were saved without a name. They are under "Others": line ${list('unnamed', (line, n) => `${line} (${n})`)}.`,
    found.has('noLot') && `Lot size is missing in ${sum('noLot')} ${sum('noLot') === 1 ? 'audit' : 'audits'}: line ${list('noLot')}. Open the audit in Quick entry to add it.`,
    found.has('noStyle') && `Buyer or style is missing in Target Setting: line ${list('noStyle')}.`,
    choice.month && report !== 'audit' && !choice.line && !choice.earlier && month.slice(5) !== '01' && 'The Yearly sheet shows only this month. Choose last month\'s report file to bring the earlier months in.'
  ].filter((n): n is string => Boolean(n));

  return {
    name: `${choice.demo ? 'DEMO ' : ''}${FILE_NAMES[report](choice.month ? monthName(month) : dotted(latest))}${choice.line ? `, Line ${choice.line}` : ''}.xlsx`,
    file: book.file(dated(latest, latest)),
    days,
    notes
  };
}

/** The empty format, from the app's own files */
export async function loadFormat(report: CompanyReport): Promise<Uint8Array> {
  const answer = await fetch(`${import.meta.env.BASE_URL}report-formats/${report}.zip`);
  if (!answer.ok) throw new Error(`Format ${report}: ${answer.status}`);
  return new Uint8Array(await answer.arrayBuffer());
}
