import { strFromU8, unzipSync } from 'fflate';
import { CellValue, columnNumber } from './reportFile';
import { chartSvg, shapeSvg } from './printChart';
import { Ink, attr, cellColour, esc, family, formatted, inkFromTheme, kid, kids, lineWidth, num, parseXml, textWidth, wrapped } from './printInk';

/**
 * Draws the print area of an Excel file's sheets as pages, so that the browser prints the same sheet as Excel does.
 *
 * A browser cannot print an .xlsx file. The pages are made from the finished file itself, so the paper always shows
 * what the file holds. It knows what the factory's reports and the line report use, not everything Excel can do.
 */
export interface PrintPage {
  /** The sheet's name */
  sheet: string;
  svg: string;
  /** Paper, in points */
  width: number;
  height: number;
}

/** Excel's paper codes, in points, upright */
const PAPERS: Record<string, [number, number]> = { '1': [612, 792], '5': [612, 1008], '8': [841.9, 1190.6], '9': [595.3, 841.9] };
/** Printers leave about this much of the edge white */
const EDGE = 14;

type Border = Partial<Record<'left' | 'right' | 'top' | 'bottom', { style: string; colour: string }>>;
interface Look {
  format: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  colour: string;
  font: string;
  fill: string | null;
  border: Border;
  across: string;
  down: string;
  turn: number;
  /** Extra space at the start, in points */
  indent: number;
  wrap: boolean;
}
interface Box { x: number; y: number; w: number; h: number }

const BUILT_IN: Record<string, string> = { '0': 'General', '1': '0', '2': '0.00', '3': '#,##0', '4': '#,##0.00', '9': '0%', '10': '0.00%', '14': 'm/d/yyyy', '16': 'd-mmm' };

function readLooks(xml: string, ink: Ink): Look[] {
  const root = parseXml(xml);
  const formats = new Map(kids(kid(root, 'numFmts'), 'numFmt').map(f => [attr(f, 'numFmtId'), attr(f, 'formatCode')]));
  const fonts = kids(kid(root, 'fonts'), 'font').map(f => {
    const on = (name: string) => { const e = kid(f, name); return Boolean(e) && !/^(0|false|none)$/.test(attr(e, 'val')); };
    return { size: num(attr(kid(f, 'sz'), 'val'), 11), bold: on('b'), italic: on('i'), underline: on('u'), colour: cellColour(kid(f, 'color'), ink) || '#000000', font: attr(kid(f, 'name'), 'val') || 'Calibri' };
  });
  const fills = kids(kid(root, 'fills'), 'fill').map(f => {
    const p = kid(f, 'patternFill');
    return attr(p, 'patternType') === 'solid' ? cellColour(kid(p, 'fgColor'), ink) : null;
  });
  const borders = kids(kid(root, 'borders'), 'border').map(b => {
    const out: Border = {};
    (['left', 'right', 'top', 'bottom'] as const).forEach(side => {
      const e = kid(b, side);
      if (attr(e, 'style')) out[side] = { style: attr(e, 'style'), colour: cellColour(kid(e, 'color'), ink) || '#000000' };
    });
    return out;
  });
  return kids(kid(root, 'cellXfs'), 'xf').map(x => {
    const a = kid(x, 'alignment');
    const id = attr(x, 'numFmtId') || '0';
    return {
      ...(fonts[num(attr(x, 'fontId'), 0)] || fonts[0]),
      format: formats.get(id) || BUILT_IN[id] || 'General',
      fill: fills[num(attr(x, 'fillId'), 0)] ?? null,
      border: borders[num(attr(x, 'borderId'), 0)] || {},
      across: attr(a, 'horizontal') || 'general', down: attr(a, 'vertical') || 'bottom', turn: num(attr(a, 'textRotation'), 0), indent: num(attr(a, 'indent'), 0) * 6.75, wrap: attr(a, 'wrapText') === '1'
    };
  });
}

/** Where each column or row starts. Places count from 1, and the entry after the last is its end. */
const starts = (sizes: number[]): number[] => sizes.reduce((at, s) => [...at, at[at.length - 1] + s], [0]);

const cellAt = (ref: string): [number, number] => {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref)!;
  return [columnNumber(m[1]), Number(m[2])];
};
const areaOf = (range: string): [number, number, number, number] => {
  const [from, to = from] = range.split(':');
  return [...cellAt(from), ...cellAt(to)] as [number, number, number, number];
};

