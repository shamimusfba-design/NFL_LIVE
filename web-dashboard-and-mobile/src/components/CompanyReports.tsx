import React, { useEffect, useRef, useState } from 'react';
import { FloorId, LineMasterItem } from '../types';
import { floorMatches, getBangladeshTodayIso, lineDisplayName } from '../data/masterData';
import { COMPANY_REPORTS, CompanyReport, EarlierMonths, companyReport, loadFormat, readEarlierMonths } from '../services/companyReports';
import { ExportRecords } from '../services/exportData';
import { downloadFile, EXCEL_TYPE } from '../services/excelFile';
import { ManyReads, keepOnDevice, readFromDevice } from '../services/cloudShelf';
import { isLimitError, limitResetText } from '../services/cloudWatch';
import { fetchReportRecords } from '../services/firebaseLiveSync';
import { deviceKey } from '../services/demoMode';
import { printPages, workbookPages } from '../services/printWorkbook';
import { LineChoice } from './LineReport';

/** The free cloud plan allows 50,000 reads a day for everybody together, so a file this large is asked about first. */
const LARGE = 10000;
const NAME_KEY = 'nfl_report_prepared_by';
const A4_KEY = 'nfl_report_print_a4';
const shift = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86400000).toISOString().slice(0, 10);
const earlierKey = (report: CompanyReport) => `company-report-${report}`;

interface CompanyReportsProps {
  lines: LineMasterItem[];
  /** The only floor this person may take, or null for every floor */
  lockedFloor: FloorId | null;
  /** What the app already holds. The demo exports only this; everyone else gets the saved records. */
  loaded: ExportRecords;
  /** Offered as "Prepared by" */
  userName: string;
  demo: boolean;
}

