import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LineMasterItem, LineTargetConfig, FloorManpowerRecord, PhysicalFloor, ProductionEntryRecord } from '../types';
import { isDepartmentFloor, lineDisplayName, unitWord, isFinishingUnit, finishingUnitId, floorMatches, leastHours, normalHours } from '../data/masterData';
import { Icon, LineDrafts, NextDraft, SewingTargetSheet, SheetProblem, isStarted, problemWithLine, problemWithNext, setupOfLine, startingDrafts, startingNext, show, toDraft, toNextJob } from './SewingTargetSheet';
import { jobsOf, setupFromJobs } from '../services/lineJobs';
import { problemWithNewLine, withAddedLines } from '../services/lineList';

interface Props {
  /** A floor-bound person sees only their own floor */
  onlyFloor?: PhysicalFloor | null;
  /** The floor shown first */
  startFloor?: PhysicalFloor;
  lines: LineMasterItem[];
  targets: LineTargetConfig[];
  productions: ProductionEntryRecord[];
  floorTotals: FloorManpowerRecord[];
  date: string;
  userId: string;
  userName: string;
  /** Today's saved targets are still on their way. Typing before that could save over them. */
  loading: boolean;
  /** Nothing can be saved in the buyers' demo */
  readOnly?: boolean;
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
const dateText = (iso: string, how: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { ...how, timeZone: 'UTC' });
const dayName = (iso: string) => dateText(iso, { day: 'numeric', month: 'short' });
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


/** What is typed but not saved, by line, so changing floor loses nothing */
interface Typed {
  drafts: LineDrafts;
  nexts: Record<string, NextDraft>;
  units: Record<string, UnitDraft>;
  /** By floor and box: "Sew 2|totalMachines" */
  people: Record<string, string>;
  /** Lines added here. They reach every screen once their target is saved. */
  added: LineTargetConfig[];
}
const NOTHING: Typed = { drafts: {}, nexts: {}, units: {}, people: {}, added: [] };
type Part = 'lines' | 'finishing' | 'people';
/** Going to the dashboard and coming back keeps the unsaved work of this person and day. */
let kept: { key: string; typed: Typed; floor: PhysicalFloor } | null = null;

const without = <T,>(all: Record<string, T>, gone: (key: string) => boolean) => Object.fromEntries(Object.entries(all).filter(([k]) => !gone(k))) as Record<string, T>;

/** Everything the IE types once in the morning: line targets, iron and packing targets, machines and people. */
export const TargetPage: React.FC<Props> = ({ onlyFloor = null, startFloor = 'Sew 2', lines: savedLines, targets: allTargets, productions: allProductions, floorTotals, date, userId, userName, loading, readOnly = false, onSaveSetup, onSaveFloorManpower }) => {
  const root = useRef<HTMLDivElement>(null);
  // The buyers' demo has made-up records only, so there they are the ones to show.
  const [targets, productions] = useMemo(() => [allTargets, allProductions].map(list => (readOnly ? list.map(r => ({ ...r, isDemo: false })) : list)) as [LineTargetConfig[], ProductionEntryRecord[]], [allTargets, allProductions, readOnly]);
  const key = `${userId} ${date}`;
  const [typed, setTyped] = useState<Typed>(() => (kept?.key === key ? kept.typed : NOTHING));
  const [floor, setFloor] = useState<PhysicalFloor>(() => onlyFloor || (kept?.key === key ? kept.floor : startFloor));
  const [part, setPart] = useState<Part>('lines');
  useEffect(() => { kept = { key, typed, floor }; }, [key, typed, floor]);
  const { drafts, nexts, units, people, added } = typed;
  const change = (what: (t: Typed) => Partial<Typed>) => { setMessage(null); setProblem(null); setTyped(t => ({ ...t, ...what(t) })); };
  const [addingLine, setAddingLine] = useState(false);
  const [newLine, setNewLine] = useState('');
  const lines = useMemo(() => withAddedLines(savedLines, added), [savedLines, added]);
  const [message, setMessage] = useState<{ ok: boolean; text: string; undo?: () => void } | null>(null);
  const [problem, setProblem] = useState<SheetProblem | null>(null);
  // Good news leaves by itself. A problem stays until it is corrected or closed.
  useEffect(() => {
    if (!message?.ok) return;
    const timer = window.setTimeout(() => setMessage(null), message.undo ? 12000 : 7000);
    return () => window.clearTimeout(timer);
  }, [message]);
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
  const setIn = (ids: string[]) => ids.filter(id => savedToday(id)).length;
  const partsOf = (f: PhysicalFloor): Array<{ id: Part; label: string; done: boolean; note: string }> => {
    const ids = linesOf(f).map(l => l.id);
    const own = { id: 'lines' as Part, label: isDepartmentFloor(f) ? `${unitWord(f)}s` : 'Sewing lines', done: setIn(ids) > 0, note: `${setIn(ids)} of ${ids.length} set` };
    if (isDepartmentFloor(f)) return [own];
    const finishing = setIn(unitsOf(f));
    return [
      own,
      { id: 'finishing', label: 'Iron and packing', done: finishing === 2, note: finishing === 2 ? 'Set' : finishing === 1 ? '1 of 2 set' : 'Not set' },
      { id: 'people', label: 'Machines and people', done: Boolean(floorToday(f)), note: floorToday(f) ? 'Set' : 'Not set' }
    ];
  };

  // ---------- units with a typed hourly target ----------
  const unitDraft = (id: string): UnitDraft => {
    if (units[id]) return units[id];
    const last = real.filter(t => t.lineId === id && t.date <= date && t.dailyTargetPcs > 0).sort(newest)[0];
    return { hourly: last?.date === date ? String(last.hourlyTargetPcs) : '', hours: String(last?.date === date ? last.totalShiftHours : normalHours(id, date)) };
  };
  const setUnit = (id: string, now: Partial<UnitDraft>) => change(t => ({ units: { ...t.units, [id]: { ...unitDraft(id), ...now } } }));
  const digits = (v: string) => v.replace(/\D/g, '');

  // ---------- machines and people of the floor ----------
  const savedPeople = floorToday(floor);
  const lastPeople = floorTotals.filter(r => r.floor === floor && r.date < date).sort(newest)[0];
  // The number of machines hardly changes, so the last one is offered.
  const peopleBox = (k: PeopleKey) => people[`${floor}|${k}`] ?? (savedPeople ? String(savedPeople[k]) : k === 'totalMachines' && lastPeople ? String(lastPeople.totalMachines) : '');
  const count = (k: PeopleKey) => Number(peopleBox(k)) || 0;
  const peopleTouchedOn = (f: PhysicalFloor) => PEOPLE.some(([k]) => Boolean(people[`${f}|${k}`]));
  const peopleTouched = peopleTouchedOn(floor);

  // ---------- the last working day ----------
  const lastDay = real.filter(t => t.floor === floor && t.date < date && t.dailyTargetPcs > 0).sort(newest)[0]?.date;
  const fillFromLastDay = () => {
    const onDay = (id: string) => real.find(t => t.lineId === id && t.date === lastDay && t.dailyTargetPcs > 0);
    let filled = 0;
    const nextDrafts: LineDrafts = {};
    if (!dept) {
      floorLines.forEach(l => {
        const last = onDay(l.id);
        if (!last || savedToday(l.id) || (drafts[l.id] && isStarted(drafts[l.id]))) return;
        const jobs = jobsOf(last);
        // The job that ended the day goes on in the morning, for a normal day.
        nextDrafts[l.id] = [toDraft({ ...jobs[jobs.length - 1], hours: normalHours(l.id, date) })];
        filled += 1;
      });
    }
    const nextUnits: Record<string, UnitDraft> = {};
    unitIds.forEach(id => {
      const last = onDay(id);
      if (!last || savedToday(id) || units[id]?.hourly) return;
      nextUnits[id] = { hourly: String(last.hourlyTargetPcs), hours: String(normalHours(id, date)) };
      if (dept) filled += 1;
    });
    if (filled + Object.keys(nextUnits).length === 0) return setMessage({ ok: true, text: `Nothing to fill: everything that ran on ${dayName(lastDay!)} is set or typed already.` });
    change(t => ({ drafts: { ...t.drafts, ...nextDrafts }, units: { ...t.units, ...nextUnits } }));
    setMessage({ ok: true, text: `${filled} ${unit.toLowerCase()}${filled === 1 ? '' : 's'} filled from ${dayName(lastDay!)}. Correct what changed, then save.` });
  };

  const isStartedHere = (l: LineMasterItem) => Boolean(drafts[l.id]) && isStarted(drafts[l.id]);

  // ---------- one save for the whole floor ----------
  const saveAll = () => {
    setProblem(null);
    const linesToSave = dept ? [] : floorLines.filter(isStartedHere);
    // A line that is not running today can still have a next job.
    const waiting = dept ? [] : floorLines.filter(l => nexts[l.id] && !isStartedHere(l));
    const jobsHere = (l: LineMasterItem) => drafts[l.id] || startingDrafts(l.id, date, real);
    const nextOf = (l: LineMasterItem) => nexts[l.id] || startingNext(l.id, date, real, jobsHere(l));
    const unitsToSave = unitIds.filter(id => units[id] && units[id].hourly !== '');
    const fail = (text: string, at: Part, where: SheetProblem | null = null) => {
      setMessage({ ok: false, text: `${text} Nothing was saved.` });
      setPart(at);
      setProblem(where);
    };
    const failAt = (id: string, col: string, text: string) => fail(text, dept ? 'lines' : col === 'hourly' || col === 'hours' ? 'finishing' : 'people', { text, lineId: id, job: 0, col });

    const lineProblem = linesToSave.map(l => problemWithLine(l.id, drafts[l.id])).find(Boolean);
    if (lineProblem) return fail(lineProblem.text, 'lines', lineProblem);
    const nextProblem = [...linesToSave, ...waiting].map(l => problemWithNext(l.id, jobsHere(l), nextOf(l))).find(Boolean);
    if (nextProblem) return fail(nextProblem.text, 'lines', nextProblem);
    for (const id of unitsToSave) {
      const u = units[id];
      if (!(Number(u.hourly) > 0)) return failAt(id, 'hourly', `${lineDisplayName(id)}: the hourly target must be more than 0.`);
      const least = dept ? 1 : leastHours(id);
      if (!(Number(u.hours) >= least && Number(u.hours) <= 15)) return failAt(id, 'hours', `${lineDisplayName(id)}: hours must be from ${least} to 15.`);
    }
    if (peopleTouched) {
      const empty = PEOPLE.find(([k]) => peopleBox(k) === '');
      if (empty) return failAt(floor, empty[0], 'Machines and people: fill all five boxes (0 if none).');
      if (count('machinesRunning') > count('totalMachines')) return failAt(floor, 'machinesRunning', 'Machines running cannot be more than total machines.');
      if (count('operatorsOnHandwork') > count('operatorsPresent')) return failAt(floor, 'operatorsOnHandwork', 'Operators doing helper work cannot be more than operators present.');
    }
    if (linesToSave.length + waiting.length + unitsToSave.length === 0 && !peopleTouched) {
      setMessage({ ok: false, text: `Nothing new to save. ${dept ? 'Type an hourly target' : 'Type the people of a line'}, or fill from the last working day.` });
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
    change(t => ({
      drafts: without(t.drafts, k => linesToSave.some(l => l.id === k)),
      nexts: without(t.nexts, k => floorLines.some(l => l.id === k)),
      units: without(t.units, k => unitsToSave.includes(k)),
      people: peopleTouched ? without(t.people, k => k.startsWith(`${floor}|`)) : t.people
    }));
    if (readOnly) return;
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
    change(t => ({ added: [...t.added, { ...setupFromJobs({ lineId: id, floor, date }, []), dailyTargetPcs: 1 }] }));
    setNewLine('');
    setAddingLine(false);
    setMessage({ ok: true, text: `Line ${id} is added to ${floor}. Type its target and save, then everyone sees it.` });
  };

  const stopLine = (line: LineMasterItem) => {
    const before = savedToday(line.id);
    onSaveSetup({ ...setupFromJobs({ lineId: line.id, floor: line.floor, date }, []), nextJob: before?.nextJob });
    change(t => ({ drafts: without(t.drafts, k => k === line.id) }));
    if (readOnly) return;
    setMessage({ ok: true, text: `Line ${line.id} is taken off today's target.`, undo: before && (() => { onSaveSetup(before); setMessage({ ok: true, text: `Line ${line.id} has its target back.` }); }) });
  };

  const unsavedOn = (f: PhysicalFloor) => {
    const ownLines = isDepartmentFloor(f) ? [] : linesOf(f);
    return ownLines.filter(l => nexts[l.id] || isStartedHere(l)).length + unitsOf(f).filter(id => units[id]?.hourly).length + (peopleTouchedOn(f) ? 1 : 0);
  };
  const unsaved = unsavedOn(floor);
  const unsavedAnywhere = FLOORS.some(f => unsavedOn(f) > 0);
  // Closing the browser tab would lose what is typed, so the browser asks first.
  useEffect(() => {
    if (!unsavedAnywhere || readOnly) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [unsavedAnywhere, readOnly]);

  const discard = () => {
    const before = typed;
    const ids = [...floorLines.map(l => l.id), ...unitIds];
    change(t => ({
      drafts: without(t.drafts, k => ids.includes(k)), nexts: without(t.nexts, k => ids.includes(k)),
      units: without(t.units, k => ids.includes(k)), people: without(t.people, k => k.startsWith(`${floor}|`))
    }));
    setMessage({ ok: true, text: `What you typed for ${floor} is cleared.`, undo: () => { setTyped(before); setMessage(null); } });
  };

  // The sheet brings its own boxes into sight. These are the boxes of the other two parts.
  useEffect(() => {
    if (!problem || (part === 'lines' && !dept)) return;
    const timer = window.setTimeout(() => root.current?.querySelector<HTMLInputElement>(`[data-line="${problem.lineId}"][data-col="${problem.col}"]`)?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [problem]);
  const wrongBox = (id: string, col: string) => (problem?.lineId === id && problem.col === col) || undefined;

  const madeToday = (id: string) => productions.filter(p => p.lineId === id && p.date === date && !p.isDemo).reduce((a, p) => a + p.outputQty, 0);
  const lastTarget = (id: string) => real.filter(t => t.lineId === id && t.date < date && t.dailyTargetPcs > 0).sort(newest)[0];
  const sewingTarget = dept ? 0 : floorLines.reduce((a, l) => a + (savedToday(l.id)?.dailyTargetPcs || 0), 0);
  const plannedPeople = dept ? 0 : floorLines.reduce((s, l) => {
    const list = drafts[l.id] || startingDrafts(l.id, date, real);
    return s + (Number(list[0].operators) || 0) + (Number(list[0].helpers) || 0) + (Number(list[0].finishing) || 0);
  }, 0);
  const present = count('operatorsPresent') + count('helpersPresent');

  const unitTable = (
    <div className="tgs-units">
      <table>
        <thead>
          <tr><th className="tgs-text">{dept ? unit : 'Work'}</th><th>Hourly target, pcs</th><th>Hours</th><th>Day target</th><th>Last working day</th><th>Made so far</th></tr>
        </thead>
        <tbody>
          {unitIds.map(id => {
            const u = unitDraft(id);
            const last = lastTarget(id);
            const made = madeToday(id);
            const state = units[id]?.hourly ? { name: 'open', text: 'Not saved' } : savedToday(id) ? { name: 'saved', text: 'Saved' } : { name: 'idle', text: 'Not set' };
            const box = (col: 'hourly' | 'hours', label: string) => (
              <input inputMode="numeric" autoComplete="off" aria-label={`${label}, ${lineDisplayName(id)}`} data-line={id} data-col={col} aria-invalid={wrongBox(id, col)}
                value={u[col]} onFocus={e => e.target.select()} onChange={e => setUnit(id, { [col]: digits(e.target.value) })} />
            );
            return (
              <tr key={id} className={`tgs-${state.name}`}>
                <th scope="row"><b>{dept ? lineDisplayName(id) : lineDisplayName(id).replace(/ \d$/, '')}</b><span className="tgs-tag">{state.text}</span></th>
                <td data-title="Hourly target, pcs">{box('hourly', 'Hourly target')}</td>
                <td data-title="Hours">{box('hours', 'Hours')}</td>
                <td data-title="Day target"><strong>{show((Number(u.hourly) || 0) * (Number(u.hours) || 0))}</strong></td>
                <td data-title="Last working day">{last ? `${show(last.hourlyTargetPcs)} an hour` : '—'}</td>
                <td data-title="Made so far">{show(made)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!dept && <p>The sewing lines of {floor} are set to {show(sewingTarget)} pcs today. Iron and packing count for the whole floor.</p>}
    </div>
  );

  const share = (value: number, whole: number) => (whole > 0 ? Math.min(100, (value * 100) / whole) : 0);
  const peopleForm = (
    <div className="tgs-people-form">
      <div>
        {PEOPLE.map(([k, label]) => (
          <label key={k} className="tgs-field">
            <span>{label}</span>
            <input inputMode="numeric" autoComplete="off" data-line={floor} data-col={k} aria-invalid={wrongBox(floor, k)} value={peopleBox(k)} onFocus={e => e.target.select()}
              onChange={e => { const v = digits(e.target.value); change(t => ({ people: { ...t.people, [`${floor}|${k}`]: v } })); }} />
            <small>{lastPeople ? `${show(lastPeople[k])} on ${dayName(lastPeople.date)}` : 'No earlier number'}</small>
          </label>
        ))}
      </div>
      <dl>
        <div><dt>Machines running</dt><dd>{pct(count('machinesRunning'), count('totalMachines'))}</dd><i><b style={{ width: `${share(count('machinesRunning'), count('totalMachines'))}%` }} /></i><small>{show(count('machinesRunning'))} of {show(count('totalMachines'))}</small></div>
        <div><dt>People present against the line plan</dt><dd>{pct(present, plannedPeople)}</dd><i><b style={{ width: `${share(present, plannedPeople)}%` }} /></i><small>{show(present)} present, {show(plannedPeople)} set for the lines</small></div>
      </dl>
    </div>
  );

  const actions = (
    <div className="tgs-acts">
      {unsaved > 0 && <button type="button" className="tgs-plain" onClick={discard}><Icon d="M4 9h10a5 5 0 0 1 0 10H9M4 9l4-4M4 9l4 4" /><span>Clear typed</span></button>}
      {lastDay && <button type="button" className="tgs-fill" disabled={loading} onClick={fillFromLastDay}><Icon d="M8 8h11v12H8zM5 16V4h11" />Fill from {dayName(lastDay)}</button>}
      <button type="button" className="tgs-save" disabled={loading} onClick={saveAll}><Icon d="M5 12l5 5L20 7" />Save {floor}{unsaved > 0 && <b>{unsaved}</b>}</button>
    </div>
  );
  const floors = onlyFloor ? [onlyFloor] : FLOORS;

  return (
    <div className="tgs" ref={root}>
      <header className="tgs-head">
        <div>
          <h1>Target setting{onlyFloor ? `, ${onlyFloor}` : ''}</h1>
          <p>{dateText(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        {isDesktop && actions}
      </header>

      {floors.length > 1 && (
        <div className="tgs-floors" role="group" aria-label="Floor">
          {floors.map(f => {
            const parts = partsOf(f);
            const left = parts.filter(p => !p.done).length;
            const own = linesOf(f);
            const n = setIn(own.map(l => l.id));
            const pieces = own.reduce((a, l) => a + (savedToday(l.id)?.dailyTargetPcs || 0), 0);
            const open = unsavedOn(f);
            return (
              <button key={f} type="button" aria-pressed={floor === f} onClick={() => { setFloor(f); setPart('lines'); setMessage(null); setProblem(null); setAddingLine(false); }}>
                <span><b>{f}</b><em className={open > 0 ? 'open' : left === 0 ? 'done' : undefined}>{open > 0 ? `${open} not saved` : left === 0 ? 'Done' : `${left} left`}</em></span>
                <i><b style={{ width: `${share(n, own.length)}%` }} /></i>
                <span><small>{n} of {own.length} {unitWord(f).toLowerCase()}s</small><small>{show(pieces)} pcs</small></span>
              </button>
            );
          })}
        </div>
      )}

      <div className="tgs-body">
        {!dept && (
          <nav className="tgs-parts" aria-label="Parts of the morning sheet">
            {partsOf(floor).map(p => (
              <button key={p.id} type="button" aria-current={part === p.id ? 'true' : undefined} className={p.done ? 'done' : undefined} onClick={() => setPart(p.id)}>
                <Icon d={p.done ? 'M5 12l5 5L20 7' : 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z'} />{p.label}<small>{p.note}</small>
              </button>
            ))}
          </nav>
        )}
        {loading && <p className="tgs-wait" role="status">Reading today's saved targets. You can type as soon as they are here.</p>}
        <fieldset disabled={loading} className="tgs-part">
          {dept || part === 'finishing' ? unitTable : part === 'people' ? peopleForm : (
            <SewingTargetSheet
              key={floor} lines={floorLines} targets={real} productions={productions} date={date} drafts={drafts} nexts={nexts} wide={isDesktop} problem={problem}
              onDrafts={(id, list, next) => change(t => ({ drafts: { ...t.drafts, [id]: list }, nexts: next ? { ...t.nexts, [id]: next } : t.nexts }))}
              onStop={stopLine}
            >
              {addingLine ? (
                <form className="tgs-new" onSubmit={addLine}>
                  <input autoFocus autoComplete="off" maxLength={6} aria-label={`Name of the new line on ${floor}`} placeholder="R2" value={newLine} onChange={e => setNewLine(e.target.value.toUpperCase())} onKeyDown={e => { if (e.key === 'Escape') setAddingLine(false); }} />
                  <button type="submit">Add</button>
                  <button type="button" onClick={() => setAddingLine(false)}>Cancel</button>
                </form>
              ) : <button type="button" className="tgs-new-line" onClick={() => setAddingLine(true)}><Icon d="M12 5v14M5 12h14" />Add line</button>}
            </SewingTargetSheet>
          )}
        </fieldset>
      </div>

      {(message || !isDesktop) && (
        <div className="tgs-foot">
          {message && (
            <div role={message.ok ? 'status' : 'alert'} className={`tgs-message ${message.ok ? 'ok' : 'bad'}`}>
              <p>{message.text}</p>
              {message.undo && <button type="button" onClick={message.undo}>Undo</button>}
              <button type="button" aria-label="Close this message" onClick={() => setMessage(null)}><Icon d="M6 6l12 12M18 6L6 18" /></button>
            </div>
          )}
          {!isDesktop && actions}
        </div>
      )}
    </div>
  );
};
