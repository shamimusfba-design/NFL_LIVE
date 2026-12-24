import React, { useMemo } from 'react';
import type { IncidentRecord } from '../types';
import { lineDisplayName, nptName } from '../data/masterData';
import type { HourlyWallboardBucket } from '../services/calculationEngine';
import { enteredUpTo } from '../services/enteredHours';
import { BoardData, add, floorFigures, floorNews, minutesOf, passTone, share, unitName } from '../services/floorFigures';
import { Board, DefectList, DhuGauge, EfficiencyGauge, Flow, FocusList, LineBars, NptPanel, NptTile, OqlGauge, OutputByHour, PassByHour, PerformanceGauge, QcRing, WeeklyPanel, enteredInSewing, hourWord, outputBar } from './FloorBoard';
import { HourChart, Row, Tile } from './LineTv';
import { DHU_LIMIT, OQL_LIMIT, auditsTone, balanceTone, dhuTone, effToneFor, neededTone, num, oqlTone, outputTone, pc, pc1, pc2, perfTone } from './lineTvTones';

/** Output, efficiency and lost time of every line of the floor. */
export const ProductionPage: React.FC<{ data: BoardData }> = ({ data }) => {
  const { kpis, hours, lines, entered, onOpenLine } = data;
  const f = floorFigures(data);
  const { today, made, due, plan } = f;
  const news = useMemo(() => floorNews(data, f, 'Line'), [data]);
  const gap = made === null || due === 0 ? null : made - due;
  const effOf = (l: BoardData['lines'][number]) => effToneFor(l.smv || null, l.targetEfficiencyPct)(l.efficiencyPct);
  const ranked = f.reported.filter(l => l.efficiencyPct !== null).sort((a, b) => a.efficiencyPct! - b.efficiencyPct!);
  const effItem = (l: BoardData['lines'][number]) => ({ id: l.lineId, name: l.lineId, what: l.styleNumber || `Target ${pc(0)(l.targetEfficiencyPct)}`, value: pc1(l.efficiencyPct), tone: effOf(l), onOpen: () => onOpenLine(l) });
  return (
    <Board data={data} word={f.word} entered={enteredInSewing(data).slice(0, 1)} news={news}>
      {at => (<>
        <Row size={1.05} columns={at.tiles(8)} className="ltv-narrow">
          <Tile icon="output" label="Total output" value={made} tone={made === null ? '' : outputTone(made, due)} bar={plan > 0 && made !== null ? share(made, plan) : null} note={made === null ? 'No entry yet' : `Target so far ${num(due)}`} />
          <Tile icon="target" label={today ? 'Day target' : 'Target'} value={plan > 0 ? plan : null} note={plan > 0 ? `${f.planned.length} lines` : 'Not set yet'} />
          <Tile icon="trend" label={gap === null ? 'Against target' : gap >= 0 ? 'Ahead of target' : 'Behind target'} value={gap === null ? null : Math.abs(gap)} tone={made === null ? '' : outputTone(made, due)} note={gap === null ? 'No entry yet' : 'Up to last entry'} />
          {today
            ? <Tile icon="trend" label="Expected today" value={f.expected} tone={f.expected !== null && plan > 0 ? outputTone(f.expected, plan) : ''} note="At today's pace" />
            : <Tile icon="trend" label="Month efficiency" value={kpis.monthlyEfficiencyPct} format={pc1} tone={f.effTone(kpis.monthlyEfficiencyPct)} note={kpis.monthlyEfficiencyPct === null ? 'No month entry' : 'Typed for the month'} />}
          {today
            ? <Tile icon="trend" label="Needed per hour" value={f.needed} tone={neededTone(f.needed, f.neededNormal)} note={f.needed === null ? 'No hours left' : `Normal ${num(f.neededNormal)}`} />
            : <Tile icon="machine" label="Average SMV" value={f.smv} format={v => (v === null ? '—' : v.toFixed(1))} note="By pieces made" />}
          <Tile icon="machine" label="Lines with output" value={f.working} text={`${f.working}/${Math.max(f.planned.length, f.reported.length) || lines.length}`} note={f.silent.length > 0 ? `${f.silent.length} not entered yet` : f.behind.length > 0 ? `${f.behind.length} behind target` : undefined} />
          <Tile icon="people" label="Manpower" value={kpis.operatorsCount + kpis.helpersCount || null} note={`${num(kpis.operatorsCount)} + ${num(kpis.helpersCount)} helper`} />
          <NptTile data={data} f={f} />
        </Row>

        <Row size={2.3} columns={at.columns('minmax(0, 1.1fr) minmax(0, 1.1fr) minmax(0, 2.8fr)')}>
          <PerformanceGauge title={`Performance ${f.word.toLowerCase()}`} value={f.performance} />
          <EfficiencyGauge data={data} f={f} />
          <OutputByHour title="Output by hour against target" hours={hours} oneDay={f.oneDay} />
        </Row>

        <LineBars size={3} title="Output of every line against its target so far" empty="No target or output entered yet."
          rows={f.oneDay ? ['Of target', 'Efficiency', 'Up to hour'] : ['Of target', 'Efficiency']}
          bars={(f.running.length > 0 ? f.running : lines).map(l => {
            const bar = outputBar(l, onOpenLine);
            return { ...bar, figures: [...bar.figures, { text: pc(0)(l.efficiencyPct), tone: effOf(l) }, ...(f.oneDay ? [{ text: hourWord(entered.get(l.lineId)?.output), tone: '' as const }] : [])] };
          })} />

        <Row size={1.9} columns={at.columns('minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr)')}>
          <FocusList title="Lowest efficiency" empty="No efficiency yet." items={ranked.slice(0, 5).map(effItem)} />
          <FocusList title="Highest efficiency" empty="No efficiency yet." items={[...ranked].reverse().slice(0, 5).map(effItem)} />
          <NptPanel f={f} />
        </Row>
      </>)}
    </Board>
  );
};

