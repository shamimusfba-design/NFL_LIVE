import React, { useEffect, useId, useMemo, useState } from 'react';
import type { IncidentCategory, IncidentRecord } from '../types';
import { lineDisplayName, nptCategoriesFor, nptName, unitWord } from '../data/masterData';
import { FIXES, NOT_KNOWN, NptDraft, OTHER_MACHINE, OTHER_REASON, RESPONSIBLES, cleanMachineNo, draftOf, isRepair, machineGroupsFor, reasonsFor, usualResponsible } from '../data/nptData';
import { OperatorList, cleanId, idKey, personOf } from '../services/operatorList';
import { dutyNames, nptDuties } from '../services/lineAlerts';

const card = 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const label = 'mb-1 block text-sm font-bold text-slate-700';
const field = 'h-12 w-full min-w-0 rounded-xl border-2 border-slate-300 bg-white px-3 text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none';
const chip = (on: boolean) => `min-h-[44px] rounded-xl border-2 px-3 text-sm font-black ${on ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:border-blue-500'}`;
const saveButton = 'min-h-[56px] w-full rounded-xl bg-blue-700 px-4 text-lg font-black text-white hover:bg-blue-800';

const whole = (v: string): number | null => (/^\d+$/.test(v.trim()) ? Number(v) : null);

/** The mechanics that can be chosen: people the manpower list calls mechanics, and those who already repaired something. */
export interface Mechanic { id: string; name: string }
export function knownMechanics(staff: OperatorList, incidents: IncidentRecord[]): Mechanic[] {
  const found = new Map<string, Mechanic>();
  [...staff.values()].filter(p => /mechanic|maintenance|technician/i.test(p.process)).forEach(p => found.set(idKey(p.id).toLowerCase(), { id: p.id, name: p.name }));
  incidents.forEach(i => {
    const key = (i.mechanicId ? idKey(i.mechanicId) : i.mechanicName || '').toLowerCase();
    if (key && i.mechanicName && !found.has(key)) found.set(key, { id: i.mechanicId || '', name: i.mechanicName });
  });
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const Choice: React.FC<{ id: string; title: string; value: string; onChange: (v: string) => void; empty: string; children: React.ReactNode }> = ({ id, title, value, onChange, empty, children }) => (
  <div>
    <label htmlFor={id} className={label}>{title}</label>
    <select id={id} value={value} onChange={e => onChange(e.target.value)} className={field}>
      <option value="">{empty}</option>
      {children}
    </select>
  </div>
);

const NumberField: React.FC<{ id: string; title: string; value: string; onChange: (v: string) => void; quick: number[]; unit?: string; children?: React.ReactNode }> = ({ id, title, value, onChange, quick, unit = '', children }) => (
  <div>
    <label htmlFor={id} className={label}>{title}</label>
    <div className="flex flex-wrap items-center gap-2">
      <input id={id} inputMode="numeric" autoComplete="off" value={value} onChange={e => onChange(e.target.value.replace(/\D/g, ''))} className="h-12 w-24 rounded-xl border-2 border-slate-300 bg-white px-2 text-center text-2xl font-black text-slate-900 focus:border-blue-600 focus:outline-none" />
      {quick.map(n => <button key={n} type="button" className={chip(whole(value) === n)} onClick={() => onChange(String(n))}>{n}{unit}</button>)}
      {children}
    </div>
  </div>
);

const MachineFields: React.FC<{ id: string; floor: string; type: string; no: string; onType: (v: string) => void; onNo: (v: string) => void }> = ({ id, floor, type, no, onType, onNo }) => {
  const groups = machineGroupsFor(floor);
  const listed = groups.some(g => g.machines.includes(type));
  const own = type === OTHER_MACHINE || (Boolean(type) && !listed);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <Choice id={`${id}-machine`} title="Machine" value={own ? OTHER_MACHINE : type} onChange={onType} empty="Choose the machine">
          {groups.map(g => <optgroup key={g.group} label={g.group}>{g.machines.map(m => <option key={m} value={m}>{m}</option>)}</optgroup>)}
        </Choice>
        {own && <input aria-label="Name of the machine" placeholder="Name of the machine" maxLength={60} value={type === OTHER_MACHINE ? '' : type} onChange={e => onType(e.target.value || OTHER_MACHINE)} className={`${field} mt-2`} />}
      </div>
      <div>
        <label htmlFor={`${id}-no`} className={label}>Machine number (optional)</label>
        <input id={`${id}-no`} autoComplete="off" autoCapitalize="characters" maxLength={30} value={no} onChange={e => onNo(e.target.value)} onBlur={() => onNo(cleanMachineNo(no))} placeholder="As written on the machine" className={field} />
      </div>
    </div>
  );
};

