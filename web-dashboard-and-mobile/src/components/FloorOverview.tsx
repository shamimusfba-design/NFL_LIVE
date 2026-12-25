import React, { useMemo } from 'react';
import type { LinePerformanceSummary } from '../types';
import { nptName } from '../data/masterData';
import { BoardData, floorFigures, floorNews, minutesOf, share } from '../services/floorFigures';
import { Board, DefectList, EfficiencyGauge, Flow, FocusList, LineBars, NptPanel, NptTile, OutputByHour, WeeklyPanel, enteredInSewing, outputBar } from './FloorBoard';
import { Row, Tile } from './LineTv';
import { DHU_LIMIT, Tone, auditsTone, balanceTone, dhuTone, num, oqlTone, outputTone, pc, pc1, pc2, perfTone } from './lineTvTones';

/** The whole floor on one screen: production, quality, finishing and what is waiting between the steps. */
export const FloorOverview: React.FC<{ data: BoardData }> = ({ data }) => {
  const { kpis, hours, topDefects, audits, weekly, onOpenLine } = data;
  const f = floorFigures(data);
  const { today, word, running, reported, planned, made, due, plan, performance, expected, working, behind, stopped, dhu } = f;
  const news = useMemo(() => floorNews(data, f, 'Line'), [data]);
  const repairSent = kpis.sewSent + kpis.spotSent;

  // ---------- what to look at first ----------
  const focus = (() => {
    const list: Array<{ line: LinePerformanceSummary; what: string; value: string; tone: Tone; weight: number }> = [];
    running.forEach(line => {
      const stop = stopped.find(i => i.lineId === line.lineId);
      const failed = line.auditFailCount || 0;
      if (stop) list.push({ line, what: `Stopped: ${nptName(stop.category)}`, value: `${num(minutesOf(stop))} min`, tone: 'bad', weight: 1e6 + minutesOf(stop) });
      else if (line.output !== null && line.achievementPct !== null && line.achievementPct < 80) list.push({ line, what: `Output at ${pc(0)(line.achievementPct)} of target`, value: `${num(line.gap)} pcs`, tone: perfTone(line.achievementPct), weight: 1e4 - line.gap });
      else if (failed > 0) list.push({ line, what: `OQL audit failed ${failed} of ${failed + (line.auditPassCount || 0)}`, value: `OQL ${pc1(line.todayOqlPct)}`, tone: 'bad', weight: 5e3 + failed });
      else if (line.dhu !== null && line.dhu > DHU_LIMIT) list.push({ line, what: `DHU over ${DHU_LIMIT}%`, value: pc1(line.dhu), tone: dhuTone(line.dhu), weight: 1e3 + line.dhu });
    });
    return list.sort((a, b) => b.weight - a.weight).slice(0, 5);
  })();

  return (
    <Board data={data} word={word} entered={enteredInSewing(data)} news={news}>
      {at => (<>
      <Row size={1.05} columns={at.tiles(8)} className="ltv-narrow">
        <Tile icon="output" label="Sewing output" value={made} tone={made === null ? '' : outputTone(made, due)} bar={plan > 0 && made !== null ? share(made, plan) : null} note={made === null ? 'No entry yet' : `Target so far ${num(due)}`} />
        <Tile icon="target" label={today ? 'Day target' : 'Target'} value={plan > 0 ? plan : null} note={plan > 0 ? `${planned.length} lines` : 'Not set yet'} />
        <Tile icon="trend" label="Performance" value={performance} format={pc1} tone={perfTone(performance)} note={made !== null && due > 0 ? `${made < due ? num(due - made) + ' behind' : num(made - due) + ' ahead'}` : 'Output against target'} />
        {today
          ? <Tile icon="trend" label="Expected today" value={expected} tone={expected !== null && plan > 0 ? outputTone(expected, plan) : ''} note="At today's pace" />
          : <Tile icon="output" label="Pieces checked" value={kpis.checkedGarments || null} note="By quality" />}
        <Tile icon="machine" label="Lines with output" value={working} text={`${working}/${Math.max(planned.length, reported.length) || data.lines.length}`} note={behind.length > 0 ? `${behind.length} behind target` : reported.length > 0 ? 'All on target' : undefined} />
        <Tile icon="people" label="Manpower" value={kpis.operatorsCount + kpis.helpersCount || null} note={`${num(kpis.operatorsCount)} + ${num(kpis.helpersCount)} helper`} />
        <NptTile data={data} f={f} />
        <Tile icon="repair" label="Waiting for repair" value={repairSent > 0 ? kpis.defectsPending : null} tone={repairSent > 0 ? balanceTone(kpis.defectsPending, repairSent) : ''} note={repairSent > 0 ? `of ${num(repairSent)} sent` : 'No entry yet'} />
      </Row>

      <Row size={2.35} columns={at.columns('minmax(0, 1.15fr) minmax(0, 1.75fr) minmax(0, 1.55fr) minmax(0, 1.75fr)')} className="ltv-tight">
        <EfficiencyGauge data={data} f={f} />
        <div className="ltv-six">
          <Tile label="DHU" note={word} value={dhu} format={pc2} tone={dhuTone(dhu)} />
          <Tile label="OQL" note={kpis.todayOqlPct === null ? 'No audit yet' : word} value={kpis.todayOqlPct} format={pc2} tone={oqlTone(kpis.todayOqlPct)} />
          <Tile icon="check" label="OQL audit pass" note={audits.done > 0 ? `of ${audits.done}` : 'No audit yet'} value={audits.done > 0 ? audits.passed : null} tone={audits.done === 0 ? '' : audits.passed > 0 ? 'good' : 'bad'} />
          <Tile label="DHU" note={kpis.monthlyDhuPct === null ? 'This month' : 'Month'} value={kpis.monthlyDhuPct} format={pc2} tone={dhuTone(kpis.monthlyDhuPct)} />
          <Tile label="OQL" note={kpis.monthlyOqlPct === null ? 'This month' : 'Month'} value={kpis.monthlyOqlPct} format={pc2} tone={oqlTone(kpis.monthlyOqlPct)} />
          <Tile icon="cross" label="OQL audit fail" note={audits.done > 0 ? `of ${audits.done}` : 'No audit yet'} value={audits.done > 0 ? audits.failed : null} tone={auditsTone(audits.passed, audits.failed)} />
        </div>
        <DefectList defects={topDefects} />
        <FocusList title="Look here first" empty={reported.length === 0 ? 'Nothing entered yet.' : 'No line is far behind, stopped or over a quality limit.'}
          items={focus.map(x => ({ id: x.line.lineId, name: x.line.lineId, what: x.what, value: x.value, tone: x.tone, onOpen: () => onOpenLine(x.line) }))} />
      </Row>

      <LineBars size={2.5} title="Output of every line against its target so far" empty="No target or output entered yet." bars={(running.length > 0 ? running : data.lines).map(l => outputBar(l, onOpenLine))} />

      <Row size={2.15} columns={at.columns(`minmax(0, 2.1fr) minmax(0, 1.45fr) minmax(0, 1.4fr)${weekly ? ' minmax(0, 1.4fr)' : ''}`)}>
        <Flow title="Finishing balance" steps={[{ name: 'Sewing', output: made || 0, target: due }, { name: 'Iron', ...f.iron }, { name: 'Packing', ...f.packing }]} />
        <OutputByHour title="Sewing output by hour" hours={hours} oneDay={f.oneDay} />
        <NptPanel f={f} />
        {weekly && <WeeklyPanel weekly={weekly} />}
      </Row>
      </>)}
    </Board>
  );
};