/** DHU from the hourly checks, OQL from the audits, and where the defects come from. */
export const QualityPage: React.FC<{ data: BoardData; /** Pieces of the main defect, line by line */ mainDefect: Array<{ line: string; count: number }>; brand: string }> = ({ data, mainDefect, brand }) => {
  const { kpis: k, hours, lines, audits, topDefects, weekly, onOpenLine } = data;
  const f = floorFigures(data);
  const news = useMemo(() => floorNews(data, f, 'Line'), [data]);
  const lastWeek = weekly?.[weekly.length - 1];
  const checkedLines = f.running.filter(l => l.checkedGarments > 0 || l.auditChecked > 0);
  const open = (lineId: string) => () => { const l = lines.find(x => x.lineId === lineId); if (l) onOpenLine(l); };
  const failed = lines.filter(l => (l.auditFailCount || 0) > 0).sort((a, b) => b.auditFailCount! - a.auditFailCount! || (b.todayOqlPct ?? 0) - (a.todayOqlPct ?? 0));
  return (
    <Board data={data} word={f.word} entered={enteredInSewing(data).slice(1)} news={news}>
      {at => (<>
        <Row size={2.3} columns={at.columns('repeat(3, minmax(0, 1fr)) repeat(2, minmax(0, 1.35fr))')} className="ltv-dials">
          <DhuGauge data={data} f={f} />
          <OqlGauge data={data} f={f} />
          <QcRing title="QC pass" checked={k.checkedGarments} passed={Math.max(0, k.checkedGarments - k.defectiveGarments)} />
          <HourChart title="DHU by hour" lineLabel="Limit" mark={DHU_LIMIT} format={v => (v === null ? '—' : v.toFixed(1))} rows={hours.map((h, i) => ({ no: i + 1, value: h.dhuPct, tone: dhuTone(h.dhuPct) }))} />
          <HourChart title="OQL by hour" lineLabel="Limit" mark={OQL_LIMIT} format={v => (v === null ? '—' : v.toFixed(1))} rows={hours.map((h, i) => ({ no: i + 1, value: h.oqlPct, tone: oqlTone(h.oqlPct) }))} />
        </Row>

        <Row size={1.05} columns={at.tiles(8)} className="ltv-narrow">
          <Tile icon="output" label="Pieces checked" value={k.checkedGarments || null} note={`${checkedLines.length} lines`} />
          <Tile icon="cross" label="Defects found" value={k.checkedGarments > 0 ? k.totalDefects : null} note={`${num(k.defectiveGarments)} defective pieces`} />
          <Tile icon="check" label="Audits passed" value={audits.done > 0 ? audits.passed : null} tone={audits.done === 0 ? '' : audits.passed > 0 ? 'good' : 'bad'} note={audits.done > 0 ? `${pc(0)(share(audits.passed, audits.done))} of ${audits.done}` : 'No audit yet'} />
          <Tile icon="cross" label="Audits failed" value={audits.done > 0 ? audits.failed : null} tone={auditsTone(audits.passed, audits.failed)} note={audits.done > 0 ? `of ${audits.done}, by AQL 1.5` : 'No audit yet'} />
          <Tile icon="repair" label="Sewing repair" value={k.sewSent > 0 ? k.sewPending : null} tone={k.sewSent > 0 ? balanceTone(k.sewPending, k.sewSent) : ''} note={k.sewSent > 0 ? `waiting of ${num(k.sewSent)} sent` : 'No entry yet'} />
          <Tile icon="spot" label="Spot repair" value={k.spotSent > 0 ? k.spotPending : null} tone={k.spotSent > 0 ? balanceTone(k.spotPending, k.spotSent) : ''} note={k.spotSent > 0 ? `waiting of ${num(k.spotSent)} sent` : 'No entry yet'} />
          <Tile icon="layers" label="BS QA OQL" value={k.bsQaOqlPct} format={pc2} tone={oqlTone(k.bsQaOqlPct)} note={k.bsQaOqlPct === null ? 'No month entry' : 'Month'} />
          {lastWeek
            ? <Tile icon="layers" label={`${brand} AQC`} value={lastWeek.nflAqcPct} format={pc2} tone={oqlTone(lastWeek.nflAqcPct)} note={`Week ${lastWeek.weekKey.replace(/^\d{4}-W/, '')}`} />
            : <Tile icon="cross" label="Lines over limit" value={checkedLines.filter(l => (l.dhu ?? 0) > DHU_LIMIT).length} tone={checkedLines.some(l => (l.dhu ?? 0) > DHU_LIMIT) ? 'bad' : ''} note={`DHU over ${DHU_LIMIT}%`} />}
        </Row>

        <LineBars size={2.9} title="DHU of every line, with its OQL and audits" mark={DHU_LIMIT} markLabel={`DHU limit ${DHU_LIMIT}%`} empty="No quality entry yet." rows={['DHU', 'OQL', 'Audits passed']}
          bars={checkedLines.map(l => {
            const [pass, fail] = [l.auditPassCount || 0, l.auditFailCount || 0];
            return {
              id: l.lineId, name: l.lineId, value: l.dhu, tone: dhuTone(l.dhu),
              figures: [
                { text: pc1(l.dhu), tone: dhuTone(l.dhu) },
                { text: pc1(l.todayOqlPct), tone: oqlTone(l.todayOqlPct) },
                { text: pass + fail > 0 ? `${pass}/${pass + fail}` : '—', tone: auditsTone(pass, fail) }
              ],
              title: `${l.lineId}: DHU ${pc2(l.dhu)}, OQL ${pc2(l.todayOqlPct)}, ${pass} of ${pass + fail} audits passed`,
              onOpen: () => onOpenLine(l)
            };
          })} />

        <Row size={2.1} columns={at.columns(`repeat(3, minmax(0, 1fr))${weekly ? ' minmax(0, 1fr)' : ''}`)}>
          <DefectList defects={topDefects} />
          <FocusList title={topDefects[0] ? `Lines with most ${topDefects[0].defect}` : 'Lines with the top defect'} empty="No defects entered yet."
            items={mainDefect.map(d => ({ id: d.line, name: lineDisplayName(d.line), what: `${pc(0)(share(d.count, topDefects[0]?.count ?? 0))} of all found`, value: num(d.count), tone: 'warn' as const, onOpen: open(d.line) }))} />
          <FocusList title="Lines with failed audits" empty={audits.done > 0 ? 'Every audit passed.' : 'No audit yet.'}
            items={failed.map(l => ({ id: l.lineId, name: l.lineId, what: `${l.auditFailCount} of ${l.auditFailCount! + (l.auditPassCount || 0)} failed`, value: `OQL ${pc1(l.todayOqlPct)}`, tone: 'bad' as const, onOpen: () => onOpenLine(l) }))} />
          {weekly && <WeeklyPanel weekly={weekly} />}
        </Row>
      </>)}
    </Board>
  );
};

