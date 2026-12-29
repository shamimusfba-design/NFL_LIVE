import React, { useEffect, useRef, useState } from 'react';
import type { LinePerformanceSummary } from '../types';
import { nptName, ordinalHr } from '../data/masterData';
import { isClientDemoSession } from '../data/clientDemo';
import type { HourlyWallboardBucket } from '../services/calculationEngine';
import { enteredUpTo } from '../services/enteredHours';
import { BoardData, FloorFigures, passTone, share, unitName, weekName } from '../services/floorFigures';
import { HourChart, Name, Row, Tile } from './LineTv';
import { Donut, Fit, Gauge, digitsWide } from './LineTvCharts';
import { News, NewsTicker } from './LineTvTicker';
import { NflLogo } from './NflLogo';
import { DHU_LIMIT, OQL_LIMIT, Tone, dhuTone, dhuZones, effVerdict, effZones, itemTone, nptItemTone, num, oqlTone, oqlZones, outputTone, pc, pc1, pc2, perfTone, perfZones, verdictOf } from './lineTvTones';
import './LineTv.css';
import './FloorOverview.css';

/** The parts every page of the dashboard is built from, in the look of the line TV. */

const PARTS = ['ltv-part-1', 'ltv-part-2', 'ltv-part-3', 'ltv-part-4', 'ltv-part-5'];

/** How a page lays out its rows on the screen it is on */
export interface Layout {
  phone: boolean;
  /** Columns side by side on a computer or TV, one under another on a phone */
  columns: (wide: string) => string;
  /** Equal tiles, two in a row on a phone */
  tiles: (count: number) => string;
}
const layoutOf = (phone: boolean): Layout => ({
  phone,
  columns: wide => (phone ? 'minmax(0, 1fr)' : wide),
  tiles: count => `repeat(${phone ? 2 : count}, minmax(0, 1fr))`
});

interface BoardProps {
  data: BoardData;
  word: string;
  /** What has been entered up to which hour. Pages name their own steps, such as Iron and Packing. */
  entered: Array<{ label: string; hour: string | null }>;
  news: News[];
  /** Height of the page in letter units. More rows make smaller letters. */
  rows?: number;
  /** The page is as long as its content, for tables */
  free?: boolean;
  children: (at: Layout) => React.ReactNode;
}

/** One page: factory name, how far the entries have come, the content, and the running news. It fills the screen it is on. */
export const Board: React.FC<BoardProps> = ({ data, word, entered, news, rows = 57, free, children }) => {
  const { zoom, factory, place, fits } = data;
  const height = rows + (factory ? 7.5 : 0);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ u: 12, height: 600, phone: false, wide: 100 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      // A last call can come in while the page is being closed.
      if (!el.parentElement) return;
      const width = el.parentElement.clientWidth;
      const phone = width < 700;
      const room = (window.innerHeight - window.scrollY - el.getBoundingClientRect().top) / zoom - 10;
      // Letters keep a readable size; on a low screen the page scrolls a little instead. TV fit never scrolls.
      const u = phone ? width / 41 : Math.max(fits ? 6 : Math.max(10, Math.min(width / 100, 11)), Math.min(width / 100, room / height));
      setSize({ u, height: Math.max(room, u * height), phone, wide: width / u });
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el.parentElement!);
    // A banner that opens above moves this page down.
    watch.observe(document.body);
    window.addEventListener('resize', fit);
    return () => { watch.disconnect(); window.removeEventListener('resize', fit); };
  }, [zoom, height, fits]);

  const demo = isClientDemoSession();
  const known = entered.filter(e => e.hour !== null);
  const crowded = known.map(e => e.label + e.hour).join('').length > 45;
  return (
    <div ref={box} className={`ltv fov${size.phone ? ' fov-phone' : ''}${free ? ' fov-free' : ''}`} style={{ ['--u' as any]: `${size.u}px`, ...(size.phone || free ? {} : { height: size.height }) }}>
      <div className="ltv-brand">
        <NflLogo size={30} demoMode={demo} />
        <b>{demo ? 'Demo Garments Limited' : 'Northern Fashions Limited'}</b>
        {!demo && !(crowded && !size.phone && size.wide < 115) && <em>Clothing the World in Style</em>}
        <span>{place}, {word.toLowerCase()}</span>
        {data.entered.size > 0 || data.period === 'Today' ? (
          <div className={`fov-entered${crowded ? ' fov-tight' : ''}`}>
            {known.length === 0 ? <i>{data.period === 'Today' ? 'Nothing entered yet' : 'Nothing entered'}</i> : <><i>Entered up to</i>{known.map(e => <strong key={e.label}>{e.label} {e.hour}</strong>)}</>}
          </div>
        ) : null}
      </div>
      {factory && <FactoryRow factory={factory} at={layoutOf(size.phone)} />}
      {children(layoutOf(size.phone))}
      <NewsTicker news={news} />
    </div>
  );
};