/** The factory's own Excel reports, filled with what is entered so far. */
export const CompanyReports: React.FC<CompanyReportsProps> = ({ lines, lockedFloor, loaded, userName, demo }) => {
  const today = getBangladeshTodayIso();
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7));
  const [report, setReport] = useState<CompanyReport>('inspection');
  const [whole, setWhole] = useState(false);
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(months[0]);
  const [name, setName] = useState(() => {
    try { return localStorage.getItem(deviceKey(NAME_KEY)) ?? userName; } catch { return userName; }
  });
  const [lineId, setLineId] = useState('');
  const [a4, setA4] = useState(() => { try { return localStorage.getItem(deviceKey(A4_KEY)) === '1'; } catch { return false; } });
  const [earlier, setEarlier] = useState<EarlierMonths | null>(null);
  const [busy, setBusy] = useState<'' | 'file' | 'print'>('');
  const [large, setLarge] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean; notes: string[] } | null>(null);
  const answer = useRef<HTMLDivElement>(null);
  const yearly = whole && report !== 'audit' && !lineId;

  useEffect(() => { setLarge(null); setMessage(null); }, [report, whole, day, month, lineId]);
  useEffect(() => {
    let gone = false;
    setEarlier(null);
    if (!demo && report !== 'audit') void readFromDevice<EarlierMonths>(earlierKey(report)).then(kept => { if (!gone && kept) setEarlier(kept); });
    return () => { gone = true; };
  }, [report, demo]);

  // On a phone the answer would stay hidden below the button.
  useEffect(() => { if (message || large !== null) answer.current?.scrollIntoView({ block: 'nearest' }); }, [message, large]);

  const fail = (text: string) => setMessage({ text, bad: true, notes: [] });

  const chooseEarlier = async (file: File | undefined) => {
    if (!file) return;
    try {
      const read = readEarlierMonths(report, file.name, new Uint8Array(await file.arrayBuffer()));
      setEarlier(read);
      setMessage(null);
      if (!demo) void keepOnDevice(earlierKey(report), read);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'The file could not be read.');
    }
  };

  const make = async (how: 'file' | 'print') => {
    setBusy(how);
    setMessage(null);
    try {
      const days: string[] = [];
      if (!whole) days.push(day);
      else for (let d = `${month}-01`; d.startsWith(month) && d <= today; d = shift(d, 1)) days.push(d);
      const [format, saved] = await Promise.all([
        loadFormat(report),
        demo ? loaded : fetchReportRecords(days, report === 'audit', large === null ? LARGE : Infinity)
      ]);
      setLarge(null);
      const made = companyReport(format, {
        report, days, month: whole, today, preparedBy: name, demo, earlier: yearly ? earlier : null,
        qualities: saved.qualities.filter(q => (!lockedFloor || floorMatches(q.floor, lockedFloor)) && (!lineId || q.lineId === lineId)), line: lineId && lineDisplayName(lineId),
        // An older target counts for a day whose own target was not saved.
        setups: [...saved.setups, ...loaded.setups]
      });
      if (!made) {
        fail(`No ${report === 'inspection' ? 'end line check' : 'audit'} was entered ${lineId ? `for line ${lineDisplayName(lineId)} ` : ''}${whole ? 'in this month' : 'on this day'}, so there is nothing to ${how === 'print' ? 'print' : 'download'}.`);
        return;
      }
      if (how === 'print') {
        // A month has a page for every day; those are printed one by one, with "One day".
        printPages(workbookPages(made.file, sheet => !whole || !/^\d\d\.\d\d\.\d\d$/.test(sheet), a4));
        setMessage({ text: whole ? 'The month\'s summary pages are in the print window. For the page of a day, choose "One day".' : 'The report is in the print window.', bad: false, notes: made.notes });
        return;
      }
      downloadFile(made.name, made.file, EXCEL_TYPE);
      setMessage({ text: `${made.name} is ready${whole ? `: ${made.days.length} ${made.days.length === 1 ? 'day' : 'days'}` : ''}.`, bad: false, notes: made.notes });
    } catch (e) {
      if (e instanceof ManyReads) {
        setLarge(e.reads);
        return;
      }
      console.warn('Company report:', e);
      fail(isLimitError(e) ? `Today's free cloud limit is used up, so no file was made. Try again after ${limitResetText()}.` : 'The report could not be made. Check the internet and try again.');
    } finally {
      setBusy('');
    }
  };

  const field = 'h-11 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-bold text-slate-900';
  const label = 'block text-xs font-bold text-slate-600';
  const choice = (on: boolean) => `min-h-[44px] rounded-lg border px-3 text-xs font-bold ${on ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`;
  return (
    <section className="rounded-xl border border-blue-300 bg-blue-50 p-4" aria-label="Company reports">
      <h3 className="text-sm font-black text-nfl-heading">Company reports</h3>
      <p className="mt-0.5 text-xs font-semibold text-slate-600">The company's own Excel format, filled with everything entered up to now.</p>
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Report">
        {COMPANY_REPORTS.map(r => <button key={r.id} type="button" aria-pressed={report === r.id} onClick={() => setReport(r.id)} className={choice(report === r.id)}>{r.label}</button>)}
      </div>
      <p className="mt-1.5 text-xs font-semibold text-slate-600">{COMPANY_REPORTS.find(r => r.id === report)!.note}</p>
      <div className="mt-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-4">
        <div className="col-span-2 grid grid-cols-2 gap-1.5 sm:col-span-1" role="group" aria-label="One day or the whole month">
          <button type="button" aria-pressed={!whole} onClick={() => setWhole(false)} className={choice(!whole)}>One day</button>
          <button type="button" aria-pressed={whole} onClick={() => setWhole(true)} className={choice(whole)}>Whole month</button>
        </div>
        {whole
          ? <label className={label}>Month<select className={field} value={month} onChange={e => setMonth(e.target.value)}>{months.map(m => <option key={m} value={m}>{new Date(`${m}-01`).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}</option>)}</select></label>
          : <label className={label}>Day<input type="date" className={field} value={day} max={today} onChange={e => e.target.value && setDay(e.target.value)} /></label>}
        <label className={label}>Prepared by<input className={field} value={name} maxLength={40} onChange={e => {
          setName(e.target.value);
          try { localStorage.setItem(deviceKey(NAME_KEY), e.target.value); } catch { /* This browser does not remember it. */ }
        }} /></label>
        <LineChoice lines={lines} value={lineId} onChange={setLineId} every="All lines" />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => make('print')} disabled={Boolean(busy)} className="h-11 min-w-[8rem] flex-1 rounded-lg border-2 border-blue-700 bg-white px-4 text-sm font-black text-nfl-heading hover:bg-blue-100 disabled:opacity-60 sm:flex-none">{busy === 'print' ? 'Making the pages' : 'Print'}</button>
        <button type="button" onClick={() => make('file')} disabled={Boolean(busy)} className="h-11 min-w-[8rem] flex-1 rounded-lg bg-blue-700 px-2 text-sm font-black text-white hover:bg-blue-800 disabled:opacity-60 sm:flex-none">{busy === 'file' ? 'Making the file' : 'Download Excel'}</button>
        {report !== 'audit' && (
          <label className="inline-flex min-h-[44px] items-center gap-2 text-xs font-bold text-slate-600">
            <input type="checkbox" className="h-5 w-5" checked={a4} onChange={e => {
              setA4(e.target.checked);
              try { localStorage.setItem(deviceKey(A4_KEY), e.target.checked ? '1' : '0'); } catch { /* This browser does not remember it. */ }
            }} />Print on A4 (the format is Legal)
          </label>
        )}
      </div>
      {yearly && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
          <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 font-bold text-slate-700 focus-within:ring-2 focus-within:ring-blue-600">
            {earlier ? 'Choose another file' : 'Choose last month\'s report file'}
            <input type="file" accept=".xlsx" className="sr-only" onChange={e => { void chooseEarlier(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <span className="min-w-0 flex-1 basis-52">{earlier ? `Earlier months come from "${earlier.fileName}".` : 'Optional. It brings the earlier months into the Yearly sheet. The file stays on this device.'}</span>
        </div>
      )}
      {large !== null && !busy && (
        <p className="mt-2 text-xs font-bold text-amber-800">This report reads {large.toLocaleString('en-US')} records. The free cloud plan allows 50,000 a day for the whole factory; past that nobody can open or save data until the next day. One day reads less. Press the button again to go on.</p>
      )}
      <div ref={answer} role="status" className="mt-2 text-xs font-bold">
        {message && <p className={message.bad ? 'text-red-700' : 'text-emerald-800'}>{message.text}</p>}
        {message && message.notes.length > 0 && (
          <ul className="mt-1 list-disc space-y-1 pl-4 text-amber-800">{message.notes.map(n => <li key={n}>{n}</li>)}</ul>
        )}
      </div>
    </section>
  );
};
