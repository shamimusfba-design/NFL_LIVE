import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FloorKpis, IncidentRecord, LinePerformanceSummary, PeriodId, WeeklyQualityRecord } from '../types';
import { FinishingFloorSummary, HourlyWallboardBucket } from '../services/calculationEngine';
import { lineDisplayName, nptName } from '../data/masterData';
import { isClientDemoSession } from '../data/clientDemo';
import { HourChart, Row, Tile } from './LineTv';
import { Donut, Gauge, TrendChart } from './LineTvCharts';
import { News, NewsTicker } from './LineTvTicker';
import { NflLogo } from './NflLogo';
import { DHU_LIMIT, OQL_LIMIT, Tone, auditsTone, balanceTone, dhuTone, effToneFor, effVerdict, effZones, itemTone, neededTone, nptItemTone, num, oqlTone, outputTone, pc, pc1, pc2, perfTone } from './lineTvTones';
import './LineTv.css';
import './FloorOverview.css';

interface Props {
  place: string;
  period: PeriodId;
  kpis: FloorKpis;
  /** Every active sewing line of the floors shown */
  lines: LinePerformanceSummary[];
  hours: HourlyWallboardBucket[];
  finishing: FinishingFloorSummary[];
  topDefects: Array<{ defect: string; count: number; dhu: number }>;
  audits: { done: number; passed: number; failed: number };
  /** Oldest week first. null = this person sees one floor only, and the weekly figure is the whole factory's. */
  weekly: WeeklyQualityRecord[] | null;
  incidents: IncidentRecord[];
  todayIso: string;
  onOpenLine: (line: LinePerformanceSummary) => void;
  /** The dashboard's own magnification, taken back out of the measured size */
  zoom: number;
}

const add = <T,>(list: T[], pick: (x: T) => number) => list.reduce((a, x) => a + pick(x), 0);
const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
const minutesOf = (i: IncidentRecord) => Math.max(1, Math.round(((i.endTimeMillis || Date.now()) - i.startTimeMillis) / 60000));
const PARTS = ['ltv-part-1', 'ltv-part-2', 'ltv-part-3', 'ltv-part-4', 'ltv-part-5'];
/** Weeks without a new weekly record before the figure is called old */
const OLD_WEEK_DAYS = 14;

