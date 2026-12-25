import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LineJob, LineMasterItem, LineTargetConfig, NextJob, ProductionEntryRecord } from '../types';
import { GARMENT_ITEMS, leastHours, normalHours } from '../data/masterData';
import { effToneFor } from './lineTvTones';
import { deviceKey } from '../services/demoMode';
import './TargetSheet.css';
import { PlannedJob, crewOf, dayActuals, jobsOf, nextJobOf, planJob, sameJob, setupFromJobs, summarizeJobs } from '../services/lineJobs';

/** A job as it is being typed. Boxes hold text, so an empty box stays empty. */
export type JobDraft = Record<keyof LineJob, string>;
export type LineDrafts = Record<string, JobDraft[]>;
export type NextDraft = Record<keyof NextJob, string>;
const NO_NEXT: NextDraft = { jobNo: '', styleNo: '', item: '', orderQty: '' };

/** Columns that belong together share a colour and a heading. */
type Band = 'job' | 'people' | 'plan' | 'next' | 'target' | 'minutes' | 'today';
const TILE_ICONS: Partial<Record<Band | 'loss', string>> = {
  target: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  job: 'M3 21V9l6 4V9l6 4V4h6v17z',
  people: 'M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM21 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  plan: 'M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0',
  minutes: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 6v6l4 2',
  loss: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01'
};
const BANDS: Record<Band, string> = { job: 'Job', people: 'People', plan: 'Plan', next: 'Next job', target: 'Target', minutes: 'Minutes', today: 'Today so far' };
interface Column {
  key: keyof LineJob;
  title: string;
  /** Smallest width in the grid, in letters */
  width: number;
  numeric: boolean;
  band: Band;
}

const COLUMNS: Column[] = [
  { key: 'buyer', title: 'Buyer', width: 8.2, numeric: false, band: 'job' },
  { key: 'jobNo', title: 'Job No', width: 6.2, numeric: false, band: 'job' },
  { key: 'styleNo', title: 'Style No', width: 6.2, numeric: false, band: 'job' },
  { key: 'item', title: 'Item', width: 7.6, numeric: false, band: 'job' },
  { key: 'orderQty', title: 'Order qty', width: 5.4, numeric: true, band: 'job' },
  { key: 'inputQty', title: 'Total input', width: 5.4, numeric: true, band: 'job' },
  { key: 'earlierOutputQty', title: 'Earlier output', width: 5.4, numeric: true, band: 'job' },
  { key: 'reqOperators', title: 'Required operators', width: 5.4, numeric: true, band: 'people' },
  { key: 'reqHelpers', title: 'Required helpers', width: 5.4, numeric: true, band: 'people' },
  { key: 'operators', title: 'Operators', width: 5, numeric: true, band: 'people' },
  { key: 'helpers', title: 'Helpers', width: 4.4, numeric: true, band: 'people' },
  { key: 'finishing', title: 'Finishing', width: 4.8, numeric: true, band: 'people' },
  { key: 'smv', title: 'SMV', width: 4.2, numeric: true, band: 'plan' },
  { key: 'hours', title: 'Hours', width: 3.8, numeric: true, band: 'plan' },
  { key: 'targetPct', title: 'Target %', width: 4.4, numeric: true, band: 'plan' }
];
/** One next job for the whole line, however many jobs it has today */
const NEXT_COLUMNS: Array<{ key: keyof NextJob; title: string; width: number; numeric: boolean }> = [
  { key: 'jobNo', title: 'Job No', width: 7, numeric: false },
  { key: 'styleNo', title: 'Style No', width: 7, numeric: false },
  { key: 'item', title: 'Item', width: 8, numeric: false },
  { key: 'orderQty', title: 'Order qty', width: 5.4, numeric: true }
];