/** The text of a cell inside its box. Text that does not fit is cut, as on paper from Excel. */
function cellText(text: string, look: Look, box: Box, isNumber: boolean, free: { left: number; right: number }): string {
  const { size } = look;
  const pad = 1.6 + (look.across === 'left' ? look.indent : 0);
  const turned = look.turn === 90;
  const long = (turned ? box.h : box.w) - 2 * pad;
  const wide = turned ? box.w : box.h;
  const lines = text.split('\n').flatMap(t => (look.wrap ? wrapped(t, long, look) : [t]));
  const widths = lines.map(t => textWidth(t, look));
  const most = Math.max(...widths);
  const across = look.across === 'general' ? (isNumber ? 'right' : 'left') : look.across;
  const line = size * 1.2;
  const block = lines.length * line;
  // Along the writing direction, then from line to line
  const along = turned ? (look.down === 'top' ? 'end' : look.down === 'center' ? 'middle' : 'start') : across === 'center' ? 'middle' : across === 'right' ? 'end' : 'start';
  const stack = turned ? (across === 'center' ? 'middle' : across === 'right' ? 'end' : 'start') : look.down === 'center' ? 'middle' : look.down === 'top' ? 'start' : 'end';
  const first = stack === 'middle' ? (wide - block) / 2 : stack === 'start' ? 1 : wide - block - 0.8;
  const at = along === 'middle' ? long / 2 + pad : along === 'end' ? long + pad : pad;
  const tooWide = most > long + 0.5;
  const outside = tooWide && !turned && !look.wrap && !isNumber ? free : { left: 0, right: 0 };
  const style = `font-family="${family(look.font)}" font-size="${size}"${look.bold ? ' font-weight="700"' : ''}${look.italic ? ' font-style="italic"' : ''}${look.underline ? ' text-decoration="underline"' : ''} fill="${look.colour}" text-anchor="${along}"`;
  const body = lines.map((t, i) => `<text x="${at.toFixed(2)}" y="${(first + i * line + size * 0.95).toFixed(2)}" ${style}>${esc(t)}</text>`).join('');
  const inner = turned ? `<g transform="translate(0 ${box.h.toFixed(2)}) rotate(-90)">${body}</g>` : body;
  if (tooWide || block > wide + 1) {
    const x = box.x - outside.left;
    const w = box.w + outside.left + outside.right;
    return `<svg x="${x.toFixed(2)}" y="${box.y.toFixed(2)}" width="${w.toFixed(2)}" height="${box.h.toFixed(2)}" overflow="hidden"><g transform="translate(${outside.left.toFixed(2)} 0)">${inner}</g></svg>`;
  }
  return `<g transform="translate(${box.x.toFixed(2)} ${box.y.toFixed(2)})">${inner}</g>`;
}

const DASH: Record<string, string> = { hair: '0.6 0.9', dotted: '1 1', dashed: '3 1.5', dashDot: '3 1 1 1' };

