import { Ink, Writing, attr, drawnColour, esc, family, formatted, kid, kids, num, shortened, textWidth } from './printInk';

/** Draws the bar and line charts of the factory's reports from the figures saved in the file. All sizes are in points. */
interface TextLook extends Writing { colour: string; turn: number | null }

interface Series {
  name: string;
  values: Array<number | null>;
  names: string[];
  format: string;
  colour: string;
  element: Element;
}

const val = (e: Element | undefined, ...path: string[]) => attr(kid(e, ...path), 'val');

/** How a text is written: what the chart says for all, then the text's own */
function textLook(holder: Element | undefined, base: TextLook, ink: Ink): TextLook {
  const look = { ...base };
  const paragraph = kids(holder, 'p')[0];
  const rot = attr(kid(holder, 'bodyPr'), 'rot');
  if (rot && rot !== '-60000000') look.turn = Number(rot) / 60000;
  [kid(paragraph, 'pPr', 'defRPr'), kid(paragraph, 'r', 'rPr')].forEach(e => {
    if (!e) return;
    look.size = num(attr(e, 'sz'), look.size * 100) / 100;
    if (attr(e, 'b')) look.bold = attr(e, 'b') === '1';
    look.colour = drawnColour(e, ink) || look.colour;
    const font = attr(kid(e, 'latin'), 'typeface');
    if (font) look.font = font.startsWith('+mj') ? ink.major : font.startsWith('+mn') ? ink.minor : font;
  });
  return look;
}
const richText = (rich: Element | undefined): string[] => kids(rich, 'p').map(p => kids(p, 'r').map(r => kid(r, 't')?.textContent || '').join('')).filter(t => t.trim());

const write = (text: string, x: number, y: number, look: Pick<TextLook, 'size' | 'bold' | 'font' | 'colour'>, anchor: 'start' | 'middle' | 'end' = 'middle', turn = 0) =>
  `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-family="${family(look.font)}" font-size="${look.size}"${look.bold ? ' font-weight="700"' : ''} fill="${look.colour}" text-anchor="${anchor}"${turn ? ` transform="rotate(${turn} ${x.toFixed(2)} ${y.toFixed(2)})"` : ''}>${esc(text)}</text>`;
/** From the middle of a text's height down to the line it stands on */
const DROP = 0.35;

const outline = (e: Element | undefined, ink: Ink, colour: string, width: number) => {
  const own = drawnColour(e, ink) || colour;
  const dash = val(e, 'prstDash');
  const w = attr(e, 'w') ? Number(attr(e, 'w')) / 12700 : width;
  return own === 'none' ? '' : ` stroke="${own}" stroke-width="${w}"${dash === 'sysDash' ? ` stroke-dasharray="${3 * w} ${w}"` : dash === 'dashDot' ? ` stroke-dasharray="${4 * w} ${3 * w} ${w} ${3 * w}"` : ''}`;
};

/** The figures of a cache, with a gap where the sheet has nothing */
function points(holder: Element | undefined): string[] {
  const cache = kid(holder, 'numRef', 'numCache') || kid(holder, 'strRef', 'strCache');
  const out: string[] = Array.from({ length: num(val(cache, 'ptCount'), 0) }, () => '');
  kids(cache, 'pt').forEach(p => { out[Number(attr(p, 'idx'))] = kid(p, 'v')?.textContent || ''; });
  return out;
}

/** The ends and steps Excel would choose for figures up to `high` */
function scaleOf(axis: Element | undefined, high: number, room: number) {
  const fixed = (name: string) => { const v = val(axis, 'scaling', name); return v === '' ? null : Number(v); };
  const min = fixed('min') ?? 0;
  const top = fixed('max') ?? (high > min ? min + (high - min) * 1.05 : min + 1);
  const most = Math.max(2, Math.min(11, Math.floor(room / 18)));
  const rough = (top - min) / most;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const own = Number(val(axis, 'majorUnit')) || 0;
  const step = own > 0 && (top - min) / own <= most * 2 ? own : [1, 2, 5, 10].map(n => n * ten).find(n => n >= rough - 1e-9)!;
  return { min, max: fixed('max') ?? min + Math.ceil((top - min) / step - 1e-9) * step, step };
}

