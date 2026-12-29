import { CellValue } from './reportFile';

/** Colours, texts and numbers for drawing an Excel sheet on paper. */
export const parseXml = (xml: string): Element => new DOMParser().parseFromString(xml, 'application/xml').documentElement;
export const kids = (e: Element | null | undefined, name: string): Element[] => Array.from(e?.children || []).filter(c => c.localName === name);
export const kid = (e: Element | null | undefined, ...path: string[]): Element | undefined => path.reduce<Element | undefined>((at, name) => (at ? kids(at, name)[0] : undefined), e || undefined);
export const attr = (e: Element | null | undefined, name: string): string => e?.getAttribute(name) || '';
export const num = (text: string, otherwise: number): number => (text !== '' && Number.isFinite(Number(text)) ? Number(text) : otherwise);
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The file's own colours and its two fonts */
export interface Ink { colours: Record<string, string>; major: string; minor: string }

const OFFICE = { dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47' };
export function inkFromTheme(theme: Element | null): Ink {
  const parts = kid(theme, 'themeElements');
  const colours: Record<string, string> = { ...OFFICE };
  Array.from(kid(parts, 'clrScheme')?.children || []).forEach(e => { colours[e.localName] = attr(e.children[0], 'lastClr') || attr(e.children[0], 'val') || '000000'; });
  const font = (which: string) => attr(kid(parts, 'fontScheme', which, 'latin'), 'typeface') || 'Calibri';
  return { colours, major: font('majorFont'), minor: font('minorFont') };
}

/** Excel's 64 numbered colours. The first eight are there twice. */
const NUMBERED = ('000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF ' +
  '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333').split(' ');
const THEME = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];

/** Changes how light a colour is, from 0 (black) to 1 (white) */
function lighter(hex: string, change: (light: number) => number): string {
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const light = (high + low) / 2;
  const span = high - low;
  const strength = span === 0 ? 0 : span / (1 - Math.abs(2 * light - 1));
  const hue = span === 0 ? 0 : high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
  const l = Math.min(1, Math.max(0, change(light)));
  const c = (1 - Math.abs(2 * l - 1)) * strength;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const rgb = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(hue) % 6];
  return rgb.map(v => Math.round((v + l - c / 2) * 255).toString(16).padStart(2, '0')).join('');
}

/** A colour of a cell, its border or its text */
export function cellColour(e: Element | undefined, ink: Ink): string | null {
  if (!e) return null;
  const tint = num(attr(e, 'tint'), 0);
  const index = num(attr(e, 'indexed'), 64);
  const base = attr(e, 'rgb') ? attr(e, 'rgb').slice(-6) : attr(e, 'theme') ? ink.colours[THEME[Number(attr(e, 'theme'))]] || '000000' : index === 65 ? 'FFFFFF' : index >= 64 ? '000000' : NUMBERED[index < 8 ? index : index - 8];
  return `#${tint === 0 ? base : lighter(base, l => (tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint))}`;
}

const SCHEME: Record<string, string> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
/** The colour in a drawing's solidFill. `none` where it says no colour, undefined where it says nothing. */
export function drawnColour(holder: Element | undefined, ink: Ink): string | undefined {
  if (kid(holder, 'noFill')) return 'none';
  const e = kid(holder, 'solidFill')?.children[0];
  if (!e) return undefined;
  const name = attr(e, 'val');
  const base = attr(e, 'lastClr') || (e.localName === 'schemeClr' ? ink.colours[SCHEME[name] || name] : name) || '000000';
  const change = (tag: string, otherwise: number) => num(attr(kid(e, tag), 'val'), otherwise * 100000) / 100000;
  const [mod, off, shade] = [change('lumMod', 1), change('lumOff', 0), change('shade', 1)];
  return `#${mod === 1 && off === 0 && shade === 1 ? base : lighter(base, l => l * mod * shade + off)}`;
}

export const lineWidth = (style: string): number => ({ hair: 0.35, dotted: 0.6, thin: 0.6, dashed: 0.6, double: 0.6, medium: 1.35, thick: 2.1 }[style] ?? 0.6);

// ---------- texts ----------

/** A font with a look-alike for devices that do not have it */
export const family = (font: string) => `'${font.replace(/['"<>&]/g, '')}', ${/times|cambria|georgia/i.test(font) ? 'serif' : "Carlito, Arial, sans-serif"}`;

export interface Writing { size: number; bold: boolean; italic?: boolean; font: string }
let measure: CanvasRenderingContext2D | null = null;
export function textWidth(text: string, w: Writing): number {
  measure = measure || document.createElement('canvas').getContext('2d')!;
  // Measured large: a browser rounds the widths of small letters.
  measure.font = `${w.italic ? 'italic ' : ''}${w.bold ? '700 ' : ''}100px ${family(w.font)}`;
  return (measure.measureText(text).width * w.size) / 100;
}

/** Cuts a text that is longer than its room, with dots at the end */
export function shortened(text: string, room: number, w: Writing): string {
  let cut = text;
  while (cut.length > 1 && textWidth(cut, w) > room) cut = `${cut.slice(0, cut.endsWith('…') ? -2 : -1).trimEnd()}…`;
  return cut;
}

/** Breaks a text at its spaces, and a word only when it is longer than the line */
export function wrapped(text: string, room: number, w: Writing): string[] {
  const lines: string[] = [];
  let line = '';
  text.split(/(?<=[\s/])/).forEach(word => {
    if (line && textWidth((line + word).trimEnd(), w) > room) {
      lines.push(line.trimEnd());
      line = '';
    }
    line += word;
    while (textWidth(line.trimEnd(), w) > room && line.trimEnd().length > 1) {
      let n = line.length - 1;
      while (n > 1 && textWidth(line.slice(0, n), w) > room) n--;
      lines.push(line.slice(0, n));
      line = line.slice(n);
    }
  });
  if (line.trim() || lines.length === 0) lines.push(line.trimEnd());
  return lines;
}

// ---------- numbers ----------

const day = (n: number) => new Date(Math.round((n - 25569) * 86400000));
const month = (d: Date) => d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });

/** A value as its number format shows it. Without a format a number loses decimals until it fits, as in Excel. */
export function formatted(value: Exclude<CellValue, null>, format: string, room?: number, w?: Writing): string {
  if (typeof value === 'string') return value;
  if (/d\\?-mmm(\\?-yyyy)?/.test(format)) return `${/dd/.test(format) ? String(day(value).getUTCDate()).padStart(2, '0') : day(value).getUTCDate()}-${month(day(value))}${/yyyy/.test(format) ? `-${day(value).getUTCFullYear()}` : ''}`;
  if (format === 'm/d/yyyy') return `${day(value).getUTCMonth() + 1}/${day(value).getUTCDate()}/${day(value).getUTCFullYear()}`;
  if (format !== 'General') {
    const digits = /0\.(0+)/.exec(format)?.[1].length || 0;
    const share = format.includes('%');
    const text = (share ? value * 100 : value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: format.includes(',') });
    return `${text === '-0' ? '0' : text}${share ? '%' : ''}`;
  }
  let text = String(Number(value.toPrecision(10)));
  for (let digits = 9; digits >= 0 && room !== undefined && w && text.includes('.') && textWidth(text, w) > room; digits--) text = String(Number(value.toFixed(digits)));
  return text.includes('e') ? String(Number(value.toFixed(4))) : text;
}
