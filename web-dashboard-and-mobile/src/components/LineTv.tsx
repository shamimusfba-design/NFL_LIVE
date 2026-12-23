import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LineMasterItem } from '../types';
import { getBangladeshTodayIso, hourNoOfSlot, isDepartmentFloor, isFinishingUnit } from '../data/masterData';
import { LineHourRow, LineTvStats, computeLineTvStats } from '../services/lineTvStats';
import { LineLiveData, startLineListeners } from '../services/firebaseLiveSync';
import './LineTv.css';

export type LineTvMode = 'BOTH' | 'PRODUCTION' | 'QUALITY';

const MODES: Array<{ id: LineTvMode; label: string }> = [
  { id: 'PRODUCTION', label: 'Production' },
  { id: 'QUALITY', label: 'Quality' },
  { id: 'BOTH', label: 'Production and quality' }
];

/** Factory limits: DHU below 4%, audit passes at OQL 4.5% or less. */
const DHU_LIMIT = 4;
const OQL_LIMIT = 4.5;

type Tone = 'good' | 'warn' | 'bad' | '';
/** Colour follows the number as it is shown: 64.97 reads 65.0%, so it has met a 65% target. */
const shown = (v: number) => Math.round(v * 10) / 10;
const higherIsBetter = (v: number | null, good: number, near: number): Tone => (v === null ? '' : shown(v) >= good ? 'good' : shown(v) >= near ? 'warn' : 'bad');
const lowerIsBetter = (v: number | null, limit: number, near: number): Tone => (v === null ? '' : v <= limit ? 'good' : v <= near ? 'warn' : 'bad');
const perfTone = (v: number | null) => higherIsBetter(v, 95, 80);
const dhuTone = (v: number | null) => lowerIsBetter(v, DHU_LIMIT, 6);
const oqlTone = (v: number | null) => lowerIsBetter(v, OQL_LIMIT, 7);

const num = (v: number | null) => (v === null ? '—' : Math.round(v).toLocaleString('en-US'));
const pc = (v: number | null, digits = 1) => (v === null ? '—' : `${v.toFixed(digits)}%`);

const Tile: React.FC<{ label: string; value: string; note?: string; tone?: Tone }> = ({ label, value, note, tone }) => (
  <div className={`ltv-tile${tone ? ` ltv-${tone}` : ''}`}>
    <span>{label}</span>
    <b>{value}</b>
    {note && <small>{note}</small>}
  </div>
);

interface Column {
  label: string;
  cell: (h: LineHourRow) => string;
  total: (s: LineTvStats) => string;
  tone?: (h: LineHourRow) => Tone;
}

function columnsFor(mode: LineTvMode, effTone: (v: number | null) => Tone): { production: Column[]; quality: Column[] } {
  const production: Column[] = [
    { label: 'Hourly target', cell: h => num(h.target), total: s => num(s.todayTargetDue) },
    { label: 'Hourly output', cell: h => num(h.output), total: s => num(s.todayOutput) },
    { label: 'Total target', cell: h => num(h.totalTarget), total: s => num(s.todayTargetDue) },
    { label: 'Total output', cell: h => num(h.totalOutput), total: s => num(s.todayOutput) },
    { label: 'Efficiency', cell: h => pc(h.efficiencyPct), total: s => pc(s.todayEfficiencyPct), tone: h => effTone(h.efficiencyPct) },
    { label: 'Performance', cell: h => pc(h.performancePct), total: s => pc(s.todayPerformancePct), tone: h => perfTone(h.performancePct) }
  ];
  const rates: Column[] = [
    { label: 'DHU', cell: h => pc(h.dhuPct, 2), total: s => pc(s.todayDhuPct, 2), tone: h => dhuTone(h.dhuPct) },
    { label: 'OQL', cell: h => pc(h.oqlPct, 2), total: s => pc(s.todayOqlPct, 2), tone: h => oqlTone(h.oqlPct) }
  ];
  const repair: Column[] = [
    { label: 'Defect sent', cell: h => num(h.defectSent), total: s => num(s.defectSent) },
    { label: 'Defect received', cell: h => num(h.defectReceived), total: s => num(s.defectReceived) },
    { label: 'Defect balance', cell: h => num(h.defectBalance), total: s => num(s.defectBalance), tone: h => (h.defectBalance ? 'bad' : '') },
    { label: 'Spot sent', cell: h => num(h.spotSent), total: s => num(s.spotSent) },
    { label: 'Spot received', cell: h => num(h.spotReceived), total: s => num(s.spotReceived) },
    { label: 'Spot balance', cell: h => num(h.spotBalance), total: s => num(s.spotBalance), tone: h => (h.spotBalance ? 'bad' : '') }
  ];
  return {
    production: mode === 'QUALITY' ? [] : production,
    quality: mode === 'PRODUCTION' ? [] : mode === 'QUALITY' ? [...rates, ...repair] : repair
  };
}

