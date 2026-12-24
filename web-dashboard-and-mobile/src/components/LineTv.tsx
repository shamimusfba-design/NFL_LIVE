import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LineMasterItem } from '../types';
import { getBangladeshTodayIso, hourNoOfSlot, isDepartmentFloor, isFinishingUnit, nptName } from '../data/masterData';
import { LineHourRow, LineStation, LineTvStats, computeLineTvStats } from '../services/lineTvStats';
import { LineTargetPanel } from './LineTargetPanel';
import { LineLiveData, startLineListeners } from '../services/firebaseLiveSync';
import { CloudState, limitResetText } from '../services/cloudWatch';
import { DHU_LIMIT, Tone, auditTone, auditsTone, balanceTone, dhuTone, OQL_LIMIT, dhuZones, effToneFor, effVerdict, effZones, itemTone, neededTone, nptItemTone, nptTone, num, oqlTone, oqlZones, outputTone, pc, pc1, pc2, perfTone, perfZones, verdictOf } from './lineTvTones';
import { LineTvTicker } from './LineTvTicker';
import { Count, Donut, Fit, Gauge, Icon, IconName, TrendChart } from './LineTvCharts';
import { NflLogo } from './NflLogo';
import { PauseButton } from './SlideControl';
import './LineTv.css';

export type LineTvMode = 'BOTH' | 'PRODUCTION' | 'QUALITY';

const MODES: Array<{ id: LineTvMode; label: string }> = [
  { id: 'PRODUCTION', label: 'Production' },
  { id: 'QUALITY', label: 'Quality' },
  { id: 'BOTH', label: 'Both' }
];

/** Seconds each slide stays up. 0 = the chosen slide stays. */
export type LineTvSlide = 0 | 30 | 60;
const SLIDES: Array<{ sec: LineTvSlide; label: string }> = [
  { sec: 30, label: '30 sec' },
  { sec: 60, label: '60 sec' },
  { sec: 0, label: 'Fixed' }
];

/** For plain quantities that are neither good nor bad. None of them is on the red to blue scale. */
type Hue = 'violet' | 'plum' | 'indigo' | 'slate';

interface TileProps {
  label: string;
  value: number | null;
  format?: (v: number | null) => string;
  text?: string;
  note?: string;
  tone?: Tone;
  hue?: Hue;
  icon?: IconName;
  /** Draws a bar along the foot, filled to this percentage */
  bar?: number | null;
  /** Makes the whole tile a button */
  onOpen?: () => void;
}

export const Tile: React.FC<TileProps> = ({ label, value, format = num, text, note, tone, hue = 'slate', icon, bar, onOpen }) => {
  const Box = onOpen ? 'button' : 'div';
  return (
  <Box {...(onOpen ? { type: 'button' as const, onClick: onOpen } : {})} className={`ltv-tile ltv-${tone || hue}${typeof bar === 'number' ? ' ltv-has-bar' : ''}`}>
    <i key={text ?? value} className="ltv-sheen" />
    <div className="ltv-words">
      <span>{label}</span>
      <b><Fit text={text ?? format(value)} room={5.6}>{text ?? <Count value={value} format={format} />}</Fit></b>
      {note && <small>{note}</small>}
    </div>
    {icon && <Icon name={icon} />}
    {typeof bar === 'number' && <div className="ltv-progress"><i style={{ width: `${Math.max(0, Math.min(100, bar))}%` }} /></div>}
  </Box>
  );
};

export const Row: React.FC<{ size: number; columns: string; className?: string; children: React.ReactNode }> = ({ size, columns, className = '', children }) => (
  <div className={`ltv-row ${className}`} style={{ flex: `${size} 1 0`, gridTemplateColumns: columns }}>{children}</div>
);
const equal = (n: number) => `repeat(${n}, minmax(0, 1fr))`;

interface Column {
  label: string;
  cell: (h: LineHourRow) => string;
  total: (s: LineTvStats) => string;
  tone?: (h: LineHourRow) => Tone;
  totalTone?: (s: LineTvStats) => Tone;
}