const ANOTHER = 'another';
const MechanicField: React.FC<{ id: string; mechanics: Mechanic[]; staff: OperatorList; value: Mechanic; onChange: (m: Mechanic) => void }> = ({ id, mechanics, staff, value, onChange }) => {
  const at = mechanics.findIndex(m => (value.id ? m.id === value.id : m.name === value.name));
  const [typing, setTyping] = useState(mechanics.length === 0 || (Boolean(value.name) && at < 0));
  return (
    <div>
      {mechanics.length > 0 && (
        <Choice id={id} title="Mechanic (optional)" value={typing ? ANOTHER : at < 0 ? '' : String(at)} empty="Choose the mechanic"
          onChange={v => { setTyping(v === ANOTHER); onChange(v === ANOTHER || v === '' ? { id: '', name: '' } : mechanics[Number(v)]); }}>
          {mechanics.map((m, i) => <option key={`${m.id} ${m.name}`} value={i}>{m.name}{m.id ? `, ID ${m.id}` : ''}</option>)}
          <option value={ANOTHER}>Another mechanic</option>
        </Choice>
      )}
      {typing && (
        <div className={`grid grid-cols-2 gap-2 ${mechanics.length > 0 ? 'mt-2' : ''}`}>
          <div>
            <label htmlFor={`${id}-id`} className={label}>Mechanic's ID</label>
            <input id={`${id}-id`} autoComplete="off" maxLength={30} value={value.id} onChange={e => { const typed = cleanId(e.target.value); const known = personOf(staff, typed); const before = personOf(staff, value.id); onChange({ id: known?.id || typed, name: known ? known.name : before && before.name === value.name ? '' : value.name }); }} className={field} />
          </div>
          <div>
            <label htmlFor={`${id}-name`} className={label}>Mechanic's name</label>
            <input id={`${id}-name`} autoComplete="off" maxLength={80} value={value.name} onChange={e => onChange({ ...value, name: e.target.value })} className={field} />
          </div>
        </div>
      )}
    </div>
  );
};

const Reason: React.FC<{ id: string; category: string; floor: string; machine: string; value: string; onChange: (v: string) => void }> = ({ id, category, floor, machine, value, onChange }) => {
  const reasons = reasonsFor(category, floor, machine);
  if (reasons.length === 0) return null;
  return (
    <Choice id={id} title={isRepair(category) ? 'Problem of the machine' : 'Reason'} value={value} onChange={onChange} empty={isRepair(category) ? 'Choose the problem' : 'Choose the reason'}>
      {/* A reason that was typed before there was a list stays as it is. */}
      {value && !reasons.includes(value) && <option value={value}>{value}</option>}
      {reasons.map(r => <option key={r} value={r}>{r}</option>)}
    </Choice>
  );
};

const Problem: React.FC<{ text: string | null }> = ({ text }) =>
  text ? <p role="alert" className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-sm font-bold text-red-800">{text}</p> : null;

interface NptFormProps {
  floor: string;
  /** People planned on the line today, 0 when unknown */
  manpower: number;
  mechanics: Mechanic[];
  staff: OperatorList;
  /** A saved entry that is being corrected */
  saved?: IncidentRecord;
  /** `before` is a saved entry as it was when the form was opened */
  onSave: (draft: NptDraft, before: NptDraft | null) => void;
  onCancel?: () => void;
}

