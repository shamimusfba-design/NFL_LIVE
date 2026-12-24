import React, { useEffect, useMemo, useState } from 'react';
import { LineMasterItem, LineTargetConfig, FloorManpowerRecord, PhysicalFloor, ProductionEntryRecord } from '../types';
import { isDepartmentFloor, lineDisplayName, unitWord, isFinishingUnit, finishingUnitId, floorMatches, leastHours, normalHours } from '../data/masterData';
import { LineDrafts, NextDraft, SewingTargetSheet, isStarted, problemWithLine, problemWithNext, setupOfLine, startingDrafts, startingNext, toDraft, toNextJob } from './SewingTargetSheet';
import { jobsOf, setupFromJobs } from '../services/lineJobs';
import { problemWithNewLine, withAddedLines } from '../services/lineList';

interface Props {
  /** A floor-bound person sees only their own floor */
  onlyFloor?: PhysicalFloor | null;
  lines: LineMasterItem[];
  targets: LineTargetConfig[];
  productions: ProductionEntryRecord[];
  floorTotals: FloorManpowerRecord[];
  date: string;
  userName: string;
  onSaveSetup: (setup: LineTargetConfig) => void;
  onSaveFloorManpower: (record: FloorManpowerRecord) => void;
}

/** A unit whose hourly target is typed in pieces: cutting, print and embroidery units, iron and packing */
interface UnitDraft { hourly: string; hours: string }