/** Factory view only: the departments beside sewing, and quality counted over every floor. */
const FactoryRow: React.FC<{ factory: NonNullable<BoardData['factory']>; at: Layout }> = ({ factory: f, at }) => {
  const pass = share(f.passed, f.checked);
  const dhu = share(f.defects, f.checked);
  const oql = share(f.auditDefective, f.auditChecked);
  return (
    <Row size={1} columns={at.tiles(6)} className="ltv-narrow">
      {f.departments.map(d => (
        <Tile key={d.name} label={d.name} value={d.units > 0 ? d.output : null} tone={d.output > 0 ? outputTone(d.output, d.target) : ''} onOpen={d.onOpen}
          note={d.units > 0 ? `of ${num(d.target)}, ${pc(0)(share(d.output, d.target))}` : 'No target set'} />
      ))}
      <Tile icon="check" label="Factory QC pass" value={pass} format={pc1} tone={passTone(pass)} note={f.checked > 0 ? `${num(f.passed)} of ${num(f.checked)}` : 'No entry yet'} />
      <Tile icon="layers" label="Factory DHU" value={dhu} format={pc2} tone={dhuTone(dhu)} note={f.checked > 0 ? `${num(f.defects)} defects` : 'No entry yet'} />
      <Tile icon="layers" label="Factory OQL" value={oql} format={pc2} tone={oqlTone(oql)} note={f.auditChecked > 0 ? `${num(f.auditDefective)} of ${num(f.auditChecked)} audited` : 'No audit yet'} />
    </Row>
  );
};

/** The steps a sewing page tells the entry hour of */
export const enteredInSewing = (d: BoardData) => {
  const ids = d.lines.map(l => l.lineId);
  return [
    { label: 'Output', hour: enteredUpTo(d.entered, ids, 'output') },
    { label: 'Quality', hour: enteredUpTo(d.entered, ids, 'check') },
    { label: 'Audit', hour: enteredUpTo(d.entered, ids, 'audit') }
  ];
};

export interface Bar {
  id: string;
  name: string;
  value: number | null;
  /** Drawn as a pale column behind the bar */
  ghost?: number;
  tone: Tone;
  label?: string;
  /** One figure under the bar for every entry of `rows` */
  figures: Array<{ text: string; tone: Tone }>;
  title: string;
  onOpen: () => void;
}

