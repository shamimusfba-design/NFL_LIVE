import React, { useMemo, useState } from 'react';
import { LineJob, LineMasterItem, LineTargetConfig, ProductionEntryRecord } from '../types';
import { GARMENT_ITEMS } from '../data/masterData';
import { PlannedJob, crewOf, dayActuals, jobsOf, planJob, setupFromJobs, summarizeJobs } from '../services/lineJobs';

/** A job as it is being typed. Boxes hold text, so an empty box stays empty. */
export type JobDraft = Record<keyof LineJob, string>;
export type LineDrafts = Record<string, JobDraft[]>;

type Group = 'job' | 'minutes' | 'bonus';
interface Column {
  key: keyof LineJob;
  title: string;
  width: string;
  numeric: boolean;
  group?: Group;
}

const COLUMNS: Column[] = [
  { key: 'buyer', title: 'Buyer', width: 'w-28', numeric: false },
  { key: 'jobNo', title: 'Job No', width: 'w-28', numeric: false },
  { key: 'styleNo', title: 'Style No', width: 'w-32', numeric: false, group: 'job' },
  { key: 'item', title: 'Item', width: 'w-32', numeric: false, group: 'job' },
  { key: 'orderQty', title: 'Order qty', width: 'w-24', numeric: true, group: 'job' },
  { key: 'inputQty', title: 'Total input', width: 'w-24', numeric: true, group: 'job' },
  { key: 'earlierOutputQty', title: 'Earlier output', width: 'w-24', numeric: true, group: 'job' },
  { key: 'reqOperators', title: 'Req. operator', width: 'w-20', numeric: true, group: 'job' },
  { key: 'reqHelpers', title: 'Req. helper', width: 'w-20', numeric: true, group: 'job' },
  { key: 'operators', title: 'Operator', width: 'w-20', numeric: true },
  { key: 'helpers', title: 'Helper', width: 'w-20', numeric: true },
  { key: 'finishing', title: 'Finishing', width: 'w-20', numeric: true },
  { key: 'smv', title: 'SMV', width: 'w-20', numeric: true },
  { key: 'hours', title: 'Hours', width: 'w-16', numeric: true },
  { key: 'targetPct', title: 'Target %', width: 'w-20', numeric: true }
];
const GROUPS: Array<{ id: Group; label: string }> = [
  { id: 'job', label: 'Job details' },
  { id: 'minutes', label: 'Minutes' },
  { id: 'bonus', label: 'Bonus' }
];
const HIDDEN_KEY = 'nfl_target_hidden';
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
  return hours > 15 ? `Line ${id}: all jobs together have ${hours} hours. The most is 15.` : null;
}

export const setupOfLine = (line: LineMasterItem, date: string, drafts: JobDraft[]): LineTargetConfig =>
  setupFromJobs({ lineId: line.id, floor: line.floor, date }, drafts.map(toJob));

/** Starting values of a line. Its last job goes on, so only today's people have to be typed. */
export function startingDrafts(lineId: string, date: string, targets: LineTargetConfig[]): JobDraft[] {
  const own = targets.filter(t => t.lineId === lineId && !t.isDemo && t.date <= date && t.dailyTargetPcs > 0).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (own[0]?.date === date) return jobsOf(own[0]).map(toDraft);
  const jobs = own[0] ? jobsOf(own[0]) : [];
  const last = jobs[jobs.length - 1];
  const blank: LineJob = { jobNo: '', buyer: '', styleNo: '', item: '', smv: 0, hours: 8, targetPct: 0, operators: 0, helpers: 0, finishing: 0, reqOperators: 0, reqHelpers: 0, orderQty: 0, inputQty: 0, earlierOutputQty: 0 };
  return [toDraft(last ? { ...last, operators: 0, helpers: 0, finishing: 0, hours: jobs.reduce((a, j) => a + j.hours, 0) } : blank)];
}

interface Props {
  lines: LineMasterItem[];
  targets: LineTargetConfig[];
  productions: ProductionEntryRecord[];
  date: string;
  drafts: LineDrafts;
  onDrafts: (id: string, drafts: JobDraft[]) => void;
  onStop: (line: LineMasterItem) => void;
  wide: boolean;
}