const HourTable: React.FC<{ stats: LineTvStats; mode: LineTvMode; currentHour: number | null; effTone: (v: number | null) => Tone }> = ({ stats, mode, currentHour, effTone }) => {
  const { production, quality } = columnsFor(mode, effTone);
  const columns = [...production, ...quality];
  const split = production.length > 0 && quality.length > 0 ? production.length : -1;
  // Text grows with the free height: fewer rows, bigger numbers.
  const height = mode === 'BOTH' ? 22 : mode === 'QUALITY' ? 23.5 : 32;
  const rowFont = Math.min(2.3, (height / (stats.hours.length + 2)) * 0.68);
  return (
    <div className="ltv-table" style={{ flex: `${height} 1 0`, ['--row-font' as any]: `calc(var(--u) * ${rowFont})` }}>
      <table>
        <thead>
          <tr>
            <th scope="col" style={{ textAlign: 'left', paddingLeft: 'calc(var(--u) * 1)' }}>Hour</th>
            {columns.map((c, i) => <th key={c.label} scope="col" className={i === split ? 'ltv-split' : undefined}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {stats.hours.map(h => (
            <tr key={h.no} className={h.no === currentHour ? 'ltv-current' : undefined}>
              <th scope="row">{h.label}</th>
              {columns.map((c, i) => {
                const text = c.cell(h);
                const tone = c.tone?.(h);
                return (
                  <td key={c.label} className={`${i === split ? 'ltv-split ' : ''}${text === '—' ? 'ltv-idle' : tone ? `ltv-t-${tone}` : ''}`}>{text}</td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Today</th>
            {columns.map((c, i) => <td key={c.label} className={i === split ? 'ltv-split' : undefined}>{c.total(stats)}</td>)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
};

/** The page itself: takes finished numbers and fills the screen with them. */
export const LineTvBoard: React.FC<{ stats: LineTvStats; mode: LineTvMode; currentHour: number | null; header: React.ReactNode }> = ({ stats: s, mode, currentHour, header }) => {
  const effTarget = s.targetEfficiencyPct ?? 75;
  const effTone = (v: number | null) => higherIsBetter(v, effTarget, effTarget * 0.85);
  const showProduction = mode !== 'QUALITY';
  const showQuality = mode !== 'PRODUCTION';
  return (
    <>
      {header}
      {!s.hasTargetToday && <div className="ltv-note">No target set for line {s.lineId} today. IE sets it in Target Setting.</div>}

      {showProduction && (
        <div className={`ltv-row${mode === 'PRODUCTION' ? ' ltv-big' : ''}`} style={{ flex: `${mode === 'BOTH' ? 7.2 : 12} 1 0`, gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}>
          <Tile label="Order quantity" value={num(s.orderQty)} />
          <Tile label="Input quantity" value={num(s.inputQty)} />
          <Tile label="Output quantity" value={num(s.outputQty)} note={`Today ${num(s.todayOutput)}`} />
          <Tile label="Today efficiency" value={pc(s.todayEfficiencyPct)} tone={effTone(s.todayEfficiencyPct)} note={s.hasTargetToday ? `Target ${pc(effTarget, 0)}` : undefined} />
          <Tile label="Today performance" value={pc(s.todayPerformancePct)} tone={perfTone(s.todayPerformancePct)} note={`${num(s.todayOutput)} of ${num(s.todayTargetDue)} pcs`} />
          <Tile label="Up to date efficiency" value={pc(s.upToDateEfficiencyPct)} tone={effTone(s.upToDateEfficiencyPct)} note={s.upToDateScope === 'JOB' ? 'Since this job started' : 'This month'} />
        </div>
      )}

      {showQuality && (
        <>
          <div className={`ltv-row${mode === 'QUALITY' ? ' ltv-big' : ''}`} style={{ flex: `${mode === 'BOTH' ? 12.6 : 15} 1 0`, gridTemplateColumns: 'repeat(2, minmax(0, 1fr)) minmax(0, 2fr) minmax(0, 2fr)', gridTemplateRows: 'repeat(2, minmax(0, 1fr))' }}>
            <Tile label="Today DHU in line" value={pc(s.todayDhuPct, 2)} tone={dhuTone(s.todayDhuPct)} />
            <Tile label="Today OQL" value={pc(s.todayOqlPct, 2)} tone={oqlTone(s.todayOqlPct)} />
            <div className="ltv-list" style={{ gridRow: '1 / 3', gridColumn: '3' }}>
              <h2>Today top 5 DHU</h2>
              {s.topDefects.length === 0 ? <p>No defects entered yet today.</p> : (
                <ol>{s.topDefects.map((d, i) => <li key={d.name}><i>{i + 1}</i><em>{d.name}</em><b>{d.count}</b><small>{pc(d.dhuPct, 2)}</small></li>)}</ol>
              )}
            </div>
            <div className="ltv-list" style={{ gridRow: '1 / 3', gridColumn: '4' }}>
              <h2>Today top 5 defective operators</h2>
              {s.topOperators.length === 0 ? <p>No operator entered yet today.</p> : (
                <ol>{s.topOperators.map((o, i) => <li key={o.id}><i>{i + 1}</i><em>{o.name ? `${o.id}  ${o.name}` : o.id}</em><b>{o.defects}</b></li>)}</ol>
              )}
            </div>
            <Tile label="Weekly DHU" value={pc(s.weeklyDhuPct, 2)} tone={dhuTone(s.weeklyDhuPct)} />
            <Tile label="Weekly OQL" value={pc(s.weeklyOqlPct, 2)} tone={oqlTone(s.weeklyOqlPct)} />
          </div>
          <div className="ltv-repair" style={{ flex: '4.4 1 0' }}>
            <Tile label="Total defect sent" value={num(s.defectSent)} />
            <Tile label="Defect rectified" value={num(s.defectReceived)} />
            <Tile label="Defect balance" value={num(s.defectBalance)} tone={s.defectBalance !== 0 ? 'bad' : 'good'} />
            <Tile label="Spot sent" value={num(s.spotSent)} />
            <Tile label="Spot rectified" value={num(s.spotReceived)} />
            <Tile label="Spot balance" value={num(s.spotBalance)} tone={s.spotBalance !== 0 ? 'bad' : 'good'} />
          </div>
        </>
      )}
      <HourTable stats={s} mode={mode} currentHour={currentHour} effTone={effTone} />
    </>
  );
};

const unit = () => (typeof window === 'undefined' ? 19.2 : window.innerWidth < 768 && window.innerHeight > window.innerWidth ? 11 : Math.min(window.innerWidth / 100, window.innerHeight / 56.25));

const goFullScreen = () => {
  try {
    void document.documentElement.requestFullscreen?.()?.catch(() => {});
  } catch {
    // Some TV browsers have no full screen call; the page already covers the whole window.
  }
};

interface LineTvProps {
  line: LineMasterItem;
  mode: LineTvMode;
  onModeChange: (mode: LineTvMode) => void;
  onToggleTheme: () => void;
  onChangeLine: () => void;
  onClose: () => void;
  /** Demo screens show this data and never open the cloud. */
  demoData?: LineLiveData;
}

export const LineTv: React.FC<LineTvProps> = ({ line, mode, onModeChange, onToggleTheme, onChangeLine, onClose, demoData }) => {
  const [data, setData] = useState<LineLiveData | null>(null);
  const [connected, setConnected] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const [u, setU] = useState(unit);
  const [isFull, setIsFull] = useState(() => Boolean(document.fullscreenElement));
  const [controls, setControls] = useState(true);
  const hideTimer = useRef<number>();
  const todayIso = useMemo(() => getBangladeshTodayIso(), [Math.floor(now.getTime() / 1000)]);

  // A new day opens a new history window, so a TV that is never switched off keeps the right dates.
  useEffect(() => {
    if (demoData) return;
    setData(null);
    return startLineListeners(line.id, setData, setConnected);
  }, [line.id, todayIso, Boolean(demoData)]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    const resize = () => setU(unit());
    const full = () => { setIsFull(Boolean(document.fullscreenElement)); resize(); };
    window.addEventListener('resize', resize);
    document.addEventListener('fullscreenchange', full);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', resize);
      document.removeEventListener('fullscreenchange', full);
    };
  }, []);

  // Any movement or key shows the controls for a few seconds.
  useEffect(() => {
    const wake = () => {
      setControls(true);
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => {
        setControls(false);
        (document.activeElement as HTMLElement | null)?.blur?.();
      }, 5000);
    };
    wake();
    const events = ['mousemove', 'keydown', 'touchstart'];
    events.forEach(e => window.addEventListener(e, wake));
    return () => {
      window.clearTimeout(hideTimer.current);
      events.forEach(e => window.removeEventListener(e, wake));
    };
  }, []);

  // Ask the TV not to sleep. The lock is lost when the page is hidden, so it is taken again on return.
  useEffect(() => {
    let lock: any = null;
    let gone = false;
    const take = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await (navigator as any).wakeLock?.request('screen');
        if (gone) void lock?.release();
      } catch {
        // Not supported or refused: the TV's own sleep setting applies.
      }
    };
    void take();
    document.addEventListener('visibilitychange', take);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', take);
      void lock?.release?.();
    };
  }, []);

  const source = demoData || data;
  const stats = useMemo(
    () => (source ? computeLineTvStats(line.id, line.floor, todayIso, source.setups, source.productions, source.qualities) : null),
    [source, line.id, line.floor, todayIso]
  );

  const dhaka = (opts: Intl.DateTimeFormatOptions) => now.toLocaleString('en-US', { timeZone: 'Asia/Dhaka', ...opts });
  const hour24 = (now.getUTCHours() + 6) % 24;
  const currentHour = hourNoOfSlot(line.id, `${hour24}:00 - ${hour24 + 1}:00`);
  const online = Boolean(demoData) || connected;

  const header = (
    <header className="ltv-head">
      <div className="ltv-sign">Line {line.id}</div>
      <div className="ltv-facts">
        <div className="ltv-fact"><span>Job no</span><b>{stats?.jobNo || '—'}</b></div>
        <div className="ltv-fact"><span>Style no</span><b>{stats?.styleNo || '—'}</b></div>
        {stats?.item && <div className="ltv-fact"><span>Item</span><b>{stats.item}</b></div>}
        <div className="ltv-fact ltv-clock">
          <b>{dhaka({ hour: 'numeric', minute: '2-digit', hour12: true })}</b>
          <span className={online ? undefined : 'ltv-offline'}>
            {online ? `${line.floor}, ${dhaka({ weekday: 'short', day: 'numeric', month: 'short' })}` : 'Offline. Numbers may be old.'}
          </span>
        </div>
      </div>
    </header>
  );

  return (
    <div className={`ltv${controls ? '' : ' ltv-quiet'}`} style={{ ['--u' as any]: `${u}px` }}>
      {stats ? (
        <LineTvBoard stats={stats} mode={mode} currentHour={currentHour} header={header} />
      ) : (
        <>{header}<div className="ltv-wait">{connected ? `Loading line ${line.id}…` : 'No connection. This page fills in when the internet is back.'}</div></>
      )}
      <div className={`ltv-controls${controls ? ' ltv-show' : ''}`}>
        {MODES.map(m => <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => onModeChange(m.id)}>{m.label}</button>)}
        <button type="button" onClick={() => (isFull ? void document.exitFullscreen() : goFullScreen())}>{isFull ? 'Exit full screen' : 'Full screen'}</button>
        <button type="button" onClick={onToggleTheme}>Day / night</button>
        <button type="button" onClick={onChangeLine}>Change line</button>
        <button type="button" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); onClose(); }}>Close</button>
      </div>
    </div>
  );
};

/** Choose which line this TV belongs to. The choice goes into the page address, so the TV can bookmark it. */
export const LineTvPicker: React.FC<{ lines: LineMasterItem[]; onPick: (lineId: string) => void; onClose: () => void }> = ({ lines, onPick, onClose }) => {
  const sewing = lines.filter(l => l.isActive !== false && !isDepartmentFloor(l.floor) && !isFinishingUnit(l.id));
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-4" role="dialog" aria-modal="true" aria-label="Line TV">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-5 text-slate-900">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-black">Line TV</h2>
            <p className="mt-1 text-sm text-slate-600">Choose the line this screen belongs to. It opens in full screen. Bookmark the address on that TV and it opens the same line every time.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-black text-slate-700 hover:bg-slate-200">✕</button>
        </div>
        {(['Sew 1', 'Sew 2', 'Sew 3'] as const).map(floor => (
          <div key={floor} className="mt-4">
            <h3 className="mb-2 text-sm font-bold text-slate-700">{floor}</h3>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
              {sewing.filter(l => l.floor === floor).map(l => (
                <button key={l.id} type="button" onClick={() => { goFullScreen(); onPick(l.id); }} className="rounded-lg border border-slate-300 bg-slate-50 py-3 text-sm font-black text-slate-900 hover:border-blue-600 hover:bg-blue-50">
                  {l.id}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