function columnsFor(mode: LineTvMode, effTone: (v: number | null) => Tone): { production: Column[]; quality: Column[] } {
  const production: Column[] = [
    { label: 'Hourly target', cell: h => num(h.target), total: s => num(s.todayTargetDue) },
    { label: 'Hourly output', cell: h => num(h.output), total: s => num(s.todayOutput), tone: h => perfTone(h.performancePct), totalTone: s => perfTone(s.todayPerformancePct) },
    { label: 'Efficiency', cell: h => pc1(h.efficiencyPct), total: s => pc1(s.todayEfficiencyPct), tone: h => effTone(h.efficiencyPct), totalTone: s => effTone(s.todayEfficiencyPct) },
    { label: 'Performance', cell: h => pc1(h.performancePct), total: s => pc1(s.todayPerformancePct), tone: h => perfTone(h.performancePct), totalTone: s => perfTone(s.todayPerformancePct) }
  ];
  const rates: Column[] = [
    { label: 'DHU in line', cell: h => pc2(h.dhuPct.INLINE), total: s => pc2(s.stations.INLINE.todayDhuPct), tone: h => dhuTone(h.dhuPct.INLINE), totalTone: s => dhuTone(s.stations.INLINE.todayDhuPct) },
    { label: 'DHU end line', cell: h => pc2(h.dhuPct.END), total: s => pc2(s.stations.END.todayDhuPct), tone: h => dhuTone(h.dhuPct.END), totalTone: s => dhuTone(s.stations.END.todayDhuPct) },
    { label: 'OQL', cell: h => pc2(h.oqlPct), total: s => pc2(s.todayOqlPct), tone: h => (h.audit?.result === 'FAIL' ? 'bad' : oqlTone(h.oqlPct)), totalTone: s => oqlTone(s.todayOqlPct) },
    { label: 'Audit', cell: h => (h.audit ? (h.audit.result === 'PASS' ? 'Pass' : 'Fail') : '—'), total: s => (s.auditPass + s.auditFail > 0 ? `${s.auditPass}P ${s.auditFail}F` : '—'), tone: h => auditTone(h.audit?.result ?? null), totalTone: s => auditsTone(s.auditPass, s.auditFail) }
  ];
  const repair: Column[] = [
    { label: 'Defect sent', cell: h => num(h.defectSent), total: s => num(s.defectSent) },
    { label: 'Defect received', cell: h => num(h.defectReceived), total: s => num(s.defectReceived) },
    { label: 'Defect balance', cell: h => num(h.defectBalance), total: s => num(s.defectBalance), tone: h => balanceTone(h.defectBalance, h.defectSentSoFar), totalTone: s => balanceTone(s.defectBalance, s.defectSent) },
    { label: 'Spot sent', cell: h => num(h.spotSent), total: s => num(s.spotSent) },
    { label: 'Spot received', cell: h => num(h.spotReceived), total: s => num(s.spotReceived) },
    { label: 'Spot balance', cell: h => num(h.spotBalance), total: s => num(s.spotBalance), tone: h => balanceTone(h.spotBalance, h.spotSentSoFar), totalTone: s => balanceTone(s.spotBalance, s.spotSent) }
  ];
  return {
    production: mode === 'QUALITY' ? [] : production,
    quality: mode === 'PRODUCTION' ? [] : mode === 'QUALITY' ? [...rates, ...repair] : repair
  };
}

