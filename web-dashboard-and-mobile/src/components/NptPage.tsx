import React, { useEffect, useMemo, useState } from 'react';
import type { IncidentRecord, LineMasterItem, LineTargetConfig, PhysicalFloor } from '../types';
import { DEPARTMENT_FLOORS, SEWING_FLOORS, isFinishingUnit, lineDisplayName, nptName, unitWord } from '../data/masterData';
import { NptDraft, isRepair, machineOf, machineText, reasonOf, responsibleOf } from '../data/nptData';
import { isLimitError, limitResetText } from '../services/cloudWatch';
import { dhakaDate } from '../services/calculationEngine';
import { downloadFile, EXCEL_TYPE, excelFile } from '../services/excelFile';
import { fetchIncidentsBetween } from '../services/firebaseLiveSync';
import { ENOUGH_REPAIRS, NptGroup, NptReport, most, nptReport, nptReportSheets, repairMin, stoppedMin, waitingMin } from '../services/nptReport';
import type { OperatorList } from '../services/operatorList';
import { Mechanic, NptForm } from './NptForm';

export type NptTab = 'running' | 'entry' | 'report';

interface NptPageProps {
  tab: NptTab;
  onTab: (tab: NptTab) => void;
  /** Lines and stoppages this person may see */
  lines: LineMasterItem[];
  incidents: IncidentRecord[];
  setups: LineTargetConfig[];
  lockedFloor: PhysicalFloor | null;
  startFloor?: string;
  today: string;
  /** May this person enter and correct an NPT? */
  canEnter: boolean;
  /** This person repairs machines, so the arrival is theirs to tell */
  isMechanic: boolean;
  mechanics: Mechanic[];
  staff: OperatorList;
  /** Everything is on the device already: the demo */
  local: boolean;
  trouble: string | null;
  onSave: (floor: string, lineId: string, draft: NptDraft) => void;
  onCorrect: (id: string, before: NptDraft, draft: NptDraft) => void;
  onTake: (id: string) => void;
  onArrived: (id: string) => void;
  onEnd: (id: string) => void;
}

const FLOORS: string[] = [...SEWING_FLOORS, ...DEPARTMENT_FLOORS];
const panel = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4';
const chip = (on: boolean) => `min-h-[44px] rounded-xl border-2 px-3 text-sm font-black ${on ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:border-blue-500'}`;
const field = 'h-12 w-full min-w-0 rounded-xl border-2 border-slate-300 bg-white px-3 text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none';
const num = (n: number) => Math.round(n).toLocaleString('en-US');
const mins = (n: number | null) => (n === null ? '—' : `${n < 10 ? Number(n.toFixed(1)) : Math.round(n)} min`);
const lineName = (i: { floor: string; lineId: string }) => `${unitWord(i.floor)} ${lineDisplayName(i.lineId).replace(/^(Table|Machine) /, '')}`;

function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
}

function useClock(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}

const Figure: React.FC<{ title: string; value: string; note?: string; bad?: boolean }> = ({ title, value, note, bad }) => (
  <div className={`${panel} ${bad ? 'border-l-8 border-l-red-600' : ''}`}>
    <p className="text-sm font-bold text-slate-700">{title}</p>
    <p className="text-2xl font-black leading-tight text-slate-900 2xl:text-4xl">{value}</p>
    {note && <p className="text-sm font-semibold text-slate-600">{note}</p>}
  </div>
);

const FloorChoice: React.FC<{ value: string; onChange: (floor: string) => void; locked: string | null; every?: string }> = ({ value, onChange, locked, every }) => (
  <label className="min-w-[130px] flex-1 text-sm font-bold text-slate-700 sm:flex-none">Floor
    <select value={locked || value} disabled={Boolean(locked)} onChange={e => onChange(e.target.value)} className={`${field} mt-1`}>
      {every && !locked && <option value="">{every}</option>}
      {FLOORS.map(f => <option key={f} value={f}>{f}</option>)}
    </select>
  </label>
);