type PeopleKey = 'totalMachines' | 'machinesRunning' | 'operatorsPresent' | 'helpersPresent' | 'operatorsOnHandwork';
const PEOPLE: Array<[PeopleKey, string]> = [
  ['totalMachines', 'Total machines'],
  ['machinesRunning', 'Machines running today'],
  ['operatorsPresent', 'Operators present today'],
  ['helpersPresent', 'Helpers present today'],
  ['operatorsOnHandwork', 'Operators doing helper work']
];
const FLOORS: PhysicalFloor[] = ['Sew 1', 'Sew 2', 'Sew 3', 'Cutting', 'Print', 'Embroidery'];
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a * 100) / b)}%` : '—');
const dayName = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const newest = (a: { date: string }, b: { date: string }) => (a.date < b.date ? 1 : -1);

function useIsDesktop(): boolean {
  const q = '(min-width: 768px)';
  const get = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : false);
  const [v, setV] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(q);
    const on = () => setV(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return v;
}


/** Everything the IE types once in the morning: line targets, iron and packing targets, machines and people. */
export const BulkTargetSetup: React.FC<Props> = ({ onlyFloor = null, lines: savedLines, targets, productions, floorTotals, date, userName, onSaveSetup, onSaveFloorManpower }) => {
  const [floor, setFloor] = useState<PhysicalFloor>(onlyFloor || 'Sew 2');
  // What is typed but not saved, by line, so changing floor loses nothing
  const [drafts, setDrafts] = useState<LineDrafts>({});
  const [nexts, setNexts] = useState<Record<string, NextDraft>>({});
  const [units, setUnits] = useState<Record<string, UnitDraft>>({});
  const [people, setPeople] = useState<Record<string, string>>({});
  // Lines added here. They reach every screen once their target is saved.
  const [added, setAdded] = useState<LineTargetConfig[]>([]);
  const [newLine, setNewLine] = useState('');
  const lines = useMemo(() => withAddedLines(savedLines, added), [savedLines, added]);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const isDesktop = useIsDesktop();
  const dept = isDepartmentFloor(floor);
  const unit = unitWord(floor);
  const real = useMemo(() => targets.filter(t => !t.isDemo), [targets]);

  const linesOf = (f: PhysicalFloor) => lines.filter(l => l.isActive !== false && floorMatches(l.floor, f) && !isFinishingUnit(l.id));
  const unitsOf = (f: PhysicalFloor) => (isDepartmentFloor(f) ? linesOf(f).map(l => l.id) : [finishingUnitId('IRON', f), finishingUnitId('PACK', f)]);
  const floorLines = linesOf(floor);
  const unitIds = unitsOf(floor);
  const savedToday = (id: string) => real.find(t => t.lineId === id && t.date === date && t.dailyTargetPcs > 0);
  const floorToday = (f: PhysicalFloor) => floorTotals.find(r => r.floor === f && r.date === date);

  // ---------- what is done and what is missing this morning ----------
  const checksOf = (f: PhysicalFloor): Array<{ label: string; done: boolean }> => {
    const set = linesOf(f).filter(l => savedToday(l.id)).length;
    const own = { label: `${set} of ${linesOf(f).length} ${unitWord(f).toLowerCase()}s set`, done: set > 0 };
    return isDepartmentFloor(f) ? [own] : [
      own,
      { label: 'Iron target', done: Boolean(savedToday(finishingUnitId('IRON', f))) },
      { label: 'Packing target', done: Boolean(savedToday(finishingUnitId('PACK', f))) },
      { label: 'Machines and people', done: Boolean(floorToday(f)) }
    ];
  };

  // ---------- units with a typed hourly target ----------
  const unitDraft = (id: string): UnitDraft => {
    if (units[id]) return units[id];
    const last = real.filter(t => t.lineId === id && t.date <= date && t.dailyTargetPcs > 0).sort(newest)[0];
    return { hourly: last?.date === date ? String(last.hourlyTargetPcs) : '', hours: String(last?.date === date ? last.totalShiftHours : normalHours(id, date)) };
  };
  const setUnit = (id: string, change: Partial<UnitDraft>) => { setMessage(null); setUnits(prev => ({ ...prev, [id]: { ...unitDraft(id), ...change } })); };
  const digits = (v: string) => v.replace(/\D/g, '');

  // ---------- machines and people of the floor ----------
  const savedPeople = floorToday(floor);
  const lastPeople = floorTotals.filter(r => r.floor === floor && r.date < date).sort(newest)[0];
  // The number of machines hardly changes, so the last one is offered.
  const peopleBox = (k: PeopleKey) => people[`${floor}|${k}`] ?? (savedPeople ? String(savedPeople[k]) : k === 'totalMachines' && lastPeople ? String(lastPeople.totalMachines) : '');
  const count = (k: PeopleKey) => Number(peopleBox(k)) || 0;
  const peopleTouched = !dept && PEOPLE.some(([k]) => people[`${floor}|${k}`] !== undefined && people[`${floor}|${k}`] !== '');

  // ---------- the last working day ----------
  const lastDay = real.filter(t => t.floor === floor && t.date < date && t.dailyTargetPcs > 0).sort(newest)[0]?.date;
  const fillFromLastDay = () => {
    const onDay = (id: string) => real.find(t => t.lineId === id && t.date === lastDay && t.dailyTargetPcs > 0);
    let filled = 0;
    if (!dept) {
      const next: LineDrafts = {};
      floorLines.forEach(l => {
        const last = onDay(l.id);
        if (!last || savedToday(l.id) || (drafts[l.id] && isStarted(drafts[l.id]))) return;
        const jobs = jobsOf(last);
        // The job that ended the day goes on in the morning, for a normal day.
        next[l.id] = [toDraft({ ...jobs[jobs.length - 1], hours: normalHours(l.id, date) })];
        filled += 1;
      });
      setDrafts(prev => ({ ...prev, ...next }));
    }
    const nextUnits: Record<string, UnitDraft> = {};
    unitIds.forEach(id => {
      const last = onDay(id);
      if (!last || savedToday(id) || units[id]?.hourly) return;
      nextUnits[id] = { hourly: String(last.hourlyTargetPcs), hours: String(normalHours(id, date)) };
      if (dept) filled += 1;
    });
    setUnits(prev => ({ ...prev, ...nextUnits }));
    setMessage({ ok: true, text: `${filled} ${unit.toLowerCase()}${filled === 1 ? '' : 's'} filled from ${dayName(lastDay!)}. Correct what changed, then save.` });
  };

  const isStartedHere = (l: LineMasterItem) => Boolean(drafts[l.id]) && isStarted(drafts[l.id]);

  // ---------- one save for the whole floor ----------
  const saveAll = () => {
    const linesToSave = dept ? [] : floorLines.filter(isStartedHere);
    // A line that is not running today can still have a next job.
    const waiting = dept ? [] : floorLines.filter(l => nexts[l.id] && !isStartedHere(l));
    const jobsHere = (l: LineMasterItem) => drafts[l.id] || startingDrafts(l.id, date, real);
    const nextOf = (l: LineMasterItem) => nexts[l.id] || startingNext(l.id, date, real, jobsHere(l));
    const unitsToSave = unitIds.filter(id => units[id] && units[id].hourly !== '');
    const fail = (text: string) => setMessage({ ok: false, text: `${text} Nothing was saved.` });

    const lineProblem = linesToSave.map(l => problemWithLine(l.id, drafts[l.id])).find(Boolean);
    if (lineProblem) return fail(lineProblem);
    const nextProblem = [...linesToSave, ...waiting].map(l => problemWithNext(l.id, jobsHere(l), nextOf(l))).find(Boolean);
    if (nextProblem) return fail(nextProblem);
    for (const id of unitsToSave) {
      const u = units[id];
      if (!(Number(u.hourly) > 0)) return fail(`${lineDisplayName(id)}: the hourly target must be more than 0.`);
      const least = dept ? 1 : leastHours(id);
      if (!(Number(u.hours) >= least && Number(u.hours) <= 15)) return fail(`${lineDisplayName(id)}: hours must be from ${least} to 15.`);
    }
    if (peopleTouched) {
      if (PEOPLE.some(([k]) => peopleBox(k) === '')) return fail('Machines and people: fill all five boxes (0 if none).');
      if (count('machinesRunning') > count('totalMachines')) return fail('Machines running cannot be more than total machines.');
      if (count('operatorsOnHandwork') > count('operatorsPresent')) return fail('Operators doing helper work cannot be more than operators present.');
    }
    if (linesToSave.length + waiting.length + unitsToSave.length === 0 && !peopleTouched) {
      setMessage({ ok: false, text: 'Nothing new to save. Type the people of a line, or fill from the last working day.' });
      return;
    }

    linesToSave.forEach(l => onSaveSetup({ ...setupOfLine(l, date, drafts[l.id]), nextJob: toNextJob(nextOf(l)) }));
    waiting.forEach(l => onSaveSetup({ ...(savedToday(l.id) || setupFromJobs({ lineId: l.id, floor: l.floor, date }, [])), nextJob: toNextJob(nextOf(l)) }));
    unitsToSave.forEach(id => {
      const hourly = Number(units[id].hourly), hours = Number(units[id].hours);
      onSaveSetup({
        lineId: id, floor, date, dailyTargetPcs: hourly * hours, hourlyTargetPcs: hourly, targetEfficiencyPct: 100,
        buyer: '', styleNumber: '', smv: 0, operatorsCount: 0, machinesCount: 0, helpersCount: 0, finishingStaffCount: 0,
        includeHelpersInEfficiency: true, workingHoursSoFar: hours, totalShiftHours: hours, isDemo: false
      });
    });
    if (peopleTouched) {
      onSaveFloorManpower({
        floor, date, totalMachines: count('totalMachines'), machinesRunning: count('machinesRunning'), operatorsPresent: count('operatorsPresent'),
        helpersPresent: count('helpersPresent'), operatorsOnHandwork: count('operatorsOnHandwork'), updatedBy: userName, updatedMillis: Date.now()
      });
    }
    const without = <T,>(all: Record<string, T>, gone: (key: string) => boolean) => Object.fromEntries(Object.entries(all).filter(([k]) => !gone(k)));
    setDrafts(prev => without(prev, k => linesToSave.some(l => l.id === k)));
    setNexts(prev => without(prev, k => floorLines.some(l => l.id === k)));
    setUnits(prev => without(prev, k => unitsToSave.includes(k)));
    if (peopleTouched) setPeople(prev => without(prev, k => k.startsWith(`${floor}|`)));
    const parts = [
      linesToSave.length > 0 && `${linesToSave.length} line${linesToSave.length === 1 ? '' : 's'}`,
      waiting.length > 0 && `next job of ${waiting.map(l => l.id).join(', ')}`,
      unitsToSave.length > 0 && unitsToSave.map(lineDisplayName).join(', '),
      peopleTouched && 'machines and people'
    ].filter(Boolean);
    setMessage({ ok: true, text: `Saved for ${floor}: ${parts.join(', ')}.` });
  };

  const addLine = (e: React.FormEvent) => {
    e.preventDefault();
    const id = newLine.trim().toUpperCase();
    const problem = problemWithNewLine(id, lines, date);
    if (problem) return setMessage({ ok: false, text: problem });
    // Only its name, floor and day matter here: the target itself is typed in the sheet.
    setAdded(prev => [...prev, { ...setupFromJobs({ lineId: id, floor, date }, []), dailyTargetPcs: 1 }]);
    setNewLine('');
    setMessage({ ok: true, text: `Line ${id} is added to ${floor}. Type its target and save, then everyone sees it.` });
  };

  const stopLine = (line: LineMasterItem) => {
    onSaveSetup({ ...setupFromJobs({ lineId: line.id, floor: line.floor, date }, []), nextJob: savedToday(line.id)?.nextJob });
    setDrafts(prev => { const next = { ...prev }; delete next[line.id]; return next; });
    setMessage({ ok: true, text: `Line ${line.id} is taken off today's target.` });
  };

  const unitTotal = dept ? unitIds.reduce((a, id) => a + (Number(unitDraft(id).hourly) || 0) * (Number(unitDraft(id).hours) || 0), 0) : 0;
  const plannedPeople = dept ? 0 : floorLines.reduce((s, l) => {
    const list = drafts[l.id] || startingDrafts(l.id, date, real);
    return s + (Number(list[0].operators) || 0) + (Number(list[0].helpers) || 0) + (Number(list[0].finishing) || 0);
  }, 0);
  const unsaved = (dept ? 0 : floorLines.filter(l => nexts[l.id] || isStartedHere(l)).length) + unitIds.filter(id => units[id]?.hourly).length + (peopleTouched ? 1 : 0);

  const fillButton = lastDay && <button type="button" onClick={fillFromLastDay} className="tgs-act tgs-fill">Fill from {dayName(lastDay)}</button>;
  const saveButton = <button type="button" onClick={saveAll} className="tgs-act tgs-save">Save {floor}{unsaved > 0 ? ` (${unsaved})` : ''}</button>;

  const unitBoxes = (
    <div className={`grid gap-x-5 gap-y-3 sm:grid-cols-2 ${dept ? 'lg:grid-cols-4' : ''}`}>
      {unitIds.map(id => {
        const u = unitDraft(id);
        return (
          <fieldset key={id} className="grid grid-cols-[1fr_72px] gap-2">
            <legend className="mb-1 text-sm font-black">{lineDisplayName(id)}{savedToday(id) && !units[id] ? <span className="ml-2 text-xs font-bold text-emerald-800">Saved</span> : null}</legend>
            <label className="tgs-field"><span>Hourly target, pcs</span><input inputMode="numeric" value={u.hourly} onChange={e => setUnit(id, { hourly: digits(e.target.value) })} /></label>
            <label className="tgs-field"><span>Hours</span><input inputMode="numeric" value={u.hours} onChange={e => setUnit(id, { hours: digits(e.target.value) })} /></label>
          </fieldset>
        );
      })}
    </div>
  );

  return (
    <div className="tgs space-y-2.5">
      <div className="tgs-bar">
        <h3>Morning target sheet<small>{dayName(date)}</small></h3>
        <div className="tgs-floors" role="group" aria-label="Floor">
          {(onlyFloor ? [onlyFloor] : FLOORS).map(f => {
            const left = checksOf(f).filter(c => !c.done).length;
            return <button key={f} type="button" aria-pressed={floor === f} onClick={() => { setFloor(f); setMessage(null); }}>{f}<i className={left === 0 ? 'done' : undefined}>{left === 0 ? 'Done' : `${left} left`}</i></button>;
          })}
        </div>
        {isDesktop && <div className="ml-auto flex gap-2">{fillButton}{saveButton}</div>}
        {isDesktop && message && <p role={message.ok ? 'status' : 'alert'} className={`w-full rounded-lg px-3 py-2 text-sm font-bold ${message.ok ? 'bg-emerald-700' : 'bg-red-700'}`}>{message.text}</p>}
      </div>
      <div className="tgs-chips">
        {checksOf(floor).map(c => <span key={c.label} className={c.done ? 'done' : undefined}>{c.done ? '✓' : '○'} {c.label}</span>)}
      </div>

      {dept ? (
        <div className="tgs-panel tgs-target">
          <h3>{floor}: hourly target of each {unit.toLowerCase()}, {unitTotal.toLocaleString('en-US')} pcs for the day</h3>
          <div>{unitBoxes}</div>
        </div>
      ) : (
        <>
          <SewingTargetSheet
            lines={floorLines} targets={real} productions={productions} date={date} drafts={drafts} nexts={nexts} wide={isDesktop}
            onDrafts={(id, list, next) => { setMessage(null); setDrafts(prev => ({ ...prev, [id]: list })); if (next) setNexts(prev => ({ ...prev, [id]: next })); }}
            onStop={stopLine}
          />
          <form className="tgs-new" onSubmit={addLine}>
            <label htmlFor="tgs-new-line">Add a line to {floor}</label>
            <input id="tgs-new-line" autoComplete="off" maxLength={6} placeholder="R2" value={newLine} onChange={e => setNewLine(e.target.value.toUpperCase())} />
            <button type="submit">Add line</button>
          </form>
          <div className="grid gap-2.5 lg:grid-cols-[2fr_3fr]">
            <div className="tgs-panel tgs-plan">
              <h3>Iron and packing, whole floor</h3>
              <div>{unitBoxes}</div>
            </div>
            <div className="tgs-panel tgs-people">
              <h3>Machines and people, whole floor</h3>
              <div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {PEOPLE.map(([k, label]) => (
                    <label key={k} className="tgs-field"><span title={label}>{label}</span>
                      <input inputMode="numeric" value={peopleBox(k)} onChange={e => { setMessage(null); const v = digits(e.target.value); setPeople(prev => ({ ...prev, [`${floor}|${k}`]: v })); }} /></label>
                  ))}
                </div>
                <p className="mt-2 text-sm">
                  Machines running <b>{pct(count('machinesRunning'), count('totalMachines'))}</b>.
                  Present <b>{count('operatorsPresent') + count('helpersPresent')}</b> of <b>{plannedPeople}</b> people set for the lines.
                </p>
              </div>
            </div>
          </div>
          <p className="text-xs text-slate-700">
            Hourly target = people x 60 x target % / SMV, in whole pieces. Jobs of one line run one after another, so give each job its own hours.
            Next job is what the line sews after its jobs of today. It shows on top of the line's dashboard and stays until the line starts it.
            Total input is all pieces given to the line for that job. Earlier output is only for a job that was already running before it was first entered here.
          </p>
        </>
      )}

      {!isDesktop && (
        <div className="sticky bottom-0 z-40 space-y-2 rounded-xl bg-[#0a2558] p-2 text-white shadow-lg">
          {message && <p role={message.ok ? 'status' : 'alert'} className={`rounded-lg px-3 py-2 text-sm font-bold ${message.ok ? 'bg-emerald-700' : 'bg-red-700'}`}>{message.text}</p>}
          <div className="tgs-bar !static !grid auto-cols-fr grid-flow-col !bg-none !p-0 !shadow-none">{fillButton}{saveButton}</div>
        </div>
      )}
    </div>
  );
};
