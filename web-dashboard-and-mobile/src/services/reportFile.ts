import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/**
 * Fills an empty Excel format and gives back an .xlsx file.
 *
 * The factory's reports keep their own look: only cell values, dates and chart figures are written, everything else
 * of the format stays byte for byte. Formulas stay formulas, and their results are worked out here as well, because a
 * phone or Excel's Protected View shows a file without working it out.
 */
export type CellValue = string | number | null;
interface FormatCell { style: string; value?: CellValue; formula?: string }
interface FormatRow { attributes: string; cells: Map<number, FormatCell> }

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
const encode = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const columnNumber = (name: string): number => [...name].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const columnName = (n: number): string => (n > 26 ? columnName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));
const split = (ref: string): [number, number] => {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
  return [columnNumber(m[1]), Number(m[2])];
};
/** Every cell of A1:C3, row by row */
const cellsOf = (range: string): string[] => {
  const [from, to = from] = range.replace(/\$/g, '').split(':');
  const [c1, r1] = split(from);
  const [c2, r2] = split(to);
  const out: string[] = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.push(`${columnName(c)}${r}`);
  return out;
};

/** One sheet of the file: the format's cells with what the app has written into them */
export class ReportSheet {
  rows = new Map<number, FormatRow>();
  private before = '';
  private after = '';
  /** A chart's cells when they are not the format's: the format's range, then the range to use */
  chartRanges: Array<[from: string, to: string]> = [];

