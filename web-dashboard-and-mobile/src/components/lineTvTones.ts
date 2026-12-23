/** One colour rule for the whole line TV: red, orange, light green, green. Blue is for efficiency and output far above target. */
export type Tone = 'best' | 'good' | 'fair' | 'warn' | 'bad' | '';

export const TONE_KEY: Array<{ tone: Tone; label: string }> = [
  { tone: 'best', label: 'Excellent' },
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

/** Production: more is better. Blue is above the first step; the others are the lowest value for green, light green and orange. */
const moreIsBetter = (v: number | null, [best, good, fair, warn]: [number, number, number, number]): Tone =>
  v === null ? '' : shown(v) > best ? 'best' : shown(v) >= good ? 'good' : shown(v) >= fair ? 'fair' : shown(v) >= warn ? 'warn' : 'bad';

/** Quality: less is better. Steps are the highest value for green, light green and orange. */
const lessIsBetter = (v: number | null, [good, fair, warn]: [number, number, number]): Tone =>
  v === null ? '' : v <= good ? 'good' : v <= fair ? 'fair' : v <= warn ? 'warn' : 'bad';

const share = (part: number | null, whole: number | null) => (part === null || !whole ? null : (part / whole) * 100);

export const perfTone = (pct: number | null) => moreIsBetter(pct, [110, 100, 90, 80]);
/** Below this SMV (basic T-shirts) 80% efficiency is good for every line. */
const BASIC_SMV = 10;
/** Basic items use fixed steps. Harder items use the same steps in proportion, with the line's own target in place of 80%. */
export const effToneFor = (smv: number | null, targetPct: number | null) => {
  const k = smv !== null && smv < BASIC_SMV ? 1 : (targetPct ?? 75) / 80;
  return (pct: number | null) => moreIsBetter(pct, [90 * k, 80 * k, 70 * k, 60 * k]);
};
export const outputTone = (made: number | null, target: number | null) => perfTone(share(made, target));
/** Pieces needed per hour from now on, against the normal hourly target */
export const neededTone = (needed: number | null, hourly: number | null) => lessIsBetter(share(needed, hourly), [100, 110, 120]);

export const dhuTone = (pct: number | null) => lessIsBetter(pct, [DHU_LIMIT / 2, DHU_LIMIT, 6]);
export const oqlTone = (pct: number | null) => lessIsBetter(pct, [2.5, OQL_LIMIT, 7]);
/** Pieces still out for repair, against all pieces sent so far */
export const balanceTone = (balance: number | null, sent: number | null): Tone =>
  balance === null ? '' : balance <= 0 ? 'good' : lessIsBetter(share(balance, sent) ?? 100, [0, 10, 20]);
export const auditTone = (result: 'PASS' | 'FAIL' | null): Tone => (result === null ? '' : result === 'PASS' ? 'good' : 'bad');
/** All of today's audits together: every one passed, up to 1 in 10 failed, up to 1 in 5, or more */
export const auditsTone = (pass: number, fail: number): Tone => (pass + fail === 0 ? '' : lessIsBetter((fail / (pass + fail)) * 100, [0, 10, 20]));

/** One defect type or one operator: their defects per 100 pieces checked */
export const itemTone = (dhuPct: number | null) => lessIsBetter(dhuPct, [0.49, 0.99, 1.99]);
/** One cause of lost time, or all of them, as a share of the line's working time */
export const nptItemTone = (pct: number | null) => lessIsBetter(pct, [0.5, 1, 2]);
export const nptTone = (pct: number | null) => lessIsBetter(pct, [1, 2, 4]);

export const num = (v: number | null) => (v === null ? '—' : Math.round(v).toLocaleString('en-US'));
export const pc = (digits: number) => (v: number | null) => (v === null ? '—' : `${v.toFixed(digits)}%`);
export const pc1 = pc(1);
export const pc2 = pc(2);