export function workbookPages(file: Uint8Array, wanted: (sheet: string) => boolean = () => true, onA4 = false): PrintPage[] {
  const parts = unzipSync(file);
  const read = (path: string) => (parts[path] ? strFromU8(parts[path]) : '');
  const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
  const links = (path: string) => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const xml = read(`${folder(path)}_rels/${name}.rels`);
    return new Map(xml ? kids(parseXml(xml), 'Relationship').map(r => {
      const target = attr(r, 'Target');
      return [attr(r, 'Id'), target.startsWith('/') ? target.slice(1) : new URL(target, `http://x/${path}`).pathname.slice(1)];
    }) : []);
  };
  const book = parseXml(read('xl/workbook.xml'));
  const sheetPaths = links('xl/workbook.xml');
  const theme = read('xl/theme/theme1.xml');
  const ink = inkFromTheme(theme ? parseXml(theme) : null);
  const looks = readLooks(read('xl/styles.xml'), ink);
  const named = (which: string) => new Map(kids(kid(book, 'definedNames'), 'definedName').filter(n => attr(n, 'name') === `_xlnm.${which}`).map(n => [attr(n, 'localSheetId'), (n.textContent || '').replace(/^.*!/, '')]));
  const areas = named('Print_Area');
  const titles = named('Print_Titles');
  const pages: PrintPage[] = [];

  kids(kid(book, 'sheets'), 'sheet').forEach((entry, index) => {
    const name = attr(entry, 'name');
    if (!wanted(name)) return;
    const path = sheetPaths.get(entry.getAttribute('r:id') || '') || '';
    const root = parseXml(read(path));
    const rows = new Map(kids(kid(root, 'sheetData'), 'row').map(r => [Number(attr(r, 'r')), r]));
    const [c1, r1, c2, r2] = areaOf(areas.get(String(index)) || attr(kid(root, 'dimension'), 'ref') || `A1:A${Math.max(1, ...rows.keys())}`);

    // ---------- columns and rows, in points ----------
    const basic = kid(root, 'sheetFormatPr');
    const pixels = (width: number) => Math.trunc(((256 * width + Math.trunc(128 / 7)) / 256) * 7) * 0.75;
    const columns = kids(kid(root, 'cols'), 'col');
    const columnOf = (c: number) => columns.find(e => Number(attr(e, 'min')) <= c && c <= Number(attr(e, 'max')));
    const widths: number[] = [];
    // Drawings may reach a little past the print area.
    for (let c = 1; c <= c2 + 40; c++) {
      const e = columnOf(c);
      widths.push(attr(e, 'hidden') === '1' ? 0 : pixels(num(attr(e, 'width'), num(attr(basic, 'defaultColWidth'), 9.14))));
    }
    const heights: number[] = [];
    for (let r = 1; r <= r2 + 60; r++) heights.push(attr(rows.get(r), 'hidden') === '1' ? 0 : num(attr(rows.get(r), 'ht'), num(attr(basic, 'defaultRowHeight'), 15)));
    const left = starts(widths);
    const top = starts(heights);
    const X = (c: number) => left[c - 1] - left[c1 - 1];
    const Y = (r: number) => top[r - 1] - top[r1 - 1];

    // ---------- cells ----------
    const values = new Map<string, { value: CellValue; error: boolean }>();
    const lookAt = new Map<string, Look>();
    rows.forEach((row, r) => {
      if (r < r1 || r > r2) return;
      kids(row, 'c').forEach(cell => {
        const [c] = cellAt(attr(cell, 'r'));
        lookAt.set(`${c}|${r}`, looks[num(attr(cell, 's'), 0)] || looks[0]);
        const type = attr(cell, 't');
        const v = kid(cell, 'v')?.textContent ?? null;
        const text = type === 'inlineStr' ? Array.from(cell.getElementsByTagName('t'), t => t.textContent || '').join('') : null;
        const value = text ?? (v === null ? null : type === 'str' || type === 'e' ? v : Number(v));
        if (value !== null && value !== '') values.set(`${c}|${r}`, { value, error: type === 'e' });
      });
    });
    const look = (c: number, r: number): Look => lookAt.get(`${c}|${r}`) || looks[num(attr(rows.get(r), 'customFormat') === '1' ? attr(rows.get(r), 's') : attr(columnOf(c), 'style'), 0)] || looks[0];
    const merged = new Map<string, [number, number, number, number]>();
    kids(kid(root, 'mergeCells'), 'mergeCell').forEach(m => {
      const area = areaOf(attr(m, 'ref'));
      for (let r = area[1]; r <= area[3]; r++) for (let c = area[0]; c <= area[2]; c++) merged.set(`${c}|${r}`, area);
    });

    // ---------- pictures: charts and text boxes ----------
    const drawingPath = links(path).get(kid(root, 'drawing')?.getAttribute('r:id') || '');
    const charts = drawingPath ? links(drawingPath) : new Map<string, string>();
    const drawings: Array<Box & { svg: string }> = [];
    if (drawingPath) kids(parseXml(read(drawingPath)), 'twoCellAnchor').forEach(anchor => {
      const corner = (which: string) => {
        const e = kid(anchor, which);
        const n = (tag: string) => Number(kid(e, tag)?.textContent || 0);
        return [Math.min(left[n('col')] + n('colOff') / 12700, left[n('col') + 1]) - left[c1 - 1], Math.min(top[n('row')] + n('rowOff') / 12700, top[n('row') + 1]) - top[r1 - 1]];
      };
      const [x, y] = corner('from');
      const [right, bottom] = corner('to');
      const box = { x, y, w: right - x, h: bottom - y };
      const link = anchor.getElementsByTagNameNS('*', 'chart')[0]?.getAttribute('r:id');
      const chartPath = link ? charts.get(link) : undefined;
      const shapesPath = chartPath && Array.from(links(chartPath).values())[0];
      const svg = chartPath ? chartSvg(parseXml(read(chartPath)), shapesPath ? parseXml(read(shapesPath)) : null, box.w, box.h, ink) : shapeSvg(kid(anchor, 'sp'), box.w, box.h, ink);
      if (svg) drawings.push({ ...box, svg });
    });

    // ---------- pages ----------
    const setup = kid(root, 'pageSetup');
    const margins = kid(root, 'pageMargins');
    const flat = attr(setup, 'orientation') === 'landscape';
    const upright = PAPERS[onA4 ? '9' : attr(setup, 'paperSize')] || PAPERS['9'];
    const [paperW, paperH] = flat ? [upright[1], upright[0]] : upright;
    const margin = (side: string) => Math.max(EDGE, num(attr(margins, side), 0.5) * 72);
    const roomW = paperW - margin('left') - margin('right');
    const roomH = paperH - margin('top') - margin('bottom');
    const width = X(c2 + 1);
    const fit = attr(kid(root, 'sheetPr', 'pageSetUpPr'), 'fitToPage') === '1';
    const own = PAPERS[attr(setup, 'paperSize')] || PAPERS['9'];
    const scale = Math.min(roomW / width, fit ? 1 : (num(attr(setup, 'scale'), 100) / 100) * (onA4 ? Math.min(1, upright[1] / own[1]) : 1));
    const breaks = kids(kid(root, 'rowBreaks'), 'brk').map(b => Number(attr(b, 'id')) + 1).filter(r => r > r1 && r <= r2);
    // Rows that Excel repeats at the top of every page
    const [, t1, t2] = (/^\$?(\d+):\$?(\d+)$/.exec(titles.get(String(index)) || '') || [0, 0, 0]).map(Number);
    const repeats = (from: number) => t1 > 0 && from > t2;
    const repeatedH = (from: number) => (repeats(from) ? Y(t2 + 1) - Y(t1) : 0);
    const slices: Array<[number, number]> = [];
    [r1, ...breaks].forEach((from, i, all) => {
      const to = (all[i + 1] ?? r2 + 1) - 1;
      // A little too long for the paper is made to fit; much too long goes on to the next page.
      if ((Y(to + 1) - Y(from)) * scale <= roomH * 1.2) {
        slices.push([from, to]);
        return;
      }
      for (let start = from; start <= to;) {
        let end = start;
        while (end < to && (Y(end + 2) - Y(start) + repeatedH(start)) * scale <= roomH) end++;
        slices.push([start, end]);
        start = end + 1;
      }
    });

    /** Draws some rows. Empty when there is nothing on them. */
    const drawn = (from: number, to: number): string => {
      const [y0, y1] = [Y(from), Y(to + 1)];
      const fills = new Map<string, string>();
      const strokes = new Map<string, string>();
      const texts: string[] = [];
      const shown = drawings.filter(d => d.y < y1 && d.y + d.h > y0);
      const edge = (side: { style: string; colour: string } | undefined, x: number, y: number, dx: number, dy: number) => {
        if (!side) return;
        const key = `${side.style}|${side.colour}`;
        const add = (ox: number, oy: number) => strokes.set(key, `${strokes.get(key) || ''}M${(x + ox).toFixed(2)} ${(y + oy).toFixed(2)}${dx ? `h${dx.toFixed(2)}` : `v${dy.toFixed(2)}`}`);
        if (side.style !== 'double') add(0, 0);
        else [-0.9, 0.9].forEach(o => add(dx ? 0 : o, dx ? o : 0));
      };
      for (let r = from; r <= to; r++) for (let c = c1; c <= c2; c++) {
        const key = `${c}|${r}`;
        const area = merged.get(key);
        const l = look(c, r);
        const [x, y, w, h] = [X(c), Y(r), widths[c - 1], heights[r - 1]];
        if (w === 0 || h === 0) continue;
        const start = !area || (area[0] === c && area[1] === r);
        const box = area ? { x: X(area[0]), y: Y(area[1]), w: X(area[2] + 1) - X(area[0]), h: Y(area[3] + 1) - Y(area[1]) } : { x, y, w, h };
        if (start && l.fill) fills.set(l.fill, `${fills.get(l.fill) || ''}M${box.x.toFixed(2)} ${box.y.toFixed(2)}h${box.w.toFixed(2)}v${box.h.toFixed(2)}h${(-box.w).toFixed(2)}z`);
        if (!area || area[0] === c) edge(l.border.left, x, y, 0, h);
        if (!area || area[2] === c) edge(l.border.right, x + w, y, 0, h);
        if (!area || area[1] === r) edge(l.border.top, x, y, w, 0);
        if (!area || area[3] === r) edge(l.border.bottom, x, y + h, w, 0);
        const cell = start ? values.get(key) : undefined;
        if (!cell) continue;
        const isNumber = typeof cell.value === 'number';
        const text = formatted(cell.value!, l.format, box.w - 3, l);
        const free = { left: 0, right: 0 };
        if (!area && !isNumber) {
          const open = (n: number) => !values.has(`${n}|${r}`) && !merged.has(`${n}|${r}`);
          if (l.across !== 'right') for (let n = c + 1; n <= c2 && open(n); n++) free.right += widths[n - 1];
          if (l.across === 'center' || l.across === 'right') for (let n = c - 1; n >= c1 && open(n); n--) free.left += widths[n - 1];
        }
        texts.push(cellText(text, cell.error ? { ...l, across: 'center' } : l, box, isNumber, free));
      }
      if (texts.length === 0 && shown.length === 0) return '';
      const order = Array.from(strokes).sort((a, b) => lineWidth(a[0].split('|')[0]) - lineWidth(b[0].split('|')[0]));
      return Array.from(fills, ([colour, d]) => `<path d="${d}" fill="${colour}"/>`).join('') +
        order.map(([key, d]) => {
          const [style, colour] = key.split('|');
          return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${lineWidth(style)}"${DASH[style] ? ` stroke-dasharray="${DASH[style]}"` : ''}/>`;
        }).join('') +
        texts.join('') +
        shown.map(d => `<svg x="${d.x.toFixed(2)}" y="${d.y.toFixed(2)}" width="${d.w.toFixed(2)}" height="${d.h.toFixed(2)}" overflow="hidden">${d.svg}</svg>`).join('');
    };

    slices.forEach(([from, to]) => {
      const content = drawn(from, to);
      if (!content) return;
      const above = repeatedH(from);
      const height = Y(to + 1) - Y(from) + above;
      const s = Math.min(scale, roomH / height);
      const x = attr(kid(root, 'printOptions'), 'horizontalCentered') === '1' ? (paperW - width * s) / 2 : margin('left');
      // Half a line of the outer border lies outside the cells.
      const placed = (inner: string, first: number, y: number, h: number) =>
        `<svg x="${(x - 1.5).toFixed(2)}" y="${(margin('top') + y * s - 1.5).toFixed(2)}" width="${(width * s + 3).toFixed(2)}" height="${(h * s + 3).toFixed(2)}" overflow="hidden"><g transform="translate(1.5 1.5) scale(${s.toFixed(5)}) translate(0 ${(-Y(first)).toFixed(2)})">${inner}</g></svg>`;
      pages.push({
        sheet: name, width: paperW, height: paperH,
        svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${paperW} ${paperH}"><rect width="${paperW}" height="${paperH}" fill="#ffffff"/>` +
          `${repeats(from) ? placed(drawn(t1, t2), t1, 0, above) : ''}${placed(content, from, above, height - above)}</svg>`
      });
    });
  });
  return pages;
}