/** The grid shows one part of the work at a time, so that it fits the screen. "All columns" is the whole Excel sheet. */
interface View {
  id: string;
  label: string;
  /** Job columns to type in */
  typed: Array<keyof LineJob>;
  /** Job columns that are only there to recognise the line's work */
  shown?: Array<keyof LineJob>;
  next?: boolean;
  /** Worked out for each job: the total people, the hourly and the day target */
  worked?: boolean;
  figures?: Band[];
}
const VIEWS: View[] = [
  { id: 'plan', label: 'Plan', typed: ['buyer', 'jobNo', 'styleNo', 'item', 'operators', 'helpers', 'finishing', 'smv', 'hours', 'targetPct'], worked: true },
  { id: 'order', label: 'Order and input', typed: ['buyer', 'jobNo', 'styleNo', 'item', 'orderQty', 'inputQty', 'earlierOutputQty', 'reqOperators', 'reqHelpers'] },
  { id: 'next', label: 'Next job', typed: [], shown: ['jobNo', 'item'], next: true },
  { id: 'result', label: 'Result so far', typed: [], shown: ['jobNo', 'item'], figures: ['target', 'minutes', 'today'] },
  { id: 'all', label: 'All columns', typed: COLUMNS.map(c => c.key), next: true, worked: true, figures: ['target', 'minutes', 'today'] }
];
const VIEW_KEY = deviceKey('nfl_target_view');
const DETAILS: Array<keyof LineJob> = ['buyer', 'styleNo', 'item', 'smv', 'orderQty', 'inputQty', 'earlierOutputQty', 'reqOperators', 'reqHelpers'];
/** What another line's record of the same job can fill in. Input and earlier output belong to one line only. */
const SHARED: Array<keyof LineJob> = ['buyer', 'styleNo', 'item', 'smv', 'orderQty', 'reqOperators', 'reqHelpers'];
const CREW: Array<keyof LineJob> = ['operators', 'helpers', 'finishing'];

const num = (v: string) => (v.trim() === '' ? 0 : Number(v));
const text = (v: string | number) => (typeof v === 'number' ? (v ? String(v) : '') : v);
export const show = (v: number, digits = 0) => (v ? v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—');

export const toDraft = (j: LineJob): JobDraft => ({
  jobNo: j.jobNo, buyer: j.buyer, styleNo: j.styleNo, item: j.item, smv: text(j.smv), hours: text(j.hours), targetPct: text(j.targetPct),
  operators: text(j.operators), helpers: text(j.helpers), finishing: text(j.finishing), reqOperators: text(j.reqOperators), reqHelpers: text(j.reqHelpers),
  orderQty: text(j.orderQty), inputQty: text(j.inputQty), earlierOutputQty: text(j.earlierOutputQty)
});
const toJob = (d: JobDraft): LineJob => ({
  jobNo: d.jobNo.trim(), buyer: d.buyer.trim(), styleNo: d.styleNo.trim(), item: d.item.trim(), smv: num(d.smv), hours: num(d.hours), targetPct: num(d.targetPct),
  operators: num(d.operators), helpers: num(d.helpers), finishing: num(d.finishing), reqOperators: num(d.reqOperators), reqHelpers: num(d.reqHelpers),
  orderQty: num(d.orderQty), inputQty: num(d.inputQty), earlierOutputQty: num(d.earlierOutputQty)
});
const BLANK = Object.fromEntries(COLUMNS.map(c => [c.key, ''])) as JobDraft;
const planOf = (drafts: JobDraft[]): PlannedJob[] => drafts.map(d => planJob(toJob(d)));

/** A line counts as running today once somebody has typed its people. */
export const isStarted = (drafts: JobDraft[]) => drafts.some(d => CREW.some(k => d[k].trim() !== ''));

/** What is wrong and in which box, so that the page can take the person there */
export interface SheetProblem { text: string; lineId: string; job: number; col: string }

export function problemWithLine(id: string, drafts: JobDraft[]): SheetProblem | null {
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    const at = drafts.length > 1 ? `Line ${id}, job ${i + 1}` : `Line ${id}`;
    const j = toJob(d);
    const wrong = (col: keyof LineJob, text: string): SheetProblem => ({ text: `${at}: ${text}`, lineId: id, job: i, col });
    const bad = COLUMNS.find(c => c.numeric && !(num(d[c.key]) >= 0));
    if (bad) return wrong(bad.key, `${bad.title} must be 0 or more.`);
    const part = CREW.find(k => !Number.isInteger(j[k]));
    if (part) return wrong(part, 'people must be whole numbers.');
    if (crewOf(j) === 0) return wrong('operators', 'enter the operators, helpers and finishing people.');
    if (!(j.smv > 0)) return wrong('smv', 'enter the SMV.');
    if (!(j.targetPct > 0)) return wrong('targetPct', 'enter the target %.');
    if (!(Number.isInteger(j.hours) && j.hours >= 1)) return wrong('hours', 'hours must be a whole number, 1 or more.');
    if (drafts.length > 1 && !j.jobNo) return wrong('jobNo', 'enter the Job No, so the output can be kept apart.');
    if (!j.jobNo && (j.orderQty || j.inputQty || j.earlierOutputQty || j.styleNo)) return wrong('jobNo', 'enter the Job No.');
    if (planJob(j).hourly === 0) return wrong('smv', 'the target comes to 0. Check the SMV and target %.');
    if (drafts.slice(0, i).some(o => o.jobNo.trim() === j.jobNo && (!o.styleNo.trim() || !j.styleNo || o.styleNo.trim() === j.styleNo))) return wrong('styleNo', `job ${j.jobNo} is there twice. Give each its own Style No, or keep one.`);
  }
  const hours = drafts.reduce((a, d) => a + num(d.hours), 0);
  const last = { lineId: id, job: drafts.length - 1, col: 'hours' };
  if (hours > 15) return { ...last, text: `Line ${id}: all jobs together have ${hours} hours. The most is 15.` };
  return hours < leastHours(id) ? { ...last, text: `Line ${id}: all jobs together have ${hours} hours. The least is ${leastHours(id)}.` } : null;
}