/** One NPT: type, machine, reason, who answers for it, and how long. Used wherever an NPT is entered or corrected. */
export const NptForm: React.FC<NptFormProps> = ({ floor, manpower, mechanics, staff, saved, onSave, onCancel }) => {
  // A new entry and a correction can be open side by side, so their fields are named apart.
  const own = useId();
  const [start] = useState(() => (saved ? draftOf(saved) : null));
  const [category, setCategory] = useState<string>(start?.category || '');
  const [responsible, setResponsible] = useState(start?.responsible || '');
  const [machineType, setMachineType] = useState(start?.machineType || '');
  const [machineNo, setMachineNo] = useState(start?.machineNo || '');
  const [reason, setReason] = useState(start?.reason || '');
  const [description, setDescription] = useState(start?.description || '');
  // Not chosen by itself: "already over" rings nobody, so it must be meant.
  const [over, setOver] = useState<boolean | null>(start ? start.minutes !== null : null);
  const [minutes, setMinutes] = useState(start?.minutes != null ? String(start.minutes) : '');
  const [waited, setWaited] = useState(start?.waited != null ? String(start.waited) : '');
  const [people, setPeople] = useState(start ? String(start.people) : '');
  const [mechanic, setMechanic] = useState<Mechanic>({ id: start?.mechanicId || '', name: start?.mechanicName || '' });
  const [problem, setProblem] = useState<string | null>(null);
  const repair = isRepair(category);

  const chooseType = (id: string) => {
    setProblem(null);
    setCategory(id);
    setResponsible(usualResponsible(id));
    setReason('');
  };
  const chooseMachine = (type: string) => {
    setMachineType(type);
    if (reason && !reasonsFor(category, floor, type).includes(reason)) setReason('');
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const [m, p, w] = [whole(minutes), whole(people), whole(waited)];
    const wrong = !category ? 'Choose the NPT type.'
      : category === 'MACHINE_BREAKDOWN' && (!machineType || machineType === OTHER_MACHINE) ? (machineType ? 'Write the name of the machine.' : 'Choose the machine.')
      : reasonsFor(category, floor, machineType).length > 0 && !reason ? (repair ? `Choose the problem of the machine, or "${NOT_KNOWN}".` : `Choose the reason, or "${NOT_KNOWN}".`)
      : !responsible ? 'Choose who is responsible.'
      : (category === 'OTHER' || reason === OTHER_REASON) && !description.trim() ? 'Write in the description what happened.'
      : over === null ? 'Choose whether the line is stopped now or it is already over.'
      : over && !m ? 'Enter how many minutes were lost.'
      : over && m! > 600 ? 'Minutes cannot be more than 600.'
      : over && repair && w !== null && w > m! ? 'The waiting time cannot be longer than the lost minutes.'
      : !p ? 'Enter how many people stopped working.' : null;
    setProblem(wrong);
    if (wrong) return;
    onSave({
      category: category as IncidentCategory, responsible, machineType: repair && machineType !== OTHER_MACHINE ? machineType : '', machineNo: repair ? cleanMachineNo(machineNo) : '', reason, description: description.trim(), people: p!,
      minutes: over ? m : null, waited: repair ? (over ? w : start?.waited ?? null) : null,
      mechanicId: repair ? mechanic.id : '', mechanicName: repair ? mechanic.name.trim() : ''
    }, start);
  };

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className={`${card} space-y-3`}>
        <Choice id={`${own}type`} title="NPT type" value={category} onChange={chooseType} empty="Choose the type">
          {nptCategoriesFor(floor).map(c => <option key={c.id} value={c.id}>{nptName(c.id)}</option>)}
        </Choice>
        {repair && <MachineFields id={own} floor={floor} type={machineType} no={machineNo} onType={chooseMachine} onNo={setMachineNo} />}
        {category && <Reason id={`${own}reason`} category={category} floor={floor} machine={machineType} value={reason} onChange={setReason} />}
        {category && (
          <div>
            <Choice id={`${own}responsible`} title="Responsible" value={responsible} onChange={setResponsible} empty="Choose who is responsible">
              {RESPONSIBLES.map(r => <option key={r} value={r}>{r}</option>)}
            </Choice>
            {over !== true && responsible && <p className="mt-1 text-sm font-semibold text-slate-700">The alarm goes to {dutyNames(nptDuties(category, responsible))} of this floor.</p>}
          </div>
        )}
        <div>
          <label htmlFor={`${own}note`} className={label}>Description {category === 'OTHER' || reason === OTHER_REASON ? '' : '(optional)'}</label>
          <textarea id={`${own}note`} rows={2} maxLength={400} value={description} onChange={e => setDescription(e.target.value)} className={`${field} h-auto py-2`} />
        </div>
      </div>

      <div className={`${card} space-y-3`}>
        {!saved && (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={chip(over === false)} aria-pressed={over === false} onClick={() => { setOver(false); setProblem(null); }}>Stopped now, start clock</button>
            <button type="button" className={chip(over === true)} aria-pressed={over === true} onClick={() => { setOver(true); setProblem(null); }}>Already over</button>
          </div>
        )}
        {over && <NumberField id={`${own}minutes`} title="Minutes lost" value={minutes} onChange={setMinutes} quick={[5, 10, 15, 30, 60]} unit=" min" />}
        {over && repair && <NumberField id={`${own}waited`} title="Of these, minutes until the mechanic came (optional)" value={waited} onChange={setWaited} quick={[0, 5, 10]} unit=" min" />}
        {repair && (over || saved) && <MechanicField id={`${own}mechanic`} mechanics={mechanics} staff={staff} value={mechanic} onChange={setMechanic} />}
        <NumberField id={`${own}people`} title="People who stopped working" value={people} onChange={setPeople} quick={[1, 2, 5, 10]}>
          {manpower > 0 && <button type="button" className={chip(whole(people) === manpower)} onClick={() => setPeople(String(manpower))}>Whole line, {manpower}</button>}
        </NumberField>
      </div>
      <Problem text={problem} />
      <div className="flex gap-2">
        {onCancel && <button type="button" onClick={onCancel} className="min-h-[56px] shrink-0 rounded-xl border-2 border-slate-300 bg-white px-5 text-base font-black text-slate-800">Cancel</button>}
        <button type="submit" className={saveButton}>{saved ? 'Save correction' : over === false ? 'Start clock' : 'Save'}</button>
      </div>
    </form>
  );
};

