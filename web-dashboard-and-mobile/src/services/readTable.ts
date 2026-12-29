import { strFromU8, unzipSync } from 'fflate';

/** Why a file could not be read, in words for the person who chose it */
export class CannotRead extends Error {}

const childrenNamed = (el: Element | Document, name: string) => Array.from(el.getElementsByTagNameNS('*', name));
/** The text of a cell without the small reading help that some languages have in brackets of their own */
const textOf = (el: Element) => childrenNamed(el, 't').filter(t => (t.parentNode as Element).localName !== 'rPh').map(t => t.textContent || '').join('');
const columnNo = (ref: string) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function sheetsOfXlsx(file: Uint8Array): string[][][] {
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(file, { filter: f => /^xl\/(sharedStrings\.xml|worksheets\/[^/]+\.xml)$/i.test(f.name) });
  } catch {
    throw new CannotRead('This file could not be opened. Open it in Excel, save it as "Excel Workbook (.xlsx)" and choose that file.');
  }
  const xmlOf = (name: string) => new DOMParser().parseFromString(strFromU8(parts[name]), 'application/xml');
  const shared = Object.keys(parts).filter(n => /sharedStrings/i.test(n)).flatMap(n => childrenNamed(xmlOf(n), 'si').map(textOf));
  const sheetNo = (n: string) => Number(n.match(/(\d+)\.xml$/)?.[1] || 0);
  return Object.keys(parts).filter(n => /worksheets/i.test(n)).sort((a, b) => sheetNo(a) - sheetNo(b)).map(name =>
    childrenNamed(xmlOf(name), 'row').map(row => {
      const cells: string[] = [];
      childrenNamed(row, 'c').forEach(c => {
        const ref = c.getAttribute('r');
        const at = ref ? columnNo(ref) : cells.length;
        const type = c.getAttribute('t');
        const value = childrenNamed(c, 'v')[0]?.textContent || '';
        // A long number can be kept as 1.0234E+5
        cells[at] = type === 's' ? shared[Number(value)] || '' : type === 'inlineStr' ? textOf(c) : !type && /e/i.test(value) ? String(Number(value)) : value;
      });
      return Array.from(cells, v => v || '');
    }));
}

/** Text with commas, semicolons or tabs. A quoted cell may hold any of them, and a line break. */
function rowsOfText(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0];
  const mark = ['\t', ';', ','].find(m => first.includes(m)) || ',';
  const rows: string[][] = [[]];
  let cell = '', quoted = false;
  const endCell = () => { rows[rows.length - 1].push(cell); cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === mark) endCell();
    else if (c === '\n') { endCell(); rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  endCell();
  return rows;
}

/** The sheets of an Excel or CSV file as rows of text. */
export async function readTable(file: File): Promise<string[][][]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return sheetsOfXlsx(bytes);
  // The Excel format from before 2007, and files with a password
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new CannotRead('This is an old Excel file (.xls) or it has a password. Open it in Excel, save it as "Excel Workbook (.xlsx)" without a password and choose that file.');
  if (/\.(csv|txt|tsv)$/i.test(file.name)) {
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    return [rowsOfText(new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes))];
  }
  throw new CannotRead('Choose an Excel file (.xlsx) or a CSV file.');
}
