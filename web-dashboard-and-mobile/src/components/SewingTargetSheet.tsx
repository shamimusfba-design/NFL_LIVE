import React, { useMemo, useState } from 'react';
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

type Group = 'job' | 'next' | 'minutes';
/** Columns that belong together share a colour and a heading. */
type Band = 'job' | 'people' | 'plan' | 'next' | 'target' | 'minutes' | 'today';
const BANDS: Record<Band, string> = { job: 'Job', people: 'People', plan: 'Plan', next: 'Next job', target: 'Target', minutes: 'Minutes', today: 'Today so far' };
interface Column {
  key: keyof LineJob;
  title: string;
  /** Smallest width in the grid, in pixels */
  width: number;
  numeric: boolean;
  band: Band;
  group?: Group;
}

const COLUMNS: Column[] = [
  { key: 'buyer', title: 'Buyer', width: 86, numeric: false, band: 'job' },
  { key: 'jobNo', title: 'Job No', width: 98, numeric: false, band: 'job' },
  { key: 'styleNo', title: 'Style No', width: 92, numeric: false, band: 'job', group: 'job' },
  { key: 'item', title: 'Item', width: 104, numeric: false, band: 'job', group: 'job' },
  { key: 'orderQty', title: 'Order qty', width: 58, numeric: true, band: 'job', group: 'job' },
  { key: 'inputQty', title: 'Total input', width: 58, numeric: true, band: 'job', group: 'job' },
  { key: 'earlierOutputQty', title: 'Earlier output', width: 58, numeric: true, band: 'job', group: 'job' },
  { key: 'reqOperators', title: 'Req. op.', width: 42, numeric: true, band: 'people', group: 'job' },
  { key: 'reqHelpers', title: 'Req. helper', width: 48, numeric: true, band: 'people', group: 'job' },
  { key: 'operators', title: 'Operator', width: 56, numeric: true, band: 'people' },
  { key: 'helpers', title: 'Helper', width: 48, numeric: true, band: 'people' },
  { key: 'finishing', title: 'Finishing', width: 56, numeric: true, band: 'people' },
  { key: 'smv', title: 'SMV', width: 48, numeric: true, band: 'plan' },
  { key: 'hours', title: 'Hours', width: 42, numeric: true, band: 'plan' },
  { key: 'targetPct', title: 'Target %', width: 50, numeric: true, band: 'plan' }
];
/** One next job for the whole line, however many jobs it has today */
const NEXT_COLUMNS: Array<{ key: keyof NextJob; title: string; width: number; numeric: boolean }> = [
  { key: 'jobNo', title: 'Job No', width: 78, numeric: false },
  { key: 'styleNo', title: 'Style No', width: 78, numeric: false },
  { key: 'item', title: 'Item', width: 112, numeric: false },
  { key: 'orderQty', title: 'Order qty', width: 58, numeric: true }
];
const GROUPS: Array<{ id: Group; label: string }> = [
  { id: 'job', label: 'Job details' },
  { id: 'next', label: 'Next job' },
  { id: 'minutes', label: 'Minutes' }
];
const HIDDEN_KEY = deviceKey('nfl_target_hidden');
const DETAILS: Array<keyof LineJob> = ['buyer', 'styleNo', 'item', 'smv', 'orderQty', 'inputQty', 'earlierOutputQty', 'reqOperators', 'reqHelpers'];
/** What another line's record of the same job can fill in. Input and earlier output belong to one line only. */
const SHARED: Array<keyof LineJob> = ['buyer', 'styleNo', 'item', 'smv', 'orderQty', 'reqOperators', 'reqHelpers'];
const CREW: Array<keyof LineJob> = ['operators', 'helpers', 'finishing'];

