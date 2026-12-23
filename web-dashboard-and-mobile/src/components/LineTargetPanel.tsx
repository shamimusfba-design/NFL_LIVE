import React, { useEffect, useRef } from 'react';
import { LineTargetConfig, ProductionEntryRecord } from '../types';
import { crewOf, dayActuals, jobsOf, summarizeJobs } from '../services/lineJobs';

const num = (v: number) => v.toLocaleString('en-US');

/** The line's whole target of the day, as IE set it: every job with its crew, hours and target. */
export const LineTargetPanel: React.FC<{ lineId: string; setup: LineTargetConfig | undefined; productions: ProductionEntryRecord[]; onClose: () => void }> = ({ lineId, setup, productions, onClose }) => {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const jobs = setup ? jobsOf(setup) : [];
  const day = summarizeJobs(jobs);
  const made = jobs.map(j => dayActuals(jobs, lineId, productions, x => x === j));
  const columns: Array<{ title: string; words?: boolean; cell: (i: number) => string; total: string }> = [
    { title: 'Job no', words: true, cell: i => jobs[i].jobNo || '—', total: 'Whole day' },
    { title: 'Buyer', words: true, cell: i => jobs[i].buyer || '—', total: '' },
    { title: 'Style', words: true, cell: i => jobs[i].styleNo || '—', total: '' },
    { title: 'Item', words: true, cell: i => jobs[i].item || '—', total: '' },
    { title: 'SMV', cell: i => String(jobs[i].smv || '—'), total: day.smv ? String(day.smv) : '' },
    { title: 'Operators', cell: i => num(jobs[i].operators), total: num(day.operators) },
    { title: 'Helpers', cell: i => num(jobs[i].helpers), total: num(day.helpers) },
    { title: 'Finishing', cell: i => num(jobs[i].finishing), total: num(day.finishing) },
    { title: 'Manpower', cell: i => num(crewOf(jobs[i])), total: num(day.operators + day.helpers + day.finishing) },
    { title: 'Hours', cell: i => num(jobs[i].hours), total: num(day.hours) },
    { title: 'Target %', cell: i => (jobs[i].targetPct ? `${jobs[i].targetPct}%` : '—'), total: day.effPct ? `${day.effPct}%` : '' },
    { title: 'Per hour', cell: i => num(jobs[i].hourly), total: num(day.hourly) },
    { title: 'Target', cell: i => num(jobs[i].hourly * jobs[i].hours), total: num(day.target) },
    { title: 'Made', cell: i => num(made[i].output), total: num(made.reduce((a, m) => a + m.output, 0)) },
    { title: 'Order', cell: i => (jobs[i].orderQty ? num(jobs[i].orderQty) : '—'), total: '' },
    { title: 'Input', cell: i => (jobs[i].inputQty ? num(jobs[i].inputQty) : '—'), total: '' }
  ];
  return (
    <div className="ltv-target" role="dialog" aria-modal="true" aria-label={`Target of line ${lineId} today`} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div>
        <header><h2>Target of line {lineId} today</h2><button ref={close} type="button" onClick={onClose}>Close</button></header>
        {jobs.length === 0 ? <p>No target set for this line today. IE sets it in Target Setting.</p> : (
          <div className="ltv-target-scroll">
            <table>
              <thead><tr>{columns.map(c => <th key={c.title} className={c.words ? 'ltv-words-cell' : ''}>{c.title}</th>)}</tr></thead>
              <tbody>{jobs.map((_, i) => <tr key={i}>{columns.map(c => <td key={c.title} className={c.words ? 'ltv-words-cell' : ''}>{c.cell(i)}</td>)}</tr>)}</tbody>
              {jobs.length > 1 && <tfoot><tr>{columns.map(c => <td key={c.title} className={c.words ? 'ltv-words-cell' : ''}>{c.total}</td>)}</tr></tfoot>}
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
