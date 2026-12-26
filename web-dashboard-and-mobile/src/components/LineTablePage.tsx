import React, { useMemo } from 'react';
import type { LinePerformanceSummary } from '../types';
import { BoardData, add, floorFigures, floorNews, share } from '../services/floorFigures';
import { Board, enteredInSewing, hourWord } from './FloorBoard';
import { Tone, auditsTone, balanceTone, dhuTone, effToneFor, num, oqlTone, pc, pc1, pc2, perfTone } from './lineTvTones';

interface Column { label: string; group: 'plan' | 'made' | 'quality' | 'repair'; cell: (l: LinePerformanceSummary) => [text: string, tone?: Tone]; total: string }

/** Every line with all of its figures. A line opens its own page. */
export const LineTablePage: React.FC<{ data: BoardData }> = ({ data }) => {
  const { lines, kpis: k, entered, onOpenLine, audits } = data;
  const f = floorFigures(data);
  const news = useMemo(() => floorNews(data, f, 'Line'), [data]);
  const sum = (pick: (l: LinePerformanceSummary) => number) => num(add(lines, pick));
  const balance = (value: number, sent: number): [string, Tone?] => (sent > 0 ? [num(value), balanceTone(value, sent)] : ['—']);
  const columns: Column[] = [
    { label: 'SMV', group: 'plan', cell: l => [l.smv > 0 ? l.smv.toFixed(1) : '—'], total: f.smv ? f.smv.toFixed(1) : '—' },
    { label: 'Hourly target', group: 'plan', cell: l => [l.hourlyTarget ? num(l.hourlyTarget) : '—'], total: sum(l => l.hourlyTarget) },
    { label: f.today ? 'Day target' : 'Target', group: 'plan', cell: l => [l.dayPlan ? num(l.dayPlan.target) : '—'], total: num(f.plan) },
    ...(f.oneDay ? [{ label: 'Entered up to', group: 'made' as const, cell: (l: LinePerformanceSummary): [string] => [hourWord(entered.get(l.lineId)?.output)], total: '' }] : []),
    { label: 'Target so far', group: 'made', cell: l => [l.target ? num(l.target) : '—'], total: sum(l => l.target) },
    { label: 'Output', group: 'made', cell: l => [num(l.output)], total: num(f.made) },
    { label: 'Of target', group: 'made', cell: l => [pc(0)(l.achievementPct), perfTone(l.achievementPct)], total: pc(0)(f.performance) },
    { label: 'Efficiency', group: 'made', cell: l => [pc1(l.efficiencyPct), effToneFor(l.smv || null, l.targetEfficiencyPct)(l.efficiencyPct)], total: pc1(f.efficiency) },
    { label: 'DHU', group: 'quality', cell: l => [pc2(l.dhu), dhuTone(l.dhu)], total: pc2(f.dhu) },
    { label: 'Audit OQL', group: 'quality', cell: l => [pc2(l.todayOqlPct), oqlTone(l.todayOqlPct)], total: pc2(k.todayOqlPct) },
    { label: 'Audit pass / fail', group: 'quality', cell: l => { const [p, x] = [l.auditPassCount || 0, l.auditFailCount || 0]; return p + x > 0 ? [`${p}/${x}`, auditsTone(p, x)] : ['—']; }, total: audits.done > 0 ? `${audits.passed}/${audits.failed}` : '—' },
    { label: 'Defect sent', group: 'repair', cell: l => [num(l.sewSent)], total: num(k.sewSent) },
    { label: 'Defect received', group: 'repair', cell: l => [num(l.sewRecv)], total: num(k.sewRecv) },
    { label: 'Defect balance', group: 'repair', cell: l => balance(l.sewBal, l.sewSent), total: num(k.sewPending) },
    { label: 'Spot sent', group: 'repair', cell: l => [num(l.spotSent)], total: num(k.spotSent) },
    { label: 'Spot received', group: 'repair', cell: l => [num(l.spotRecv)], total: num(k.spotRecv) },
    { label: 'Spot balance', group: 'repair', cell: l => balance(l.spotBal, l.spotSent), total: num(k.spotPending) }
  ];
  return (
    <Board free data={data} word={f.word} entered={enteredInSewing(data)} news={news}>{() => (
    <div className="ltv-panel fov-table">
      <h2>All lines, {f.word.toLowerCase()}<span className="fov-hint">Choose a line to open its page</span></h2>
      {lines.length === 0 ? <p>No target or output entered yet.</p> : (
        <div>
          <table>
            <thead><tr><th scope="col">Line</th><th scope="col" className="fov-item">Item</th>{columns.map(c => <th key={c.label} scope="col" className={`fov-${c.group}`}>{c.label}</th>)}</tr></thead>
            <tbody>{lines.map(l => (
              <tr key={l.lineId} onClick={() => onOpenLine(l)}>
                <th scope="row"><button type="button">{l.lineId}</button></th>
                <td className="fov-item">{l.styleNumber}</td>
                {columns.map(c => { const [text, tone] = c.cell(l); return <td key={c.label}>{tone ? <span className={`ltv-pill ltv-${tone}`}>{text}</span> : text}</td>; })}
              </tr>
            ))}</tbody>
            <tfoot><tr><th scope="row">All</th><td className="fov-item">{lines.length} lines</td>{columns.map(c => <td key={c.label}>{c.total}</td>)}</tr></tfoot>
          </table>
        </div>
      )}
    </div>
    )}</Board>
  );
};