/** One bar for every line, and under it the line's other figures as coloured labels. A line opens its own page. */
export const LineBars: React.FC<{
  title: string; hint?: string; bars: Bar[]; size: number;
  /** Names of the figures under the bars. Left out when there is only one, which the title explains. */
  rows?: string[];
  mark?: number; markLabel?: string; empty: string;
}> = ({ title, hint = 'Choose a line to open its page', bars, size, rows, mark, markLabel, empty }) => {
  const top = Math.max(mark || 0, ...bars.map(b => Math.max(b.ghost || 0, b.value || 0))) * 1.12 || 1;
  const many = bars.length > 30;
  const longNames = bars.some(b => b.name.length > 5);
  return (
    <div className={`ltv-chart fov-lines${many ? ' fov-many' : ''}${longNames ? ' fov-long' : ''}`} style={{ flex: `${size} 1 0`, ['--figures' as any]: rows?.length ?? 1 }}>
      <h2>{title}{mark !== undefined ? <span><i />{markLabel}</span> : <span className="fov-hint">{hint}</span>}</h2>
      {bars.length === 0 ? <p>{empty}</p> : (
        <div className="fov-bars">
          {rows && <div className="fov-names"><span className="fov-plot" /><strong>&nbsp;</strong>{rows.map(r => <span key={r}>{r}</span>)}</div>}
          {bars.map(b => (
            <button key={b.id} type="button" onClick={b.onOpen} title={b.title}>
              <span className="fov-plot">
                {mark !== undefined && <span className="fov-mark" style={{ bottom: `${(mark / top) * 100}%` }} />}
                {b.ghost !== undefined && <span className="ltv-ghost" style={{ height: `${(b.ghost / top) * 100}%` }} />}
                {b.value !== null && <span className={`ltv-bar ltv-${b.tone || 'slate'}${b.value / top < 0.16 ? ' ltv-low' : ''}`} style={{ height: `${(b.value / top) * 100}%` }}>{!many && b.label && <b>{b.label}</b>}</span>}
              </span>
              <strong>{b.name}</strong>
              {b.figures.map((f, i) => <span key={i} className={`ltv-pill ltv-${f.tone || 'slate'}`}>{many ? f.text.replace('%', '') : f.text}</span>)}
            </button>
          ))}
        </div>
      )}
      {bars.length > 6 && <p className="fov-swipe">Swipe the chart to see all {bars.length}</p>}
    </div>
  );
};

/** A line's output before its target, with the share of the target it reached */
export const outputBar = (l: LinePerformanceSummary, open: (l: LinePerformanceSummary) => void, name = l.lineId): Bar => {
  const tone = perfTone(l.output === null ? null : l.achievementPct);
  return {
    id: l.lineId, name, value: l.output, ghost: l.target, tone, label: num(l.output),
    figures: [{ text: l.output === null ? '—' : pc(0)(l.achievementPct), tone }],
    title: `${name}: ${l.output === null ? 'no output entered' : `${num(l.output)} of ${num(l.target)}`}`,
    onOpen: () => open(l)
  };
};

const month = (v: number | null, format: (v: number | null) => string, tone: Tone) => (v === null ? undefined : <span className={`ltv-pill ltv-${tone}`}>Month {format(v)}</span>);

export const EfficiencyGauge: React.FC<{ data: BoardData; f: FloorFigures }> = ({ data: { kpis: k }, f }) => (
  <Gauge title={`Efficiency ${f.word.toLowerCase()}`} value={f.efficiency} format={pc1} zones={effZones(f.smv, k.targetEfficiencyPct)} mark={k.targetEfficiencyPct} markLabel={`Target ${pc(0)(k.targetEfficiencyPct)}`}
    tone={f.effTone(f.efficiency)} verdict={effVerdict(f.smv, f.effTone(f.efficiency))} foot={month(k.monthlyEfficiencyPct, pc1, f.effTone(k.monthlyEfficiencyPct))} />
);
export const PerformanceGauge: React.FC<{ title: string; value: number | null }> = ({ title, value }) => (
  <Gauge title={title} value={value} format={pc1} zones={perfZones} mark={100} markLabel="Target 100%" tone={perfTone(value)} verdict={verdictOf(perfTone(value))} />
);
export const DhuGauge: React.FC<{ data: BoardData; f: FloorFigures }> = ({ data: { kpis: k }, f }) => (
  <Gauge title={`DHU ${f.word.toLowerCase()}`} value={f.dhu} format={pc2} zones={dhuZones} mark={DHU_LIMIT} markLabel={`Limit ${DHU_LIMIT}%`} tone={dhuTone(f.dhu)} foot={month(k.monthlyDhuPct, pc2, dhuTone(k.monthlyDhuPct))} />
);
export const OqlGauge: React.FC<{ data: BoardData; f: FloorFigures }> = ({ data: { kpis: k }, f }) => (
  <Gauge title={`OQL ${f.word.toLowerCase()}`} value={k.todayOqlPct} format={pc2} zones={oqlZones} mark={OQL_LIMIT} markLabel={`Limit ${OQL_LIMIT}%`} tone={oqlTone(k.todayOqlPct)} foot={month(k.monthlyOqlPct, pc2, oqlTone(k.monthlyOqlPct))} />
);

