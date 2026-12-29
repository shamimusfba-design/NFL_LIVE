import { strToU8, zipSync } from 'fflate';

export type Cell = string | number | null | undefined;

/** One sheet of a workbook. A column of kind 'date' takes yyyy-mm-dd text and becomes a real Excel date. */
export interface Sheet {
  name: string;
  columns: Array<{ title: string; width?: number; kind?: 'date' }>;
  rows: Cell[][];
}

const xml = (text: string) =>
  text
    // Characters that an Excel file may not hold
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 0 -> A, 26 -> AA */
const columnName = (i: number): string => (i >= 26 ? columnName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

// Text goes in as text, so a remark that starts with "=" is never run as a formula.
const textCell = (ref: string, value: string, style: number) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;

function sheetXml(sheet: Sheet): string {
  const last = columnName(sheet.columns.length - 1);
  const head = sheet.columns.map((c, i) => textCell(`${columnName(i)}1`, c.title, 1)).join('');
  const body = sheet.rows.map((row, r) => {
    const cells = row.map((value, i) => {
      const ref = `${columnName(i)}${r + 2}`;
      if (value === null || value === undefined || value === '') return '';
      if (typeof value === 'number') return Number.isFinite(value) ? `<c r="${ref}"><v>${value}</v></c>` : '';
      const day = sheet.columns[i].kind === 'date' ? Date.parse(value) : NaN;
      return Number.isNaN(day) ? textCell(ref, value, 0) : `<c r="${ref}" s="2"><v>${day / 86400000 + 25569}</v></c>`;
    });
    return `<row r="${r + 2}">${cells.join('')}</row>`;
  });
  return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || Math.max(10, c.title.length + 4)}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData><row r="1">${head}</row>${body.join('')}</sheetData><autoFilter ref="A1:${last}${sheet.rows.length + 1}"/></worksheet>`;
}

/** Puts finished sheets and their styles together into an .xlsx file. */
function pack(sheets: Array<{ name: string; xml: string }>, styles: string, names = ''): Uint8Array<ArrayBuffer> {
  const parts: Record<string, string> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>` +
      `${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${names}</workbook>`,
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}` +
      `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${MAIN}">${styles}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  };
  sheets.forEach((s, i) => { parts[`xl/worksheets/sheet${i + 1}.xml`] = s.xml; });
  return zipSync(Object.fromEntries(Object.entries(parts).map(([path, text]) => [path, strToU8(text)]))) as Uint8Array<ArrayBuffer>;
}

const PLAIN = '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>';
const NO_FILLS = '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>';
const NO_BORDER = '<border><left/><right/><top/><bottom/><diagonal/></border>';

/** An .xlsx file with a coloured, fixed heading row and filters on every sheet. */
export function excelFile(sheets: Sheet[]): Uint8Array<ArrayBuffer> {
  // Styles: 0 plain, 1 heading, 2 date
  return pack(sheets.map(s => ({ name: s.name, xml: sheetXml(s) })),
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yyyy"/></numFmts>' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
    `<fills count="3">${NO_FILLS}<fill><patternFill patternType="solid"><fgColor rgb="FF002D62"/></patternFill></fill></fills>` +
    `<borders count="1">${NO_BORDER}</borders>${PLAIN}` +
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>');
}

/** How a cell of a laid out page looks. Colours are RRGGBB. */
export interface Look { bold?: boolean; size?: number; colour?: string; fill?: string; boxed?: boolean; across?: 'left' | 'center' | 'right'; decimals?: boolean }
/** `span` cells wide. A row's cells follow one another from column A. */
export interface PageCell { value?: Cell; span?: number; look?: Look }
export interface PageRow { height?: number; cells: PageCell[] }

/** An .xlsx file with one sheet made for paper: A4, lying, as wide as the paper. Row `repeated` stands at the top of every page. */
export function pageFile(name: string, widths: number[], rows: PageRow[], repeated: number): Uint8Array<ArrayBuffer> {
  const looks: Look[] = [{}];
  const styleOf = (look: Look = {}) => {
    const key = JSON.stringify(look);
    const at = looks.findIndex(l => JSON.stringify(l) === key);
    return at >= 0 ? at : looks.push(look) - 1;
  };
  const merges: string[] = [];
  const body = rows.map((row, r) => {
    let c = 0;
    const cells = row.cells.map(({ value, span = 1, look }) => {
      const style = styleOf(look);
      const ref = `${columnName(c)}${r + 1}`;
      if (span > 1) merges.push(`${ref}:${columnName(c + span - 1)}${r + 1}`);
      // The rest of a joined cell needs the style too, for its border.
      const rest = Array.from({ length: span - 1 }, (_, i) => `<c r="${columnName(c + i + 1)}${r + 1}" s="${style}"/>`).join('');
      c += span;
      if (value === null || value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return `<c r="${ref}" s="${style}"/>${rest}`;
      return (typeof value === 'number' ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : textCell(ref, value, style)) + rest;
    }).join('');
    return `<row r="${r + 1}" ht="${row.height || 15}" customHeight="1">${cells}</row>`;
  }).join('');
  const sheet = `${HEAD}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData>` +
    `${merges.length > 0 ? `<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<printOptions horizontalCentered="1"/>` +
    '<pageMargins left="0.3" right="0.3" top="0.35" bottom="0.35" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>';
  const line = (side: string) => `<${side} style="thin"><color rgb="FF94A3B8"/></${side}>`;
  const styles = `<fonts count="${looks.length}">${looks.map(l => `<font>${l.bold ? '<b/>' : ''}<sz val="${l.size || 10}"/><color rgb="FF${l.colour || '000000'}"/><name val="Calibri"/></font>`).join('')}</fonts>` +
    `<fills count="${looks.length + 2}">${NO_FILLS}${looks.map(l => (l.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${l.fill}"/></patternFill></fill>` : '<fill><patternFill patternType="none"/></fill>')).join('')}</fills>` +
    `<borders count="2">${NO_BORDER}<border>${['left', 'right', 'top', 'bottom'].map(line).join('')}<diagonal/></border></borders>${PLAIN}` +
    `<cellXfs count="${looks.length}">${looks.map((l, i) => `<xf numFmtId="${l.decimals ? 2 : 0}" fontId="${i}" fillId="${i + 2}" borderId="${l.boxed ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${l.across || 'left'}"${l.boxed && l.across === 'left' ? ' indent="1"' : ''} vertical="center" wrapText="1"/></xf>`).join('')}</cellXfs>`;
  const area = (ref: string) => `'${xml(name.replace(/'/g, "''"))}'!${ref}`;
  return pack([{ name, xml: sheet }], styles, `<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">${area(`$A$1:$${columnName(widths.length - 1)}$${rows.length}`)}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">${area(`$${repeated}:$${repeated}`)}</definedName></definedNames>`);
}

/** Hands a file to the browser's own download, on a computer or a phone. */
export function downloadFile(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const EXCEL_TYPE = `${TYPE}.sheet`;
