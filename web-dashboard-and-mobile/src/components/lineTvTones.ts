/** One colour rule for the whole line TV: green is best, then yellow, then orange, red is worst. */
export type Tone = 'good' | 'fair' | 'warn' | 'bad' | '';

export const TONE_KEY: Array<{ tone: Tone; label: string }> = [
  { tone: 'good', label: 'Good' },
  { tone: 'fair', label: 'Fair' },
  { tone: 'warn', label: 'Weak' },
  { tone: 'bad', label: 'Bad' }
];

/** Factory limits: DHU below 4%, weekly OQL commitment 4.5%. */
export const DHU_LIMIT = 4;
export const OQL_LIMIT = 4.5;

/** Colour follows the number as it is shown: 64.97 reads 65.0%, so it has met a 65% target. */
const shown = (v: number) => Math.round(v * 10) / 10;

/** Production: more is better. Steps are the lowest value for green, yellow and orange. */
const moreIsBetter = (v: number | null, [good, fair, warn]: [number, number, number]): Tone =>
  v === null ? '' : shown(v) >= good ? 'good' : shown(v) >= fair ? 'fair' : shown(v) >= warn ? 'warn' : 'bad';

/** Quality: less is better. Steps are the highest value for green, yellow and orange. */
const lessIsBetter = (v: number | null, [good, fair, warn]: [number, number, number]): Tone =>
  v === null ? '' : v <= good ? 'good' : v <= fair ? 'fair' : v <= warn ? 'warn' : 'bad';

const share = (part: number | null, whole: number | null) => (part === null || !whole ? null : (part / whole) * 100);

export const perfTone = (pct: number | null) => moreIsBetter(pct, [95, 88, 80]);
export const effToneFor = (targetPct: number | null) => {
  const t = targetPct ?? 75;
  return (pct: number | null) => moreIsBetter(pct, [t, t * 0.925, t * 0.85]);
};
export const outputTone = (made: number | null, target: number | null) => perfTone(share(made, target));
/** Pieces needed per hour from now on, against the normal hourly target */
export const neededTone = (needed: number | null, hourly: number | null) => lessIsBetter(share(needed, hourly), [100, 110, 120]);

export const dhuTone = (pct: number | null) => lessIsBetter(pct, [DHU_LIMIT, 5, 6]);
export const oqlTone = (pct: number | null) => lessIsBetter(pct, [OQL_LIMIT, 5.5, 7]);
/** Pieces still out for repair, against all pieces sent so far */
export const balanceTone = (balance: number | null, sent: number | null): Tone =>
  balance === null ? '' : balance <= 0 ? 'good' : lessIsBetter(share(balance, sent) ?? 100, [0, 10, 20]);
export const auditTone = (result: 'PASS' | 'FAIL' | null): Tone => (result === null ? '' : result === 'PASS' ? 'good' : 'bad');
/** All of today's audits together: every one passed, up to 1 in 10 failed, up to 1 in 5, or more */
export const auditsTone = (pass: number, fail: number): Tone => (pass + fail === 0 ? '' : lessIsBetter((fail / (pass + fail)) * 100, [0, 10, 20]));

export const num = (v: number | null) => (v === null ? '—' : Math.round(v).toLocaleString('en-US'));
export const pc = (digits: number) => (v: number | null) => (v === null ? '—' : `${v.toFixed(digits)}%`);
export const pc1 = pc(1);
export const pc2 = pc(2);