const num = (v: string) => (v.trim() === '' ? 0 : Number(v));
const text = (v: string | number) => (typeof v === 'number' ? (v ? String(v) : '') : v);
const show = (v: number, digits = 0) => (v ? v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—');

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

export function problemWithLine(id: string, drafts: JobDraft[]): string | null {
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    const at = drafts.length > 1 ? `Line ${id}, job ${i + 1}` : `Line ${id}`;
    const j = toJob(d);
    const bad = COLUMNS.find(c => c.numeric && !(num(d[c.key]) >= 0));
    if (bad) return `${at}: ${bad.title} must be 0 or more.`;
    const part = CREW.find(k => !Number.isInteger(j[k]));
    if (part) return `${at}: people must be whole numbers.`;
    if (crewOf(j) === 0) return `${at}: enter the operators, helpers and finishing people.`;
    if (!(j.smv > 0)) return `${at}: enter the SMV.`;
    if (!(j.targetPct > 0)) return `${at}: enter the target %.`;
    if (!(Number.isInteger(j.hours) && j.hours >= 1)) return `${at}: hours must be a whole number, 1 or more.`;
    if (drafts.length > 1 && !j.jobNo) return `${at}: enter the Job No, so the output can be kept apart.`;
    if (!j.jobNo && (j.orderQty || j.inputQty || j.earlierOutputQty || j.styleNo)) return `${at}: enter the Job No.`;
    if (planJob(j).hourly === 0) return `${at}: the target comes to 0. Check the SMV and target %.`;
    if (drafts.slice(0, i).some(o => o.jobNo.trim() === j.jobNo && (!o.styleNo.trim() || !j.styleNo || o.styleNo.trim() === j.styleNo))) return `Line ${id}: job ${j.jobNo} is there twice. Give each its own Style No, or keep one.`;
  }
  const hours = drafts.reduce((a, d) => a + num(d.hours), 0);
  if (hours > 15) return `Line ${id}: all jobs together have ${hours} hours. The most is 15.`;
  return hours < leastHours(id) ? `Line ${id}: all jobs together have ${hours} hours. The least is ${leastHours(id)}.` : null;
}

export const setupOfLine = (line: LineMasterItem, date: string, drafts: JobDraft[]): LineTargetConfig =>
  setupFromJobs({ lineId: line.id, floor: line.floor, date }, drafts.map(toJob));

export const toNextJob = (n: NextDraft): NextJob | null =>
  (n.jobNo.trim() ? { jobNo: n.jobNo.trim(), styleNo: n.styleNo.trim(), item: n.item.trim(), orderQty: num(n.orderQty) } : null);

const isJobOf = (drafts: JobDraft[], n: NextDraft) => drafts.some(d => sameJob({ jobNo: d.jobNo.trim(), styleNo: d.styleNo.trim() }, { jobNo: n.jobNo.trim(), styleNo: n.styleNo.trim() }));

export function problemWithNext(id: string, drafts: JobDraft[], n: NextDraft): string | null {
  if (!n.jobNo.trim()) return NEXT_COLUMNS.some(c => n[c.key].trim()) ? `Line ${id}: enter the Job No of the next job.` : null;
  if (!Number.isInteger(num(n.orderQty))) return `Line ${id}: the order qty of the next job must be a whole number.`;
  return isJobOf(drafts, n) ? `Line ${id}: job ${n.jobNo.trim()} is running now, so it cannot be the next job too.` : null;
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
  wide: boolean;
}

