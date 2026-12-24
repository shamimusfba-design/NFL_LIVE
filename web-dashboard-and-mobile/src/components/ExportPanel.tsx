import React, { useEffect, useState } from 'react';
import { FloorId, LineMasterItem } from '../types';
import { floorMatches, getBangladeshTodayIso, lineDisplayName } from '../data/masterData';
import { ExportRecords, exportSheets } from '../services/exportData';
import { downloadFile, EXCEL_TYPE, excelFile } from '../services/excelFile';
import { isLimitError, limitResetText } from '../services/cloudWatch';
import { countRecordsBetween, fetchRecordsBetween } from '../services/firebaseLiveSync';

const MOST_DAYS = 31;
/** The free cloud plan allows 50,000 reads a day for everybody together, so a file this large is asked about first. */
const LARGE = 10000;
const FLOORS: Array<{ id: FloorId; label: string }> = [
  { id: 'Factory', label: 'Whole factory' }, { id: 'All Sewing', label: 'All sewing floors' }, { id: 'Sew 1', label: 'Sew 1' }, { id: 'Sew 2', label: 'Sew 2' }, { id: 'Sew 3', label: 'Sew 3' },
  { id: 'Cutting', label: 'Cutting' }, { id: 'Print', label: 'Print' }, { id: 'Embroidery', label: 'Embroidery' }
];
const shift = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86400000).toISOString().slice(0, 10);

interface ExportPanelProps {
  lines: LineMasterItem[];
  floor: FloorId;
  /** The only floor this person may take, or null for every floor */
  lockedFloor: FloorId | null;
  /** What the app already holds. The demo account exports only this; everyone else gets the saved records from the cloud. */
  loaded: ExportRecords;
  demo: boolean;
}

/** One Excel file with every record of the chosen days: targets, production, quality, defects, NPT and more. */
export const ExportPanel: React.FC<ExportPanelProps> = ({ lines, floor: startFloor, lockedFloor, loaded, demo }) => {
  const today = getBangladeshTodayIso();
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = shift(monthStart, -1);
  const quick = [
    { label: 'Today', from: today, to: today },
    { label: 'Yesterday', from: shift(today, -1), to: shift(today, -1) },
    { label: 'Last 7 days', from: shift(today, -6), to: today },
    { label: 'This month', from: monthStart, to: today },
    { label: 'Last month', from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd }
  ];
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [floor, setFloor] = useState<FloorId>(startFloor);
  const [lineId, setLineId] = useState('');
  const [busy, setBusy] = useState(false);
  const [large, setLarge] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const problem = !(days > 0) ? 'The first day must be before the last day.' : days > MOST_DAYS ? `Choose at most ${MOST_DAYS} days for one file.` : '';
  const known = lockedFloor ? FLOORS.filter(f => f.id === lockedFloor) : FLOORS.some(f => f.id === floor) ? FLOORS : [...FLOORS, { id: floor, label: floor }];

  // A new choice makes the earlier answer about its size worthless.
  useEffect(() => { setLarge(null); setMessage(null); }, [from, to, floor, lineId]);

  const make = async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (!demo && large === null) {
        const count = await countRecordsBetween(from, to, lineId);
        if (count > LARGE) {
          setLarge(count);
          return;
        }
      }
      const saved = demo ? loaded : { ...loaded, ...(await fetchRecordsBetween(from, to, lineId)) };
      setLarge(null);
      const sheets = exportSheets(saved, { from, to, floor, lineId, olderSetups: loaded.setups });
      const rows = sheets.reduce((a, s) => a + s.rows.length, 0);
      if (rows === 0) {
        setMessage({ text: 'Nothing was entered on these days, so no file was made.', bad: true });
        return;
      }
      const name = [demo ? 'DEMO' : 'NFL', (lineId ? `Line-${lineDisplayName(lineId)}` : floor).replace(/[^\w-]+/g, '-'), from, ...(to !== from ? ['to', to] : [])].join('_');
      downloadFile(`${name}.xlsx`, excelFile(sheets), EXCEL_TYPE);
      setMessage({ text: `${name}.xlsx is ready: ${rows.toLocaleString('en-US')} rows on ${sheets.length} sheets.`, bad: false });
    } catch (e) {
      console.warn('Export:', e);
      const usedUp = isLimitError(e);
      setMessage({ text: usedUp ? `Today's free cloud limit is used up, so no file was made. Try again after ${limitResetText()}.` : 'The records could not be read from the cloud. Check the internet and try again.', bad: true });
    } finally {
      setBusy(false);
    }
  };

  const field = 'h-11 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-bold text-slate-900';
  const label = 'block text-xs font-bold text-slate-600';
  return (
    <section className="rounded-xl border border-emerald-300 bg-emerald-50 p-4" aria-label="Export all data">
      <h3 className="text-sm font-black text-emerald-900">Export all data to Excel</h3>
      <p className="mt-0.5 text-xs font-semibold text-slate-600">Targets, hourly production, iron and packing, quality, defects, operators, NPT, weekly and monthly data, each on its own sheet.</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {quick.map(q => {
          const on = q.from === from && q.to === to;
          return (
            <button key={q.label} type="button" aria-pressed={on} onClick={() => { setFrom(q.from); setTo(q.to); }}
              className={`h-9 rounded-lg border px-3 text-xs font-bold ${on ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>{q.label}</button>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-5">
        <label className={label}>From<input type="date" className={field} value={from} max={today} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
        <label className={label}>To<input type="date" className={field} value={to} max={today} onChange={e => e.target.value && setTo(e.target.value)} /></label>
        <label className={label}>Floor<select className={field} value={floor} onChange={e => { setFloor(e.target.value as FloorId); setLineId(''); }}>{known.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
        <label className={label}>Line<select className={field} value={lineId} onChange={e => setLineId(e.target.value)}>
          <option value="">All lines</option>
          {lines.filter(l => floorMatches(l.floor, floor)).map(l => <option key={l.id} value={l.id}>{lineDisplayName(l.id)}</option>)}
        </select></label>
        <button type="button" onClick={make} disabled={busy || Boolean(problem)} className="col-span-2 h-11 rounded-lg bg-emerald-700 px-4 text-sm font-black text-white hover:bg-emerald-800 disabled:opacity-60 sm:col-span-1">{busy ? 'Making the file' : large !== null ? 'Download anyway' : 'Download Excel'}</button>
      </div>
      {large !== null && !busy && (
        <p className="mt-2 text-xs font-bold text-amber-800">This file reads {large.toLocaleString('en-US')} records. The free cloud plan allows 50,000 a day for the whole factory; past that nobody can open or save data until the next day. Fewer days or one line reads less.</p>
      )}
      <p role="status" className={`mt-2 text-xs font-bold ${problem || message?.bad ? 'text-red-700' : 'text-emerald-800'}`}>{problem || message?.text}</p>
    </section>
  );
};
