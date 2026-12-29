import React, { useEffect, useRef, useState } from 'react';
import { LineMasterItem } from '../types';
import { getBangladeshTodayIso, isFinishingUnit, lineDisplayName } from '../data/masterData';
import { ExportRecords } from '../services/exportData';
import { downloadFile, EXCEL_TYPE } from '../services/excelFile';
import { isLimitError, limitResetText } from '../services/cloudWatch';
import { fetchRecordsBetween } from '../services/firebaseLiveSync';
import { deviceKey } from '../services/demoMode';
import { lineReport } from '../services/lineReport';
import { printPages, workbookPages } from '../services/printWorkbook';

const FIELD = 'h-11 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-bold text-slate-900';
const LABEL = 'block text-xs font-bold text-slate-600';

/** The sewing lines, floor by floor */
export const LineChoice: React.FC<{ lines: LineMasterItem[]; value: string; onChange: (lineId: string) => void; every: string }> = ({ lines, value, onChange, every }) => {
  const sewing = lines.filter(l => /^Sew/.test(l.floor) && !isFinishingUnit(l.id));
  return (
    <label className={LABEL}>Line<select className={FIELD} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{every}</option>
      {Array.from(new Set(sewing.map(l => l.floor))).map(floor => (
        <optgroup key={floor} label={floor}>{sewing.filter(l => l.floor === floor).map(l => <option key={l.id} value={l.id}>{lineDisplayName(l.id)}</option>)}</optgroup>
      ))}
    </select></label>
  );
};

interface LineReportProps {
  /** The lines this person may see */
  lines: LineMasterItem[];
  /** What the app already holds. The demo uses only this; everyone else gets the saved records. */
  loaded: ExportRecords;
  userName: string;
  demo: boolean;
}

/** Everything of one line and one day on one page, on paper or in Excel. */
export const LineReport: React.FC<LineReportProps> = ({ lines, loaded, userName, demo }) => {
  const today = getBangladeshTodayIso();
  const [lineId, setLineId] = useState('');
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState<'' | 'file' | 'print'>('');
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const answer = useRef<HTMLParagraphElement>(null);

  useEffect(() => setMessage(null), [lineId, day]);
  // On a phone the answer would stay hidden below the button.
  useEffect(() => { if (message) answer.current?.scrollIntoView({ block: 'nearest' }); }, [message]);

  const make = async (how: 'file' | 'print') => {
    const line = lines.find(l => l.id === lineId);
    if (!line) {
      setMessage({ text: 'Choose the line first.', bad: true });
      return;
    }
    setBusy(how);
    setMessage(null);
    try {
      const saved = demo ? loaded : { ...loaded, ...(await fetchRecordsBetween(day, day, lineId)) };
      let preparedBy = userName;
      try { preparedBy = localStorage.getItem(deviceKey('nfl_report_prepared_by')) ?? userName; } catch { /* The user's own name stays. */ }
      const made = lineReport(saved, { lineId, floor: line.floor, day, olderSetups: loaded.setups, preparedBy, demo });
      if (!made) {
        setMessage({ text: `Nothing was entered for line ${lineDisplayName(lineId)} on this day.`, bad: true });
        return;
      }
      if (how === 'print') printPages(workbookPages(made.file));
      else downloadFile(made.name, made.file, EXCEL_TYPE);
      setMessage({ text: how === 'print' ? 'The report is in the print window.' : `${made.name} is ready.`, bad: false });
    } catch (e) {
      console.warn('Line report:', e);
      setMessage({ text: isLimitError(e) ? `Today's free cloud limit is used up. Try again after ${limitResetText()}.` : 'The report could not be made. Check the internet and try again.', bad: true });
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="rounded-xl border border-blue-300 bg-blue-50 p-4" aria-label="One line, all data">
      <h3 className="text-sm font-black text-nfl-heading">One line, all data together</h3>
      <p className="mt-0.5 text-xs font-semibold text-slate-600">Production, In line, End line, Audit, defects, operators and NPT of one line, hour by hour, in one report.</p>
      <div className="mt-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-4">
        <LineChoice lines={lines} value={lineId} onChange={setLineId} every="Choose the line" />
        <label className={LABEL}>Day<input type="date" className={FIELD} value={day} max={today} onChange={e => e.target.value && setDay(e.target.value)} /></label>
        <button type="button" onClick={() => make('print')} disabled={Boolean(busy)} className="h-11 rounded-lg border-2 border-blue-700 bg-white px-4 text-sm font-black text-nfl-heading hover:bg-blue-100 disabled:opacity-60">{busy === 'print' ? 'Making the page' : 'Print'}</button>
        <button type="button" onClick={() => make('file')} disabled={Boolean(busy)} className="h-11 rounded-lg bg-blue-700 px-4 text-sm font-black text-white hover:bg-blue-800 disabled:opacity-60">{busy === 'file' ? 'Making the file' : 'Download Excel'}</button>
      </div>
      <p ref={answer} role="status" className={`mt-2 text-xs font-bold ${message?.bad ? 'text-red-700' : 'text-emerald-800'}`}>{message?.text}</p>
    </section>
  );
};