export const NptTile: React.FC<{ data: BoardData; f: FloorFigures }> = ({ data: { incidents }, f: { lost, stopped, workMinutes } }) => (
  <Tile icon="clock" label="NPT" value={lost} format={v => `${num(v)} min`} tone={stopped.length > 0 ? 'bad' : lost === 0 ? '' : nptItemTone(share(lost, workMinutes)) || 'warn'}
    note={stopped.length > 0 ? `${stopped.length} stopped now` : lost === 0 ? 'None entered' : `${incidents.length} ${incidents.length === 1 ? 'stoppage' : 'stoppages'}`} />
);

/** Causes of lost time, with their part of the whole as a ring. */
export const NptPanel: React.FC<{ f: FloorFigures }> = ({ f: { causes, lost } }) => (
  <div className="ltv-panel ltv-npt-ring">
    {causes.length > 0 && <Donut big={num(lost)} small="min" parts={causes.map((c, i) => ({ name: c.category, value: c.minutes, className: PARTS[i] }))} />}
    <div className="ltv-list ltv-npt">
      <h2>Top NPT causes</h2>
      {causes.length === 0 ? <p>No NPT entered.</p> : (
        <ol>{causes.map((c, i) => <li key={c.category} className="ltv-line"><i className={PARTS[i]}>{i + 1}</i><em>{nptName(c.category)}</em><b>{num(c.minutes)}</b><b>{pc(0)(share(c.minutes, lost))}</b></li>)}</ol>
      )}
    </div>
  </div>
);

export const DefectList: React.FC<{ defects: BoardData['topDefects'] }> = ({ defects }) => {
  const most = Math.max(1, ...defects.map(d => d.count));
  // The figures get the width they need, so a busy day's "1,020" never runs into the rate beside it.
  const widest = (texts: string[]) => Math.max(3, ...texts.map(digitsWide));
  const widths = { ['--count' as any]: widest(defects.map(d => num(d.count))), ['--rate' as any]: widest(defects.map(d => pc2(d.dhu))) };
  return (
    <div className="ltv-list fov-defects" style={widths}>
      <h2>Top 5 defects</h2>
      <div className="ltv-line ltv-line-head"><i /><em>Defect</em><b>Defects</b><b>DHU</b></div>
      {defects.length === 0 ? <p>No defects entered yet.</p> : (
        <ol>{defects.slice(0, 5).map((d, i) => (
          <li key={d.defect} className="ltv-line">
            <u className={`ltv-${itemTone(d.dhu)}`} style={{ width: `${(d.count / most) * 100}%` }} />
            <i className={`ltv-${itemTone(d.dhu)}`}>{i + 1}</i><Name text={d.defect} room={22} /><b>{num(d.count)}</b><b><span className={`ltv-pill ltv-${itemTone(d.dhu)}`}>{pc2(d.dhu)}</span></b>
          </li>
        ))}</ol>
      )}
    </div>
  );
};