/** The IE's day sheet: one or more jobs for every line, with the target, minutes and bonus worked out beside them. */
export const SewingTargetSheet: React.FC<Props> = ({ lines, targets, productions, date, drafts, onDrafts, onStop, wide }) => {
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
    () => targets.filter(t => !t.isDemo && t.date <= date).sort((a, b) => (a.date < b.date ? 1 : -1)).flatMap(t => jobsOf(t).filter(j => j.jobNo).map(j => ({ lineId: t.lineId, job: toDraft(j) }))),
    [targets, date]
  );
  const jobNumbers = useMemo(() => Array.from(new Set(known.map(k => k.job.jobNo))).slice(0, 60), [known]);
  const buyers = useMemo(() => Array.from(new Set(known.map(k => k.job.buyer).filter(Boolean))), [known]);

  const rows = lines.map(line => {
    const list = drafts[line.id] || startingDrafts(line.id, date, targets);
    const jobs = planOf(list);
    const started = isStarted(list);
    const saved = targets.find(t => t.lineId === line.id && t.date === date && !t.isDemo && t.dailyTargetPcs > 0);
    const made = productions.filter(p => p.lineId === line.id && p.date === date && !p.isDemo);
    // Output is measured against what is saved, the same as on the dashboards.
    const actual = saved && made.length > 0 ? dayActuals(jobsOf(saved), line.id, made) : null;
    return { line, list, jobs, started, saved, actual, day: summarizeJobs(jobs), changed: Boolean(drafts[line.id]) };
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
    const next = { ...d };
    (own ? DETAILS : SHARED).forEach(k => { if (!next[k].trim()) next[k] = from.job[k]; });
    if (DETAILS.some(k => next[k] !== d[k])) onDrafts(r.line.id, r.list.map((x, n) => (n === i ? next : x)));
  };
  const addJob = (r: LineRow) => {
    const last = r.list[r.list.length - 1];
    const next: JobDraft = { ...last, hours: '' };
    ['jobNo' as const, ...DETAILS].forEach(k => { next[k] = ''; });
    onDrafts(r.line.id, [...r.list, next]);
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
  const status = (r: LineRow) =>
    r.changed && r.started ? <span className="text-[11px] font-bold text-orange-800">Not saved</span>
      : r.saved ? <span className="text-[11px] font-bold text-emerald-800">Saved</span>
        : <span className="text-[11px] font-bold text-slate-500">Not running</span>;
  const stopButton = (r: LineRow) => r.saved && (
    <button type="button" onClick={() => onStop(r.line)} className="text-left text-[11px] font-bold text-red-800 underline">Not running today</button>
  );

  /** Figures of the whole line, however many jobs it has */
  const lineFigures = (r: LineRow): Array<{ title: string; value: string; group?: Group; strong?: boolean }> => {
    const d = r.day;
    const ready = r.started && d.target > 0;
    const v = (value: string) => (ready ? value : '—');
    const a = r.actual;
    const left = a ? d.hours - a.hours : 0;
    return [
      { title: 'Line target', value: v(show(d.target)), strong: true },
      { title: 'Avg. hourly', value: v(show(d.hourly)), strong: true },
      { title: 'Avg. SMV', value: v(show(d.smv, 2)) },
      { title: 'Avg. eff.', value: v(`${d.effPct}%`) },
      { title: 'Minutes to spend', value: v(show(d.spent)), group: 'minutes' },
      { title: 'Minutes to produce', value: v(show(d.produced)), group: 'minutes' },
      { title: 'Bonus limit eff.', value: v(`${d.bonusEffPct}%`), group: 'bonus' },
      { title: 'Bonus limit pcs', value: v(show(d.bonusLimit)), group: 'bonus' },
      { title: 'Bonus pcs at target', value: v(d.bonusPcs > 0 ? show(d.bonusPcs) : '0'), group: 'bonus' },
      { title: 'Bonus hours at target', value: v(d.bonusPcs > 0 ? show(d.bonusHours, 1) : '0'), group: 'bonus' },
      { title: 'Achieved so far', value: a ? a.output.toLocaleString('en-US') : '—' },
      { title: 'Efficiency so far', value: a && a.available > 0 ? `${((a.earned / a.available) * 100).toFixed(1)}%` : '—' },
      { title: 'Needed per hour', value: a && left > 0 ? show(Math.max(0, Math.ceil((d.target - a.output) / left))) : '—' }
    ];
  };

  const running = rows.filter(r => r.started && r.day.target > 0);
  const total = (pick: (r: LineRow) => number) => running.reduce((a, r) => a + pick(r), 0);
  const target = total(r => r.day.target);
  const spent = total(r => r.day.spent);
  const produced = total(r => r.day.produced);
  const operators = total(r => r.day.operators), helpers = total(r => r.day.helpers), finishing = total(r => r.day.finishing);
  const facts: Array<[string, string]> = [
    ['Running lines', `${running.length} of ${lines.length}`],
    ['Jobs', String(total(r => r.jobs.length))],
    ['Total manpower', show(operators + helpers + finishing)],
    ['Op. / helper / finishing', `${operators} / ${helpers} / ${finishing}`],
    ['Total target', show(target)],
    ['Average efficiency', spent > 0 ? `${((produced / spent) * 100).toFixed(1)}%` : '—'],
    ['Average SMV', target > 0 ? (produced / target).toFixed(2) : '—'],
    ['Loss minutes', show(spent - produced)]
  ];

  const cell = 'h-9 w-full rounded-md border border-slate-300 bg-white px-1.5 text-sm font-bold text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500';
  const columns = COLUMNS.filter(c => on(c.group));
  const names = <>
    <datalist id="ts-jobs">{jobNumbers.map(n => <option key={n} value={n} />)}</datalist>
    <datalist id="ts-buyers">{buyers.map(n => <option key={n} value={n} />)}</datalist>
    <datalist id="ts-items">{(GARMENT_ITEMS as readonly string[]).map(n => <option key={n} value={n} />)}</datalist>
  </>;

  return (
    <div className="space-y-3">
      {names}
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-4 xl:grid-cols-8">
        {facts.map(([k, v]) => (
          <div key={k} className="bg-white px-3 py-2">
            <dt className="text-[11px] font-bold text-slate-600">{k}</dt>
            <dd className="text-lg font-black text-[#0A2558]">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Columns to show">
        <span className="text-xs font-bold text-slate-600">Show</span>
        {GROUPS.map(g => (
          <button key={g.id} type="button" aria-pressed={on(g.id)} onClick={() => toggle(g.id)} className={`min-h-[36px] rounded-lg border px-3 text-xs font-black ${on(g.id) ? 'border-[#0A2558] bg-[#0A2558] text-white' : 'border-slate-300 bg-white text-slate-700'}`}>{g.label}</button>
        ))}
      </div>

      {wide ? (
        <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200 bg-white" onKeyDown={move}>
          <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-20">
              <tr className="text-[11px] text-white [&>th]:bg-[#0A2558] [&>th]:px-1.5 [&>th]:py-2 [&>th]:align-bottom [&>th]:font-bold">
                <th className="sticky left-0 z-30 w-32 !px-3 text-left">Line</th>
                {columns.map(c => <th key={c.key} className={c.numeric ? 'text-center' : 'text-left'}>{c.title}</th>)}
                <th className="text-right">Total people</th>
                <th className="text-right">Hourly target</th>
                <th className="text-right">Job target</th>
                {rows[0] && lineFigures(rows[0]).filter(f => on(f.group)).map(f => <th key={f.title} className="max-w-[88px] text-right">{f.title}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => r.list.map((_, i) => {
                const j = r.jobs[i];
                const edge = i === r.list.length - 1 ? 'border-b border-slate-300' : '';
                const back = r.started ? 'bg-white' : 'bg-slate-100';
                const figure = `${back} px-2 ${r.list.length > 1 ? '' : 'pt-3 align-top'} text-right font-bold tabular-nums text-slate-800`;
                return (
                  <tr key={`${r.line.id}-${i}`}>
                    {i === 0 && (
                      <td rowSpan={r.list.length} className={`sticky left-0 z-10 w-32 border-b border-r border-slate-300 ${back} px-3 py-1.5 align-top`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-base font-black text-[#0A2558]">{r.line.id}</span>
                          <button type="button" onClick={() => addJob(r)} aria-label={`Add a job to line ${r.line.id}`} className="h-7 rounded-md border border-blue-700 bg-white px-2 text-[11px] font-black text-blue-800">Add job</button>
                        </div>
                        <div className="mt-0.5 flex flex-col">{status(r)}{stopButton(r)}</div>
                      </td>
                    )}
                    {columns.map(c => (
                      <td key={c.key} className={`${edge} ${back} px-1 py-1 align-top`}>
                        <div className={`${c.width} flex items-center gap-1`}>
                          {input(r, i, c, `${cell} ${c.numeric ? 'text-center' : ''}`)}
                          {c.key === 'jobNo' && r.list.length > 1 && <button type="button" onClick={() => removeJob(r, i)} aria-label={`Remove job ${i + 1} of line ${r.line.id}`} className="h-9 w-6 shrink-0 rounded-md bg-slate-200 text-xs font-black text-slate-800">✕</button>}
                        </div>
                      </td>
                    ))}
                    <td className={`${edge} ${figure}`}>{show(crewOf(j))}</td>
                    <td className={`${edge} ${figure}`}>{show(j.hourly)}</td>
                    <td className={`${edge} ${figure}`}>{show(j.hourly * j.hours)}</td>
                    {i === 0 && lineFigures(r).filter(f => on(f.group)).map((f, n) => (
                      <td key={f.title} rowSpan={r.list.length} className={`border-b border-slate-300 ${n === 0 ? 'border-l' : ''} ${figure} ${f.strong ? 'text-base !leading-5 !font-black !text-emerald-800' : ''}`}>{f.value}</td>
                    ))}
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map(r => (
            <section key={r.line.id} aria-label={`Line ${r.line.id}`} className="rounded-xl border border-slate-300 bg-white p-3">
              <div className="flex items-center gap-2">
                <span className="text-xl font-black text-[#0A2558]">{r.line.id}</span>
                <span className="flex flex-col">{status(r)}{stopButton(r)}</span>
                {r.started && r.day.target > 0 && <span className="ml-auto text-right text-sm font-black text-emerald-800">{show(r.day.target)} pcs<br />{show(r.day.hourly)} an hour</span>}
              </div>
              {r.list.map((_, i) => (
                <div key={i} className={i > 0 ? 'mt-3 border-t border-slate-300 pt-2' : 'mt-2'}>
                  {r.list.length > 1 && (
                    <div className="mb-1 flex items-center justify-between text-xs font-black text-slate-700">Job {i + 1}: {show(r.jobs[i].hourly)} an hour
                      <button type="button" onClick={() => removeJob(r, i)} className="min-h-[40px] px-2 text-red-800 underline">Remove</button>
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2">
                    {columns.map(c => (
                      <label key={c.key} className="min-w-0">
                        <span className="mb-0.5 block truncate text-[11px] font-bold text-slate-600">{c.title}</span>
                        {input(r, i, c, `${cell} h-11 text-base`)}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <button type="button" onClick={() => addJob(r)} className="mt-3 min-h-[44px] w-full rounded-lg border border-blue-700 text-sm font-black text-blue-800">Add job</button>
              {r.started && r.day.target > 0 && (
                <details className="mt-2 text-xs">
                  <summary className="min-h-[36px] cursor-pointer py-2 font-black text-slate-700">All figures of line {r.line.id}</summary>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                    {lineFigures(r).filter(f => on(f.group)).map(f => <div key={f.title} className="flex justify-between gap-2"><dt className="text-slate-600">{f.title}</dt><dd className="font-black text-slate-900">{f.value}</dd></div>)}
                  </dl>
                </details>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