/** The whole floor on one screen: production, quality, finishing and what is waiting between the steps. */
export const FloorOverview: React.FC<Props> = ({ place, period, kpis, lines, hours, finishing, topDefects, audits, weekly, incidents, todayIso, onOpenLine, zoom }) => {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ u: 12, height: 600, phone: false });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      // A last call can come in while the page is being closed.
      if (!el.parentElement) return;
      const width = el.parentElement.clientWidth;
      const phone = width < 700;
      const room = (window.innerHeight - window.scrollY - el.getBoundingClientRect().top) / zoom - 10;
      // Letters keep a readable size; on a low screen the page scrolls a little instead.
      const u = phone ? width / 46 : Math.max(10, Math.min(width / 100, room / 55));
      setSize({ u, height: Math.max(room, u * 55), phone });
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el.parentElement!);
    // A banner that opens above moves this page down.
    watch.observe(document.body);
    window.addEventListener('resize', fit);
    return () => { watch.disconnect(); window.removeEventListener('resize', fit); };
  }, [zoom]);

  const today = period === 'Today';
  const demo = isClientDemoSession();
  const running = lines.filter(l => l.dayPlan || l.output !== null || l.checkedGarments > 0 || l.auditChecked > 0);
  const reported = running.filter(l => l.output !== null);
  // A line whose hours were all entered as 0 has reported, but it has no output.
  const working = reported.filter(l => (l.output || 0) > 0).length;
  const made = reported.length > 0 ? add(reported, l => l.output || 0) : null;
  const due = add(reported, l => l.target);
  const plan = add(lines, l => l.dayPlan?.target || 0);
  const performance = made === null ? null : share(made, due);

  // A line that goes on at today's average hour ends the day here. A line without entries adds nothing.
  const expected = today && reported.length > 0
    ? Math.round(add(reported, l => ((l.output || 0) / Math.max(1, l.hoursReported || 1)) * Math.max(l.dayPlan?.hours || 0, l.hoursReported || 0)))
    : null;
  const planned = running.filter(l => l.dayPlan);
  const behind = reported.filter(l => l.achievementPct !== null && l.achievementPct < 100);
  const silent = planned.filter(l => l.output === null);
  const stopped = incidents.filter(i => i.status !== 'RESOLVED');

  const efficiency = add(reported, l => l.availableMinutes) > 0 ? kpis.todayEfficiencyPct : null;
  const pieces = add(reported, l => (l.smv > 0 ? l.output || 0 : 0));
  const smv = pieces > 0 ? add(reported, l => (l.smv > 0 ? (l.output || 0) * l.smv : 0)) / pieces : null;
  const effTone = effToneFor(smv, kpis.targetEfficiencyPct);
  const dhu = kpis.checkedGarments > 0 ? kpis.todayDhuPct : null;
  const word = today ? 'Today' : period === 'Yesterday' ? 'Yesterday' : `This ${period.toLowerCase()}`;

  const repairSent = kpis.sewSent + kpis.spotSent;

  // ---------- what to look at first ----------
  const focus = (() => {
    const list: Array<{ line: LinePerformanceSummary; what: string; value: string; tone: Tone; weight: number }> = [];
    running.forEach(line => {
      const stop = stopped.find(i => i.lineId === line.lineId);
      const failed = line.auditFailCount || 0;
      if (stop) list.push({ line, what: `Stopped: ${nptName(stop.category)}`, value: `${num(minutesOf(stop))} min`, tone: 'bad', weight: 1e6 + minutesOf(stop) });
      else if (line.output !== null && line.achievementPct !== null && line.achievementPct < 80) list.push({ line, what: `Output at ${pc(0)(line.achievementPct)} of target`, value: `${num(line.gap)} pcs`, tone: perfTone(line.achievementPct), weight: 1e4 - line.gap });
      else if (failed > 0) list.push({ line, what: `Audit failed ${failed} of ${failed + (line.auditPassCount || 0)}`, value: `OQL ${pc1(line.todayOqlPct)}`, tone: 'bad', weight: 5e3 + failed });
      else if (line.dhu !== null && line.dhu > DHU_LIMIT) list.push({ line, what: `DHU over ${DHU_LIMIT}%`, value: pc1(line.dhu), tone: dhuTone(line.dhu), weight: 1e3 + line.dhu });
    });
    return list.sort((a, b) => b.weight - a.weight).slice(0, 5);
  })();

  // ---------- sewing, iron, packing ----------
  const iron = { output: add(finishing, f => f.iron.output), target: add(finishing, f => f.iron.target) };
  const packing = { output: add(finishing, f => f.packing.output), target: add(finishing, f => f.packing.target) };
  const steps = [{ name: 'Sewing', output: made || 0, target: due }, { name: 'Iron', ...iron }, { name: 'Packing', ...packing }];

  // ---------- lost time ----------
  const causes = useMemo(() => {
    const by = new Map<string, number>();
    incidents.forEach(i => by.set(i.category, (by.get(i.category) || 0) + minutesOf(i)));
    return Array.from(by, ([category, minutes]) => ({ category, minutes })).sort((a, b) => b.minutes - a.minutes).slice(0, 5);
  }, [incidents]);
  const lost = add(incidents, minutesOf);
  const workMinutes = add(planned, l => (l.dayPlan?.hours || 0) * 60);

  const [weekMetric, setWeekMetric] = useState<'OQL' | 'Pass rate'>('OQL');
  // ---------- weekly inspection ----------
  const weeks = (weekly || []).slice(-6);
  const lastWeek = weeks[weeks.length - 1];
  const weekAge = lastWeek ? Math.round((Date.parse(todayIso) - Date.parse(lastWeek.weekStartIso)) / 86400000) : 0;
  const weekName = (w: WeeklyQualityRecord) => w.weekKey.replace(/^\d{4}-/, '');

  const news = useMemo(() => {
    const list: News[] = [];
    const tell = (text: string, tone: Tone = '') => list.push({ text, tone });
    stopped.forEach(i => tell(`Line ${lineDisplayName(i.lineId)} stopped for ${num(minutesOf(i))} min: ${nptName(i.category)}`, 'bad'));
    if (made !== null && due > 0) tell(`Sewing ${num(made)} of ${num(due)}, ${made < due ? `${num(due - made)} behind target` : 'on target'}`, outputTone(made, due));
    if (expected !== null && plan > 0) tell(`At this pace the day ends at ${num(expected)} of ${num(plan)}`, outputTone(expected, plan));
    const ranked = [...reported].filter(l => l.achievementPct !== null).sort((a, b) => b.achievementPct! - a.achievementPct!);
    if (ranked.length > 1) {
      tell(`Best line ${ranked[0].lineId}: ${pc(0)(ranked[0].achievementPct)} of target`, perfTone(ranked[0].achievementPct));
      const low = ranked[ranked.length - 1];
      tell(`Lowest line ${low.lineId}: ${pc(0)(low.achievementPct)} of target`, perfTone(low.achievementPct));
    }
    if (efficiency !== null) tell(`Efficiency ${pc1(efficiency)}, target ${pc(0)(kpis.targetEfficiencyPct)}`, effTone(efficiency));
    if (dhu !== null) tell(`DHU ${pc2(dhu)}, limit ${DHU_LIMIT}%`, dhuTone(dhu));
    if (kpis.todayOqlPct !== null) tell(`OQL ${pc2(kpis.todayOqlPct)}, limit ${OQL_LIMIT}%`, oqlTone(kpis.todayOqlPct));
    if (audits.done > 0) tell(`Audits: ${audits.passed} passed, ${audits.failed} failed`, auditsTone(audits.passed, audits.failed));
    if (topDefects[0]) tell(`Top defect: ${topDefects[0].defect}, ${num(topDefects[0].count)}`);
    if (iron.target > 0) tell(`Iron ${num(iron.output)} of ${num(iron.target)}`, outputTone(iron.output, iron.target));
    if (packing.target > 0) tell(`Packing ${num(packing.output)} of ${num(packing.target)}`, outputTone(packing.output, packing.target));
    if (today && silent.length > 0) tell(`No output entered yet: ${silent.slice(0, 8).map(l => l.lineId).join(', ')}${silent.length > 8 ? ` and ${silent.length - 8} more` : ''}`, 'warn');
    if (lastWeek && weekAge > OLD_WEEK_DAYS) tell(`Weekly OQL has not been entered since ${weekName(lastWeek)}`, 'warn');
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, incidents, finishing, topDefects, audits, kpis, period, weekly]);

  const tallest = Math.max(1, ...running.map(l => Math.max(l.target, l.output || 0))) * 1.12;
  const many = running.length > 30;
  const columns = (wide: string) => (size.phone ? 'minmax(0, 1fr)' : wide);
  const tiles = size.phone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(8, minmax(0, 1fr))';
  const topDefectShare = Math.max(1, ...topDefects.map(d => d.count));

  return (
    <div ref={box} className={`ltv fov${size.phone ? ' fov-phone' : ''}`} style={{ ['--u' as any]: `${size.u}px`, ...(size.phone ? {} : { height: size.height }) }}>
      <div className="ltv-brand">
        <NflLogo size={30} demoMode={demo} />
        <b>{demo ? 'Demo Garments Limited' : 'Northern Fashions Limited'}</b>
        {!demo && <em>Clothing the World in Style</em>}
        <span>{place}, {word.toLowerCase()}{today && hours.length > 0 && made !== null ? `, entries up to ${hours[hours.length - 1].label12h}` : ''}</span>
      </div>

      <Row size={1.05} columns={tiles} className="ltv-narrow">
        <Tile label="Sewing output" value={made} tone={made === null ? '' : outputTone(made, due)} bar={plan > 0 && made !== null ? share(made, plan) : null} note={made === null ? 'No entry yet' : `Target so far ${num(due)}`} />
        <Tile label={today ? 'Day target' : 'Target'} value={plan > 0 ? plan : null} hue="indigo" note={plan > 0 ? `${planned.length} lines` : 'Not set yet'} />
        <Tile label="Performance" value={performance} format={pc1} tone={perfTone(performance)} note={made !== null && due > 0 ? `${made < due ? num(due - made) + ' behind' : num(made - due) + ' ahead'}` : 'Output against target'} />
        {today
          ? <Tile label="Expected today" value={expected} tone={expected !== null && plan > 0 ? outputTone(expected, plan) : ''} hue="slate" note="At today's pace" />
          : <Tile label="Pieces checked" value={kpis.checkedGarments || null} hue="slate" note="By quality" />}
        <Tile label="Lines with output" value={working} text={`${working}/${Math.max(planned.length, reported.length)}`} hue="violet" note={behind.length > 0 ? `${behind.length} behind target` : reported.length > 0 ? 'All on target' : undefined} />
        <Tile label="Manpower" value={kpis.operatorsCount + kpis.helpersCount || null} hue="plum" note={`${num(kpis.operatorsCount)} op. + ${num(kpis.helpersCount)} helper`} />
        <Tile label="NPT" value={lost} format={v => `${num(v)} min`} tone={stopped.length > 0 ? 'bad' : lost === 0 ? '' : nptItemTone(share(lost, workMinutes)) || 'warn'} note={stopped.length > 0 ? `${stopped.length} stopped now` : lost === 0 ? 'None entered' : `${incidents.length} stoppages`} />
        <Tile label="Waiting for repair" value={repairSent > 0 ? kpis.defectsPending : null} tone={repairSent > 0 ? balanceTone(kpis.defectsPending, repairSent) : ''} note={repairSent > 0 ? `of ${num(repairSent)} sent` : 'No entry yet'} />
      </Row>

      <Row size={2.35} columns={columns('minmax(0, 1.15fr) minmax(0, 1.75fr) minmax(0, 1.55fr) minmax(0, 1.75fr)')} className="ltv-tight">
        <Gauge title={`Efficiency ${word.toLowerCase()}`} value={efficiency} format={pc1} zones={effZones(smv, kpis.targetEfficiencyPct)} mark={kpis.targetEfficiencyPct} markLabel={`Target ${pc(0)(kpis.targetEfficiencyPct)}`}
          tone={effTone(efficiency)} verdict={effVerdict(smv, effTone(efficiency))} foot={kpis.monthlyEfficiencyPct !== null ? <span className={`ltv-pill ltv-${effTone(kpis.monthlyEfficiencyPct)}`}>Month {pc1(kpis.monthlyEfficiencyPct)}</span> : undefined} />
        <div className="ltv-six">
          <Tile label="DHU" note={word} value={dhu} format={pc2} tone={dhuTone(dhu)} />
          <Tile label="OQL" note={kpis.todayOqlPct === null ? 'No audit yet' : word} value={kpis.todayOqlPct} format={pc2} tone={oqlTone(kpis.todayOqlPct)} />
          <Tile label="Audit pass" note={audits.done > 0 ? `of ${audits.done}` : 'No audit yet'} value={audits.done > 0 ? audits.passed : null} tone={audits.done === 0 ? '' : audits.passed > 0 ? 'good' : 'bad'} />
          <Tile label="DHU" note={kpis.monthlyDhuPct === null ? 'No month entry' : 'Month'} value={kpis.monthlyDhuPct} format={pc2} tone={dhuTone(kpis.monthlyDhuPct)} />
          <Tile label="OQL" note={kpis.monthlyOqlPct === null ? 'No month entry' : 'Month'} value={kpis.monthlyOqlPct} format={pc2} tone={oqlTone(kpis.monthlyOqlPct)} />
          <Tile label="Audit fail" note={audits.done > 0 ? `of ${audits.done}` : 'No audit yet'} value={audits.done > 0 ? audits.failed : null} tone={auditsTone(audits.passed, audits.failed)} />
        </div>
        <div className="ltv-list">
          <h2>Top 5 defects</h2>
          <div className="ltv-line ltv-line-head"><i /><em>Defect</em><b>Defects</b><b>DHU</b></div>
          {topDefects.length === 0 ? <p>No defects entered yet.</p> : (
            <ol>{topDefects.slice(0, 5).map((d, i) => (
              <li key={d.defect} className="ltv-line">
                <u className={`ltv-${itemTone(d.dhu)}`} style={{ width: `${(d.count / topDefectShare) * 100}%` }} />
                <i className={`ltv-${itemTone(d.dhu)}`}>{i + 1}</i><em>{d.defect}</em><b>{num(d.count)}</b><b><span className={`ltv-pill ltv-${itemTone(d.dhu)}`}>{pc2(d.dhu)}</span></b>
              </li>
            ))}</ol>
          )}
        </div>
        <div className="ltv-list fov-focus">
          <h2>Look here first</h2>
          {focus.length === 0 ? <p>{reported.length === 0 ? 'Nothing entered yet.' : 'No line is far behind, stopped or over a quality limit.'}</p> : (
            <ol>{focus.map(f => (
              <li key={f.line.lineId}><button type="button" onClick={() => onOpenLine(f.line)}>
                <strong className={`ltv-${f.tone}`}>{f.line.lineId}</strong><em>{f.what}</em><b>{f.value}</b>
              </button></li>
            ))}</ol>
          )}
        </div>
      </Row>

      <div className={`ltv-chart fov-lines${many ? ' fov-many' : ''}`} style={{ flex: '2.5 1 0' }}>
        <h2>Output of every line against its target so far<span className="fov-hint">Choose a line to open its page</span></h2>
        {running.length === 0 ? <p>No target or output entered yet.</p> : (
          <div className="fov-bars">
            {running.map(l => {
              const tone = l.output === null ? 'slate' : perfTone(l.achievementPct) || 'slate';
              return (
                <button key={l.lineId} type="button" onClick={() => onOpenLine(l)} title={`Line ${l.lineId}: ${l.output === null ? 'no output entered' : `${num(l.output)} of ${num(l.target)}`}`}>
                  <span className="fov-plot">
                    <span className="ltv-ghost" style={{ height: `${(l.target / tallest) * 100}%` }} />
                    {l.output !== null && <span className={`ltv-bar ltv-${tone}`} style={{ height: `${(l.output / tallest) * 100}%` }}>{!many && <b>{num(l.output)}</b>}</span>}
                  </span>
                  <strong>{l.lineId}</strong>
                  <span className={`ltv-pill ltv-${tone}`}>{l.output === null ? '—' : pc(0)(l.achievementPct)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <Row size={2.15} columns={columns(`minmax(0, 2.1fr) minmax(0, 1.45fr) minmax(0, 1.4fr)${weekly ? ' minmax(0, 1.4fr)' : ''}`)}>
        <div className="ltv-panel fov-flow">
          <h2>Finishing balance</h2>
          <div>
            {steps.map((s, i) => {
              const before = i > 0 ? steps[i - 1] : null;
              const waiting = before ? before.output - s.output : 0;
              const tone = s.output > 0 && s.target > 0 ? outputTone(s.output, s.target) : 'slate';
              return (
                <React.Fragment key={s.name}>
                  {before && <div className="fov-gap"><b>{num(Math.abs(waiting))}</b><small>{waiting >= 0 ? `waiting for ${s.name.toLowerCase()}` : `more than ${before.name.toLowerCase()}`}</small><i /></div>}
                  <div className={`fov-step ltv-${tone}`}><span>{s.name}</span><b>{num(s.output)}</b><small>{s.target > 0 ? `of ${num(s.target)}, ${pc(0)(share(s.output, s.target))}` : 'No target set'}</small></div>
                </React.Fragment>
              );
            })}
          </div>
        </div>
        <HourChart ghost title="Sewing output by hour" lineLabel="" mark={null} format={v => (v !== null && hours.length > 8 && v >= 1000 ? `${(v / 1000).toFixed(1)}k` : num(v))} rows={hours.map((h, i) => ({ no: i + 1, value: h.output || null, target: h.target, tone: h.target > 0 ? outputTone(h.output, h.target) : '' }))} />
        <div className="ltv-panel ltv-npt-ring">
          {causes.length > 0 && <Donut big={num(lost)} small="min lost" parts={causes.map((c, i) => ({ name: c.category, value: c.minutes, className: PARTS[i] }))} />}
          <div className="ltv-list ltv-npt">
            <h2>Top NPT causes</h2>
            {causes.length === 0 ? <p>No NPT entered.</p> : (
              <ol>{causes.map((c, i) => <li key={c.category} className="ltv-line"><i className={PARTS[i]}>{i + 1}</i><em>{nptName(c.category)}</em><b>{num(c.minutes)}</b><b>{pc(0)(share(c.minutes, lost))}</b></li>)}</ol>
            )}
          </div>
        </div>
        {weekly && <div className="fov-weekly">
          {weekMetric === 'OQL'
            ? <TrendChart title={lastWeek ? `Weekly OQL up to ${weekName(lastWeek)}` : 'Weekly OQL'} days={weeks.map(weekName)} mark={OQL_LIMIT} markLabel={`${OQL_LIMIT}%`} format={pc1}
                empty="No weekly record yet." series={[{ name: 'BS', color: 1, values: weeks.map(w => w.bsOqlPct) }, { name: 'AQC', color: 2, values: weeks.map(w => w.nflAqcPct) }]} />
            : <TrendChart title={lastWeek ? `Weekly pass rate up to ${weekName(lastWeek)}` : 'Weekly pass rate'} days={weeks.map(weekName)} mark={null} markLabel="" format={pc1}
                empty="No weekly record yet." series={[{ name: 'BS', color: 1, values: weeks.map(w => w.bsPassRatePct ?? null) }, { name: 'AQC', color: 2, values: weeks.map(w => w.nflAqcPassRatePct ?? null) }]} />}
          <div role="group" aria-label="Weekly figure">
            {(['OQL', 'Pass rate'] as const).map(m => <button key={m} type="button" aria-pressed={weekMetric === m} onClick={() => setWeekMetric(m)}>{m}</button>)}
          </div>
        </div>}
      </Row>

      <NewsTicker news={news} />
    </div>
  );
};