  constructor(public name: string, public page: string, xml?: string) {
    if (xml === undefined) return;
    const start = xml.indexOf('<sheetData>') + 11;
    const end = xml.indexOf('</sheetData>');
    this.before = xml.slice(0, start);
    this.after = xml.slice(end);
    for (const [, attributes, body = ''] of xml.slice(start, end).matchAll(/<row ([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const cells = new Map<number, FormatCell>();
      for (const [, head, inner = ''] of body.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const formula = /<f>([\s\S]*?)<\/f>/.exec(inner);
        const text = /<t[^>]*>([\s\S]*?)<\/t>/.exec(inner);
        const number = /<v>([\s\S]*?)<\/v>/.exec(inner);
        cells.set(split(/r="([A-Z]+\d+)"/.exec(head)![1])[0], {
          style: /s="(\d+)"/.exec(head)?.[1] || '0',
          ...(formula ? { formula: decode(formula[1]) } : text ? { value: decode(text[1]) } : number ? { value: Number(number[1]) } : {})
        });
      }
      this.rows.set(Number(/r="(\d+)"/.exec(attributes)![1]), { attributes: attributes.replace(/\s*\br="\d+"/, '').replace(/\s*\bspans="[^"]*"/, ''), cells });
    }
  }

  copy(name: string): ReportSheet {
    const sheet = new ReportSheet(name, this.page);
    sheet.before = this.before;
    sheet.after = this.after;
    this.rows.forEach((row, r) => sheet.rows.set(r, { attributes: row.attributes, cells: new Map(Array.from(row.cells, ([c, cell]) => [c, { ...cell }])) }));
    return sheet;
  }

  cell(ref: string): FormatCell | undefined {
    const [c, r] = split(ref);
    return this.rows.get(r)?.cells.get(c);
  }

  /** Writes a value. Text is always text, also when it starts with "=". The cell keeps its look, or takes that of `like`. */
  set(ref: string, value: CellValue, like?: string): void {
    this.put(ref, { value }, like);
  }

  setFormula(ref: string, formula: string): void {
    this.put(ref, { formula });
  }

  private put(ref: string, what: { value?: CellValue; formula?: string }, like?: string): void {
    const [c, r] = split(ref);
    if (!this.rows.has(r)) this.rows.set(r, { attributes: '', cells: new Map() });
    const row = this.rows.get(r)!;
    const style = (like && this.cell(like)?.style) || row.cells.get(c)?.style || '0';
    row.cells.set(c, { style, ...what });
  }

  /** Every text of the sheet that is not a formula */
  rewrite(change: (text: string) => string): void {
    this.rows.forEach(row => row.cells.forEach(cell => { if (typeof cell.value === 'string') cell.value = change(cell.value); }));
  }

  xml(result: (ref: string) => CellValue | ReportError, first: boolean): string {
    const rows = Array.from(this.rows).sort((a, b) => a[0] - b[0]).map(([r, row]) => {
      const cells = Array.from(row.cells).sort((a, b) => a[0] - b[0]).map(([c, cell]) => {
        const ref = `${columnName(c)}${r}`;
        const head = `<c r="${ref}" s="${cell.style}"`;
        if (cell.formula !== undefined) {
          const v = result(ref);
          const f = `<f>${encode(cell.formula)}</f>`;
          if (v instanceof ReportError) return `${head} t="e">${f}<v>${v.message}</v></c>`;
          return typeof v === 'string' ? `${head} t="str">${f}<v>${encode(v)}</v></c>` : `${head}>${f}<v>${v ?? 0}</v></c>`;
        }
        if (typeof cell.value === 'number' && Number.isFinite(cell.value)) return `${head}><v>${cell.value}</v></c>`;
        return typeof cell.value === 'string' && cell.value !== '' ? `${head} t="inlineStr"><is><t xml:space="preserve">${encode(cell.value)}</t></is></c>` : `${head}/>`;
      });
      return `<row r="${r}"${row.attributes ? ` ${row.attributes}` : ''}>${cells.join('')}</row>`;
    });
    const lead = first ? this.before.replace('<sheetView ', '<sheetView tabSelected="1" ') : this.before;
    return lead + rows.join('') + this.after;
  }
}

/** An Excel error, such as a division by zero. IFERROR catches it. */
export class ReportError extends Error {}
type Result = () => CellValue;

/** The few things the factory's formulas use: + - * / comparisons, SUM, AVERAGE, IF, IFERROR and cells of any sheet. */
class Formula {
  private at = 0;
  constructor(private text: string, private home: string, private cell: (sheet: string, ref: string) => CellValue) {}

  parse(): Result {
    const result = this.comparison();
    this.space();
    if (this.at < this.text.length) throw new Error(`Formula not understood: ${this.text}`);
    return result;
  }

  private space() { while (this.text[this.at] === ' ') this.at++; }
  private take(...options: string[]): string | null {
    this.space();
    const found = options.find(o => this.text.startsWith(o, this.at));
    if (found) this.at += found.length;
    return found ?? null;
  }
  private match(pattern: RegExp): RegExpExecArray | null {
    this.space();
    const m = pattern.exec(this.text.slice(this.at));
    if (m) this.at += m[0].length;
    return m;
  }

  static number(v: CellValue): number {
    if (v === null) return 0;
    if (typeof v === 'number') return v;
    if (v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    throw new ReportError('#VALUE!');
  }

  private comparison(): Result {
    let left = this.sum();
    for (let sign = this.take('<=', '>=', '<>', '=', '<', '>'); sign; sign = this.take('<=', '>=', '<>', '=', '<', '>')) {
      const [a, b, s] = [left, this.sum(), sign];
      left = () => {
        const [x, y] = [a() ?? 0, b() ?? 0];
        return Number(s === '=' ? x === y : s === '<>' ? x !== y : s === '<' ? x < y : s === '>' ? x > y : s === '<=' ? x <= y : x >= y);
      };
    }
    return left;
  }
  private sum(): Result {
    let left = this.product();
    for (let sign = this.take('+', '-'); sign; sign = this.take('+', '-')) {
      const [a, b, s] = [left, this.product(), sign];
      left = () => (s === '+' ? Formula.number(a()) + Formula.number(b()) : Formula.number(a()) - Formula.number(b()));
    }
    return left;
  }
  private product(): Result {
    let left = this.unary();
    for (let sign = this.take('*', '/'); sign; sign = this.take('*', '/')) {
      const [a, b, s] = [left, this.unary(), sign];
      left = () => {
        const [x, y] = [Formula.number(a()), Formula.number(b())];
        if (s === '*') return x * y;
        if (y === 0) throw new ReportError('#DIV/0!');
        return x / y;
      };
    }
    return left;
  }
  private unary(): Result {
    if (this.take('+')) return this.unary();
    if (this.take('-')) {
      const a = this.unary();
      return () => -Formula.number(a());
    }
    if (this.take('(')) {
      const inner = this.comparison();
      this.close();
      return inner;
    }
    const text = this.match(/^"((?:[^"]|"")*)"/);
    if (text) return () => text[1].replace(/""/g, '"');
    const number = this.match(/^\d+(?:\.\d+)?/);
    if (number) return () => Number(number[0]);
    const name = this.match(/^(SUM|AVERAGE|IFERROR|IF)\(/);
    if (name) return this.call(name[1]);
    const cells = this.reference();
    if (!cells || cells.length !== 1) throw new Error(`Formula not understood: ${this.text}`);
    return cells[0];
  }
  private close() { if (!this.take(')')) throw new Error(`Formula not understood: ${this.text}`); }

  private reference(): Result[] | null {
    const m = this.match(/^(?:(?:'([^']+)'|(\w+))!)?(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)/);
    if (!m) return null;
    const sheet = m[1] || m[2] || this.home;
    return cellsOf(m[3]).map(ref => () => this.cell(sheet, ref));
  }

  private call(name: string): Result {
    if (name === 'IF' || name === 'IFERROR') {
      const parts = [this.comparison()];
      while (this.take(',')) parts.push(this.comparison());
      this.close();
      if (name === 'IF') return () => (Formula.number(parts[0]()) !== 0 ? parts[1]() : parts[2] ? parts[2]() : 0);
      return () => {
        try {
          return parts[0]();
        } catch (e) {
          if (e instanceof ReportError) return parts[1]();
          throw e;
        }
      };
    }
    // Texts in cells are passed over, as Excel does.
    const parts: Result[] = [];
    do {
      const start = this.at;
      const cells = this.reference();
      this.space();
      if (cells && /[,)]/.test(this.text[this.at] || '')) parts.push(...cells);
      else {
        this.at = start;
        const value = this.comparison();
        parts.push(() => Formula.number(value()));
      }
    } while (this.take(','));
    this.close();
    return () => {
      const numbers = parts.map(p => p()).filter((v): v is number => typeof v === 'number');
      const total = numbers.reduce((a, v) => a + v, 0);
      if (name === 'SUM') return total;
      if (numbers.length === 0) throw new ReportError('#DIV/0!');
      return total / numbers.length;
    };
  }
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const TYPE = 'application/vnd.openxmlformats-officedocument';
const relations = (list: Array<[kind: string, target: string]>) =>
  `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${list.map(([kind, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${kind}" Target="${target}"/>`).join('')}</Relationships>`;

/** An Excel day number as "2-Mar" */
const shortDay = (n: number) => {
  const d = new Date(Math.round((n - 25569) * 86400000));
  return `${d.getUTCDate()}-${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}`;
};

export class ReportBook {
  sheets: ReportSheet[] = [];
  /** Names of the two months compared in a chart: this one and the one before */
  months: [string, string] = ['', ''];
  private results = new Map<string, CellValue | ReportError>();
  private pages = new Map<string, ReportSheet>();

  constructor(private parts: Record<string, Uint8Array>) {}

  private part(path: string): string | null {
    return this.parts[path] ? strFromU8(this.parts[path]) : null;
  }

  /** Adds a sheet made from a page of the format */
  add(page: string, name: string): ReportSheet {
    if (!this.pages.has(page)) this.pages.set(page, new ReportSheet(page, page, this.part(`${page}/sheet.xml`)!));
    const sheet = this.pages.get(page)!.copy(name);
    this.sheets.push(sheet);
    return sheet;
  }

  /** The result of a cell. Ask only after the cells it needs are written: a result is worked out once. */
  value = (sheet: string, ref: string): CellValue => {
    const key = `${sheet}!${ref}`;
    if (!this.results.has(key)) {
      const cell = this.sheets.find(s => s.name === sheet)?.cell(ref);
      let result: CellValue | ReportError = cell?.value ?? null;
      if (cell?.formula !== undefined) {
        try {
          // A formula that only points at an empty cell shows 0.
          result = new Formula(cell.formula, sheet, this.value).parse()() ?? 0;
        } catch (e) {
          if (!(e instanceof ReportError)) throw e;
          result = e;
        }
      }
      this.results.set(key, result);
    }
    const known = this.results.get(key)!;
    if (known instanceof ReportError) throw known;
    return known;
  };

  private result(sheet: string, ref: string): CellValue | ReportError {
    try {
      return this.value(sheet, ref);
    } catch (e) {
      if (e instanceof ReportError) return e;
      throw e;
    }
  }

  /** The numbers a chart shows without being worked out again, and its scale where the format fixes one */
  private chart(xml: string, sheet: ReportSheet, change: (text: string) => string): string {
    const quoted = (name: string) => `'${name.replace(/'/g, "''")}'`;
    const numbers: number[] = [];
    let out = xml.replace(/\{SHEET\}/g, encode(quoted(sheet.name))).replace(/\{SUMMARY\}/g, 'Summary');
    sheet.chartRanges.forEach(([from, to]) => { out = out.split(from).join(to); });
    let series = 0;
    out = out.replace(/(<c:tx>\s*<c:v>)[^<]*(<\/c:v>)/g, (_, a, b) => a + encode(this.months[Math.min(series++, 1)]) + b);
    out = out.replace(/<c:f>([^<]*)<\/c:f><c:(num|str)Cache>([\s\S]*?)<\/c:\2Cache>/g, (_, f: string, kind: 'num' | 'str', inner: string) => {
      const [, name, range] = /^(?:'?(.*?)'?)!(.*)$/.exec(decode(f))!;
      const cells = cellsOf(range);
      const isDays = /d\\?-mmm/.test(inner);
      const points = cells.map((ref, i) => {
        const v = this.result(name, ref);
        if (v === null || v === '' || v instanceof ReportError || (kind === 'num' && typeof v !== 'number')) return '';
        if (typeof v === 'number' && kind === 'num' && !isDays) numbers.push(v);
        const text = kind === 'str' && typeof v === 'number' && v > 40000 ? shortDay(v) : String(v);
        return `<c:pt idx="${i}"><c:v>${encode(text)}</c:v></c:pt>`;
      });
      const lead = inner.replace(/<c:ptCount[^>]*\/>/, '');
      return `<c:f>${f}</c:f><c:${kind}Cache>${lead}<c:ptCount val="${cells.length}"/>${points.join('')}</c:${kind}Cache>`;
    });
    // The line chart's last point is the average, with its own colour.
    const last = /<c:lineChart>[\s\S]*?<c:val>[\s\S]*?<c:ptCount val="(\d+)"/.exec(out);
    if (last && /<c:dPt>/.test(out)) out = out.replace(/(<c:(?:dPt|dLbl)><c:idx val=")\d+"/g, `$1${Number(last[1]) - 1}"`);
    return change(this.scaled(out, numbers));
  }

  private scaled(xml: string, numbers: number[]): string {
    if (numbers.length === 0) return xml;
    const [low, high] = [Math.min(...numbers), Math.max(...numbers)];
    const fixed = (kind: string) => Array.from(xml.matchAll(new RegExp(`<c:${kind} val="([^"]+)"/>`, 'g')), m => Number(m[1]));
    const axes = Array.from(xml.matchAll(/<c:valAx>/g)).length;
    if (axes > 1 && high > 0) {
      // Two months side by side are compared on one scale.
      const top = Math.max(1, Math.ceil(high * 1.15));
      return xml.replace(/<c:valAx>[\s\S]*?<\/c:valAx>/g, axis => axis
        .replace(/<c:(?:max|min|majorUnit) val="[^"]*"\/>/g, '')
        .replace(/<c:orientation val="(\w+)"\/>/, `<c:orientation val="$1"/><c:max val="${top}"/><c:min val="0"/>`));
    }
    if (fixed('max').every(m => high <= m) && fixed('min').every(m => low >= m)) return xml;
    // The format's scale would cut a point off, so it is made just large enough, with room for the figure above it.
    return xml.replace(/<c:valAx>[\s\S]*?<\/c:valAx>/g, axis => axis
      .replace(/<c:(?:max|min|majorUnit) val="[^"]*"\/>/g, '')
      .replace(/<c:orientation val="(\w+)"\/>/, `<c:orientation val="$1"/><c:max val="${Math.ceil(high) + 1}"/><c:min val="${Math.floor(low)}"/>`));
  }

  /** The finished .xlsx. `change` rewrites the texts of drawings and charts, such as the month. */
  file(change: (text: string) => string): Uint8Array<ArrayBuffer> {
    const prints: Record<string, string> = JSON.parse(this.part('print.json')!);
    const out: Record<string, Uint8Array> = {};
    const types: Array<[string, string]> = [];
    const put = (path: string, content: string, type?: string) => {
      out[path] = strToU8(content);
      if (type) types.push([path, type]);
    };
    const texts = (xml: string, tag: string) => xml.replace(new RegExp(`(<${tag}(?: [^>]*)?>)([^<]*)(</${tag}>)`, 'g'), (_, a, text, b) => a + encode(change(decode(text))) + b);
    let drawings = 0;
    let charts = 0;
    let shapes = 0;
    this.sheets.forEach((sheet, i) => {
      put(`xl/worksheets/sheet${i + 1}.xml`, sheet.xml(ref => this.result(sheet.name, ref), i === 0), `${TYPE}.spreadsheetml.worksheet+xml`);
      const drawing = this.part(`${sheet.page}/drawing.xml`);
      if (!drawing) return;
      drawings += 1;
      put(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, relations([['drawing', `../drawings/drawing${drawings}.xml`]]));
      put(`xl/drawings/drawing${drawings}.xml`, texts(drawing, 'a:t'), `${TYPE}.drawing+xml`);
      const links: Array<[string, string]> = [];
      for (let n = 1; this.parts[`${sheet.page}/chart${n}.xml`]; n++) {
        charts += 1;
        links.push(['chart', `../charts/chart${charts}.xml`]);
        put(`xl/charts/chart${charts}.xml`, this.chart(this.part(`${sheet.page}/chart${n}.xml`)!, sheet, xml => texts(xml, 'a:t')), `${TYPE}.drawingml.chart+xml`);
        const extra = this.part(`${sheet.page}/shapes${n}.xml`);
        if (!extra) continue;
        shapes += 1;
        put(`xl/drawings/shapes${shapes}.xml`, texts(extra, 'a:t'), `${TYPE}.drawingml.chartshapes+xml`);
        put(`xl/charts/_rels/chart${charts}.xml.rels`, relations([['chartUserShapes', `../drawings/shapes${shapes}.xml`]]));
      }
      put(`xl/drawings/_rels/drawing${drawings}.xml.rels`, relations(links));
    });
    out['xl/styles.xml'] = this.parts['styles.xml'];
    out['xl/theme/theme1.xml'] = this.parts['theme.xml'];
    types.push(['xl/styles.xml', `${TYPE}.spreadsheetml.styles+xml`], ['xl/theme/theme1.xml', `${TYPE}.theme+xml`]);
    const quoted = (name: string) => `'${name.replace(/'/g, "''")}'`;
    put('xl/workbook.xml', `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><bookViews><workbookView activeTab="0" tabRatio="800"/></bookViews>` +
      `<sheets>${this.sheets.map((s, i) => `<sheet name="${encode(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
      `<definedNames>${this.sheets.map((s, i) => `<definedName name="_xlnm.Print_Area" localSheetId="${i}">${encode(quoted(s.name))}!${prints[s.page]}</definedName>`).join('')}</definedNames>` +
      '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>', `${TYPE}.spreadsheetml.sheet.main+xml`);
    put('xl/_rels/workbook.xml.rels', relations([...this.sheets.map((_, i): [string, string] => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml'], ['theme', 'theme/theme1.xml']]));
    put('_rels/.rels', relations([['officeDocument', 'xl/workbook.xml']]));
    put('[Content_Types].xml', `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `${types.map(([path, type]) => `<Override PartName="/${path}" ContentType="${type}"/>`).join('')}</Types>`);
    return zipSync(out) as Uint8Array<ArrayBuffer>;
  }
}

/** Reads the values of the asked sheets of an .xlsx file: sheet name, then cell, then value. */
export function readWorkbook(file: Uint8Array, wanted: (sheetName: string) => boolean): Map<string, Map<string, CellValue>> {
  const found = new Map<string, Map<string, CellValue>>();
  const names = unzipSync(file, { filter: f => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml)$/.test(f.name) });
  if (!names['xl/workbook.xml']) return found;
  const read = (path: string) => (names[path] ? strFromU8(names[path]) : '');
  const attribute = (text: string, name: string) => decode(new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(text)?.[1] || '');
  const targets = new Map(Array.from(read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship ([^>]*)\/>/g), m => [attribute(m[1], 'Id'), attribute(m[1], 'Target').replace(/^\/?(?:xl\/)?/, 'xl/')]));
  const sheets = Array.from(read('xl/workbook.xml').matchAll(/<sheet ([^>]*)\/>/g), m => ({ name: attribute(m[1], 'name'), path: targets.get(attribute(m[1], 'r:id')) || '' })).filter(s => wanted(s.name));
  const inner = (xml: string) => Array.from(xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g), m => decode(m[1])).join('');
  const shared = Array.from(read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g), m => inner(m[1]));
  const pages = unzipSync(file, { filter: f => sheets.some(s => s.path === f.name) });
  sheets.forEach(({ name, path }) => {
    const cells = new Map<string, CellValue>();
    if (pages[path]) for (const [, head, body] of strFromU8(pages[path]).matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      if (!body) continue;
      const type = attribute(head, 't');
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      const value = type === 'inlineStr' ? inner(body) : v === undefined ? null : type === 's' ? shared[Number(v)] ?? null : type === 'str' || type === 'e' ? decode(v) : Number(v);
      if (value !== null) cells.set(attribute(head, 'r'), value);
    }
    found.set(name, cells);
  });
  return found;
}