/** What is said when a stoppage ends */
export interface NptEnd { reason: string; machineType: string; machineNo: string; mechanic: Mechanic; solution: string }

/** The line runs again. For a machine it asks what the problem was and who repaired it; the clock has already stopped. */
export const EndNptDialog: React.FC<{ incident: IncidentRecord; endedAt: number; me: Mechanic | null; mechanics: Mechanic[]; staff: OperatorList; onEnd: (end: NptEnd) => void; onCancel: () => void }> = ({ incident: i, endedAt, me, mechanics, staff, onEnd, onCancel }) => {
  const [start] = useState(() => draftOf(i));
  const [machineType, setMachineType] = useState(start.machineType);
  const [machineNo, setMachineNo] = useState(start.machineNo);
  const [reason, setReason] = useState(start.reason);
  const [mechanic, setMechanic] = useState<Mechanic>(start.mechanicName ? { id: start.mechanicId, name: start.mechanicName } : me || { id: '', name: '' });
  const [done, setDone] = useState('');
  const [note, setNote] = useState('');
  const repair = isRepair(i.category);
  const minutes = Math.max(0, Math.round((endedAt - i.startTimeMillis) / 60000));
  // The mechanic who holds the phone is not in the list yet on the first repair.
  const choices = useMemo(() => (mechanic.name && !mechanics.some(m => (mechanic.id ? m.id === mechanic.id : m.name === mechanic.name)) ? [mechanic, ...mechanics] : mechanics), [mechanics]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  return (
    <div role="dialog" aria-modal="true" aria-label="Running again" className="fixed inset-0 z-[88] overflow-y-auto bg-slate-950/70 p-2 text-slate-900 sm:p-6">
      <form className="mx-auto max-w-xl space-y-3 rounded-2xl bg-slate-100 p-4 shadow-2xl"
        onSubmit={e => { e.preventDefault(); onEnd({ reason, machineType: machineType === OTHER_MACHINE ? '' : machineType, machineNo: cleanMachineNo(machineNo), mechanic: { ...mechanic, name: mechanic.name.trim() }, solution: [done, note.trim()].filter(Boolean).join('. ') }); }}>
        <div>
          <h2 className="text-xl font-black">{unitWord(i.floor)} {lineDisplayName(i.lineId).replace(/^(Table|Machine) /, '')} runs again</h2>
          <p className="text-base font-bold text-slate-700">{nptName(i.category)}, stopped for {minutes} min. The clock has stopped.</p>
        </div>
        <div className={`${card} space-y-3`}>
          {repair && <MachineFields id="end" floor={i.floor} type={machineType} no={machineNo} onType={setMachineType} onNo={setMachineNo} />}
          <Reason id="end-reason" category={i.category} floor={i.floor} machine={machineType} value={reason} onChange={setReason} />
          {repair && <MechanicField id="end-mechanic" mechanics={choices} staff={staff} value={mechanic} onChange={setMechanic} />}
          {repair && (
            <Choice id="end-done" title="What was done (optional)" value={done} onChange={setDone} empty="Choose what was done">
              {FIXES.map(f => <option key={f} value={f}>{f}</option>)}
            </Choice>
          )}
          <div>
            <label htmlFor="end-note" className={label}>{repair ? 'Note (optional)' : 'What was done (optional)'}</label>
            <textarea id="end-note" rows={2} maxLength={400} value={note} onChange={e => setNote(e.target.value)} className={`${field} h-auto py-2`} />
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} className="min-h-[56px] shrink-0 rounded-xl border-2 border-slate-300 bg-white px-4 text-base font-black text-slate-800">Still stopped</button>
          <button type="submit" className="min-h-[56px] w-full rounded-xl bg-emerald-800 px-4 text-lg font-black text-white">Save, running again</button>
        </div>
      </form>
    </div>
  );
};