/** NPT in one place, a page of its own: what is stopped now, a new entry, and the report. */
export const NptPage: React.FC<NptPageProps> = props => {
  const { tab, onTab, canEnter, trouble, incidents } = props;
  const open = incidents.filter(i => i.status !== 'RESOLVED').length;
  const tabs: Array<[NptTab, string]> = [['running', `Running now${open ? ` ${open}` : ''}`], ...(canEnter ? [['entry', 'New NPT'] as [NptTab, string]] : []), ['report', 'Report']];
  const shown = tab === 'entry' && !canEnter ? 'running' : tab;
  return (
    <div className="mx-auto max-w-[1800px] p-3 text-slate-900 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-black text-nfl-heading">NPT</h1>
        <div role="group" aria-label="NPT pages" className="flex w-full gap-2 sm:w-auto">
          {tabs.map(([id, name]) => <button key={id} type="button" aria-pressed={shown === id} onClick={() => onTab(id)} className={`${chip(shown === id)} flex-1 whitespace-nowrap sm:flex-none sm:px-5`}>{name}</button>)}
        </div>
      </div>
      {trouble && <p role="status" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-black text-amber-950">{trouble}</p>}
      {shown === 'running' ? <Running {...props} /> : shown === 'entry' ? <Entry {...props} /> : <Report {...props} />}
    </div>
  );
};

// ---------- running now ----------

const Running: React.FC<NptPageProps> = ({ incidents, lockedFloor, isMechanic, canEnter, onTab, onTake, onArrived, onEnd }) => {
  const [type, setType] = useState('');
  const [floor, setFloor] = useState('');
  const everything = useMemo(() => incidents.filter(i => i.status !== 'RESOLVED').sort((a, b) => a.startTimeMillis - b.startTimeMillis), [incidents]);
  const now = useClock(everything.length > 0);
  const here = everything.filter(i => !floor || i.floor === floor);
  const types = useMemo(() => {
    const by = new Map<string, IncidentRecord[]>();
    here.forEach(i => by.set(i.category, [...(by.get(i.category) || []), i]));
    // The list is in the order of the start, so the first one of a type has stood the longest.
    return Array.from(by, ([id, list]) => ({ id, count: list.length, since: list[0].startTimeMillis })).sort((a, b) => b.count - a.count || a.since - b.since);
  }, [everything, floor]);
  // A type whose last stoppage has just ended must not leave an empty page behind.
  const chosen = types.some(t => t.id === type) ? type : '';
  const shown = here.filter(i => !chosen || i.category === chosen);
  const nobody = here.filter(i => i.status === 'OPEN').length;
  const floors = FLOORS.filter(f => everything.some(i => i.floor === f));

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Figure title="Running now" value={num(here.length)} note={here.length === 0 ? 'Nothing is stopped' : `on ${new Set(here.map(i => i.lineId)).size} ${new Set(here.map(i => i.lineId)).size === 1 ? 'line' : 'lines'}`} bad={here.length > 0} />
        <Figure title="Nobody is on it" value={num(nobody)} bad={nobody > 0} />
        <Figure title="Longest" value={here[0] ? clockText(now - here[0].startTimeMillis) : '—'} note={here[0] ? `${lineName(here[0])}, ${nptName(here[0].category)}` : undefined} />
        <Figure title="People stopped" value={num(here.reduce((a, i) => a + (i.affectedManpower || 0), 0))} />
      </div>

      {everything.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show one type">
          <button type="button" aria-pressed={!chosen} onClick={() => setType('')} className={`${chip(!chosen)} text-left`}>All <b className="text-lg">{here.length}</b></button>
          {types.map(t => (
            <button key={t.id} type="button" aria-pressed={chosen === t.id} onClick={() => setType(chosen === t.id ? '' : t.id)} className={`${chip(chosen === t.id)} py-1 text-left leading-tight`}>
              {nptName(t.id)} <b className="text-lg">{t.count}</b>
              <span className="block text-xs font-bold">Longest {clockText(now - t.since)}</span>
            </button>
          ))}
        </div>
      )}
      {!lockedFloor && floors.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show one floor">
          {['', ...floors].map(f => <button key={f} type="button" aria-pressed={floor === f} onClick={() => setFloor(f)} className={chip(floor === f)}>{f || 'All floors'}</button>)}
        </div>
      )}

      {everything.length === 0 && (
        <div className={`${panel} py-10 text-center`}>
          <p className="text-xl font-black">No NPT is running now.</p>
          {canEnter && <button type="button" onClick={() => onTab('entry')} className={`${chip(true)} mt-3`}>Enter a new NPT</button>}
        </div>
      )}
      <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {shown.map(i => {
          const machine = machineOf(i);
          const repair = isRepair(i.category);
          const nobodyYet = i.status === 'OPEN';
          return (
            <li key={i.id} className={`flex flex-col rounded-2xl border-2 bg-white p-3 shadow-sm ${nobodyYet ? 'border-red-600' : 'border-slate-300'}`}>
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xl font-black leading-tight">{lineName(i)} <span className="text-base font-bold text-slate-600">{i.floor}</span></p>
                  <p className="text-lg font-black leading-tight">{nptName(i.category)}</p>
                </div>
                <span className={`shrink-0 rounded-lg px-3 py-1.5 text-2xl font-black tabular-nums text-white ${nobodyYet ? 'bg-red-700' : 'bg-slate-700'}`}>{clockText(now - i.startTimeMillis)}</span>
              </div>
              <div className="mt-1 flex-1 text-base font-bold leading-snug text-slate-800">
                {(machine.type || machine.no) && <p>{machineText(machine.type, machine.no)}</p>}
                {i.reportedCause && <p>{i.reportedCause}</p>}
                {i.description && i.description !== nptName(i.category) && <p className="font-semibold">{i.description}</p>}
                <p className="text-sm font-semibold text-slate-600">{i.affectedManpower} {i.affectedManpower === 1 ? 'person' : 'people'} stopped. Responsible: {responsibleOf(i)}. Entered by {i.reportedBy}.</p>
                <p className={`mt-1 text-sm font-black ${nobodyYet ? 'text-red-700' : 'text-emerald-800'}`}>
                  {i.repairStartMillis ? `${i.mechanicName || 'The mechanic'} is repairing for ${clockText(now - i.repairStartMillis)}. Waited ${mins(waitingMin(i))}.`
                    : nobodyYet ? 'Nobody is on it yet' : `${i.acknowledgedBy || 'Someone'} is on it${repair ? ', the mechanic has not arrived yet' : ''}`}
                </p>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {nobodyYet && <button type="button" onClick={() => onTake(i.id)} className="min-h-[44px] flex-1 rounded-lg bg-red-700 px-3 text-sm font-black text-white">I am on it</button>}
                {repair && isMechanic && !i.repairStartMillis && <button type="button" onClick={() => onArrived(i.id)} className="min-h-[44px] flex-1 rounded-lg bg-blue-700 px-3 text-sm font-black text-white">I have arrived</button>}
                <button type="button" onClick={() => onEnd(i.id)} className="min-h-[44px] flex-1 rounded-lg bg-emerald-800 px-3 text-sm font-black text-white">Running again</button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

// ---------- a new entry, and corrections ----------

const Entry: React.FC<NptPageProps> = ({ incidents, lines, setups, lockedFloor, startFloor, today, mechanics, staff, onSave, onCorrect }) => {
  const units = lines.filter(l => l.isActive !== false && !isFinishingUnit(l.id));
  const [picked, setPicked] = useState(FLOORS.includes(startFloor || '') ? startFloor! : 'Sew 1');
  const floor = lockedFloor || picked;
  const [lineId, setLineId] = useState('');
  const [round, setRound] = useState(0);
  const [done, setDone] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState<string | null>(null);
  const ofFloor = units.filter(l => l.floor === floor);
  const line = ofFloor.find(l => l.id === lineId);
  const setup = setups.find(s => s.lineId === lineId && s.date === today);
  const dayStart = Date.parse(`${today}T00:00:00+06:00`);
  const entered = incidents.filter(i => i.floor === floor && (!line || i.lineId === lineId) && (i.status !== 'RESOLVED' || (i.endTimeMillis || 0) >= dayStart)).sort((a, b) => b.startTimeMillis - a.startTimeMillis);
  const saved = (text: string) => { setDone(text); setCorrecting(null); setRound(n => n + 1); window.scrollTo({ top: 0 }); };

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:items-start">
      <div className="space-y-3">
        {done && <p role="status" className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-3 text-base font-bold text-emerald-900">{done}</p>}
        <div className={`${panel} flex flex-wrap gap-3`}>
          <FloorChoice value={picked} locked={lockedFloor} onChange={f => { setPicked(f); setLineId(''); setDone(null); }} />
          <label className="min-w-[130px] flex-1 text-sm font-bold text-slate-700">{unitWord(floor)}
            <select value={line ? lineId : ''} onChange={e => { setLineId(e.target.value); setDone(null); }} className={`${field} mt-1`}>
              <option value="">Choose</option>
              {ofFloor.map(l => <option key={l.id} value={l.id}>{lineDisplayName(l.id)}</option>)}
            </select>
          </label>
        </div>
        {line && (
          <NptForm key={`${lineId} ${round}`} floor={floor} manpower={setup ? setup.operatorsCount + setup.helpersCount + (setup.finishingStaffCount ?? 0) : 0} mechanics={mechanics} staff={staff}
            onSave={d => { onSave(floor, lineId, d); saved(`Saved. ${lineName({ floor, lineId })}, ${nptName(d.category)}${d.minutes ? `, ${d.minutes} min` : ', clock started'}.`); }} />
        )}
      </div>
      <section className={panel} aria-label="NPT entered today">
        <h2 className="text-lg font-black">NPT entered today, {line ? lineName({ floor, lineId }) : floor}</h2>
        {entered.length === 0 && <p className="mt-1 text-base font-semibold text-slate-700">Nothing yet.</p>}
        <ul className="divide-y divide-slate-200">
          {entered.map(i => (correcting === i.id ? (
            <li key={i.id} className="py-3">
              <p className="mb-2 text-base font-black">Correct {lineName(i)}, {nptName(i.category)}</p>
              <NptForm floor={i.floor} manpower={0} mechanics={mechanics} staff={staff} saved={i} onCancel={() => setCorrecting(null)} onSave={(d, before) => { onCorrect(i.id, before!, d); saved(`Corrected. ${lineName(i)}, ${nptName(d.category)}.`); }} />
            </li>
          ) : <EnteredNpt key={i.id} incident={i} onCorrect={() => setCorrecting(i.id)} />))}
        </ul>
      </section>
    </div>
  );
};

/** One saved NPT in a list, with the button that corrects it. */
export const EnteredNpt: React.FC<{ incident: IncidentRecord; onCorrect: () => void }> = ({ incident: i, onCorrect }) => {
  const machine = machineOf(i);
  return (
    <li className="flex items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-base font-black leading-tight">{lineName(i)}, {nptName(i.category)}</p>
        <p className="break-words text-sm font-semibold text-slate-700">
          {[machineText(machine.type, machine.no), i.reportedCause, `${stoppedMin(i)} min${i.status === 'RESOLVED' ? '' : ' so far'}`, `${i.affectedManpower} ${i.affectedManpower === 1 ? 'person' : 'people'}`, i.mechanicName].filter(Boolean).join(' · ')}
        </p>
      </div>
      <button type="button" onClick={onCorrect} className={chip(false)}>Correct</button>
    </li>
  );
};

// ---------- report ----------

type Range = 'today' | 'yesterday' | 'week' | 'month' | 'last' | 'own';
const RANGES: Array<[Range, string]> = [['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'Last 7 days'], ['month', 'This month'], ['last', 'Last month'], ['own', 'Other days']];
const LONGEST_DAYS = 92;
const dayAfter = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
function daysOf(range: Range, today: string, own: { from: string; to: string }): { from: string; to: string } {
  const month = `${today.slice(0, 7)}-01`;
  if (range === 'yesterday') return { from: dayAfter(today, -1), to: dayAfter(today, -1) };
  if (range === 'week') return { from: dayAfter(today, -6), to: today };
  if (range === 'month') return { from: month, to: today };
  if (range === 'last') return { from: `${dayAfter(month, -1).slice(0, 7)}-01`, to: dayAfter(month, -1) };
  return range === 'own' ? own : { from: today, to: today };
}
/** Days that were read stay for ten minutes, so changing the floor or coming back reads nothing again. */
const KEEP_MS = 10 * 60000;
const read = new Map<string, { at: number; list: IncidentRecord[] }>();

const Bars: React.FC<{ title: string; note: string; groups: NptGroup[] }> = ({ title, note, groups }) => {
  const top = Math.max(1, ...groups.map(g => g.sharePct));
  return (
    <section className={panel} aria-label={title}>
      <h2 className="text-lg font-black">{title}</h2>
      <p className="mb-2 text-sm font-semibold text-slate-600">{note}</p>
      <ul className="space-y-2.5">
        {groups.map(g => (
          <li key={g.name} title={`${g.name}: ${num(g.lost)} lost minutes of all people, ${num(g.minutes)} minutes stopped, ${g.count} times`}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words text-base font-black leading-tight">{g.name}</span>
              <b className="shrink-0 text-xl font-black tabular-nums">{g.sharePct.toFixed(1)}%</b>
            </div>
            <div className="mt-1 h-2.5 rounded-r bg-slate-100"><div className="h-full rounded-r" style={{ width: `${(g.sharePct / top) * 100}%`, background: 'var(--nfl-chart-production)' }} /></div>
            <p className="mt-0.5 text-sm font-semibold text-slate-600">{g.count} {g.count === 1 ? 'time' : 'times'}, {num(g.minutes)} min stopped, {num(g.lost)} lost minutes</p>
          </li>
        ))}
      </ul>
    </section>
  );
};

const th = 'px-2 py-2 text-left text-sm font-black';
const td = 'px-2 py-2 align-top text-sm font-semibold';
const right = 'text-right tabular-nums';
const average = (list: Array<number | null>) => { const known = list.filter((n): n is number => n !== null); return known.length ? known.reduce((a, n) => a + n, 0) / known.length : null; };

const Counts: React.FC<{ title: string; note: string; first: string; topTitle: string; groups: NptGroup[]; nameOf?: (g: NptGroup) => string; top: (i: IncidentRecord) => string }> = ({ title, note, first, topTitle, groups, nameOf = g => g.name, top }) => {
  const [all, setAll] = useState(false);
  const shown = all ? groups : groups.slice(0, 8);
  return (
    <section className={panel} aria-label={title}>
      <h2 className="text-lg font-black">{title}</h2>
      <p className="mb-2 text-sm font-semibold text-slate-600">{note}</p>
      {groups.length === 0 ? <p className="text-base font-semibold text-slate-700">Nothing in these days.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="border-b-2 border-slate-300"><tr><th className={th}>{first}</th><th className={`${th} text-right`}>Times</th><th className={`${th} text-right`}>Avg repair</th><th className={`${th} hidden sm:table-cell`}>{topTitle}</th></tr></thead>
            <tbody className="divide-y divide-slate-200">{shown.map(g => {
              const often = most(g.records.map(top));
              const mostly = often ? `${often.name}${g.count > 1 ? `, ${often.count} of ${g.count}` : ''}` : '';
              return (
                <tr key={g.name}><td className={`${td} font-black`}>{nameOf(g)}{mostly && <span className="block font-semibold text-slate-600 sm:hidden">{topTitle}: {mostly}</span>}</td><td className={`${td} ${right} text-base font-black`}>{g.count}</td><td className={`${td} ${right} whitespace-nowrap`}>{mins(average(g.records.map(repairMin)))}</td><td className={`${td} hidden sm:table-cell`}>{mostly}</td></tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {groups.length > 8 && <button type="button" onClick={() => setAll(v => !v)} className={`${chip(false)} mt-2`}>{all ? 'Show fewer' : `Show all ${groups.length}`}</button>}
    </section>
  );
};

const VERDICT = {
  slower: { text: 'Slower', cls: 'bg-nfl-bad-fill text-white' },
  faster: { text: 'Faster', cls: 'bg-nfl-good-fill text-white' },
  same: { text: 'About the same', cls: 'bg-slate-200 text-slate-900' }
} as const;

const Mechanics: React.FC<{ r: NptReport }> = ({ r }) => (
  <section className={`${panel} xl:col-span-2`} aria-label="Mechanics">
    <h2 className="text-lg font-black">Mechanics: time for each machine type</h2>
    <p className="mb-2 text-sm font-semibold text-slate-600">Waiting is from the stop until the mechanic arrived, repair from there until the machine ran again. Two averages are compared once there are {ENOUGH_REPAIRS} repairs of this mechanic and {ENOUGH_REPAIRS} of the others on that machine type.</p>
    {r.mechanics.length === 0 && <p className="text-base font-semibold text-slate-700">No repair with a mechanic's name in these days.</p>}
    <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
      {r.mechanics.map(m => (
        <div key={m.key} className="rounded-xl border border-slate-300 p-3">
          <p className="text-lg font-black leading-tight">{m.name}{m.id && <span className="text-sm font-bold text-slate-600"> ID {m.id}</span>}</p>
          <p className="text-sm font-bold text-slate-700">{m.jobs} {m.jobs === 1 ? 'repair' : 'repairs'}. Average waiting {mins(m.avgWaiting)}, average repair {mins(m.avgRepair)}.</p>
          <div className="overflow-x-auto">
            <table className="mt-1 w-full">
              <thead className="border-b-2 border-slate-300"><tr><th className={th}>Machine type</th><th className={`${th} text-right`}>Repairs</th><th className={`${th} text-right`}>Avg repair</th><th className={`${th} text-right`}>Others</th></tr></thead>
              <tbody className="divide-y divide-slate-200">{m.machines.map(x => (
                <tr key={x.machine}>
                  <td className={td}>{x.machine}{x.verdict && <span className={`ml-1 inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-black ${VERDICT[x.verdict].cls}`}>{VERDICT[x.verdict].text}</span>}</td>
                  <td className={`${td} ${right}`}>{x.jobs}</td><td className={`${td} ${right} whitespace-nowrap font-black`}>{mins(x.avgRepair)}</td><td className={`${td} ${right} whitespace-nowrap`}>{mins(x.othersAvg)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
    {r.noMechanic > 0 && <p className="mt-3 text-sm font-bold text-amber-900">{r.noMechanic} finished {r.noMechanic === 1 ? 'repair has' : 'repairs have'} no mechanic's name, so {r.noMechanic === 1 ? 'it is' : 'they are'} not counted here.</p>}
  </section>
);

const Report: React.FC<NptPageProps> = ({ incidents, lockedFloor, today, local }) => {
  const [range, setRange] = useState<Range>('today');
  const [own, setOwn] = useState({ from: today, to: today });
  const [floor, setFloor] = useState('');
  const [state, setState] = useState<{ key: string; list: IncidentRecord[]; status: 'ready' | 'reading' | 'failed' | 'limit' }>({ key: '', list: [], status: 'ready' });
  const [again, setAgain] = useState(0);
  const { from, to } = daysOf(range, today, own);
  const tooLong = (Date.parse(to) - Date.parse(from)) / 86400000 >= LONGEST_DAYS;
  const backwards = from > to;
  // The last two days are on the device already.
  const onDevice = local || from >= dayAfter(today, -1);
  const key = `${from} ${to}`;

  useEffect(() => {
    if (onDevice || tooLong || backwards) return;
    const kept = read.get(key);
    if (kept && Date.now() - kept.at < KEEP_MS) return setState({ key, list: kept.list, status: 'ready' });
    let gone = false;
    setState({ key, list: [], status: 'reading' });
    fetchIncidentsBetween(from, to).then(list => {
      read.set(key, { at: Date.now(), list });
      if (!gone) setState({ key, list, status: 'ready' });
    }).catch(error => {
      console.warn('NPT report:', error);
      if (!gone) setState({ key, list: [], status: isLimitError(error) ? 'limit' : 'failed' });
    });
    return () => { gone = true; };
  }, [key, onDevice, tooLong, backwards, again]);

  const status = onDevice ? 'ready' : state.key === key ? state.status : 'reading';
  const list = useMemo(() => {
    const all = new Map((onDevice || state.key !== key ? [] : state.list).map(i => [i.id, i]));
    // What happened since the days were read is on the device, and newer.
    incidents.forEach(i => all.set(i.id, i));
    const wanted = lockedFloor || floor;
    return [...all.values()].filter(i => { const day = dhakaDate(i.startTimeMillis); return day >= from && day <= to && (!wanted || i.floor === wanted); });
  }, [incidents, state, key, onDevice, floor, lockedFloor]);
  const r = useMemo(() => nptReport(list), [list]);
  const days = from === to ? from : `${from} to ${to}`;
  const usable = status === 'ready' && !tooLong && !backwards;
  const download = () => downloadFile(`NPT report ${lockedFloor || floor || 'all floors'} ${days}.xlsx`, excelFile(nptReportSheets(list)), EXCEL_TYPE);

  return (
    <div className="space-y-3">
      <div className={`${panel} flex flex-wrap items-end gap-3`}>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Days">
          {RANGES.map(([id, name]) => <button key={id} type="button" aria-pressed={range === id} onClick={() => setRange(id)} className={chip(range === id)}>{name}</button>)}
        </div>
        {range === 'own' && (
          <div className="flex gap-2">
            {(['from', 'to'] as const).map(end => (
              <label key={end} className="text-sm font-bold text-slate-700">{end === 'from' ? 'From' : 'To'}
                <input type="date" max={today} value={own[end]} onChange={e => e.target.value && setOwn(prev => ({ ...prev, [end]: e.target.value }))} className={`${field} mt-1`} />
              </label>
            ))}
          </div>
        )}
        <FloorChoice value={floor} locked={lockedFloor} onChange={setFloor} every="All floors" />
        <button type="button" disabled={!usable || list.length === 0} onClick={download} className="min-h-[48px] rounded-xl bg-blue-700 px-5 text-base font-black text-white hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-600">Download Excel</button>
      </div>

      {backwards || tooLong ? <p role="alert" className={`${panel} text-base font-bold text-red-700`}>{backwards ? 'The first day is after the last day.' : `Choose at most ${LONGEST_DAYS} days.`}</p>
        : status === 'reading' ? <p role="status" className={`${panel} text-base font-bold`}>Reading the NPT of these days.</p>
        : !usable ? (
          <div role="alert" className={`${panel} flex flex-wrap items-center gap-3 text-base font-bold`}>
            <p>{status === 'limit' ? `Today's free cloud limit is used up. Try again after ${limitResetText()}.` : 'The NPT of these days could not be read. Check the internet and try again.'}</p>
            <button type="button" onClick={() => setAgain(n => n + 1)} className={chip(true)}>Try again</button>
          </div>
        ) : r.count === 0 ? <p className={`${panel} text-base font-bold`}>No NPT was entered in these days.</p> : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-5">
              <Figure title="NPT entries" value={num(r.count)} note={r.running > 0 ? `${r.running} still running` : 'All are over'} />
              <Figure title="Minutes stopped" value={num(r.minutes)} />
              <Figure title="Lost minutes" value={num(r.lost)} note="Minutes x people who stopped" />
              <Figure title="Average waiting" value={mins(r.avgWaiting)} note="Until the mechanic arrived" />
              <Figure title="Average repair" value={mins(r.avgRepair)} note="From arrival until it ran" />
            </div>
            <div className="grid gap-3 xl:grid-cols-2 xl:items-start">
              <Bars title="Responsible" note="Part of all lost minutes" groups={r.responsibles} />
              <Bars title="NPT type" note="Part of all lost minutes" groups={r.types} />
              <Counts title="Machine types that broke down" note="Most frequent first" first="Machine type" topTitle="Most frequent problem" groups={r.machines} top={reasonOf} />
              <Counts title="Problems of the machines" note="Most frequent first" first="Problem" topTitle="Most often on" groups={r.problems} top={i => machineOf(i).type || 'Machine not given'} />
              <Mechanics r={r} />
              {r.again.length > 0 && <div className="min-w-0 xl:col-span-2"><Counts title="The same machine again" note="Single machines, by their number, that stopped more than once" first="Machine" topTitle="Most frequent problem" groups={r.again} nameOf={g => g.name.replace('|', ', no. ')} top={reasonOf} /></div>}
            </div>
          </>
        )}
    </div>
  );
};