export const setupOfLine = (line: LineMasterItem, date: string, drafts: JobDraft[]): LineTargetConfig =>
  setupFromJobs({ lineId: line.id, floor: line.floor, date }, drafts.map(toJob));

export const toNextJob = (n: NextDraft): NextJob | null =>
  (n.jobNo.trim() ? { jobNo: n.jobNo.trim(), styleNo: n.styleNo.trim(), item: n.item.trim(), orderQty: num(n.orderQty) } : null);

const isJobOf = (drafts: JobDraft[], n: NextDraft) => drafts.some(d => sameJob({ jobNo: d.jobNo.trim(), styleNo: d.styleNo.trim() }, { jobNo: n.jobNo.trim(), styleNo: n.styleNo.trim() }));

export function problemWithNext(id: string, drafts: JobDraft[], n: NextDraft): SheetProblem | null {
  const wrong = (col: keyof NextJob, text: string): SheetProblem => ({ text: `Line ${id}: ${text}`, lineId: id, job: 0, col: `next-${col}` });
  if (!n.jobNo.trim()) return NEXT_COLUMNS.some(c => n[c.key].trim()) ? wrong('jobNo', 'enter the Job No of the next job.') : null;
  if (!Number.isInteger(num(n.orderQty))) return wrong('orderQty', 'the order qty of the next job must be a whole number.');
  return isJobOf(drafts, n) ? wrong('jobNo', `job ${n.jobNo.trim()} is running now, so it cannot be the next job too.`) : null;
}

/** The next job written down before stays until the line starts it. */
export function startingNext(lineId: string, date: string, targets: LineTargetConfig[], drafts: JobDraft[]): NextDraft {
  const next = nextJobOf(lineId, date, targets, drafts);
  return next ? { ...next, orderQty: text(next.orderQty) } : NO_NEXT;
}

/** Starting values of a line. Its last job goes on, so only today's people have to be typed. */
export function startingDrafts(lineId: string, date: string, targets: LineTargetConfig[]): JobDraft[] {
  const own = targets.filter(t => t.lineId === lineId && !t.isDemo && t.date <= date && t.dailyTargetPcs > 0).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (own[0]?.date === date) return jobsOf(own[0]).map(toDraft);
  const jobs = own[0] ? jobsOf(own[0]) : [];
  const last = jobs[jobs.length - 1];
  const blank: LineJob = { jobNo: '', buyer: '', styleNo: '', item: '', smv: 0, hours: normalHours(lineId, date), targetPct: 0, operators: 0, helpers: 0, finishing: 0, reqOperators: 0, reqHelpers: 0, orderQty: 0, inputQty: 0, earlierOutputQty: 0 };
  return [toDraft(last ? { ...last, operators: 0, helpers: 0, finishing: 0, hours: normalHours(lineId, date) } : blank)];
}

interface Props {
  lines: LineMasterItem[];
  targets: LineTargetConfig[];
  productions: ProductionEntryRecord[];
  date: string;
  drafts: LineDrafts;
  /** Next jobs that are typed and not saved */
  nexts: Record<string, NextDraft>;
  /** `next` is left out when only the jobs changed. */
  onDrafts: (id: string, drafts: JobDraft[], next?: NextDraft) => void;
  onStop: (line: LineMasterItem) => void;
  /** The box that stopped the last save */
  problem: SheetProblem | null;
  wide: boolean;
  /** Placed at the end of the toolbar */
  children?: React.ReactNode;
}