const ROOT = 'nfl-print';

/** Opens the browser's own print window with these pages alone. */
export function printPages(pages: PrintPage[]): void {
  document.getElementById(ROOT)?.remove();
  const sizes = Array.from(new Set(pages.map(p => `${p.width} ${p.height}`)));
  const root = document.createElement('div');
  root.id = ROOT;
  root.innerHTML = `<style>
    @media screen { #${ROOT} { display: none; } }
    ${sizes.map((size, i) => {
      const [w, h] = size.split(' ');
      // The first size also counts for browsers that know one page size only.
      return `${i === 0 ? `@page { size: ${w}pt ${h}pt; margin: 0; }` : ''} @page ${ROOT}${i} { size: ${w}pt ${h}pt; margin: 0; } #${ROOT} .size${i} { page: ${ROOT}${i}; } #${ROOT} .size${i} > svg { height: ${Number(h) - 1.5}pt; }`;
    }).join('\n')}
    @media print {
      html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; background: #fff !important; }
      body > *:not(#${ROOT}) { display: none !important; }
      #${ROOT} { display: block; }
      #${ROOT} .page { break-after: page; break-inside: avoid; overflow: hidden; }
      #${ROOT} .page:last-child { break-after: auto; }
      #${ROOT} .page > svg { display: block; width: 100%; max-height: 99.8vh; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>${pages.map(p => `<div class="page size${sizes.indexOf(`${p.width} ${p.height}`)}">${p.svg}</div>`).join('')}`;
  document.body.appendChild(root);
  window.print();
  // A phone's print window reads the page after the call returns, so the pages stay until the page is used again.
  // Then they go, so that the browser's own Print prints what is on the screen.
  const events = ['pointerdown', 'keydown'];
  const clear = () => {
    root.remove();
    events.forEach(e => window.removeEventListener(e, clear, true));
  };
  events.forEach(e => window.addEventListener(e, clear, true));
}