/** The same hour of several floors added together */
const sumHours = (lists: HourlyWallboardBucket[][]): HourlyWallboardBucket[] =>
  Array.from({ length: Math.max(0, ...lists.map(l => l.length)) }, (_, i) => {
    const parts = lists.map(l => l[i]).filter(Boolean);
    return { ...parts[0], target: add(parts, p => p.target), output: add(parts, p => p.output), checked: add(parts, p => p.checked), defective: add(parts, p => p.defective) };
  });

/** Iron, packing and the QC of what comes from sewing. */
export const FinishingPage: React.FC<{ data: BoardData }> = ({ data }) => {
  const { finishing, entered, lines } = data;
  const f = floorFigures(data);
  const news = useMemo(() => floorNews(data, f, 'Line'), [data]);
  const hoursOf = (pick: (x: BoardData['finishing'][number]) => HourlyWallboardBucket[]) => sumHours(finishing.map(pick));
  const iron = hoursOf(x => x.iron.buckets), packing = hoursOf(x => x.packing.buckets), qc = hoursOf(x => x.quality.buckets);
  const checked = add(finishing, x => x.quality.checked), passed = add(finishing, x => x.quality.passed);
  const unit = (kind: 'IRON' | 'PACK') => finishing.map(x => `${kind}-${x.floor.replace(/\D/g, '')}`);
  const pace = (hours: HourlyWallboardBucket[]) => { const worked = hours.filter(h => h.output > 0); return worked.length > 0 ? add(worked, h => h.output) / worked.length : null; };
  const waiting = (from: number, to: number) => ({ value: Math.abs(from - to), late: from > to });
  const forIron = waiting(f.made || 0, f.iron.output), forPacking = waiting(f.iron.output, f.packing.output);
  const hourTiles = (name: string, hours: HourlyWallboardBucket[], target: number) => {
    const v = pace(hours);
    return <Tile icon="machine" label={`${name} per hour`} value={v} tone={f.oneDay && v !== null ? outputTone(v, target) : ''} note={target > 0 ? `Target ${num(target)}` : 'No target set'} />;
  };
  return (
    <Board data={data} word={f.word} news={news} entered={[
      { label: 'Iron', hour: enteredUpTo(entered, unit('IRON'), 'output') },
      { label: 'Packing', hour: enteredUpTo(entered, unit('PACK'), 'output') },
      { label: 'QC', hour: enteredUpTo(entered, lines.map(l => l.lineId), 'check') }
    ]}>
      {at => (<>
        <Row size={finishing.length > 1 ? 1.9 : 2.3} columns={at.columns('minmax(0, 3.2fr) minmax(0, 1fr)')} className="fov-lead">
          <Flow title="From sewing to the carton" steps={[{ name: 'Sewing', output: f.made || 0, target: f.due }, { name: 'Iron', ...f.iron }, { name: 'Packing', ...f.packing }]} />
          <QcRing title="QC pass" checked={checked} passed={passed} />
        </Row>
        <Row size={2.2} columns={at.columns('minmax(0, 1.1fr) minmax(0, 2fr) minmax(0, 1.1fr)')}>
          <PerformanceGauge title="Iron against target" value={f.iron.output > 0 ? share(f.iron.output, f.iron.target) : null} />
          <div className="ltv-six">
            {hourTiles('Iron', iron, add(finishing, x => x.iron.hourlyTarget))}
            <Tile icon="balance" label={forIron.late ? 'Waiting for iron' : 'More than sewing'} value={f.iron.output > 0 ? forIron.value : null} tone={f.iron.output > 0 && forIron.late ? balanceTone(forIron.value, f.made) : ''} note={forIron.late ? 'Sewn, not ironed' : 'Ironed above sewn'} />
            <Tile icon="check" label="QC pass" value={share(passed, checked)} format={pc1} tone={passTone(share(passed, checked))} note={checked > 0 ? `${num(checked - passed)} defective` : 'No entry yet'} />
            {hourTiles('Packing', packing, add(finishing, x => x.packing.hourlyTarget))}
            <Tile icon="balance" label={forPacking.late ? 'Waiting for packing' : 'More than iron'} value={f.packing.output > 0 ? forPacking.value : null} tone={f.packing.output > 0 && forPacking.late ? balanceTone(forPacking.value, f.iron.output) : ''} note={forPacking.late ? 'Ironed, not packed' : 'Packed above ironed'} />
            <Tile icon="output" label="Pieces checked" value={checked || null} note="End line QC" />
          </div>
          <PerformanceGauge title="Packing against target" value={f.packing.output > 0 ? share(f.packing.output, f.packing.target) : null} />
        </Row>
        <Row size={2.2} columns={at.columns('repeat(3, minmax(0, 1fr))')}>
          <OutputByHour title="Iron by hour against target" hours={iron} oneDay={f.oneDay} />
          <OutputByHour title="Packing by hour against target" hours={packing} oneDay={f.oneDay} />
          <PassByHour hours={qc} />
        </Row>
        {finishing.length > 1 && (
          <Row size={1.7} columns={at.columns(`repeat(${finishing.length}, minmax(0, 1fr))`)} className="fov-floors">
            {finishing.map(x => {
              const sewn = lines.filter(l => l.floor === x.floor && l.output !== null);
              return <Flow key={x.floor} title={x.floor} steps={[{ name: 'Sewing', output: add(sewn, l => l.output || 0), target: add(sewn, l => l.target) }, { name: 'Iron', ...x.iron }, { name: 'Packing', ...x.packing }]} />;
            })}
          </Row>
        )}
      </>)}
    </Board>
  );
};

