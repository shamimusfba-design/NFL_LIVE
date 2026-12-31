import React, { useEffect, useRef, useState } from 'react';
import { Tone } from './lineTvTones';

const stillness = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

/** A number that runs up to its value, from 0 when the slide opens and from the old value when new data arrives. */
export const Count: React.FC<{ value: number | null; format: (v: number | null) => string }> = ({ value, format }) => {
  const [now, setNow] = useState<number | null>(() => (value === null || stillness() ? value : 0));
  const last = useRef(0);
  useEffect(() => {
    if (value === null || stillness()) { setNow(value); return; }
    const from = last.current;
    const start = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / 900));
      const v = p === 1 ? value : from + (value - from) * (1 - Math.pow(1 - p, 3));
      last.current = v;
      setNow(v);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{format(now)}</>;
};

/** How wide a figure is, counted in digits: a comma or point is half of one, "min" and "%" are wider. */
export const digitsWide = (text: string) => [...text].reduce((sum, c) => sum + (',.:/ '.includes(c) ? 0.5 : 'm%M'.includes(c) ? 1.5 : 1), 0);
/** A figure that gets smaller when it is wider than `room` digits. Only the dashboard, with its small cards, uses it (FloorOverview.css). */
export const Fit: React.FC<{ text: string; room: number; children?: React.ReactNode }> = ({ text, room, children }) => (
  <strong className="ltv-fit" style={{ ['--fit' as any]: Math.min(1, room / digitsWide(text)) }}>{children ?? text}</strong>
);

const ICONS = {
  order: 'M3 4h3l2.5 11h10L21 7H7M9.5 20h.01M17.5 20h.01',
  input: 'M12 4h7v16h-7M3 12h11M10 8l4 4-4 4',
  output: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01',
  flag: 'M5 21V4h13l-3 4.5 3 4.5H5',
  trend: 'M3 17l6-6 4 4 8-9M15 6h6v6',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2',
  repair: 'M14.5 6.5a4 4 0 0 1 5-5L17 4l3 3 2.5-2.5a4 4 0 0 1-5 5L9 18a2.1 2.1 0 0 1-3-3z',
  check: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l3 3 5.5-6',
  cross: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 9l6 6M15 9l-6 6',
  spot: 'M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3z',
  balance: 'M12 4v16M7 20h10M4 7h16M4 7l-2 6h5zM20 7l-3 6h5z',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.3M18 14.2a6.5 6.5 0 0 1 3.5 5.8',
  machine: 'M3 20h18M4 6h13a3 3 0 0 1 3 3v11M4 6v5h5v3h11M6.5 11v5M4 17h6M12 6V3M10 3h4'
};
export type IconName = keyof typeof ICONS;

export const Icon: React.FC<{ name: IconName }> = ({ name }) => (
  <svg className="ltv-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
);

/** A point on the dial: 0 is the left end, 1 the right end. */
const onDial = (share: number, r: number) => {
  const a = Math.PI * (1 - share);
  return `${(100 + r * Math.cos(a)).toFixed(2)} ${(100 - r * Math.sin(a)).toFixed(2)}`;
};
const arc = (from: number, to: number, r: number) => `M${onDial(from, r)} A${r} ${r} 0 0 1 ${onDial(to, r)}`;

export interface DialZone { to: number; tone: Tone }

/** A speedometer: coloured zones from 0 to `max`, a needle on today's value and a mark on the target or limit. */
export const Gauge: React.FC<{
  title: string; value: number | null; format: (v: number | null) => string; zones: DialZone[]; mark: number | null; markLabel: string;
  tone: Tone; verdict?: string; foot?: React.ReactNode;
}> = ({ title, value, format, zones, mark, markLabel, tone, verdict, foot }) => {
  const max = zones[zones.length - 1].to;
  const place = (v: number) => Math.max(0, Math.min(1, v / max));
  return (
    <div className="ltv-panel ltv-gauge">
      <h2>{title}</h2>
      <svg viewBox="0 0 200 104" role="img" aria-label={`${title} ${format(value)}, ${markLabel}`}>
        <path className="ltv-dial-back" d={arc(0, 1, 82)} />
        {zones.map((z, i) => <path key={z.tone} className={`ltv-zone ltv-draw-${z.tone}`} d={arc(i === 0 ? 0 : place(zones[i - 1].to), place(z.to), 82)} />)}
        {mark !== null && <path className="ltv-dial-mark" d={`M${onDial(place(mark), 66)} L${onDial(place(mark), 97)}`} />}
        {value !== null && (
          <g className="ltv-pointer" style={{ transform: `rotate(${Math.max(0.08, Math.min(0.92, place(value))) * 180 - 90}deg)` }}><g className="ltv-swing"><path d="M94 58 L100 22 L106 58z" /></g></g>
        )}
      </svg>
      <b><Count value={value} format={format} /></b>
      <div className="ltv-foot">
        {verdict && <span className={`ltv-pill ltv-${tone || 'slate'}`}>{verdict}</span>}
        <small>{markLabel}</small>
        {foot}
      </div>
    </div>
  );
};