/** The IE's day sheet: one or more jobs for every line, with the target and minutes worked out beside them. */
export const SewingTargetSheet: React.FC<Props> = ({ lines, targets, productions, date, drafts, nexts, onDrafts, onStop, problem, wide, children }) => {
  const root = useRef<HTMLDivElement>(null);
  const [viewId, setViewId] = useState(() => { try { return localStorage.getItem(VIEW_KEY) || 'plan'; } catch { return 'plan'; } });
  const view = VIEWS.find(v => v.id === viewId) || VIEWS[0];
  const chooseView = (id: string) => {
    setViewId(id);
    try { localStorage.setItem(VIEW_KEY, id); } catch { /* storage is off: the choice is just not remembered */ }
  };
  const [only, setOnly] = useState<'all' | 'todo' | 'set'>('all');
  const [search, setSearch] = useState('');

  // After a refused save the box to correct is brought into sight, whatever was being shown.
  useEffect(() => {
    if (!problem) return;
    setOnly('all');
    setSearch('');
    const here = view.typed.includes(problem.col as keyof LineJob) || (view.next && problem.col.startsWith('next-'));
    if (!here) chooseView((VIEWS.find(v => v.typed.includes(problem.col as keyof LineJob) || (v.next && problem.col.startsWith('next-'))) || VIEWS[0]).id);
    const timer = window.setTimeout(() => {
      const box = root.current?.querySelector<HTMLInputElement>(`[data-line="${problem.lineId}"][data-job="${problem.job}"][data-col="${problem.col}"]`);
      for (let up = box?.closest('details'); up; up = up.parentElement?.closest('details')) up.open = true;
      box?.scrollIntoView({ block: 'center', inline: 'center' });
      box?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [problem]);

  /** Every job typed before, newest first, to fill in a known Job No */
  const known = useMemo(
    () => targets.filter(t => !t.isDemo && t.date <= date).sort((a, b) => (a.date < b.date ? 1 : -1)).flatMap(t => [
      ...jobsOf(t).filter(j => j.jobNo).map(j => ({ lineId: t.lineId, job: toDraft(j) })),
      ...(t.nextJob ? [{ lineId: t.lineId, job: { ...BLANK, ...t.nextJob, orderQty: text(t.nextJob.orderQty) } }] : [])
    ]),
    [targets, date]
  );
  const jobNumbers = useMemo(() => Array.from(new Set(known.map(k => k.job.jobNo))).slice(0, 60), [known]);
  const buyers = useMemo(() => Array.from(new Set(known.map(k => k.job.buyer).filter(Boolean))), [known]);

  const rows = lines.map(line => {
    const list = drafts[line.id] || startingDrafts(line.id, date, targets);
    const jobs = planOf(list);
    const started = isStarted(list);
    const next = nexts[line.id] || startingNext(line.id, date, targets, list);
    const saved = targets.find(t => t.lineId === line.id && t.date === date && !t.isDemo && t.dailyTargetPcs > 0);
    const made = productions.filter(p => p.lineId === line.id && p.date === date && !p.isDemo);
    // Output is measured against what is saved, the same as on the dashboards.
    const actual = saved && made.length > 0 ? dayActuals(jobsOf(saved), line.id, made) : null;
    return { line, list, next, jobs, started, saved, actual, day: summarizeJobs(jobs), changed: Boolean(nexts[line.id]) || (started && Boolean(drafts[line.id])) };
  });
  type LineRow = (typeof rows)[number];

  const change = (r: LineRow, i: number, key: keyof LineJob, value: string) => {
    const list = r.list.map(d => ({ ...d }));
    const clean = COLUMNS.find(c => c.key === key)?.numeric ? value.replace(/[^\d.]/g, '') : value;
    // A different job must not keep the details of the job before it.
    if (key === 'jobNo' && known.some(k => k.job.jobNo === list[i].jobNo) && clean !== list[i].jobNo) DETAILS.forEach(k => { list[i][k] = ''; });
    list[i][key] = clean;
    onDrafts(r.line.id, list);
  };
  /** A Job No that was used before brings its buyer, style, SMV and quantities along. */
  const fillKnown = (r: LineRow, i: number) => {
    const d = r.list[i];
    const same = known.filter(k => k.job.jobNo === d.jobNo.trim() && (!d.styleNo.trim() || k.job.styleNo === d.styleNo.trim()));
    const own = same.find(k => k.lineId === r.line.id);
    const from = own || same[0];
    if (!d.jobNo.trim() || !from) return;
    // A next job has only some of the details, so another record of the same job may add the rest.
    const records = [from, ...same.filter(k => sameJob(k.job, from.job))];
    const next = { ...d };
    DETAILS.filter(k => !next[k].trim()).forEach(k => {
      next[k] = records.find(x => x.job[k] && (SHARED.includes(k) || x.lineId === r.line.id))?.job[k] || '';
    });
    const list = r.list.map((x, n) => (n === i ? next : x));
    const begun = Boolean(r.next.jobNo.trim()) && isJobOf(list, r.next);
    if (begun || DETAILS.some(k => next[k] !== d[k])) onDrafts(r.line.id, list, begun ? NO_NEXT : undefined);
  };
  /** An added job starts with the one written down as next. */
  const addJob = (r: LineRow) => {
    const last = r.list[r.list.length - 1];
    const planned = r.next.jobNo.trim() ? known.find(k => sameJob(k.job, { jobNo: r.next.jobNo.trim(), styleNo: r.next.styleNo.trim() }) && k.job.smv) : undefined;
    const next: JobDraft = { ...last, hours: '' };
    DETAILS.forEach(k => { next[k] = (planned && SHARED.includes(k) && planned.job[k]) || ''; });
    next.jobNo = r.next.jobNo;
    NEXT_COLUMNS.forEach(c => { if (r.next[c.key].trim()) next[c.key] = r.next[c.key]; });
    onDrafts(r.line.id, [...r.list, next], r.next.jobNo.trim() ? NO_NEXT : undefined);
  };
  const changeNext = (r: LineRow, key: keyof NextJob, value: string) =>
    onDrafts(r.line.id, r.list, { ...r.next, [key]: key === 'orderQty' ? value.replace(/\D/g, '') : value });
  const fillNext = (r: LineRow) => {
    const from = known.find(k => k.job.jobNo === r.next.jobNo.trim() && (!r.next.styleNo.trim() || k.job.styleNo === r.next.styleNo.trim()));
    if (!r.next.jobNo.trim() || !from) return;
    const next = { ...r.next };
    NEXT_COLUMNS.forEach(c => { if (!next[c.key].trim()) next[c.key] = from.job[c.key]; });
    if (NEXT_COLUMNS.some(c => next[c.key] !== r.next[c.key])) onDrafts(r.line.id, r.list, next);
  };
  const removeJob = (r: LineRow, i: number) => onDrafts(r.line.id, r.list.filter((_, n) => n !== i));

  /** Enter and the up and down arrows move along a column, as in a spreadsheet. */
  const move = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    const box = e.target as HTMLInputElement;
    if (!step || !box.dataset.col || (box.getAttribute('list') && e.key !== 'Enter')) return;
    e.preventDefault();
    const column = Array.from(e.currentTarget.querySelectorAll<HTMLInputElement>(`[data-col="${box.dataset.col}"]`));
    const to = column[column.indexOf(box) + step];
    to?.focus();
    to?.select();
  };

  const isWrong = (r: LineRow, i: number, col: string) => problem?.lineId === r.line.id && problem.job === i && problem.col === col;
  const input = (r: LineRow, i: number, c: Column, className: string) => (
    <input
      type="text"
      inputMode={c.numeric ? 'decimal' : undefined}
      autoComplete="off"
      list={c.key === 'jobNo' ? 'ts-jobs' : c.key === 'buyer' ? 'ts-buyers' : c.key === 'item' ? 'ts-items' : undefined}
      data-col={c.key}
      data-line={r.line.id}
      data-job={i}
      aria-invalid={isWrong(r, i, c.key) || undefined}
      onFocus={e => e.target.select()}
      aria-label={`${c.title}, line ${r.line.id}${r.list.length > 1 ? `, job ${i + 1}` : ''}`}
      value={r.list[i][c.key]}
      onChange={e => change(r, i, c.key, e.target.value)}
      onBlur={c.key === 'jobNo' || c.key === 'styleNo' ? () => fillKnown(r, i) : undefined}
      className={className}
    />
  );
  const nextInput = (r: LineRow, c: (typeof NEXT_COLUMNS)[number], className: string) => (
    <input
      type="text"
      inputMode={c.numeric ? 'numeric' : undefined}
      autoComplete="off"
      list={c.key === 'jobNo' ? 'ts-jobs' : c.key === 'item' ? 'ts-items' : undefined}
      data-col={`next-${c.key}`}
      data-line={r.line.id}
      data-job={0}
      aria-invalid={isWrong(r, 0, `next-${c.key}`) || undefined}
      onFocus={e => e.target.select()}
      aria-label={`Next job ${c.title}, line ${r.line.id}`}
      value={r.next[c.key]}
      onChange={e => changeNext(r, c.key, e.target.value)}
      onBlur={c.key === 'jobNo' || c.key === 'styleNo' ? () => fillNext(r) : undefined}
      className={className}
    />
  );
  const stateOf = (r: LineRow) => (problem?.lineId === r.line.id ? { name: 'wrong', text: 'Check' } : r.changed ? { name: 'open', text: 'Not saved' } : r.saved ? { name: 'saved', text: 'Saved' } : { name: 'idle', text: 'Not set' });

  /** Figures of the whole line, however many jobs it has */
  const lineFigures = (r: LineRow): Array<{ title: string; value: string; band: Band; strong?: boolean; tone?: string; part?: number }> => {
    const d = r.day;
    const ready = r.started && d.target > 0;
    const v = (value: string) => (ready ? value : '—');
    const a = r.actual;
    const left = a ? d.hours - a.hours : 0;
    const eff = a && a.available > 0 ? (a.earned / a.available) * 100 : null;
    return [
      { title: 'Line target', band: 'target', value: v(show(d.target)), strong: true },
      { title: 'Avg. hourly', band: 'target', value: v(show(d.hourly)), strong: true },
      { title: 'Avg. SMV', band: 'target', value: v(show(d.smv, 2)) },
      { title: 'Avg. eff.', band: 'target', value: v(`${d.effPct}%`) },
      { title: 'To spend', band: 'minutes', value: v(show(d.spent)) },
      { title: 'To produce', band: 'minutes', value: v(show(d.produced)) },
      { title: 'Achieved', band: 'today', value: a ? a.output.toLocaleString('en-US') : '—', part: a && d.target > 0 ? Math.min(100, (a.output / d.target) * 100) : undefined },
      { title: 'Efficiency', band: 'today', value: eff !== null ? `${eff.toFixed(1)}%` : '—', tone: effToneFor(d.smv, d.effPct)(eff) || undefined },
      { title: 'Needed per hour', band: 'today', value: a && left > 0 ? show(Math.max(0, Math.ceil((d.target - a.output) / left))) : '—' }
    ];
  };

  const running = rows.filter(r => r.started && r.day.target > 0);
  const total = (pick: (r: LineRow) => number) => running.reduce((a, r) => a + pick(r), 0);
  const target = total(r => r.day.target);
  const spent = total(r => r.day.spent);
  const produced = total(r => r.day.produced);
  const operators = total(r => r.day.operators), helpers = total(r => r.day.helpers), finishing = total(r => r.day.finishing);
  const jobCount = total(r => r.jobs.length);
  const tiles: Array<{ title: string; value: string; note?: string; band: Band | 'loss' }> = [
    { title: 'Day target', value: show(target), note: `${show(total(r => r.day.hourly))} an hour`, band: 'target' },
    { title: 'Running lines', value: `${running.length} of ${lines.length}`, note: `${jobCount} job${jobCount === 1 ? '' : 's'}`, band: 'job' },
    { title: 'People', value: show(operators + helpers + finishing), note: `${operators} op., ${helpers} helper, ${finishing} fin.`, band: 'people' },
    { title: 'Avg. efficiency', value: spent > 0 ? `${((produced / spent) * 100).toFixed(1)}%` : '—', note: 'planned', band: 'plan' },
    { title: 'Avg. SMV', value: target > 0 ? (produced / target).toFixed(2) : '—', band: 'minutes' },
    { title: 'Loss minutes', value: show(Math.max(0, spent - produced)), note: `of ${show(spent)}`, band: 'loss' }
  ];
  const highest = Math.max(1, ...rows.flatMap(r => r.jobs.map(j => j.hourly * j.hours)));

  const todo = rows.filter(r => !r.saved).length;
  // Looked up when the search is typed, not at every key in the grid: a row must not vanish while someone types in it.
  const found = useMemo(() => {
    const words = search.trim().toLowerCase();
    if (!words) return null;
    return new Set(rows.filter(r => [r.line.id, ...r.list.flatMap(d => [d.buyer, d.jobNo, d.styleNo, d.item])].some(v => v.toLowerCase().includes(words))).map(r => r.line.id));
  }, [search, lines]);
  const inSight = rows.filter(r => (!found || found.has(r.line.id)) && (only === 'all' || (only === 'set') === Boolean(r.saved)));

  const typed = COLUMNS.filter(c => view.typed.includes(c.key));
  const shown = COLUMNS.filter(c => view.shown?.includes(c.key));
  // The whole sheet slides sideways anyway, so there every name gets the room it needs.
  const roomy = view.id === 'all' ? 1.25 : 1;
  const figuresOf = (r: LineRow) => lineFigures(r).filter(f => view.figures?.includes(f.band));
  const figures = rows[0] ? figuresOf(rows[0]) : [];
  const bandWidth = (b: Band) => [...typed, ...shown].filter(c => c.band === b).length + figures.filter(f => f.band === b).length
    + (b === 'people' && view.worked ? 1 : b === 'target' && view.worked ? 2 : b === 'next' && view.next ? NEXT_COLUMNS.length : 0);
  const names = <>
    <datalist id="ts-jobs">{jobNumbers.map(n => <option key={n} value={n} />)}</datalist>
    <datalist id="ts-buyers">{buyers.map(n => <option key={n} value={n} />)}</datalist>
    <datalist id="ts-items">{(GARMENT_ITEMS as readonly string[]).map(n => <option key={n} value={n} />)}</datalist>
  </>;

  const tools = (
    <div className="tgs-tools">
      <label className="tgs-search">
        <Icon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4 4" />
        <input type="search" aria-label="Find a line, job, buyer or item" placeholder="Find line, job, buyer" value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      <div className="tgs-switch" role="group" aria-label="Lines to show">
        {([['all', 'All', rows.length], ['todo', 'Not set', todo], ['set', 'Set', rows.length - todo]] as const).map(([id, label, n]) => (
          <button key={id} type="button" aria-pressed={only === id} onClick={() => setOnly(id)}>{label} <b>{n}</b></button>
        ))}
      </div>
      {wide && (
        <div className="tgs-switch tgs-views" role="group" aria-label="Columns to show">
          {VIEWS.map(v => <button key={v.id} type="button" aria-pressed={view.id === v.id} onClick={() => chooseView(v.id)}>{v.label}</button>)}
        </div>
      )}
      {children}
    </div>
  );
  const nothing = inSight.length === 0 && <p className="tgs-none">{found ? `No line on this floor matches "${search.trim()}".` : only === 'todo' ? 'Every line of this floor has its target.' : 'No line of this floor has a target yet.'}</p>;

  return (
    <div className="tgs-sheet" ref={root}>
      {names}
      <dl className="tgs-tiles">
        {tiles.map(t => <div key={t.title} className={`tgs-${t.band}`}><dt>{t.title}<Icon d={TILE_ICONS[t.band] || ''} /></dt><dd>{t.value}{t.note && running.length > 0 && <small>{t.note}</small>}</dd></div>)}
      </dl>
      {tools}

      {wide ? (
        <div className="tgs-grid" onKeyDown={move}>
          <table>
            <thead>
              <tr>
                <th className="tgs-line" rowSpan={2}>Line</th>
                {(Object.keys(BANDS) as Band[]).filter(b => bandWidth(b) > 0).map(b => <th key={b} colSpan={bandWidth(b)} className={`tgs-${b}`}>{BANDS[b]}</th>)}
              </tr>
              <tr>
                {shown.map(c => <th key={c.key} className={`tgs-${c.band} tgs-text`} style={{ minWidth: `${c.width * roomy}em` }}>{c.title}</th>)}
                {typed.map(c => (
                  <React.Fragment key={c.key}>
                    <th className={`tgs-${c.band} ${c.numeric ? '' : 'tgs-text'}`} style={{ minWidth: `${c.width * roomy}em` }}>{c.title}</th>
                    {c.key === 'finishing' && view.worked && <th className="tgs-people" style={{ minWidth: '3.8em' }}>Total</th>}
                  </React.Fragment>
                ))}
                {view.next && NEXT_COLUMNS.map(c => <th key={c.key} className={`tgs-next ${c.numeric ? '' : 'tgs-text'}`} style={{ minWidth: `${c.width * roomy}em` }}>{c.title}</th>)}
                {view.worked && <th className="tgs-target" style={{ minWidth: '5.2em' }}>Per hour</th>}
                {view.worked && <th className="tgs-target" style={{ minWidth: '6em', width: '9%' }}>{view.figures ? 'Job target' : 'Day target'}</th>}
                {figures.map(f => <th key={f.title} className={`tgs-${f.band}`} style={{ minWidth: '5.4em' }}>{f.title}</th>)}
              </tr>
            </thead>
            <tbody>
              {inSight.map((r, n) => r.list.map((d, i) => {
                const j = r.jobs[i];
                const last = i === r.list.length - 1;
                const state = stateOf(r);
                return (
                  <tr key={`${r.line.id}-${i}`} className={`${last ? 'tgs-last' : 'tgs-more'} ${r.started ? '' : 'tgs-off'} ${n % 2 ? 'tgs-alt' : ''}`}>
                    {i === 0 && (
                      <td rowSpan={r.list.length} className={`tgs-line tgs-span tgs-${state.name}`}>
                        <div>
                          <b>{r.line.id}</b>
                          <span className="tgs-tag">{state.text}</span>
                          {r.saved && <button type="button" onClick={() => onStop(r.line)} aria-label={`Line ${r.line.id} is not running today`} title="Not running today"><Icon d="M12 4v8M7 7a7 7 0 1 0 10 0" /></button>}
                          <button type="button" onClick={() => addJob(r)} aria-label={`Add a job to line ${r.line.id}`} title="Add a job"><Icon d="M12 5v14M5 12h14" /></button>
                        </div>
                      </td>
                    )}
                    {shown.map(c => <td key={c.key} className={`tgs-${c.band} tgs-read`}>{d[c.key] || '—'}</td>)}
                    {typed.map(c => (
                      <React.Fragment key={c.key}>
                        <td className={`tgs-${c.band}`}>
                          <div className="tgs-cell">
                            {input(r, i, c, c.numeric ? 'n' : '')}
                            {c.key === 'jobNo' && r.list.length > 1 && <button type="button" className="tgs-drop" onClick={() => removeJob(r, i)} title="Remove this job" aria-label={`Remove job ${i + 1} of line ${r.line.id}`}><Icon d="M6 6l12 12M18 6L6 18" /></button>}
                          </div>
                        </td>
                        {c.key === 'finishing' && view.worked && <td className="tgs-people tgs-num strong">{show(crewOf(j))}</td>}
                      </React.Fragment>
                    ))}
                    {i === 0 && view.next && NEXT_COLUMNS.map(c => <td key={c.key} rowSpan={r.list.length} className="tgs-span tgs-next">{nextInput(r, c, c.numeric ? 'n' : '')}</td>)}
                    {view.worked && <td className="tgs-target tgs-num strong">{show(j.hourly)}</td>}
                    {view.worked && <td className="tgs-target tgs-num strong tgs-share"><i style={{ width: `${(j.hourly * j.hours * 100) / highest}%` }} /><span>{show(j.hourly * j.hours)}</span></td>}
                    {i === 0 && figuresOf(r).map(f => (
                      <td key={f.title} rowSpan={r.list.length} className={`tgs-span tgs-${f.band} tgs-num ${f.strong ? 'strong' : ''}`}>
                        {f.tone ? <span className={`tgs-pill tgs-${f.tone}`}>{f.value}</span> : f.value}
                        {f.part !== undefined && <span className="tgs-meter"><i style={{ width: `${f.part}%` }} /></span>}
                      </td>
                    ))}
                  </tr>
                );
              }))}
            </tbody>
          </table>
          {nothing}
        </div>
      ) : (
        <div className="tgs-cards">
          {nothing}
          {inSight.map(r => {
            const state = stateOf(r);
            const fields = (i: number, keys: Array<keyof LineJob>) => (
              <div className="tgs-fields">{keys.map(k => COLUMNS.find(c => c.key === k)!).map(c => <label key={c.key} className="tgs-field"><span>{c.title}</span>{input(r, i, c, '')}</label>)}</div>
            );
            return (
              <details key={r.line.id} className={`tgs-card tgs-${state.name}`}>
                <summary>
                  <b>{r.line.id}</b>
                  <span className="tgs-tag">{state.text}</span>
                  <span className="tgs-sum">{r.started && r.day.target > 0 ? <><strong>{show(r.day.target)}</strong> {show(r.day.hourly)} an hour</> : r.list[0].item || ''}</span>
                  <Icon d="M6 9l6 6 6-6" />
                </summary>
                {r.list.map((_, i) => (
                  <section key={i}>
                    {r.list.length > 1 && <h4>Job {i + 1}, {show(r.jobs[i].hourly)} an hour<button type="button" onClick={() => removeJob(r, i)}>Remove</button></h4>}
                    {fields(i, ['jobNo', 'item', 'operators', 'helpers', 'finishing', 'smv', 'hours', 'targetPct'])}
                    <details className="tgs-extra">
                      <summary>Buyer, style, order and input<Icon d="M6 9l6 6 6-6" /></summary>
                      {fields(i, ['buyer', 'styleNo', 'orderQty', 'inputQty', 'earlierOutputQty', 'reqOperators', 'reqHelpers'])}
                    </details>
                  </section>
                ))}
                <details className="tgs-extra">
                  <summary>Next job{r.next.jobNo.trim() ? `: ${r.next.jobNo}` : ''}<Icon d="M6 9l6 6 6-6" /></summary>
                  <div className="tgs-fields">{NEXT_COLUMNS.map(c => <label key={c.key} className="tgs-field"><span>{c.title}</span>{nextInput(r, c, '')}</label>)}</div>
                </details>
                {r.started && r.day.target > 0 && (
                  <details className="tgs-extra">
                    <summary>All figures<Icon d="M6 9l6 6 6-6" /></summary>
                    <dl>{lineFigures(r).map(f => <div key={f.title}><dt>{f.title}</dt><dd>{f.value}</dd></div>)}</dl>
                  </details>
                )}
                <div className="tgs-card-acts">
                  <button type="button" onClick={() => addJob(r)}>Add a job</button>
                  {r.saved && <button type="button" onClick={() => onStop(r.line)}>Not running today</button>}
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const Icon: React.FC<{ d: string }> = ({ d }) => (
  <svg className="tgs-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