export interface UnitHour {
  key: string;
  label: string;
  output: number | null;
  target: number;
  checked: number | null;
  defective: number | null;
}

/** One table or machine, hour by hour. Sewing lines have a page of their own instead. */
export const UnitHours: React.FC<{ name: string; line: LinePerformanceSummary; hasQc: boolean; hours: UnitHour[]; stoppages: Array<{ id: string; text: string; open: boolean }>; onClose: () => void }> = ({ name, line, hasQc, hours, stoppages, onClose }) => {
  const pass = share(line.checkedGarments - line.defectiveGarments, line.checkedGarments);
  return (
    <div className="ltv fov-unit" role="dialog" aria-modal="true" aria-label={name} style={{ ['--u' as any]: 'clamp(11px, 1vw, 22px)' }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ltv-panel fov-table">
        <h2>{name}, {line.floor}<button type="button" onClick={onClose}>Close</button></h2>
        <p>{line.styleNumber ? `${line.styleNumber}. ` : ''}Output <b>{num(line.output)}</b> of <b>{num(line.target)}</b> <span className={`ltv-pill ltv-${perfTone(line.achievementPct) || 'slate'}`}>{pc(0)(line.achievementPct)}</span>{hasQc && pass !== null && <> QC pass <b>{pc1(pass)}</b></>}</p>
        <div>
          <table>
            <thead><tr><th scope="col">Hour</th><th scope="col" className="fov-plan">Target</th><th scope="col" className="fov-made">Output</th><th scope="col" className="fov-made">Of target</th>{hasQc && <><th scope="col" className="fov-quality">Checked</th><th scope="col" className="fov-quality">Defective</th></>}</tr></thead>
            <tbody>{hours.map(h => {
              const reached = h.output === null ? null : share(h.output, h.target);
              return (
                <tr key={h.key}><th scope="row">{h.label}</th><td>{h.target > 0 ? num(h.target) : '—'}</td><td>{num(h.output)}</td><td>{reached === null ? '—' : <span className={`ltv-pill ltv-${perfTone(reached)}`}>{pc(0)(reached)}</span>}</td>{hasQc && <><td>{num(h.checked)}</td><td>{num(h.defective)}</td></>}</tr>
              );
            })}</tbody>
          </table>
        </div>
        <h2>NPT</h2>
        {stoppages.length === 0 ? <p>No NPT entered.</p> : stoppages.map(s => <p key={s.id}><span className={`ltv-pill ltv-${s.open ? 'bad' : 'slate'}`}>{s.open ? 'Stopped now' : 'Over'}</span> {s.text}</p>)}
      </div>
    </div>
  );
};