/** The IE's day sheet: one or more jobs for every line, with the target and minutes worked out beside them. */
export const SewingTargetSheet: React.FC<Props> = ({ lines, targets, productions, date, drafts, nexts, onDrafts, onStop, wide }) => {
  const [hidden, setHidden] = useState<Group[]>(() => {
    try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]') || []; } catch { return []; }
  });
  const toggle = (g: Group) => {
    const next = hidden.includes(g) ? hidden.filter(x => x !== g) : [...hidden, g];
    setHidden(next);
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)); } catch { /* storage is off: the choice is just not remembered */ }
  };
  const on = (g?: Group) => !g || !hidden.includes(g);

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

  const input = (r: LineRow, i: number, c: Column, className: string) => (
    <input
      type="text"
      inputMode={c.numeric ? 'decimal' : undefined}
      autoComplete="off"
      list={c.key === 'jobNo' ? 'ts-jobs' : c.key === 'buyer' ? 'ts-buyers' : c.key === 'item' ? 'ts-items' : undefined}
      data-col={c.key}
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
      aria-label={`Next job ${c.title}, line ${r.line.id}`}
      value={r.next[c.key]}
      onChange={e => changeNext(r, c.key, e.target.value)}
      onBlur={c.key === 'jobNo' || c.key === 'styleNo' ? () => fillNext(r) : undefined}
      className={className}
    />
  );
  const stateOf = (r: LineRow) => (r.changed ? { name: 'open', text: 'Not saved' } : r.saved ? { name: 'saved', text: 'Saved' } : { name: 'idle', text: 'Off' });

  /** Figures of the whole line, however many jobs it has */
  const lineFigures = (r: LineRow): Array<{ title: string; value: string; band: Band; group?: Group; strong?: boolean; tone?: string; part?: number }> => {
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
      { title: 'To spend', band: 'minutes', value: v(show(d.spent)), group: 'minutes' },
      { title: 'To produce', band: 'minutes', value: v(show(d.produced)), group: 'minutes' },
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
  const tiles: Array<{ title: string; value: string; note?: string; band: Band | 'loss' }> = [
    { title: 'Running lines', value: `${running.length} of ${lines.length}`, note: `${total(r => r.jobs.length)} jobs`, band: 'job' },
    { title: 'Total manpower', value: show(operators + helpers + finishing), note: `${operators} op. + ${helpers} helper + ${finishing} fin.`, band: 'people' },
    { title: 'Total target', value: show(target), note: 'pcs today', band: 'target' },
    { title: 'Average efficiency', value: spent > 0 ? `${((produced / spent) * 100).toFixed(1)}%` : '—', band: 'plan' },
    { title: 'Average SMV', value: target > 0 ? (produced / target).toFixed(2) : '—', band: 'minutes' },
    { title: 'Loss minutes', value: show(Math.max(0, spent - produced)), band: 'loss' }
  ];
  const columns = COLUMNS.filter(c => on(c.group));
  const figures = rows[0] ? lineFigures(rows[0]).filter(f => on(f.group)) : [];
  // The worked-out columns count too: people has a total, target has the hourly and job targets.
  const bandWidth = (b: Band) => columns.filter(c => c.band === b).length + figures.filter(f => f.band === b).length + (b === 'people' ? 1 : b === 'target' ? 2 : b === 'next' && on('next') ? NEXT_COLUMNS.length : 0);
  const names = <>
    <datalist id="ts-jobs">{jobNumbers.map(n => <option key={n} value={n} />)}</datalist>
    <datalist id="ts-buyers">{buyers.map(n => <option key={n} value={n} />)}</datalist>
    <datalist id="ts-items">{(GARMENT_ITEMS as readonly string[]).map(n => <option key={n} value={n} />)}</datalist>
  </>;

  return (
    <div className="space-y-2.5">
      {names}
      <dl className="tgs-tiles">
        {tiles.map(t => <div key={t.title} className={`tgs-${t.band}`}><dt>{t.title}</dt><dd>{t.value}{t.note && <small>{t.note}</small>}</dd></div>)}
      </dl>
      <div className="tgs-chips" role="group" aria-label="Columns to show">
        Show
        {GROUPS.map(g => <button key={g.id} type="button" className={`tgs-${g.id}`} aria-pressed={on(g.id)} onClick={() => toggle(g.id)}>{g.label}</button>)}
      </div>

      {wide ? (
        <div className="tgs-grid" onKeyDown={move}>
          <table>
            <thead>
              <tr>
                <th className="tgs-line" rowSpan={2}>Line</th>
                {(Object.keys(BANDS) as Band[]).filter(b => bandWidth(b) > 0).map(b => <th key={b} colSpan={bandWidth(b)} className={`tgs-${b}`}>{BANDS[b]}</th>)}
              </tr>
              <tr>
                {columns.map(c => (
                  <React.Fragment key={c.key}>
                    <th className={`tgs-${c.band}`} style={{ minWidth: c.width }}>{c.title}</th>
                    {c.key === 'finishing' && <th className="tgs-people">Total</th>}
                  </React.Fragment>
                ))}
                {on('next') && NEXT_COLUMNS.map(c => <th key={c.key} className="tgs-next" style={{ minWidth: c.width }}>{c.title}</th>)}
                <th className="tgs-target">Hourly</th>
                <th className="tgs-target">Job target</th>
                {figures.map(f => <th key={f.title} className={`tgs-${f.band}`}>{f.title}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => r.list.map((_, i) => {
                const j = r.jobs[i];
                const last = i === r.list.length - 1;
                const state = stateOf(r);
                return (
                  <tr key={`${r.line.id}-${i}`} className={`${last ? 'tgs-last' : 'tgs-more'} ${r.started ? '' : 'tgs-idle'}`}>
                    {i === 0 && (
                      <td rowSpan={r.list.length} className={`tgs-line tgs-span tgs-${state.name}`}>
                        <div>
                          <b>{r.line.id}</b>
                          <span className="tgs-tag">{state.text}</span>
                          {r.saved && <button type="button" className="tgs-off" onClick={() => onStop(r.line)} aria-label={`Line ${r.line.id} is not running today`} title="Not running today">Off</button>}
                          <button type="button" className="tgs-add" onClick={() => addJob(r)} aria-label={`Add a job to line ${r.line.id}`} title="Add a job">+ Job</button>
                        </div>
                      </td>
                    )}
                    {columns.map(c => (
                      <React.Fragment key={c.key}>
                        <td className={`tgs-${c.band}`}>
                          <div className="tgs-cell">
                            {input(r, i, c, c.numeric ? 'n' : '')}
                            {c.key === 'jobNo' && r.list.length > 1 && <button type="button" className="tgs-drop" onClick={() => removeJob(r, i)} aria-label={`Remove job ${i + 1} of line ${r.line.id}`}>✕</button>}
                          </div>
                        </td>
                        {c.key === 'finishing' && <td className="tgs-people tgs-num strong">{show(crewOf(j))}</td>}
                      </React.Fragment>
                    ))}
                    {i === 0 && on('next') && NEXT_COLUMNS.map(c => <td key={c.key} rowSpan={r.list.length} className="tgs-span tgs-next">{nextInput(r, c, c.numeric ? 'n' : '')}</td>)}
                    <td className="tgs-target tgs-num">{show(j.hourly)}</td>
                    <td className="tgs-target tgs-num">{show(j.hourly * j.hours)}</td>
                    {i === 0 && lineFigures(r).filter(f => on(f.group)).map(f => (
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
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map(r => {
            const state = stateOf(r);
            return (
              <section key={r.line.id} aria-label={`Line ${r.line.id}`} className={`tgs-card tgs-${state.name}`}>
                <header>
                  <b>{r.line.id}</b><span className="text-xs font-bold">{state.text}</span>
                  {r.started && r.day.target > 0 && <span className="ml-auto text-right text-sm font-black">{show(r.day.target)} pcs, {show(r.day.hourly)} an hour</span>}
                </header>
                {r.list.map((_, i) => (
                  <React.Fragment key={i}>
                    {r.list.length > 1 && (
                      <div className="flex items-center justify-between bg-white px-3 text-sm font-black">Job {i + 1}: {show(r.jobs[i].hourly)} an hour
                        <button type="button" onClick={() => removeJob(r, i)} className="min-h-[44px] px-2 text-red-800 underline">Remove</button>
                      </div>
                    )}
                    {(['job', 'people', 'plan'] as const).map(b => (
                      <fieldset key={b} className={`tgs-${b}`}>
                        <legend>{BANDS[b]}</legend>
                        <div>{columns.filter(c => c.band === b).map(c => <label key={c.key} className="tgs-field"><span>{c.title}</span>{input(r, i, c, '')}</label>)}</div>
                      </fieldset>
                    ))}
                  </React.Fragment>
                ))}
                {on('next') && (
                  <fieldset className="tgs-next">
                    <legend>{BANDS.next}</legend>
                    <div>{NEXT_COLUMNS.map(c => <label key={c.key} className="tgs-field"><span>{c.title}</span>{nextInput(r, c, '')}</label>)}</div>
                  </fieldset>
                )}
                <div className="flex gap-2 p-3">
                  <button type="button" onClick={() => addJob(r)} className="min-h-[44px] flex-1 rounded-lg bg-[#dce8fb] text-sm font-black text-[#0d47a1]">Add job</button>
                  {r.saved && <button type="button" onClick={() => onStop(r.line)} className="min-h-[44px] flex-1 rounded-lg bg-[#fbe0e0] text-sm font-black text-[#9b1c1c]">Not running today</button>}
                </div>
                {r.started && r.day.target > 0 && (
                  <details className="px-3 pb-3 text-sm">
                    <summary className="min-h-[40px] cursor-pointer py-2 font-black">All figures of line {r.line.id}</summary>
                    {(['target', 'minutes', 'today'] as const).filter(b => bandWidth(b) > 0).map(b => (
                      <dl key={b} className={`tgs-${b} mb-2`}>
                        <div className="font-black" style={{ color: 'var(--c)' }}>{BANDS[b]}</div>
                        {lineFigures(r).filter(f => f.band === b).map(f => <div key={f.title} className="flex justify-between gap-2"><dt>{f.title}</dt><dd className="font-black">{f.value}</dd></div>)}
                      </dl>
                    ))}
                  </details>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
