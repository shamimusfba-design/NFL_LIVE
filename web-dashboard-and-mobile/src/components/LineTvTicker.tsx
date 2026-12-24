import React, { useMemo } from 'react';
import { LineStation, LineTvStats } from '../services/lineTvStats';
import { nptName } from '../data/masterData';
import { DHU_LIMIT, TONE_KEY, Tone, auditTone, auditsTone, balanceTone, dhuTone, effToneFor, neededTone, nptItemTone, num, oqlTone, outputTone, pc, pc1, pc2, perfTone } from './lineTvTones';

export interface News { text: string; tone: Tone }

const POINTS: Array<{ id: LineStation; label: string }> = [
  { id: 'INLINE', label: 'In line' },
  { id: 'END', label: 'End line' },
  { id: 'AUDIT', label: 'Audit' }
];

/** The line's news of the day, most urgent first. Only things that have a number today are told. */
export function lineNews(s: LineTvStats): News[] {
  const news: News[] = [];
  const add = (text: string, tone: Tone = '') => news.push({ text, tone });

  s.openStoppages.forEach(o => add(`Line stopped for ${num(o.minutes)} min${o.description ? `: ${o.description}` : ''}`, 'bad'));
  const failed = s.hours.filter(h => h.audit?.result === 'FAIL').map(h => h.label);
  if (failed.length > 0) add(`Audit failed in ${failed.join(', ')}`, auditTone('FAIL'));

  if (s.todayOutput !== null && s.todayTargetDue) {
    const gap = s.todayOutput - s.todayTargetDue;
    add(`Output ${num(s.todayOutput)} of ${num(s.todayTargetDue)}, ${gap < 0 ? `${num(-gap)} behind target` : gap > 0 ? `${num(gap)} ahead of target` : 'on target'}`, outputTone(s.todayOutput, s.todayTargetDue));
  }
  if (s.neededPerHour) add(`${num(s.neededPerHour)} pieces needed every hour to reach ${num(s.dayTarget)} today`, neededTone(s.neededPerHour, s.dayTarget !== null ? s.dayTarget / s.plannedHours : null));
  const next = s.jobs[s.jobs.findIndex(j => j.running) + 1];
  if (s.jobs.length > 1 && next) add(`Next job ${[next.jobNo, next.styleNo].filter(Boolean).join(', ')}: ${num(next.target)} pieces in ${next.hours} hours`);
  else if (s.nextJob) add(`Next job ${[s.nextJob.jobNo, s.nextJob.styleNo, s.nextJob.item].filter(Boolean).join(', ')}${s.nextJob.orderQty ? `: order ${num(s.nextJob.orderQty)} pieces` : ''}`);
  const worked = s.hours.filter(h => h.output !== null).sort((a, b) => b.output! - a.output!);
  if (worked.length > 1) {
    const best = worked[0];
    const lowest = worked[worked.length - 1];
    add(`Best hour: ${best.label}, ${num(best.output)} pieces`, perfTone(best.performancePct));
    if (lowest.output !== best.output) add(`Lowest hour: ${lowest.label}, ${num(lowest.output)} pieces`, perfTone(lowest.performancePct));
  }
  if (s.todayEfficiencyPct !== null) add(`Efficiency ${pc1(s.todayEfficiencyPct)}, target ${pc(0)(s.targetEfficiencyPct)}`, effToneFor(s.smv, s.targetEfficiencyPct)(s.todayEfficiencyPct));

  s.topNpt.slice(0, 3).forEach(n => add(`NPT ${nptName(n.category)}: ${num(n.minutes)} min, ${pc(0)(n.sharePct)} of lost time`, nptItemTone(n.ofWorkPct) || 'warn'));

  if (s.auditPass + s.auditFail > 0) add(`Audits today: ${s.auditPass} passed, ${s.auditFail} failed`, auditsTone(s.auditPass, s.auditFail));
  POINTS.forEach(p => {
    const st = s.stations[p.id];
    if (p.id !== 'AUDIT' && st.todayDhuPct !== null) add(`${p.label} DHU ${pc2(st.todayDhuPct)}, limit ${DHU_LIMIT}%`, dhuTone(st.todayDhuPct));
    if (st.topDefects[0]) add(`${p.label} top defect: ${st.topDefects[0].name}, ${num(st.topDefects[0].count)}`);
  });
  if (s.todayOqlPct !== null) add(`OQL ${pc2(s.todayOqlPct)}`, oqlTone(s.todayOqlPct));
  if (s.defectBalance > 0) add(`Defect pieces still in repair: ${num(s.defectBalance)}`, balanceTone(s.defectBalance, s.defectSent));
  if (s.spotBalance > 0) add(`Spot pieces still in repair: ${num(s.spotBalance)}`, balanceTone(s.spotBalance, s.spotSent));
  return news;
}

/** Speed in screen hundredths per second: slow enough to read across a floor. */
const SPEED = 6;
/** Rough width of a letter at the ticker's text size */
const LETTER = 0.95;

/** News that moves from the left edge to the right. It stays through slide changes, so every item gets its turn. */
export const LineTvTicker: React.FC<{ stats: LineTvStats }> = ({ stats }) => <NewsTicker news={useMemo(() => lineNews(stats), [stats])} />;

export const NewsTicker: React.FC<{ news: News[] }> = ({ news }) => {
  if (news.length === 0) return null;
  const width = news.reduce((a, n) => a + n.text.length * LETTER + 5, 0);
  // Two equal halves make the loop seamless, so one half must be wider than the screen.
  const copies = Math.max(1, Math.ceil(110 / width));
  // The right end leads, so the list is turned round to bring the most urgent item in first.
  const half = Array.from({ length: copies }, () => [...news].reverse()).flat();
  // Rounded, so a changed digit does not make the text jump.
  const seconds = Math.round((width * copies) / SPEED / 10) * 10 || 10;
  return (
    <div className="ltv-ticker">
      <div className="ltv-key">{TONE_KEY.map(k => <span key={k.tone}><i className={`ltv-${k.tone}`} />{k.label}</span>)}</div>
      <div className="ltv-news">
        <div className="ltv-track" style={{ animationDuration: `${seconds}s` }}>
          {[0, 1].map(k => (
            <div key={k} aria-hidden={k === 1 || undefined}>
              {half.map((n, i) => <span key={i}><i className={`ltv-${n.tone || 'slate'}`} />{n.text}</span>)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