/** Who made the most defects for the pieces checked on their line. Several lines stand together here, so each name has its line. */
export const OperatorList: React.FC<{ data: BoardData }> = ({ data: { topOperators: list, place } }) => {
  const most = Math.max(...list.map(o => o.dhuPct), 0.01);
  // Name and process share the width by their longest text.
  const [name, process] = [list.map(o => o.name), list.map(o => o.process)].map(texts => Math.min(18, Math.max(12, ...texts.map(t => t.length))));
  const widest = (texts: string[]) => Math.max(3, ...texts.map(digitsWide));
  const widths = { ['--count' as any]: widest(list.map(o => num(o.defects))), ['--rate' as any]: widest(list.map(o => pc2(o.dhuPct))), ['--line' as any]: Math.max(4, ...list.map(o => unitName(o.lineId, place).length)) };
  return (
    <div className="ltv-list fov-defects fov-operators" style={widths}>
      <h2>Top 5 defective operators</h2>
      <div className="ltv-line ltv-line-head"><i /><em style={{ flexGrow: name }}>Operator</em><strong>Line</strong><em style={{ flexGrow: process }}>Process</em><b>Defects</b><b>DHU</b></div>
      {list.length === 0 ? <p>No operator entered yet.</p> : (
        <ol>{list.map((o, i) => (
          <li key={`${o.lineId}|${o.name}|${o.process}`} className="ltv-line" title={`${o.name}, ${unitName(o.lineId, place)}, ${o.process}: ${o.made.join(', ') || 'defect not named'}`}>
            <u className={`ltv-${itemTone(o.dhuPct)}`} style={{ width: `${(o.dhuPct / most) * 100}%` }} />
            <i className={`ltv-${itemTone(o.dhuPct)}`}>{i + 1}</i><Name text={o.name} room={20} grow={name} /><strong>{unitName(o.lineId, place)}</strong><Name text={o.process} room={20} grow={process} /><b>{num(o.defects)}</b><b><span className={`ltv-pill ltv-${itemTone(o.dhuPct)}`}>{pc2(o.dhuPct)}</span></b>
          </li>
        ))}</ol>
      )}
    </div>
  );
};

/** Up to five lines worth going to, with the reason. Choosing one opens it. */
export const FocusList: React.FC<{ title: string; empty: string; items: Array<{ id: string; name: string; what: string; value: string; tone: Tone; onOpen: () => void }> }> = ({ title, empty, items }) => (
  <div className="ltv-list fov-focus">
    <h2 className={title.length > 30 ? 'fov-longer' : undefined}>{title}</h2>
    {items.length === 0 ? <p>{empty}</p> : (
      <ol>{items.slice(0, 5).map(x => (
        <li key={x.id}><button type="button" onClick={x.onOpen}><strong className={`ltv-${x.tone || 'slate'}`}>{x.name}</strong><em>{x.what}</em><b>{x.value}</b></button></li>
      ))}</ol>
    )}
  </div>
);

export interface Total { name: string; output: number; target: number }

/** Sewing production, iron and packing as totals that stand on their own. They are not steps that feed each other:
 *  production is counted at poly, and iron and packing are counted for the whole floor. Never show a balance between them. */
export const Totals: React.FC<{ title: string; totals: Total[] }> = ({ title, totals }) => (
  <div className="ltv-panel fov-totals">
    <h2>{title}</h2>
    <div>
      {totals.map(s => (
        <div key={s.name} className={`fov-total ltv-${s.output > 0 && s.target > 0 ? outputTone(s.output, s.target) : 'slate'}`}>
          <span>{s.name}</span><b><Fit text={num(s.output)} room={4.6} /></b><small>{s.target > 0 ? `of ${num(s.target)}, ${pc(0)(share(s.output, s.target))}` : 'No target set'}</small>
        </div>
      ))}
    </div>
  </div>
);

/** The three totals under the names the factory uses */
export const totalsOf = (sewing: { output: number; target: number }, iron: { output: number; target: number }, packing: { output: number; target: number }): Total[] =>
  [{ name: 'Sewing (poly)', ...sewing }, { name: 'Total iron', ...iron }, { name: 'Total packing', ...packing }];

const hourFigure = (count: number) => (v: number | null) => (v !== null && count > 8 && v >= 1000 ? `${(v / 1000).toFixed(1)}k` : num(v));