/** A ring cut into parts. Every part also has its name and number beside or below the ring. */
export const Donut: React.FC<{ parts: Array<{ name: string; value: number; className: string }>; big: string; small: string }> = ({ parts, big, small }) => {
  const total = parts.reduce((a, p) => a + p.value, 0);
  let start = 0;
  return (
    <div className="ltv-donut">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="38" className="ltv-donut-back" />
        {total > 0 && parts.filter(p => p.value > 0).map(p => {
          const share = (p.value / total) * 100;
          const at = start;
          start += share;
          // A small gap keeps neighbouring parts apart; a single part closes the ring.
          return <circle key={p.name} cx="50" cy="50" r="38" pathLength={100} className={`ltv-slice ${p.className}`} strokeDasharray={`${share === 100 ? 100 : Math.max(0.5, share - 1.5)} 200`} strokeDashoffset={-at} />;
        })}
      </svg>
      <div><b><Fit text={big} room={3.6} /></b><small>{small}</small></div>
    </div>
  );
};

export interface TrendSeries { name: string; color: 1 | 2 | 3; values: Array<number | null> }

/** Lines over the last days. Dots and texts are placed over the drawing, so they keep their shape on every screen. */
export const TrendChart: React.FC<{ title: string; days: string[]; series: TrendSeries[]; mark: number | null; markLabel: string; format: (v: number | null) => string; empty?: string }> = ({ title, days, series, mark, markLabel, format, empty = 'No entries in the last 7 days.' }) => {
  const top = Math.max(mark || 0, ...series.flatMap(s => s.values.map(v => v || 0))) * (series.length === 1 ? 1.4 : 1.2) || 1;
  const x = (i: number) => ((i + 0.5) / days.length) * 100;
  const y = (v: number) => 100 - (v / top) * 100;
  const ends = series
    .map(s => ({ s, v: [...s.values].reverse().find(v => v !== null) ?? null }))
    .filter((e): e is { s: TrendSeries; v: number } => e.v !== null)
    .map(e => ({ ...e, at: y(e.v) }))
    .sort((a, b) => a.at - b.at);
  // Names at the right end are pushed apart when the lines end close together.
  ends.forEach((e, i) => { if (i > 0) e.at = Math.max(e.at, ends[i - 1].at + 24); });
  const overflow = ends.length > 0 ? Math.max(0, ends[ends.length - 1].at - 92) : 0;
  const single = series.length === 1;
  return (
    <div className="ltv-panel ltv-chart ltv-trend">
      <h2>{title}{mark !== null && <span><i />{markLabel}</span>}</h2>
      {ends.length === 0 ? <p>{empty}</p> : (
        <>
          <div className="ltv-trend-body">
            <div className="ltv-trend-plot">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {mark !== null && <path className="ltv-trend-mark" d={`M0 ${y(mark)}H100`} />}
                {series.map(s => {
                  // A day without entries leaves a gap; the line does not guess a value for it.
                  const d = s.values.map((v, i) => (v === null ? '' : `${i > 0 && s.values[i - 1] !== null ? 'L' : 'M'}${x(i)} ${y(v)}`)).join('');
                  return <path key={s.name} className={`ltv-trend-line ltv-line-${s.color}`} d={d} />;
                })}
              </svg>
              {series.flatMap(s => s.values.map((v, i) => v !== null && (
                <span key={`${s.name}${i}`} className={`ltv-dot ltv-fill-${s.color}`} style={{ left: `${x(i)}%`, top: `${y(v)}%` }}>{single && <b>{format(v)}</b>}</span>
              )))}
            </div>
            {!single && <div className="ltv-ends">{ends.map(e => <span key={e.s.name} style={{ top: `${e.at - overflow}%` }}><i className={`ltv-fill-${e.s.color}`} />{e.s.name} <b>{format(e.v)}</b></span>)}</div>}
          </div>
          <div className={`ltv-axis${single ? '' : ' ltv-axis-short'}${days.length > 10 ? ' ltv-axis-many' : ''}`}>{days.map((d, i) => <span key={i}>{d}</span>)}</div>
        </>
      )}
    </div>
  );
};