export function chartSvg(root: Element, shapes: Element | null, w: number, h: number, ink: Ink): string {
  const chart = kid(root, 'chart');
  const plot = kid(chart, 'plotArea');
  const plain: TextLook = textLook(kid(root, 'txPr'), { size: 10, bold: false, font: ink.minor, colour: '#000000', turn: null }, ink);
  const out: string[] = [];
  const own = kid(root, 'spPr');
  out.push(`<rect x="0.5" y="0.5" width="${(w - 1).toFixed(2)}" height="${(h - 1).toFixed(2)}" fill="${drawnColour(own, ink) || '#ffffff'}"${outline(kid(own, 'ln'), ink, '#868686', 0.75)}/>`);

  // ---------- figures ----------
  const axes = new Map(Array.from(plot?.children || []).filter(e => /^(catAx|dateAx|valAx)$/.test(e.localName)).map(e => [val(e, 'axId'), e]));
  const groups = Array.from(plot?.children || []).filter(e => /^(barChart|lineChart)$/.test(e.localName)).map(e => {
    const ids = kids(e, 'axId').map(a => axes.get(attr(a, 'val')));
    return {
      kind: e.localName, gap: num(val(e, 'gapWidth'), 150) / 100, overlap: num(val(e, 'overlap'), 0) / 100,
      names: ids.find(a => a && a.localName !== 'valAx'), values: ids.find(a => a?.localName === 'valAx'),
      series: kids(e, 'ser').map((s): Series => {
        const order = Number(val(s, 'order'));
        const cache = kid(s, 'val', 'numRef', 'numCache');
        const line = kid(s, 'spPr', 'ln');
        const automatic = `#${ink.colours[`accent${(order % 6) + 1}`]}`;
        return {
          name: kid(s, 'tx', 'v')?.textContent || points(kid(s, 'tx')).join('') || '', element: s, format: kid(cache, 'formatCode')?.textContent || 'General',
          values: points(kid(s, 'val')).map(v => (v === '' ? null : Number(v))), names: points(kid(s, 'cat')),
          colour: (e.localName === 'lineChart' ? drawnColour(line, ink) : drawnColour(kid(s, 'spPr'), ink)) || automatic
        };
      })
    };
  });
  const all = groups.flatMap(g => g.series);
  const count = Math.max(1, ...all.map(s => s.values.length));
  const names = all.find(s => s.names.some(Boolean))?.names || [];
  const [nameAxis, valueAxis] = [groups[0]?.names, groups[0]?.values];
  const highOf = (axis: Element | undefined) => Math.max(0, ...groups.filter(g => g.values === axis).flatMap(g => g.series.flatMap(s => s.values.map(v => v ?? 0))));

  // ---------- where everything goes ----------
  const placed = (e: Element | undefined) => {
    const m = kid(e, 'layout', 'manualLayout');
    return m ? { x: num(val(m, 'x'), 0) * w, y: num(val(m, 'y'), 0) * h, w: num(val(m, 'w'), 0) * w, h: num(val(m, 'h'), 0) * h } : null;
  };
  const title = kid(chart, 'title');
  const titleText = richText(kid(title, 'tx', 'rich'));
  const titleLook = textLook(kid(title, 'tx', 'rich'), { ...plain, size: 18, bold: true }, ink);
  const legend = kid(chart, 'legend');
  const legendLook = textLook(kid(legend, 'txPr'), plain, ink);
  const below = val(legend, 'legendPos') === 'b';
  const nameLook = textLook(kid(nameAxis, 'txPr'), plain, ink);
  const valueLook = textLook(kid(valueAxis, 'txPr'), plain, ink);
  const longest = Math.max(0, ...names.map(n => textWidth(n, nameLook)));
  const area = placed(plot) || (() => {
    const top = titleText.length > 0 && val(title, 'overlay') !== '1' ? titleLook.size * 1.2 * titleText.length + 14 : 12;
    const side = textWidth('00.00', valueLook) + 14 + (kid(valueAxis, 'title') ? 14 : 0);
    const right = groups.length > 1 ? side : legend && !below ? Math.max(...all.map((s, i) => textWidth(s.name || `Series${i + 1}`, legendLook))) + 26 : 12;
    const slot = (w - side - right) / count;
    const foot = (nameLook.turn === -90 || (nameLook.turn === null && longest > slot) ? longest : nameLook.size) + 12 + (legend && below ? legendLook.size * 1.2 + 12 : 0);
    return { x: side, y: top, w: w - side - right, h: h - top - foot };
  })();
  const slot = area.w / count;
  const scales = new Map(groups.map(g => [g.values, scaleOf(g.values, highOf(g.values), area.h)]));
  const height = (axis: Element | undefined, v: number) => {
    const s = scales.get(axis)!;
    return area.y + area.h - (Math.min(s.max, Math.max(s.min, v)) - s.min) / (s.max - s.min) * area.h;
  };

  // ---------- axes ----------
  groups.forEach((g, i) => {
    const s = scales.get(g.values)!;
    const look = textLook(kid(g.values, 'txPr'), plain, ink);
    const grid = kid(g.values, 'majorGridlines');
    const hidden = val(g.values, 'delete') === '1';
    const format = attr(kid(g.values, 'numFmt'), 'formatCode') || 'General';
    for (let v = s.min; v <= s.max + s.step / 1000; v += s.step) {
      const y = height(g.values, v);
      if (grid) out.push(`<path d="M${area.x.toFixed(2)} ${y.toFixed(2)}h${area.w.toFixed(2)}" fill="none"${outline(kid(grid, 'spPr', 'ln'), ink, '#868686', 0.75)}/>`);
      if (hidden) continue;
      const text = formatted(Number(v.toFixed(6)), format);
      if (i === 0) out.push(write(text, area.x - 5, y + look.size * DROP, look, 'end'));
      // The second scale is the same as the first, so it is left out where the format has no room for it.
      else if (area.x + area.w + 5 + textWidth(text, look) <= w) out.push(write(text, area.x + area.w + 5, y + look.size * DROP, look, 'start'));
    }
    if (i === 0 && !hidden) out.push(`<path d="M${area.x.toFixed(2)} ${area.y.toFixed(2)}v${area.h.toFixed(2)}" fill="none"${outline(kid(g.values, 'spPr', 'ln'), ink, '#868686', 0.75)}/>`);
  });
  const base = area.y + area.h;
  out.push(`<path d="M${area.x.toFixed(2)} ${base.toFixed(2)}h${area.w.toFixed(2)}" fill="none"${outline(kid(nameAxis, 'spPr', 'ln'), ink, '#868686', 0.75)}/>`);
  const nameFormat = attr(kid(nameAxis, 'numFmt'), 'formatCode');
  // Names that do not fit side by side are turned.
  const upright = nameLook.turn === null || nameLook.turn === 0 ? (longest > slot * 0.98 ? -90 : 0) : nameLook.turn;
  const legendTop = legend && below ? (placed(legend)?.y ?? h - legendLook.size * 1.2 - 8) : h;
  const every = upright === 0 ? 1 : Math.max(1, Math.ceil((nameLook.size * 0.95) / slot));
  names.forEach((name, i) => {
    if (!name || i % every !== 0) return;
    const text = /mmm/.test(nameFormat) && Number(name) > 40000 ? formatted(Number(name), nameFormat) : name;
    const x = area.x + slot * (i + 0.5);
    out.push(upright === 0 ? write(text, x, base + nameLook.size + 4, nameLook) : write(shortened(text, legendTop - base - 6, nameLook), x + nameLook.size * DROP, base + 4, nameLook, 'end', -90));
  });

  // ---------- bars, lines and their figures ----------
  const label = (s: Series, i: number, x: number, y: number, inside: boolean) => {
    const labels = kid(s.element, 'dLbls');
    const v = s.values[i];
    if (v === null || val(labels, 'showVal') !== '1') return;
    const single = kids(labels, 'dLbl').find(l => val(l, 'idx') === String(i));
    const look = textLook(kid(single, 'txPr') || kid(labels, 'txPr'), plain, ink);
    const text = formatted(v, attr(kid(labels, 'numFmt'), 'formatCode') || s.format);
    const long = textWidth(text, look);
    const at = val(labels, 'dLblPos');
    const turned = look.turn === -90;
    const [wide, tall] = turned ? [look.size, long] : [long, look.size];
    const gap = inside ? 3 : 12;
    // The middle of the figure
    const middle = at === 'inEnd' ? y + tall / 2 + 3 : at === 'ctr' ? (y + base) / 2 : y - tall / 2 - gap;
    const plate = kid(single, 'spPr') || kid(labels, 'spPr');
    const colour = drawnColour(plate, ink);
    if (colour && colour !== 'none') out.push(`<rect x="${(x - wide / 2 - 2).toFixed(2)}" y="${(middle - tall / 2 - 2).toFixed(2)}" width="${(wide + 4).toFixed(2)}" height="${(tall + 4).toFixed(2)}" fill="${colour}"${outline(kid(plate, 'ln'), ink, 'none', 0.75)}/>`);
    out.push(turned ? write(text, x + look.size * DROP, middle, look, 'middle', -90) : write(text, x, middle + look.size * DROP, look));
  };
  groups.forEach(g => {
    if (g.kind === 'barChart') {
      const n = g.series.length;
      const bar = slot / (n - (n - 1) * g.overlap + g.gap);
      const from = (slot - bar * (n - (n - 1) * g.overlap)) / 2;
      g.series.forEach((s, k) => {
        const line = outline(kid(s.element, 'spPr', 'ln'), ink, 'none', 0.75);
        s.values.forEach((v, i) => {
          if (v === null) return;
          const x = area.x + slot * i + from + k * bar * (1 - g.overlap);
          const y = height(g.values, v);
          const single = kids(s.element, 'dPt').find(p => val(p, 'idx') === String(i));
          if (base - y > 0.01) out.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${bar.toFixed(2)}" height="${(base - y).toFixed(2)}" fill="${drawnColour(kid(single, 'spPr'), ink) || s.colour}"${line}/>`);
          label(s, i, x + bar / 2, y, true);
        });
      });
      return;
    }
    g.series.forEach(s => {
      const at = s.values.map((v, i) => (v === null ? null : { x: area.x + slot * (i + 0.5), y: height(g.values, v), i })).filter((p): p is { x: number; y: number; i: number } => p !== null);
      out.push(`<polyline points="${at.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')}" fill="none"${outline(kid(s.element, 'spPr', 'ln'), ink, s.colour, 2)}/>`);
      at.forEach(p => {
        const marker = kid(kids(s.element, 'dPt').find(d => val(d, 'idx') === String(p.i)), 'marker') || kid(s.element, 'marker');
        if (val(marker, 'symbol') !== 'none') out.push(`<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="${num(val(marker, 'size'), 7) / 2}" fill="${drawnColour(kid(marker, 'spPr'), ink) || s.colour}"${outline(kid(marker, 'spPr', 'ln'), ink, s.colour, 0.75)}/>`);
      });
      at.forEach(p => label(s, p.i, p.x, p.y, false));
    });
  });

  // ---------- titles and legend ----------
  if (titleText.length > 0) {
    const at = placed(title);
    const wide = Math.max(...titleText.map(t => textWidth(t, titleLook)));
    titleText.forEach((t, i) => out.push(write(t, at ? at.x + wide / 2 + 4 : w / 2, (at ? at.y + 3 : 6) + titleLook.size * (0.95 + i * 1.2), titleLook)));
  }
  [nameAxis, valueAxis].forEach((axis, i) => {
    const e = kid(axis, 'title');
    const text = richText(kid(e, 'tx', 'rich')).join(' ');
    if (!text) return;
    const look = textLook(kid(e, 'tx', 'rich'), { ...plain, bold: true }, ink);
    const at = placed(e);
    const long = textWidth(text, look);
    if (i === 0) out.push(write(text, at ? at.x + long / 2 : area.x + area.w / 2, at ? at.y + look.size : h - (legend && below ? legendLook.size * 1.2 + 10 : 0) - 6, look));
    else out.push(write(text, at ? at.x + look.size : 4 + look.size, at ? at.y + long / 2 : area.y + area.h / 2, look, 'middle', -90));
  });
  if (legend) {
    // Between two months the factory's charts keep an empty series as a spacer; it has no name to show.
    const shown = all.map((s, i) => ({ colour: s.colour, name: s.name || (groups.length > 1 ? '' : `Series${i + 1}`) })).filter(s => s.name);
    const box = placed(legend);
    const key = legendLook.size * 0.55;
    const long = shown.map(s => textWidth(s.name, legendLook) + key + 14);
    const total = long.reduce((a, b) => a + b, 0);
    const column = box ? box.w < total && box.h > legendLook.size * 1.1 * shown.length : !below;
    let x = box ? box.x + Math.max(2, (box.w - (column ? Math.max(...long) : total)) / 2) : below ? (w - total) / 2 : area.x + area.w + 8;
    let y = box ? box.y + (box.h - (column ? (shown.length - 1) * legendLook.size * 1.25 : 0)) / 2 : below ? h - legendLook.size * 0.6 - 7 : area.y + area.h / 2;
    shown.forEach((s, i) => {
      out.push(`<rect x="${x.toFixed(2)}" y="${(y - key / 2).toFixed(2)}" width="${key.toFixed(2)}" height="${key.toFixed(2)}" fill="${s.colour}"/>`, write(s.name, x + key + 3, y + legendLook.size * DROP, legendLook, 'start'));
      if (column) y += legendLook.size * 1.25;
      else x += long[i];
    });
  }
  // Texts the factory laid over the chart
  kids(shapes, 'relSizeAnchor').forEach(a => {
    const at = (which: string, axis: string) => Number(kid(a, which, axis)?.textContent || 0);
    const [x, y, right, bottom] = [at('from', 'x') * w, at('from', 'y') * h, at('to', 'x') * w, at('to', 'y') * h];
    const svg = shapeSvg(kid(a, 'sp'), right - x, bottom - y, ink);
    if (svg) out.push(`<g transform="translate(${x.toFixed(2)} ${y.toFixed(2)})">${svg}</g>`);
  });
  return out.join('');
}

/** A text box. An empty one only covers something in Excel, so it is left out. */
export function shapeSvg(sp: Element | undefined, w: number, h: number, ink: Ink): string {
  const body = kid(sp, 'txBody');
  const lines = richText(body);
  if (lines.length === 0) return '';
  const look = textLook(body, { size: 11, bold: false, font: ink.minor, colour: '#000000', turn: null }, ink);
  const colour = drawnColour(kid(sp, 'spPr'), ink);
  const across = attr(kid(kids(body, 'p')[0], 'pPr'), 'algn');
  const anchor = across === 'ctr' ? 'middle' : across === 'r' ? 'end' : 'start';
  const x = anchor === 'middle' ? w / 2 : anchor === 'end' ? w - 6 : 6;
  const first = attr(kid(body, 'bodyPr'), 'anchor') === 'ctr' ? h / 2 - ((lines.length - 1) * look.size * 1.2) / 2 + look.size * DROP : look.size + 3;
  return `${colour ? `<rect width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${colour}"${outline(kid(sp, 'spPr', 'ln'), ink, 'none', 0.75)}/>` : ''}${lines.map((t, i) => write(t, x, first + i * look.size * 1.2, look, anchor)).join('')}`;
}