const HourTable: React.FC<{ stats: LineTvStats; mode: LineTvMode; height: number; currentHour: number | null; effTone: (v: number | null) => Tone }> = ({ stats, mode, height, currentHour, effTone }) => {
  const { production, quality } = columnsFor(mode, effTone);
  const columns = [...production, ...quality];
  const split = production.length > 0 && quality.length > 0 ? production.length : -1;
  const group = (i: number) => `${i === split ? 'ltv-split ' : ''}${i < production.length ? 'ltv-p' : 'ltv-q'}`;
  // Text grows with the free height: fewer rows, bigger numbers.
  const cell = (text: string, tone?: Tone) => (text === '—' ? <span className="ltv-idle">—</span> : tone ? <span className={`ltv-pill ltv-${tone}`}>{text}</span> : text);
  const rowFont = Math.min(2.1, ((height - 2.5) / (stats.hours.length + 2.6)) * 0.7);
  return (
    <div className="ltv-table" style={{ ['--row-font' as any]: `calc(var(--u) * ${rowFont})` }}>
      <table>
        <thead>
          <tr>
            <th scope="col" className="ltv-hour">Hour</th>
            {columns.map((c, i) => <th key={c.label} scope="col" className={group(i)}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {stats.hours.map(h => (
            <tr key={h.no} className={h.no === currentHour ? 'ltv-current' : undefined}>
              <th scope="row">{h.label}</th>
              {columns.map((c, i) => <td key={c.label} className={i === split ? 'ltv-split' : undefined}>{cell(c.cell(h), c.tone?.(h))}</td>)}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            {columns.map((c, i) => <td key={c.label} className={i === split ? 'ltv-split' : undefined}>{cell(c.total(stats), c.totalTone?.(stats))}</td>)}
          </tr>
        </tfoot>
      </table>
    </div>
  );
};

/** One column per hour, coloured by result, with the target or limit drawn across it. The table beside it holds the same numbers. */
export const HourChart: React.FC<{ title: string; lineLabel: string; rows: Array<{ no: number; value: number | null; tone: Tone; /** This hour's own target, when the hours differ */ target?: number }>; mark: number | null; format: (v: number | null) => string; /** Shows the target as a pale column behind every hour */ ghost?: boolean }> = ({ title, lineLabel, rows, mark, format, ghost }) => {
  const top = Math.max(mark || 0, ...rows.map(r => Math.max(r.value || 0, r.target || 0))) * 1.15 || 1;
  // Nothing to draw: words say so instead of an empty frame. A chart that has its hours planned keeps them.
  if (rows.length < 2 && rows.every(r => r.value === null && !r.target)) return <div className="ltv-chart"><h2>{title}</h2><p>No entry yet.</p></div>;
  return (
    <div className="ltv-chart">
      <h2>{title}{mark !== null && <span><i />{lineLabel} {format(mark)}</span>}</h2>
      <div className={`ltv-plot${rows.length > 8 ? ' ltv-dense' : ''}`}>
        {mark !== null && <div className="ltv-mark" style={{ bottom: `${(mark / top) * 100}%` }} />}
        {rows.map((r, i) => (
          <div key={r.no} className="ltv-col">
            {ghost && (r.target ?? mark) !== null && <div className="ltv-ghost" style={{ height: `${((r.target ?? mark)! / top) * 100}%` }} />}
            {r.value !== null && (
              <div className={`ltv-bar ltv-${r.tone || 'slate'}${r.value / top < 0.16 ? ' ltv-low' : ''}`} style={{ height: `${(r.value / top) * 100}%`, animationDelay: `${0.25 + i * 0.07}s` }}>
                {rows.length <= 10 && <b>{format(r.value)}</b>}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="ltv-axis">{rows.map(r => <span key={r.no}>{r.no}</span>)}</div>
    </div>
  );
};

/** Every hour's audit: passed or failed, on how many pieces, and how many defective ones AQL 1.5 allows. */
const AuditByHour: React.FC<{ stats: LineTvStats }> = ({ stats: s }) => (
  <div className="ltv-chart ltv-audit-chart">
    <h2>Audit by hour<span>AQL 1.5: {s.auditPass} pass, {s.auditFail} fail</span></h2>
    <div className="ltv-audits" style={{ gridTemplateColumns: equal(s.hours.length > 8 ? 3 : 2), gridTemplateRows: equal(Math.ceil(s.hours.length / (s.hours.length > 8 ? 3 : 2))) }}>
      {s.hours.map(h => (
        <div key={h.no} className={h.audit ? `ltv-${auditTone(h.audit.result)}` : undefined}>
          <span>{h.label}</span>
          {h.audit ? <><b>{h.audit.result === 'PASS' ? 'Pass' : 'Fail'}</b><small>{h.audit.defective} of {h.audit.sample}, limit {h.audit.accept}</small></> : <small>No audit</small>}
        </div>
      ))}
    </div>
  </div>
);

const STATIONS: Array<{ id: LineStation; label: string; none: string }> = [
  { id: 'INLINE', label: 'In line', none: 'in-line' },
  { id: 'END', label: 'End line', none: 'end-line' },
  { id: 'AUDIT', label: 'Audit', none: 'audit' }
];
const nameOf = (station: LineStation) => STATIONS.find(x => x.id === station)!.none;

interface ListProps {
  stats: LineTvStats;
  station: LineStation;
  onStation: (station: LineStation) => void;
  /** The Quality page, where the lists have more width */
  wide?: boolean;
}

/** Shown on both lists; either one switches both. */
const StationSwitch: React.FC<Omit<ListProps, 'stats'>> = ({ station, onStation }) => (
  <div className="ltv-switch" role="group" aria-label="Check point">
    {STATIONS.map(x => <button key={x.id} type="button" aria-pressed={station === x.id} onClick={() => onStation(x.id)}>{x.label}</button>)}
  </div>
);

/** A name in a list. One that is longer than its column goes on two smaller lines instead of losing its end. */
export const Name: React.FC<{ text: string; room: number; grow?: number }> = ({ text, room, grow }) => <em className={text.length > room ? 'ltv-long' : undefined} style={{ flexGrow: grow }}>{text}</em>;

const TopDefects: React.FC<ListProps> = ({ stats, station, onStation, wide }) => {
  const s = stats.stations[station];
  const most = Math.max(1, ...s.topDefects.map(d => d.count));
  return (
    <div className="ltv-list">
      <h2>Today top 5 defects<StationSwitch station={station} onStation={onStation} /></h2>
      <div className="ltv-line ltv-line-head"><i /><em>Defect</em><b>Defects</b><b>DHU</b></div>
      {s.topDefects.length === 0 ? <p>No {nameOf(station)} defects entered yet today.</p> : (
        <ol key={station}>{s.topDefects.map((d, i) => (
          <li key={d.name} className="ltv-line">
            <u className={`ltv-${itemTone(d.dhuPct)}`} style={{ width: `${(d.count / most) * 100}%`, animationDelay: `${0.3 + i * 0.09}s` }} />
            <i className={`ltv-${itemTone(d.dhuPct)}`}>{i + 1}</i><Name text={d.name} room={wide ? 36 : 19} /><b>{d.count}</b><b><span className={`ltv-pill ltv-${itemTone(d.dhuPct)}`}>{pc2(d.dhuPct)}</span></b>
          </li>
        ))}</ol>
      )}
    </div>
  );
};

const TopOperators: React.FC<ListProps> = ({ stats, station, onStation, wide }) => {
  const s = stats.stations[station];
  const most = Math.max(1, ...s.topOperators.map(o => o.defects));
  const rows = s.topOperators.map(o => ({ ...o, names: [o.name, o.process, o.made.length > 0 ? `${o.made[0]}${o.made.length > 1 ? ` +${o.made.length - 1}` : ''}` : '—'] }));
  // Each column gets its part of the width by its longest text.
  const grow = [0, 1, 2].map(i => Math.max(9, Math.min(20, Math.max(0, ...rows.map(o => o.names[i].length)))));
  const room = grow.map(g => Math.floor(((wide ? 50 : 32) * g) / (grow[0] + grow[1] + grow[2])));
  return (
    <div className="ltv-list">
      <h2>Today top 5 defective operators<StationSwitch station={station} onStation={onStation} /></h2>
      <div className="ltv-line ltv-line-head"><i />{['Operator', 'Process', 'Defect'].map((label, i) => <em key={label} style={{ flexGrow: grow[i] }}>{label}</em>)}<b>Defects</b><b>DHU</b></div>
      {s.topOperators.length === 0 ? <p>No {nameOf(station)} operator entered yet today.</p> : (
        <ol key={station}>{rows.map((o, i) => (
          <li key={`${o.name}|${o.process}`} className="ltv-line">
            <u className={`ltv-${itemTone(o.dhuPct)}`} style={{ width: `${(o.defects / most) * 100}%`, animationDelay: `${0.3 + i * 0.09}s` }} />
            <i className={`ltv-${itemTone(o.dhuPct)}`}>{i + 1}</i>{o.names.map((text, c) => <Name key={c} text={text} room={room[c]} grow={grow[c]} />)}<b>{o.defects}</b><b><span className={`ltv-pill ltv-${itemTone(o.dhuPct)}`}>{pc2(o.dhuPct)}</span></b>
          </li>
        ))}</ol>
      )}
    </div>
  );
};

/** What stopped the line today, how long, and each cause's part of all the time lost. */
const PARTS = ['ltv-part-1', 'ltv-part-2', 'ltv-part-3', 'ltv-part-4', 'ltv-part-5'];

const TopNpt: React.FC<{ stats: LineTvStats; ring?: boolean }> = ({ stats: s, ring }) => {
  const most = Math.max(1, ...s.topNpt.map(n => n.sharePct));
  const list = (
    <div className="ltv-list ltv-npt">
      <h2>Today top NPT<span className={`ltv-pill ltv-${nptTone(s.nptPct) || 'slate'}`}>{s.nptPct === null ? `${num(s.stoppedMinutes)} min` : `${pc1(s.nptPct)} of work time`}</span></h2>
      <div className="ltv-line ltv-line-head"><i /><em>Cause</em><b>Min</b><b>Share</b></div>
      {s.topNpt.length === 0 ? <p>No NPT entered today.</p> : (
        <ol>{s.topNpt.map((n, i) => {
          const tone = nptItemTone(n.ofWorkPct) || 'warn';
          return (
            <li key={n.category} className="ltv-line">
              <u className={`ltv-${tone}`} style={{ width: `${(n.sharePct / most) * 100}%`, animationDelay: `${0.3 + i * 0.09}s` }} />
              <i className={ring ? PARTS[i] : `ltv-${tone}`}>{i + 1}</i><em>{nptName(n.category)}</em><b>{num(n.minutes)}</b><b><span className={`ltv-pill ltv-${tone}`}>{pc(0)(n.sharePct)}</span></b>
            </li>
          );
        })}</ol>
      )}
    </div>
  );
  if (!ring || s.topNpt.length === 0) return list;
  return (
    <div className="ltv-panel ltv-npt-ring">
      <Donut big={num(s.stoppedMinutes)} small="min lost" parts={s.topNpt.map((n, i) => ({ name: n.category, value: n.sharePct, className: PARTS[i] }))} />
      {list}
    </div>
  );
};

/** One slide: takes finished numbers and fills the screen with them. */
export const LineTvBoard: React.FC<{ stats: LineTvStats; mode: LineTvMode; currentHour: number | null; station: LineStation; onStation: (station: LineStation) => void; header: React.ReactNode; onTarget?: () => void }> = ({ stats: s, onTarget, mode, currentHour, station, onStation, header }) => {
  const effTone = effToneFor(s.smv, s.targetEfficiencyPct);
  const minus = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
  const partOf = (a: number | null, b: number | null) => (a === null || !b ? null : (a / b) * 100);
  const wip = minus(s.inputQty, s.outputQty);

  const achieved = <Tile icon="flag" bar={partOf(s.todayOutput, s.dayTarget)} label="Total achieved" value={s.todayOutput} tone={outputTone(s.todayOutput, s.todayTargetDue)} note={`Day target ${num(s.dayTarget)}`} />;
  const dueTarget = <Tile icon="target" label="Total target" value={s.todayTargetDue} hue="indigo" note="Up to last entry" onOpen={onTarget} />;
  const quantities = (
    <>
      <Tile icon="order" label="Order quantity" value={s.orderQty} hue="slate" note="Whole job" />
      <Tile icon="input" label="Input quantity" value={s.inputQty} hue="violet" bar={partOf(s.inputQty, s.orderQty)} note={s.inputQty !== null && s.orderQty ? `${pc(0)(partOf(s.inputQty, s.orderQty))} of order` : undefined} />
      <Tile icon="output" label="Output quantity" value={s.outputQty} hue="plum" bar={partOf(s.outputQty, s.orderQty)} note={s.outputQty !== null && s.orderQty ? `${pc(0)(partOf(s.outputQty, s.orderQty))} of order` : 'Of this job'} />
    </>
  );
  const upToDateNote = s.upToDateScope === 'JOB' ? 'Since this job started' : 'This month';
  const { INLINE: inline, END: end } = s.stations;
  const rates = (
    <>
      <Tile label="DHU in line" note="Today" value={inline.todayDhuPct} format={pc2} tone={dhuTone(inline.todayDhuPct)} />
      <Tile label="DHU end line" note="Today" value={end.todayDhuPct} format={pc2} tone={dhuTone(end.todayDhuPct)} />
      <Tile label="OQL" note="Today" value={s.todayOqlPct} format={pc2} tone={oqlTone(s.todayOqlPct)} />
      <Tile label="DHU in line" note="Weekly" value={inline.weeklyDhuPct} format={pc2} tone={dhuTone(inline.weeklyDhuPct)} />
      <Tile label="DHU end line" note="Weekly" value={end.weeklyDhuPct} format={pc2} tone={dhuTone(end.weeklyDhuPct)} />
      <Tile label="OQL" note="Weekly" value={s.weeklyOqlPct} format={pc2} tone={oqlTone(s.weeklyOqlPct)} />
    </>
  );
  const audits = s.auditPass + s.auditFail;
  const repair = (size: number) => (
    <Row size={size} columns="repeat(6, minmax(0, 1fr)) repeat(2, minmax(0, 1.2fr))" className="ltv-strip">
      <Tile icon="repair" label="Total defect sent" value={s.defectSent} hue="violet" />
      <Tile icon="check" label="Defect rectified" value={s.defectReceived} hue="indigo" />
      <Tile icon="cross" label="Defect balance" value={s.defectBalance} tone={balanceTone(s.defectBalance, s.defectSent)} />
      <Tile icon="spot" label="Spot sent" value={s.spotSent} hue="violet" />
      <Tile icon="check" label="Spot rectified" value={s.spotReceived} hue="indigo" />
      <Tile icon="cross" label="Spot balance" value={s.spotBalance} tone={balanceTone(s.spotBalance, s.spotSent)} />
      <Tile label="Audit pass" value={s.auditPass} text={audits === 0 ? '—' : undefined} note={audits === 0 ? 'No audit yet' : `of ${audits} audits`} tone={audits === 0 ? '' : s.auditPass > 0 ? 'good' : 'bad'} />
      <Tile label="Audit fail" value={s.auditFail} text={audits === 0 ? '—' : undefined} note={audits === 0 ? 'No audit yet' : `of ${audits} audits`} tone={auditsTone(s.auditPass, s.auditFail)} />
    </Row>
  );
  const table = (height: number) => <HourTable stats={s} mode={mode} height={height} currentHour={currentHour} effTone={effTone} />;
  const hourTargets = new Set(s.hours.map(h => h.target));
  const outputChart = (
    <HourChart ghost title="Output by hour" lineLabel={hourTargets.size > 1 ? 'Average target' : 'Target'} mark={hourTargets.size > 1 && s.dayTarget ? Math.round(s.dayTarget / s.plannedHours) : s.hours[0]?.target ?? null} format={num}
      rows={s.hours.map(h => ({ no: h.no, value: h.output, tone: perfTone(h.performancePct) }))} />
  );
  const stoppage = <Tile icon="clock" label="NPT today" value={s.stoppedMinutes} format={v => `${num(v)} min`} tone={s.openStoppages.length > 0 ? 'bad' : s.stoppedMinutes === 0 ? 'good' : nptTone(s.nptPct) || 'warn'} />;
  const besideTable = (chart: React.ReactNode) => <div className="ltv-stack">{chart}<TopNpt stats={s} /></div>;
  const effDial = effZones(s.smv, s.targetEfficiencyPct);
  const gauge = (title: string, value: number | null, foot?: React.ReactNode) => {
    const tone = effTone(value);
    return <Gauge title={title} value={value} format={pc1} zones={effDial} mark={s.targetEfficiencyPct} markLabel={`Target ${pc(0)(s.targetEfficiencyPct)}`} tone={tone} verdict={effVerdict(s.smv, tone)} foot={foot} />;
  };
  const week = (v: number | null, tone: Tone) => <span className={`ltv-pill ltv-${tone || 'slate'}`}>Weekly {pc2(v)}</span>;
  const dayNames = s.days.map(d => d.label);
  // One red band for whatever is wrong now: a stoppage first, then a failed audit or a high DHU.
  const stopped = s.openStoppages[0];
  const others = s.qualityProblems.slice(stopped ? 0 : 1).map(p => p.title);
  const redBand = stopped
    ? { title: nptName(stopped.category), detail: stopped.description, end: [`${num(stopped.minutes)} min${s.openStoppages.length > 1 ? `, ${s.openStoppages.length} open` : ''}`, ...others].join(' · ') }
    : s.qualityProblems.length > 0 && { ...s.qualityProblems[0], end: others.join(' · ') };

  return (
    <>
      {header}
      {!s.hasTargetToday && <div className="ltv-note">No target set for line {s.lineId} today. IE sets it in Target Setting.</div>}
      {redBand && (
        <div className="ltv-stop">
          <b>{redBand.title}</b>
          <span className={redBand.detail.length + redBand.end.length > 75 ? 'ltv-long' : undefined}>{redBand.detail}</span>
          <b>{redBand.end}</b>
        </div>
      )}

      <div className="ltv-slide" key={mode}>
        {mode === 'PRODUCTION' && (
          <>
            <Row size={12} columns="repeat(2, minmax(0, 8fr)) repeat(3, minmax(0, 9fr))" className="ltv-big">
              {dueTarget}
              {achieved}
              <Gauge title="Today performance" value={s.todayPerformancePct} format={pc1} zones={perfZones} mark={100} markLabel="Target 100%" tone={perfTone(s.todayPerformancePct)} verdict={verdictOf(perfTone(s.todayPerformancePct))} />
              {gauge('Today efficiency', s.todayEfficiencyPct)}
              {gauge(s.upToDateScope === 'JOB' ? 'Up to date efficiency' : 'This month efficiency', s.upToDateEfficiencyPct)}
            </Row>
            <Row size={8} columns={equal(5)} className="ltv-narrow">
              {quantities}
              <Tile icon="layers" label="In line (input − output)" value={wip} hue="slate" note={wip !== null && wip < 0 ? 'Input quantity needs updating' : undefined} />
              <Tile icon="balance" label="Order balance" value={minus(s.orderQty, s.outputQty)} hue="indigo" note="Still to sew" />
            </Row>
            <Row size={4.2} columns={equal(5)} className="ltv-slim">
              <Tile icon="target" label="Day target" value={s.dayTarget} hue="indigo" onOpen={onTarget} />
              <Tile icon="trend" label="Needed per hour" value={s.neededPerHour} hue="violet" tone={neededTone(s.neededPerHour, s.hours[0]?.target ?? null)} />
              <Tile icon="flag" label="Expected today" value={s.expectedDayOutput} tone={outputTone(s.expectedDayOutput, s.dayTarget)} />
              <Tile icon="check" label="Checked by QC" value={s.checkedPcs} hue="slate" />
              {stoppage}
            </Row>
            <Row size={22.6} columns="minmax(0, 9fr) minmax(0, 11fr)">
              {table(22)}
              <div className="ltv-stack">
                <div className="ltv-pair">
                  {outputChart}
                  <TrendChart title="Efficiency, 7 days" days={dayNames} series={[{ name: 'Efficiency', color: 1, values: s.days.map(d => d.efficiencyPct) }]} mark={s.targetEfficiencyPct} markLabel={`Target ${pc(0)(s.targetEfficiencyPct)}`} format={pc(0)} />
                </div>
                <TopNpt stats={s} ring />
              </div>
            </Row>
          </>
        )}

        {mode === 'QUALITY' && (
          <>
            <Row size={11.4} columns="repeat(3, minmax(0, 4fr)) minmax(0, 3.8fr) minmax(0, 6fr)" className="ltv-dials">
              <Gauge title="DHU in line today" value={inline.todayDhuPct} format={pc2} zones={dhuZones} mark={DHU_LIMIT} markLabel={`Limit ${DHU_LIMIT}%`} tone={dhuTone(inline.todayDhuPct)} foot={week(inline.weeklyDhuPct, dhuTone(inline.weeklyDhuPct))} />
              <Gauge title="DHU end line today" value={end.todayDhuPct} format={pc2} zones={dhuZones} mark={DHU_LIMIT} markLabel={`Limit ${DHU_LIMIT}%`} tone={dhuTone(end.todayDhuPct)} foot={week(end.weeklyDhuPct, dhuTone(end.weeklyDhuPct))} />
              <Gauge title="OQL today" value={s.todayOqlPct} format={pc2} zones={oqlZones} mark={OQL_LIMIT} markLabel={`Limit ${OQL_LIMIT}%`} tone={oqlTone(s.todayOqlPct)} foot={week(s.weeklyOqlPct, oqlTone(s.weeklyOqlPct))} />
              <div className="ltv-panel ltv-qc">
                <h2>End line QC today</h2>
                <Donut big={pc(0)(s.qcPassPct)} small="passed" parts={[{ name: 'Passed', value: (s.checkedPcs ?? 0) - (s.defectivePcs ?? 0), className: 'ltv-draw-good' }, { name: 'Defective', value: s.defectivePcs ?? 0, className: 'ltv-draw-bad' }]} />
                <p><span><i className="ltv-good" />Checked {num(s.checkedPcs)}</span><span><i className="ltv-bad" />Failed {num(s.defectivePcs)}</span></p>
              </div>
              <TrendChart title="DHU and OQL, 7 days" days={dayNames} mark={DHU_LIMIT} markLabel={`DHU limit ${DHU_LIMIT}%`} format={pc1} series={[
                { name: 'In line', color: 1, values: s.days.map(d => d.dhuInline) },
                { name: 'End line', color: 2, values: s.days.map(d => d.dhuEnd) },
                { name: 'OQL', color: 3, values: s.days.map(d => d.oql) }
              ]} />
            </Row>
            <Row size={12.3} columns="minmax(0, 9fr) minmax(0, 11fr)" className="ltv-lists"><TopDefects wide stats={s} station={station} onStation={onStation} /><TopOperators wide stats={s} station={station} onStation={onStation} /></Row>
            {repair(5.6)}
            <Row size={18.8} columns="minmax(0, 13fr) minmax(0, 7fr)">
              {table(18.4)}
              {station === 'AUDIT' ? <AuditByHour stats={s} /> : <HourChart title={`DHU by hour, ${station === 'INLINE' ? 'in line' : 'end line'}`} lineLabel="Limit" mark={DHU_LIMIT} format={v => (v === null ? '—' : v.toFixed(1))}
                rows={s.hours.map(h => ({ no: h.no, value: h.dhuPct[station], tone: dhuTone(h.dhuPct[station]) }))} />}
            </Row>
          </>
        )}

        {mode === 'BOTH' && (
          <>
            <Row size={8} columns={equal(7)} className="ltv-narrow">
              {quantities}
              {dueTarget}
              {achieved}
              <Tile icon="trend" label="Performance" value={s.todayPerformancePct} format={pc1} tone={perfTone(s.todayPerformancePct)} note="Today" />
              <Tile icon="layers" label="Up to date eff." value={s.upToDateEfficiencyPct} format={pc1} tone={effTone(s.upToDateEfficiencyPct)} note={upToDateNote} />
            </Row>
            <Row size={13.2} columns="minmax(0, 3.3fr) minmax(0, 5.1fr) minmax(0, 5fr) minmax(0, 6.8fr)" className="ltv-tight">
              {gauge('Today efficiency', s.todayEfficiencyPct)}
              <div className="ltv-six ltv-narrow">{rates}</div>
              <TopDefects stats={s} station={station} onStation={onStation} />
              <TopOperators stats={s} station={station} onStation={onStation} />
            </Row>
            {repair(5.4)}
            <Row size={21} columns="minmax(0, 14.4fr) minmax(0, 5.6fr)">{table(20.6)}{besideTable(station === 'AUDIT' ? <AuditByHour stats={s} /> : outputChart)}</Row>
          </>
        )}
      </div>
      <LineTvTicker stats={s} />
    </>
  );
};

/** The last hour entered today by production, quality and audit. Steps without an entry are left out. */
const lastHours = (s: LineTvStats) => ([
  ['Output', h => h.reported],
  ['QC', h => h.checkedIn || h.dhuPct.INLINE !== null],
  ['Audit', h => h.audit !== null]
] as Array<[string, (h: LineHourRow) => boolean]>).flatMap(([what, has]) => {
  const last = s.hours.filter(has).pop();
  return last ? [{ what, hour: last.label }] : [];
});

/** Factory name, the line, its job and today's plan. The factory name is left out of client demos. */
export const LineTvHeader: React.FC<{ lineId: string; stats: LineTvStats | null; demo: boolean; clock: string; place: string; notice?: string; seamKey: string; slideSec: number; /** Stops or starts the change of slides */ onPause?: () => void; /** Back to the main page */ onBack?: () => void }> = ({ lineId, stats, demo, clock, place, notice, seamKey, slideSec, onPause, onBack }) => (
  <>
    <div className={`ltv-brand${notice ? ' ltv-noticed' : ''}`}>
      {onBack && (
        <button type="button" className="ltv-pause ltv-back" onClick={onBack}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5l-7 7 7 7M4 12h16" /></svg>
          Main page
        </button>
      )}
      <NflLogo size={30} demoMode={demo} />
      <b>{demo ? 'Demo Garments Limited' : 'Northern Fashions Limited'}</b>
      {!demo && <em>Clothing the World in Style</em>}
      {notice && <span className="ltv-offline" role="status">{notice}</span>}
      <span>{place}</span>
      {onPause && <PauseButton className={`ltv-pause${slideSec > 0 ? '' : ' ltv-paused'}`} running={slideSec > 0} note={slideSec > 0 ? `${slideSec} s` : undefined} onClick={onPause} />}
      <b className="ltv-clock">{clock}</b>
    </div>
    <header className="ltv-head">
      <div className="ltv-sign"><Icon name="machine" />Line {lineId}</div>
      <div className="ltv-facts">
        <div className="ltv-fact ltv-firm"><span>{stats && stats.jobs.length > 1 ? `Job no, ${stats.jobs.findIndex(j => j.running) + 1} of ${stats.jobs.length} today` : 'Job no'}</span><b>{stats?.jobNo || '—'}</b></div>
        <div className="ltv-fact"><span>Style no</span><b>{stats?.styleNo || '—'}</b></div>
        {stats?.item && <div className="ltv-fact"><span>Item</span><b>{stats.item}</b></div>}
        {stats?.jobSmv && <div className="ltv-fact ltv-firm"><span>SMV</span><b>{stats.jobSmv}</b></div>}
        {stats?.manpower && <div className="ltv-fact ltv-firm"><span>Manpower</span><b>{stats.manpower}</b></div>}
        {stats && !stats.nextJob && <div className="ltv-fact ltv-firm ltv-next"><span>Next job</span><b>Not set</b></div>}
        {stats?.nextJob && (
          <div className="ltv-next">
            <div><span>Next job</span><b>{stats.nextJob.jobNo || 'Not set'}</b></div>
            <div><b className="ltv-next-item">{stats.nextJob.item || 'Item not set'}</b><b>{stats.nextJob.orderQty ? `${num(stats.nextJob.orderQty)} pcs` : 'Qty not set'}</b></div>
          </div>
        )}
        {stats && (
          <div className="ltv-fact ltv-firm ltv-plan ltv-upto">
            <span>{stats.hasTargetToday ? `Entered up to, of ${stats.plannedHours} hours planned` : 'Entered up to, plan not set'}</span>
            <div>{lastHours(stats).length === 0 ? <b>No entry yet</b> : lastHours(stats).map(h => <b key={h.what}>{h.what} {h.hour.replace(' hr', '')}</b>)}</div>
          </div>
        )}
      </div>
      {/* A seam that is sewn across the screen while the slide is up */}
      <div className="ltv-seam" key={seamKey}>
        {slideSec > 0 && <div className="ltv-needle" style={{ animationDuration: `${slideSec}s` }} />}
      </div>
    </header>
  </>
);

const isPhone = () => window.innerWidth < 768 && window.innerHeight > window.innerWidth;
/** Height of the row of buttons: slim for a mouse or remote, a finger wide on a touch screen */
const barHeight = () => Math.max(window.matchMedia?.('(pointer: coarse)').matches ? 44 : 30, window.innerWidth * 0.02);
/** Letter size that fits the page into the window, with the row of buttons and the bands (red alert, no target) that are shown now, so none of them squeezes the cards */
const unit = (bar: number, bands = 0) => (isPhone() ? 11 : Math.min(window.innerWidth / 100, (window.innerHeight - bar) / (56.25 + bands * 3.4)));
/** Full screen by button, by F11 or on a TV that has no window around the page */
const fillsScreen = () => Boolean(document.fullscreenElement) || window.innerHeight >= window.screen.height - 4;

export const goFullScreen = () => {
  try {
    void document.documentElement.requestFullscreen?.()?.catch(() => {});
  } catch {
    // Some TV browsers have no full screen call; the page already covers the whole window.
  }
};

interface LineTvProps {
  line: LineMasterItem;
  mode: LineTvMode;
  slideSec: LineTvSlide;
  onViewChange: (mode: LineTvMode, slideSec: LineTvSlide) => void;
  station: LineStation;
  onStationChange: (station: LineStation) => void;
  onToggleTheme: () => void;
  onChangeLine: () => void;
  /** Goes to the line before (-1) or after (1) this one on the same floor */
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
  /** Demo screens show this data and never open the cloud. */
  demoData?: LineLiveData;
  /** Demo mode: the factory's own name stays, and the header says that the figures are made up. */
  sample?: boolean;
  /** Records the app already has on this device, shown until the cloud answers for this line */
  saved?: LineLiveData;
}

export const LineTv: React.FC<LineTvProps> = ({ line, mode: startMode, slideSec, onViewChange, station, onStationChange, onToggleTheme, onChangeLine, onStep, onClose, demoData, sample = false, saved }) => {
  // The slide on screen. It moves by itself when a slide time is set, so it is kept apart from the chosen start mode.
  const [mode, setMode] = useState(startMode);
  useEffect(() => setMode(startMode), [startMode]);
  useEffect(() => {
    if (!slideSec) return;
    const timer = window.setTimeout(() => {
      setMode(cur => MODES[(MODES.findIndex(m => m.id === cur) + 1) % MODES.length].id);
    }, slideSec * 1000);
    return () => window.clearTimeout(timer);
  }, [mode, slideSec]);

  // Pause keeps the slide on screen; starting again goes on with the time chosen before.
  const lastSec = useRef<LineTvSlide>(slideSec || 30);
  if (slideSec) lastSec.current = slideSec;
  const togglePause = () => onViewChange(mode, slideSec ? 0 : lastSec.current);

  const [data, setData] = useState<LineLiveData | null>(null);
  const [cloud, setCloud] = useState<CloudState>('connecting');
  const [now, setNow] = useState(() => new Date());
  const [isFull, setIsFull] = useState(() => Boolean(document.fullscreenElement));
  const [controls, setControls] = useState(true);
  // On a phone and in a window the buttons stay in sight. On a full screen they leave after a few seconds and the page takes their place.
  const [, setWindowSize] = useState('');
  const showBar = controls || isPhone() || !fillsScreen();
  const bar = showBar && !isPhone() ? barHeight() : 0;
  const [showTarget, setShowTarget] = useState(false);
  const hideTimer = useRef<number>();
  const todayIso = useMemo(() => getBangladeshTodayIso(), [Math.floor(now.getTime() / 1000)]);

  // A new day opens a new history window, so a TV that is never switched off keeps the right dates.
  useEffect(() => {
    if (demoData) return;
    setData(null);
    return startLineListeners(line.id, setData, setCloud);
  }, [line.id, todayIso, Boolean(demoData)]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    const resize = () => setWindowSize(`${window.innerWidth}x${window.innerHeight}`);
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

  const savedToday = saved && [saved.setups, saved.productions, saved.qualities].some(list => list.some(r => r.lineId === line.id && r.date === todayIso));
  const source = demoData || data || (savedToday ? saved : null);
  const minute = Math.floor(now.getTime() / 60000);
  const stats = useMemo(
    () => (source ? computeLineTvStats(line.id, line.floor, todayIso, source.setups, source.productions, source.qualities, source.incidents, minute * 60000) : null),
    [source, line.id, line.floor, todayIso, minute]
  );

  const bands = stats ? Number(!stats.hasTargetToday) + Number(stats.openStoppages.length > 0 || stats.qualityProblems.length > 0) : 0;
  const u = unit(bar, bands);

  const dhaka = (opts: Intl.DateTimeFormatOptions) => now.toLocaleString('en-US', { timeZone: 'Asia/Dhaka', ...opts });
  const hour24 = (now.getUTCHours() + 6) % 24;
  const currentHour = hourNoOfSlot(line.id, `${hour24}:00 - ${hour24 + 1}:00`);
  const limitUsedUp = !demoData && cloud === 'limit';
  const offline = !demoData && cloud === 'offline';
  const notice = sample ? 'Demo mode. Made-up figures.' : !stats ? undefined : limitUsedUp ? `Daily cloud limit used up until ${limitResetText(now.getTime())}.` : offline ? 'Offline. Numbers may be old.' : undefined;
  const waitText = limitUsedUp
    ? `Today's free cloud limit is used up. Your internet is fine. This page fills in by itself after ${limitResetText(now.getTime())}.`
    : offline ? 'No answer from the cloud. This page fills in by itself when the connection is back.' : `Loading line ${line.id}…`;

  const leave = () => { if (document.fullscreenElement) void document.exitFullscreen(); onClose(); };
  const header = (
    <LineTvHeader lineId={line.id} stats={stats} demo={Boolean(demoData) && !sample} notice={notice} seamKey={`${mode}-${slideSec}`} slideSec={slideSec} onPause={togglePause} onBack={leave}
      clock={dhaka({ hour: 'numeric', minute: '2-digit', hour12: true })}
      place={`${line.floor}, ${dhaka({ weekday: 'short', day: 'numeric', month: 'short' })}`} />
  );

  return (
    <div className={`ltv${showBar ? '' : ' ltv-quiet'}`} style={{ ['--u' as any]: `${u}px`, ['--bar' as any]: `${barHeight()}px` }}>
      {stats ? (
        <LineTvBoard onTarget={() => setShowTarget(true)} stats={stats} mode={mode} station={station} onStation={onStationChange} currentHour={currentHour} header={header} />
      ) : (
        <>{header}<div className="ltv-wait">{waitText}</div></>
      )}
      {showTarget && source && (
        <LineTargetPanel lineId={line.id} setup={source.setups.find(t => t.lineId === line.id && t.date === todayIso && t.dailyTargetPcs > 0)}
          productions={source.productions.filter(p => p.lineId === line.id && p.date === todayIso)} onClose={() => setShowTarget(false)} />
      )}
      <div className={`ltv-controls${showBar ? ' ltv-show' : ''}`}>
        {MODES.map(m => <button key={m.id} type="button" aria-pressed={mode === m.id} onClick={() => { setMode(m.id); onViewChange(m.id, slideSec); }}>{m.label}</button>)}
        <span className="ltv-gap" />
        <span>Change every</span>
        {SLIDES.map(x => <button key={x.sec} type="button" aria-pressed={slideSec === x.sec} onClick={() => onViewChange(mode, x.sec)}>{x.label}</button>)}
        <span className="ltv-gap" />
        <button type="button" onClick={() => setShowTarget(true)}>Target</button>
        <button type="button" onClick={() => (isFull ? void document.exitFullscreen() : goFullScreen())}>{isFull ? 'Exit full screen' : 'Full screen'}</button>
        <button type="button" onClick={onToggleTheme}>Day / night</button>
        <button type="button" onClick={() => onStep(-1)}>Previous line</button>
        <button type="button" onClick={() => onStep(1)}>Next line</button>
        <button type="button" onClick={onChangeLine}>Choose line</button>
        <button type="button" onClick={leave}>Main page</button>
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
        {sewing.length === 0 && <p className="mt-4 text-sm font-bold">Your floor has no sewing lines.</p>}
        {(['Sew 1', 'Sew 2', 'Sew 3'] as const).filter(floor => sewing.some(l => l.floor === floor)).map(floor => (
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