/** Cutting, print and embroidery: tables or machines instead of lines, and QC where the department enters it. */
export const DepartmentPage: React.FC<{ data: BoardData; /** Table or Machine */ unit: string; hasQc: boolean; stoppages: IncidentRecord[]; onOpenStoppages: () => void }> = ({ data, unit, hasQc, stoppages, onOpenStoppages }) => {
  const { kpis: k, hours, lines, topDefects, weekly, place, entered, onOpenLine } = data;
  const f = floorFigures(data);
  const { made, due, plan } = f;
  const gap = made === null || due === 0 ? null : made - due;
  const best = f.reported.filter(l => l.achievementPct !== null).sort((a, b) => b.achievementPct! - a.achievementPct!)[0];
  // Without any target or entry the names still stand there, so everyone sees what is missing.
  const shown = f.running.length > 0 ? f.running : lines;
  const units = `${unit.toLowerCase()}s`;
  const name = (id: string) => unitName(id, place);
  const news = useMemo(() => floorNews(data, f, unit), [data]);
  const passed = Math.max(0, k.checkedGarments - k.defectiveGarments);
  const pass = share(passed, k.checkedGarments);
  const ids = f.running.map(l => l.lineId);
  const now = <FocusList title="Stopped now" empty="Nothing is stopped." items={stoppages.map(i => ({ id: i.id, name: name(i.lineId), what: nptName(i.category), value: `${num(minutesOf(i))} min`, tone: 'bad' as const, onOpen: onOpenStoppages }))} />;
  return (
    <Board data={data} word={f.word} news={news} rows={f.running.length === 0 ? 57 : 53.5} entered={[
      { label: 'Output', hour: enteredUpTo(entered, ids, 'output') },
      ...(hasQc ? [{ label: 'QC', hour: enteredUpTo(entered, ids, 'check') }] : [])
    ]}>
      {at => (<>
        {f.running.length === 0 && <div className="ltv-note">No {unit.toLowerCase()} target is set for {place} in this period. Set it in Target Setting, {place}.</div>}
        <Row size={1.05} columns={at.tiles(8)} className="ltv-narrow">
          <Tile icon="output" label="Total output" value={made} tone={made === null ? '' : outputTone(made, due)} bar={plan > 0 && made !== null ? share(made, plan) : null} note={made === null ? 'No entry yet' : `Target so far ${num(due)}`} />
          <Tile icon="target" label={f.today ? 'Day target' : 'Target'} value={plan > 0 ? plan : null} note={plan > 0 ? `${f.planned.length} ${units}` : 'Not set yet'} />
          <Tile icon="trend" label={gap === null ? 'Against target' : gap >= 0 ? 'Ahead of target' : 'Behind target'} value={gap === null ? null : Math.abs(gap)} tone={made === null ? '' : outputTone(made, due)} note={gap === null ? 'No entry yet' : 'Up to last entry'} />
          {f.today ? (<>
            <Tile icon="trend" label="Expected today" value={f.expected} tone={f.expected !== null && plan > 0 ? outputTone(f.expected, plan) : ''} note={f.expected === null ? 'No entry yet' : "At today's pace"} />
            <Tile icon="trend" label="Needed per hour" value={f.needed} tone={neededTone(f.needed, f.neededNormal)} note={plan === 0 ? 'No target set' : f.needed === null ? 'No hours left' : `Normal ${num(f.neededNormal)}`} />
          </>) : (<>
            <Tile icon="trend" label={`Best ${unit.toLowerCase()}`} value={best ? best.achievementPct : null} format={pc(0)} tone={best ? perfTone(best.achievementPct) : ''} note={best ? name(best.lineId) : 'No entry yet'} />
            <Tile icon="machine" label={`Average ${unit.toLowerCase()}`} value={made !== null && f.working > 0 ? made / f.working : null} note="Pieces made" />
          </>)}
          <Tile icon="machine" label={`${unit}s working`} value={f.working} text={`${f.working}/${Math.max(f.planned.length, f.reported.length) || lines.length}`} note={f.silent.length > 0 ? `${f.silent.length} not entered yet` : f.working === 0 ? 'No entry yet' : 'With output'} />
          {hasQc
            ? <Tile icon="check" label="QC pass" value={pass} format={pc1} tone={passTone(pass)} note={k.checkedGarments > 0 ? `${num(passed)} of ${num(k.checkedGarments)}` : 'No entry yet'} />
            : <Tile icon="people" label="Manpower" value={k.operatorsCount + k.helpersCount || null} note={`${num(k.operatorsCount)} + ${num(k.helpersCount)} helper`} />}
          <NptTile data={data} f={f} />
        </Row>

        <Row size={2.3} columns={at.columns(hasQc ? 'minmax(0, 1.1fr) minmax(0, 2.2fr) minmax(0, .9fr) minmax(0, 1.8fr)' : 'minmax(0, 1.1fr) minmax(0, 3.9fr)')}>
          <PerformanceGauge title={`Performance ${f.word.toLowerCase()}`} value={f.performance} />
          <OutputByHour title="Output by hour against target" hours={hours} oneDay={f.oneDay} />
          {hasQc && <QcRing title="QC pass" checked={k.checkedGarments} passed={passed} />}
          {hasQc && <PassByHour hours={hours} />}
        </Row>

        <LineBars size={2.6} title={`Output of every ${unit.toLowerCase()} against its target so far`} hint={`Choose a ${unit.toLowerCase()} to see its hours`} empty="No target or output entered yet."
          rows={['Of target', ...(hasQc ? ['QC pass'] : []), ...(f.oneDay ? ['Up to hour'] : [])]}
          bars={shown.map(l => {
            const bar = outputBar(l, onOpenLine, name(l.lineId));
            const good = share(l.checkedGarments - l.defectiveGarments, l.checkedGarments);
            return { ...bar, figures: [...bar.figures, ...(hasQc ? [{ text: pc1(good), tone: passTone(good) }] : []), ...(f.oneDay ? [{ text: hourWord(entered.get(l.lineId)?.output), tone: '' as const }] : [])] };
          })} />

        <Row size={2} columns={at.columns(`minmax(0, 1.1fr) minmax(0, 1.1fr)${hasQc ? ' minmax(0, 1.25fr)' : ''}${weekly ? ' minmax(0, 1.15fr)' : ''}`)}>
          {now}
          <NptPanel f={f} />
          {hasQc && <DefectList defects={topDefects} />}
          {weekly && <WeeklyPanel weekly={weekly} />}
        </Row>
      </>)}
    </Board>
  );
};
