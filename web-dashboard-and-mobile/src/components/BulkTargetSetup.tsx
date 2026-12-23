import React, { useEffect, useMemo, useState } from 'react';
import { LineMasterItem, LineTargetConfig, FloorManpowerRecord, PhysicalFloor, ProductionEntryRecord } from '../types';
import { isDepartmentFloor, lineDisplayName, unitWord, isFinishingUnit, finishingUnitId, floorMatches } from '../data/masterData';
import { LineDrafts, SewingTargetSheet, isStarted, problemWithLine, setupOfLine, startingDrafts, toDraft } from './SewingTargetSheet';
import { jobsOf, setupFromJobs } from '../services/lineJobs';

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

const box = 'h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-base font-bold text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500';
const panel = 'rounded-xl border border-slate-200 bg-white p-4';

/** Everything the IE types once in the morning: line targets, iron and packing targets, machines and people. */
export const BulkTargetSetup: React.FC<Props> = ({ onlyFloor = null, lines, targets, productions, floorTotals, date, userName, onSaveSetup, onSaveFloorManpower }) => {
  const [floor, setFloor] = useState<PhysicalFloor>(onlyFloor || 'Sew 2');
  // What is typed but not saved, by line, so changing floor loses nothing
  const [drafts, setDrafts] = useState<LineDrafts>({});
  const [units, setUnits] = useState<Record<string, UnitDraft>>({});
  const [people, setPeople] = useState<Record<string, string>>({});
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
    return { hourly: last?.date === date ? String(last.hourlyTargetPcs) : '', hours: String(last?.totalShiftHours || 8) };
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
        // The job that ended the day goes on in the morning, for the whole day.
        next[l.id] = [toDraft({ ...jobs[jobs.length - 1], hours: jobs.reduce((a, j) => a + j.hours, 0) })];
        filled += 1;
      });
      setDrafts(prev => ({ ...prev, ...next }));
    }
    const nextUnits: Record<string, UnitDraft> = {};
    unitIds.forEach(id => {
      const last = onDay(id);
      if (!last || savedToday(id) || units[id]?.hourly) return;
      nextUnits[id] = { hourly: String(last.hourlyTargetPcs), hours: String(last.totalShiftHours || 8) };
      if (dept) filled += 1;
    });
    setUnits(prev => ({ ...prev, ...nextUnits }));
    setMessage({ ok: true, text: `${filled} ${unit.toLowerCase()}${filled === 1 ? '' : 's'} filled from ${dayName(lastDay!)}. Correct what changed, then save.` });
  };

  // ---------- one save for the whole floor ----------
  const saveAll = () => {
    const linesToSave = dept ? [] : floorLines.filter(l => drafts[l.id] && isStarted(drafts[l.id]));
    const unitsToSave = unitIds.filter(id => units[id] && units[id].hourly !== '');
    const fail = (text: string) => setMessage({ ok: false, text: `${text} Nothing was saved.` });

    const lineProblem = linesToSave.map(l => problemWithLine(l.id, drafts[l.id])).find(Boolean);
    if (lineProblem) return fail(lineProblem);
    for (const id of unitsToSave) {
      const u = units[id];
      if (!(Number(u.hourly) > 0)) return fail(`${lineDisplayName(id)}: the hourly target must be more than 0.`);
      if (!(Number(u.hours) >= 1 && Number(u.hours) <= 15)) return fail(`${lineDisplayName(id)}: hours must be from 1 to 15.`);
    }
    if (peopleTouched) {
      if (PEOPLE.some(([k]) => peopleBox(k) === '')) return fail('Machines and people: fill all five boxes (0 if none).');
      if (count('machinesRunning') > count('totalMachines')) return fail('Machines running cannot be more than total machines.');
      if (count('operatorsOnHandwork') > count('operatorsPresent')) return fail('Operators doing helper work cannot be more than operators present.');
    }
    if (linesToSave.length + unitsToSave.length === 0 && !peopleTouched) {
      setMessage({ ok: false, text: 'Nothing new to save. Type the people of a line, or fill from the last working day.' });
      return;
    }

    linesToSave.forEach(l => onSaveSetup(setupOfLine(l, date, drafts[l.id])));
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
    setUnits(prev => without(prev, k => unitsToSave.includes(k)));
    if (peopleTouched) setPeople(prev => without(prev, k => k.startsWith(`${floor}|`)));
    const parts = [
      linesToSave.length > 0 && `${linesToSave.length} line${linesToSave.length === 1 ? '' : 's'}`,
      unitsToSave.length > 0 && unitsToSave.map(lineDisplayName).join(', '),
      peopleTouched && 'machines and people'
    ].filter(Boolean);
    setMessage({ ok: true, text: `Saved for ${floor}: ${parts.join(', ')}.` });
  };

  const stopLine = (line: LineMasterItem) => {
    onSaveSetup(setupFromJobs({ lineId: line.id, floor: line.floor, date }, []));
    setDrafts(prev => { const next = { ...prev }; delete next[line.id]; return next; });
    setMessage({ ok: true, text: `Line ${line.id} is taken off today's target.` });
  };

  const unitTotal = dept ? unitIds.reduce((a, id) => a + (Number(unitDraft(id).hourly) || 0) * (Number(unitDraft(id).hours) || 0), 0) : 0;
  const plannedPeople = dept ? 0 : floorLines.reduce((s, l) => {
    const list = drafts[l.id] || startingDrafts(l.id, date, real);
    return s + (Number(list[0].operators) || 0) + (Number(list[0].helpers) || 0) + (Number(list[0].finishing) || 0);
  }, 0);
  const unsaved = (dept ? 0 : floorLines.filter(l => drafts[l.id] && isStarted(drafts[l.id])).length) + unitIds.filter(id => units[id]?.hourly).length + (peopleTouched ? 1 : 0);

  const unitBoxes = (
    <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {unitIds.map(id => {
        const u = unitDraft(id);
        return (
          <fieldset key={id} className="grid grid-cols-[1fr_72px] gap-2">
            <legend className="mb-1 text-sm font-black text-slate-900">{lineDisplayName(id)}{savedToday(id) && !units[id] ? <span className="ml-2 text-[11px] font-bold text-emerald-800">Saved</span> : null}</legend>
            <label><span className="mb-0.5 block text-[11px] font-bold text-slate-600">Hourly target, pcs</span>
              <input inputMode="numeric" value={u.hourly} onChange={e => setUnit(id, { hourly: digits(e.target.value) })} className={box} /></label>
            <label><span className="mb-0.5 block text-[11px] font-bold text-slate-600">Hours</span>
              <input inputMode="numeric" value={u.hours} onChange={e => setUnit(id, { hours: digits(e.target.value) })} className={box} /></label>
          </fieldset>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-3">
      <div className={panel}>
        <h3 className="text-base font-black text-slate-900">Morning target sheet, {dayName(date)}</h3>
        <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6" role="group" aria-label="Floor">
          {(onlyFloor ? [onlyFloor] : FLOORS).map(f => {
            const checks = checksOf(f);
            const left = checks.filter(c => !c.done).length;
            return (
              <button key={f} type="button" aria-pressed={floor === f} onClick={() => { setFloor(f); setMessage(null); }}
                className={`rounded-lg border-2 px-2 py-2 text-left text-sm font-black ${floor === f ? 'border-[#1565C0] bg-[#1565C0] text-white' : 'border-slate-200 bg-white text-slate-900'}`}>
                {f}<span className={`block text-[11px] font-bold ${floor === f ? 'text-white' : left === 0 ? 'text-emerald-800' : 'text-orange-800'}`}>{left === 0 ? 'Done' : `${left} left`}</span>
              </button>
            );
          })}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm font-bold">
          {checksOf(floor).map(c => <li key={c.label} className={c.done ? 'text-emerald-800' : 'text-orange-800'}>{c.done ? '✓' : '○'} {c.label}</li>)}
        </ul>
        {lastDay && (
          <button type="button" onClick={fillFromLastDay} className="mt-3 min-h-[44px] rounded-lg bg-[#0A2558] px-4 text-sm font-black text-white hover:bg-blue-900">Fill from {dayName(lastDay)}, the last working day</button>
        )}
      </div>

      {dept ? (
        <div className={panel}>
          <h3 className="text-base font-black text-slate-900">{floor}: hourly target of each {unit.toLowerCase()}</h3>
          <p className="mt-1 text-sm font-bold text-slate-700">Total for the day: {unitTotal.toLocaleString('en-US')} pcs</p>
          {unitBoxes}
        </div>
      ) : (
        <>
          <SewingTargetSheet
            lines={floorLines} targets={real} productions={productions} date={date} drafts={drafts} wide={isDesktop}
            onDrafts={(id, list) => { setMessage(null); setDrafts(prev => ({ ...prev, [id]: list })); }}
            onStop={stopLine}
          />
          <p className="text-xs text-slate-600">
            Hourly target = people x 60 x target % / SMV, in whole pieces. Jobs of one line run one after another, so give each job its own hours.
            Total input is all pieces given to the line for that job. Earlier output is only for a job that was already running before it was first entered here.
          </p>
          <div className="grid gap-3 lg:grid-cols-[2fr_3fr]">
            <div className={panel}>
              <h3 className="text-base font-black text-slate-900">Iron and packing, whole floor</h3>
              {unitBoxes}
            </div>
            <div className={panel}>
              <h3 className="text-base font-black text-slate-900">Machines and people, whole floor</h3>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {PEOPLE.map(([k, label]) => (
                  <label key={k}><span className="mb-0.5 block text-[11px] font-bold text-slate-600">{label}</span>
                    <input inputMode="numeric" value={peopleBox(k)} onChange={e => { setMessage(null); const v = digits(e.target.value); setPeople(prev => ({ ...prev, [`${floor}|${k}`]: v })); }} className={box} /></label>
                ))}
              </div>
              <p className="mt-3 text-sm text-slate-800">
                Machines running <b>{pct(count('machinesRunning'), count('totalMachines'))}</b>.
                Present <b>{count('operatorsPresent') + count('helpersPresent')}</b> of <b>{plannedPeople}</b> people set for the lines.
              </p>
            </div>
          </div>
        </>
      )}

      <div className="sticky bottom-0 z-30 space-y-2 rounded-xl border border-slate-300 bg-white p-3 shadow-lg">
        {message && <p role={message.ok ? 'status' : 'alert'} className={`rounded-lg px-3 py-2 text-sm font-bold text-white ${message.ok ? 'bg-emerald-800' : 'bg-red-800'}`}>{message.text}</p>}
        <button type="button" onClick={saveAll} className="min-h-[48px] w-full rounded-lg bg-[#1565C0] text-base font-black text-white hover:bg-blue-800">
          Save {floor}{unsaved > 0 ? `, ${unsaved} change${unsaved === 1 ? '' : 's'}` : ''}
        </button>
      </div>
    </div>
  );
};