/** Pieces of every hour. Several days are added together, so their hours are shown without one day's target. */
export const OutputByHour: React.FC<{ title: string; hours: HourlyWallboardBucket[]; oneDay: boolean }> = ({ title, hours, oneDay }) => (
  <HourChart ghost={oneDay} title={oneDay ? title : `${title}, all days`} lineLabel="" mark={null} format={hourFigure(hours.length)}
    rows={hours.map((h, i) => ({ no: i + 1, value: h.output || null, target: oneDay ? h.target : 0, tone: oneDay && h.target > 0 ? outputTone(h.output, h.target) : '' }))} />
);

/** Pieces that passed the check in every hour, before all pieces checked. */
export const PassByHour: React.FC<{ hours: HourlyWallboardBucket[] }> = ({ hours }) => (
  <HourChart ghost title="QC pass by hour, of all checked" lineLabel="" mark={null} format={hourFigure(hours.length)}
    rows={hours.map((h, i) => ({ no: i + 1, value: h.checked > 0 ? Math.max(0, h.checked - h.defective) : null, target: h.checked, tone: passTone(share(h.checked - h.defective, h.checked)) }))} />
);

export const QcRing: React.FC<{ title: string; checked: number; passed: number }> = ({ title, checked, passed }) => (
  <div className="ltv-panel ltv-qc">
    <h2>{title}</h2>
    <Donut big={pc1(share(passed, checked))} small="passed" parts={[{ name: 'Passed', value: passed, className: 'ltv-draw-good' }, { name: 'Defective', value: checked - passed, className: 'ltv-draw-bad' }]} />
    <p><span><i className="ltv-good" />Checked {num(checked)}</span><span><i className="ltv-bad" />Defective {num(checked - passed)}</span></p>
  </div>
);

/** The buyer's and our own weekly inspection, two columns a week with the figure on each. OQL and pass rate share one place. */
export const WeeklyPanel: React.FC<{ weekly: NonNullable<BoardData['weekly']> }> = ({ weekly }) => {
  const [metric, setMetric] = useState<'OQL' | 'Pass rate'>('OQL');
  const weeks = weekly.slice(-5);
  const oql = metric === 'OQL';
  const inspections = [
    { name: 'BS', color: 1, of: (w: typeof weeks[number]) => (oql ? w.bsOqlPct : w.bsPassRatePct) ?? null },
    { name: 'AQC', color: 2, of: (w: typeof weeks[number]) => (oql ? w.nflAqcPct : w.nflAqcPassRatePct) ?? null }
  ];
  const values = weeks.flatMap(w => inspections.map(x => x.of(w) ?? 0));
  const top = Math.max(oql ? OQL_LIMIT : 0, ...values) * 1.25 || 1;
  return (
    <div className="ltv-chart fov-weekly">
      <h2>Weekly {oql ? 'OQL' : 'pass rate'}
        <div role="group" aria-label="Weekly figure">
          {(['OQL', 'Pass rate'] as const).map(m => <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}>{m}</button>)}
        </div>
      </h2>
      {values.every(v => v === 0) ? <p>No weekly record yet.</p> : (<>
        <div className="fov-key">{inspections.map(x => <span key={x.name}><i className={`ltv-fill-${x.color}`} />{x.name}, %</span>)}{oql && <span><i className="fov-dash" />Limit {OQL_LIMIT}%</span>}</div>
        <div className="ltv-plot">
          {oql && <div className="ltv-mark" style={{ bottom: `${(OQL_LIMIT / top) * 100}%` }} />}
          {weeks.map(w => (
            <div key={w.weekKey} className="ltv-col">
              {inspections.map(x => { const v = x.of(w); return v === null ? <span key={x.name} /> : <span key={x.name} className={`ltv-fill-${x.color}`} style={{ height: `${(v / top) * 100}%` }}><b>{v.toFixed(v < 99.95 ? 1 : 0)}</b></span>; })}
            </div>
          ))}
        </div>
        <div className="ltv-axis">{weeks.map(w => <span key={w.weekKey}>{weekName(w)}</span>)}</div>
      </>)}
    </div>
  );
};

/** "7th", or a dash when the line has nothing entered */
export const hourWord = (no: number | undefined) => (no ? ordinalHr(no) : '—');
