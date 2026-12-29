import React, { useEffect, useMemo, useState } from 'react';
import { OperatorDraft, defectsLeft, operatorDrafts, problemWithOperators, toOperators } from '../services/defectOperators';
import {
  DefectiveOperatorItem, IncidentCategory, IncidentRecord, LineMasterItem, LineTargetConfig, PhysicalFloor,
  ProductionEntryRecord, QualityEntryRecord, UserAccount
} from '../types';
import {
  HourOption, QualityKind, STANDARD_DEFECT_TYPES, aqlAcceptNumber, getBangladeshTodayIso, hourNoOfSlot, hourOptionsForLine,
  isDepartmentFloor, isFinishingUnit, leastHours, lineDisplayName, lineShiftType, normalHours, nptCategoriesFor, nptName, qualityKindOf, SEWING_FLOORS
} from '../data/masterData';
import { EntryModuleId, canUseEntryModule } from '../data/entryModules';
import { EntryNeeds } from '../services/firebaseLiveSync';
import { deviceKey } from '../services/demoMode';
import { OperatorList, idKey, isUnknownId, personOf, withId, asInList } from '../services/operatorList';
import { PlannedJob, expectedJobAt, jobInHour, jobsOf, sameJob, withInput } from '../services/lineJobs';

type Job = 'OUTPUT' | 'IRON' | 'PACK' | 'INLINE' | 'END' | 'AUDIT' | 'NPT';

/** Each person sees only the jobs their access allows, named the way the factory names them. */
const JOBS: Array<{ id: Job; label: string; who: string; module: EntryModuleId }> = [
  { id: 'OUTPUT', label: 'Production', who: 'Reporter', module: 'PRODUCTION' },
  { id: 'IRON', label: 'Iron', who: 'Reporter', module: 'FINISHING' },
  { id: 'PACK', label: 'Packing', who: 'Reporter', module: 'FINISHING' },
  { id: 'INLINE', label: 'In line', who: 'Line quality', module: 'DHU' },
  { id: 'END', label: 'End line', who: 'Finishing quality', module: 'DHU' },
  { id: 'AUDIT', label: 'Audit', who: 'Audit QI', module: 'AUDIT' },
  { id: 'NPT', label: 'NPT', who: 'IE', module: 'NPT' }
];

/** Where the page opens the first time, before the person has chosen anything */
const usualJob = (u: UserAccount): Job | undefined =>
  u.role === 'AUDITOR' ? 'AUDIT' : u.role === 'IE' ? 'NPT' : /finish/i.test(u.designation || '') ? 'END' : undefined;

const MEMORY_KEY = deviceKey('nfl_quick_entry');
const HOURS_KEY = deviceKey('nfl_quick_hours');
const AUDIT_SAMPLES = [32, 50, 80, 125];
const COMMON_DEFECTS = 8;

type NewProduction = Omit<ProductionEntryRecord, 'id' | 'submissionId' | 'timestamp' | 'revision'>;
type NewQuality = Omit<QualityEntryRecord, 'id' | 'submissionId' | 'timestamp' | 'revision'>;
type NewIncident = Omit<IncidentRecord, 'id' | 'startTimeMillis' | 'status'>;

interface QuickEntryProps {
  user: UserAccount;
  lines: LineMasterItem[];
  lockedFloor: PhysicalFloor | null;
  targets: LineTargetConfig[];
  productions: ProductionEntryRecord[];
  /** Every kind of quality record, in-line ones included */
  qualities: QualityEntryRecord[];
  incidents: IncidentRecord[];
  onSaveProduction: (entry: NewProduction) => void;
  onSaveQuality: (entry: NewQuality) => void;
  onSaveSetup: (setup: LineTargetConfig) => void;
  /** Without minutes the line is stopped now and the clock runs; with minutes the stoppage is already over. */
  onSaveNpt: (incident: NewIncident, minutes: number | null) => void;
  onResolveNpt: (id: string, by: string, note: string) => void;
  onOpenTarget: () => void;
  /** The factory's manpower list, for the names of the operators */
  staff: OperatorList;
  readOnlyDemo: boolean;
  /** Entries the server refused, so the page must not say they were saved */
  refused?: string[];
  onRefusedSeen?: () => void;
  /** How many entries are still waiting on this phone for the connection */
  unsent?: number;
  /** The hours already saved here are not known yet */
  loading?: boolean;
  /** Why the cloud does not say what is saved, when that is known */
  trouble?: string | null;
  /** Asks the cloud whether somebody has saved these hours already */
  onCheckSaved?: (hours: { productions: ProductionEntryRecord[]; qualities: QualityEntryRecord[] }) => Promise<'free' | 'taken' | 'unknown'>;
  /** Tells which lines and which records this page needs */
  onLook?: (look: { lineIds: string[]; needs: EntryNeeds; key: string }) => void;
  onClose: () => void;
}

const bigInput = 'h-16 w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-center text-3xl font-black text-slate-900 focus:border-blue-600 focus:outline-none';
const textInput = 'h-12 w-full min-w-0 rounded-xl border-2 border-slate-300 bg-white px-3 text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none';
const label = 'mb-1 block text-sm font-bold text-slate-700';
const card = 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const chip = (on: boolean) => `min-h-[44px] rounded-xl border-2 px-3 text-sm font-black ${on ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:border-blue-500'}`;
const saveButton = 'h-14 w-full rounded-xl bg-blue-700 text-lg font-black text-white hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-600';

/** How many hours are worked on `date`, as chosen on this device: one number for a floor and one for each of its shifts */
interface HoursChoice { date: string; floors: Record<string, number> }

/** null when the box is empty or is not a whole number of pieces */
const whole = (v: string): number | null => (/^\d+$/.test(v.trim()) ? Number(v) : null);

const NumberBox: React.FC<{ id: string; title: string; value: string; onChange: (v: string) => void; hint?: string }> = ({ id, title, value, onChange, hint }) => (
  <div>
    <label htmlFor={id} className={label}>{title}</label>
    <input id={id} inputMode="numeric" autoComplete="off" value={value} onChange={e => onChange(e.target.value.replace(/\D/g, ''))} className={bigInput} />
    {hint && <p className="mt-1 text-xs font-semibold text-slate-600">{hint}</p>}
  </div>
);

const Problem: React.FC<{ text: string | null }> = ({ text }) =>
  text ? <p role="alert" className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-sm font-bold text-red-800">{text}</p> : null;

const OutputForm: React.FC<{ title: string; saved?: ProductionEntryRecord; target: number; onSave: (qty: number) => void }> = ({ title, saved, target, onSave }) => {
  const [qty, setQty] = useState(saved ? String(saved.outputQty) : '');
  const n = whole(qty);
  return (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (n !== null) onSave(n); }}>
      <div className={card}>
        <NumberBox id="qe-output" title={title} value={qty} onChange={setQty} hint={target > 0 ? `Hourly target ${target}` : 'No target set for today'} />
        <div className="mt-3 flex flex-wrap gap-2">
          {target > 0 && <button type="button" className={chip(n === target)} onClick={() => setQty(String(target))}>Same as target, {target}</button>}
          <button type="button" className={chip(n === 0)} onClick={() => setQty('0')}>No output, 0</button>
        </div>
      </div>
      <button type="submit" disabled={n === null} className={saveButton}>{saved ? 'Save correction' : 'Save'}</button>
    </form>
  );
};

interface FloorRow { lineId: string; saved?: ProductionEntryRecord; closed: boolean; missing: boolean; jobs: PlannedJob[]; job?: PlannedJob; typed: string }

/** One hour of a whole floor on one page: a number for each line, saved together. */
const FloorSheet: React.FC<{ rows: FloorRow[]; hourName: string; onType: (lineId: string, v: string) => void; onJob: (lineId: string, j: PlannedJob) => void; onSave: (rows: FloorRow[]) => void }> = ({ rows, hourName, onType, onJob, onSave }) => {
  const [showIdle, setShowIdle] = useState(false);
  const anyTarget = rows.some(r => r.job);
  const idle = (r: FloorRow) => anyTarget && !r.job && !r.saved && !r.typed;
  const shown = showIdle ? rows : rows.filter(r => !idle(r));
  const hidden = rows.filter(idle).length;
  const changed = rows.filter(r => !r.closed && whole(r.typed) !== null && whole(r.typed) !== r.saved?.outputQty);
  // Enter goes to the next line, so the number keyboard can stay open.
  const next = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const boxes = Array.from(e.currentTarget.form!.querySelectorAll('input'));
    const after = boxes[boxes.indexOf(e.currentTarget) + 1];
    if (after) after.focus(); else e.currentTarget.blur();
  };
  return (
    <form onSubmit={e => { e.preventDefault(); if (changed.length > 0) onSave(changed); }}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map(r => (
          <div key={r.lineId} className={`flex items-center gap-3 rounded-xl border-2 bg-white px-3 py-1.5 ${r.saved ? 'border-emerald-700' : r.missing ? 'border-orange-600' : 'border-slate-300'}`}>
            <div className="min-w-0 flex-1">
              <label htmlFor={`qe-${r.lineId}`} className="block text-lg font-black leading-tight">{r.lineId}</label>
              {r.jobs.length > 1 && !r.closed ? (
                <select aria-label={`Job of line ${r.lineId}`} value={r.jobs.indexOf(r.job!)} onChange={e => onJob(r.lineId, r.jobs[Number(e.target.value)])} className="h-9 w-full rounded-lg border border-slate-400 bg-white px-1 text-xs font-bold">
                  {r.jobs.map((j, i) => <option key={i} value={i}>{[j.jobNo, j.styleNo || j.item].filter(Boolean).join(', ')}</option>)}
                </select>
              ) : null}
              <p className="text-xs font-semibold text-slate-600">{r.job ? `Target ${r.job.hourly}` : 'No target today'}{r.saved && !r.closed && whole(r.typed) !== r.saved.outputQty ? `, saved ${r.saved.outputQty}` : ''}</p>
            </div>
            {r.closed
              ? <p className="w-24 text-center text-2xl font-black text-emerald-900">{r.saved!.outputQty}</p>
              : <input id={`qe-${r.lineId}`} inputMode="numeric" enterKeyHint="next" autoComplete="off" value={r.typed} onKeyDown={next} onChange={e => onType(r.lineId, e.target.value.replace(/\D/g, ''))}
                  className="h-12 w-24 shrink-0 scroll-mb-28 rounded-xl border-2 border-slate-300 bg-white px-1 text-center text-2xl font-black text-slate-900 focus:border-blue-600 focus:outline-none" />}
          </div>
        ))}
      </div>
      {hidden > 0 && <button type="button" onClick={() => setShowIdle(v => !v)} className="mt-2 min-h-[44px] text-sm font-black text-blue-700 underline">{showIdle ? 'Hide lines without a target' : `Show ${hidden} ${hidden === 1 ? 'line' : 'lines'} without a target`}</button>}
      {rows.some(r => r.closed) && <p className="mt-2 text-sm font-semibold text-slate-700">A saved number in green is closed. If it is wrong, tell IE or Admin the right number.</p>}
      <div className="sticky bottom-0 -mx-3 mt-2 bg-slate-100 px-3 py-3">
        <button type="submit" disabled={changed.length === 0} className={saveButton}>{changed.length === 0 ? `Type the pieces of the ${hourName}` : `Save ${changed.length} ${changed.length === 1 ? 'line' : 'lines'}, ${hourName}`}</button>
      </div>
    </form>
  );
};

/** Pieces that have gone into the line for the running job. It is one running total, not an hourly number. */
const InputTotal: React.FC<{ lineJob: PlannedJob; onSave: (qty: number) => void }> = ({ lineJob, onSave }) => {
  const [qty, setQty] = useState(lineJob.inputQty ? String(lineJob.inputQty) : '');
  const n = whole(qty);
  return (
    <form className={`${card} mt-3`} onSubmit={e => { e.preventDefault(); if (n !== null) onSave(n); }}>
      <label htmlFor="qe-input" className={label}>Total input so far, job {lineJob.jobNo}</label>
      <div className="flex gap-2">
        <input id="qe-input" inputMode="numeric" autoComplete="off" value={qty} onChange={e => setQty(e.target.value.replace(/\D/g, ''))} className={textInput} />
        <button type="submit" disabled={n === null || n === lineJob.inputQty} className="h-12 shrink-0 rounded-xl bg-nfl-nav px-4 text-sm font-black text-white disabled:bg-slate-300 disabled:text-slate-600">Save input</button>
      </div>
      <p className="mt-1 text-xs font-semibold text-slate-600">Change it only when new input goes into the line.</p>
    </form>
  );
};

/** How a person likes the defect list. Kept on the device for each person, because phones are shared. */
interface DefectView { columns: 1 | 2; typed: boolean }
const defectViewKey = (userId: string) => `nfl_quick_defects_${userId}`;
function readDefectView(userId: string): DefectView {
  try {
    const kept = JSON.parse(localStorage.getItem(defectViewKey(userId)) || '{}') || {};
    return { columns: kept.columns === 1 ? 1 : 2, typed: kept.typed === true };
  } catch {
    return { columns: 2, typed: false };
  }
}

/** Two choices in plain sight at the top of the page, for the jobs with a defect list. */
const DefectChoices: React.FC<{ view: DefectView; onChange: (change: Partial<DefectView>) => void }> = ({ view, onChange }) => {
  const pair = (title: string, choices: [string, boolean, Partial<DefectView>][]) => (
    <div role="group" aria-label={title}>
      <p className="mb-1 text-xs font-bold text-slate-700">{title}</p>
      <div className="grid grid-cols-2 overflow-hidden rounded-xl border-2 border-slate-300 bg-white">
        {choices.map(([name, on, change]) => (
          <button key={name} type="button" aria-pressed={on} onClick={() => onChange(change)} className={`min-h-[44px] px-1 text-xs font-black leading-tight sm:text-sm ${on ? 'bg-blue-700 text-white' : 'text-slate-800'}`}>{name}</button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="mt-3 grid grid-cols-2 gap-2">
      {pair('Defect columns', [['Single', view.columns === 1, { columns: 1 }], ['Double', view.columns === 2, { columns: 2 }]])}
      {pair('Defect quantity', [['Click', !view.typed, { typed: false }], ['Manual entry', view.typed, { typed: true }]])}
    </div>
  );
};

interface QualityFormProps {
  view: DefectView;
  kind: QualityKind;
  saved?: QualityEntryRecord;
  /** This hour's output, offered as the checked quantity of the end line */
  output: number | null;
  /** Defect names in the order this line uses them most */
  defectNames: string[];
  operators: DefectiveOperatorItem[];
  /** Everybody in the factory with their ID. Empty as long as nobody has loaded the list. */
  staff: OperatorList;
  onSave: (values: Pick<NewQuality, 'checkedGarments' | 'defectiveGarments' | 'defects' | 'totalDefects' | 'defectiveOperators' | 'defectSent' | 'defectReceived' | 'spotSent' | 'spotReceived' | 'auditResult' | 'lotSize'>) => void;
}

const nobody = (defectType: string): OperatorDraft => ({ defectType, employeeId: '', name: '', process: '', defects: '' });
const nameKey = (o: { name: string; process: string }) => `${o.name}|${o.process}`.trim().toLowerCase();
const personKey = (o: { employeeId?: string; name: string; process: string }) => (o.employeeId ? `${idKey(o.employeeId)}|${nameKey(o)}` : nameKey(o));

const QualityForm: React.FC<QualityFormProps> = ({ view, kind, saved, output, defectNames, operators, staff, onSave }) => {
  const start = (v?: number) => (v ? String(v) : '');
  const [checked, setChecked] = useState(saved ? String(saved.checkedGarments) : kind === 'AUDIT' ? String(AUDIT_SAMPLES[0]) : '');
  const [defective, setDefective] = useState(saved ? String(saved.defectiveGarments) : '');
  const [lot, setLot] = useState(start(saved?.lotSize));
  const [counts, setCounts] = useState<Record<string, number>>(() => Object.fromEntries((saved?.defects || []).map(d => [d.defectType, d.count])));
  const [showAll, setShowAll] = useState(false);
  const [people, setPeople] = useState<OperatorDraft[]>(() => operatorDrafts(saved?.defectiveOperators, (saved?.defects || []).filter(d => d.count > 0).map(d => d.defectType)));
  const [moves, setMoves] = useState({ defectSent: start(saved?.defectSent), defectReceived: start(saved?.defectReceived), spotSent: start(saved?.spotSent), spotReceived: start(saved?.spotReceived) });
  const pieces = whole(checked) ?? 0;
  const bad = whole(defective);
  const accept = aqlAcceptNumber(pieces);
  const over = bad !== null && bad > accept;
  const [failByHand, setFailByHand] = useState(kind === 'AUDIT' && saved?.auditResult === 'FAIL' && saved.defectiveGarments <= aqlAcceptNumber(saved.checkedGarments));
  const [problem, setProblem] = useState<string | null>(null);

  const totalDefects = Object.values(counts).reduce((a, c) => a + c, 0);
  const shownDefects = showAll ? defectNames : defectNames.filter((d, i) => i < COMMON_DEFECTS || d in counts);
  /** A defect that is taken away leaves its typed operators, and they ask for the right defect. */
  const freeOperators = (name: string) => setPeople(prev => prev.filter(p => p.defectType !== name || p.employeeId || p.name.trim() || p.process.trim()).map(p => (p.defectType === name ? { ...p, defectType: '' } : p)));
  const setCount = (name: string, count: number) => {
    setProblem(null);
    setCounts(prev => ({ ...prev, [name]: count }));
    // Every defect brings a row for its operator.
    if (count > 0 && !people.some(p => p.defectType === name)) setPeople(prev => [...prev, nobody(name)]);
  };
  const add = (name: string, by: number) => {
    const count = Math.max(0, (counts[name] || 0) + by);
    setCount(name, count);
    if (count === 0) freeOperators(name);
  };
  /** Enter goes to the next defect, so the number keyboard can stay open. */
  const nextDefect = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const boxes = Array.from(e.currentTarget.form!.querySelectorAll<HTMLInputElement>('input[data-defect]'));
    const after = boxes[boxes.indexOf(e.currentTarget) + 1];
    if (after) after.focus(); else e.currentTarget.blur();
  };
  const tapped = Object.keys(counts).filter(d => counts[d] > 0);
  /** People of this line's latest entries, to choose with one tap */
  const recent = useMemo(() => {
    const all = Array.from(new Map(operators.filter(o => o.name).reverse().map(o => [personKey(o), o])).values()).reverse();
    // An entry from before the IDs is not offered beside the same person with an ID.
    return all.filter(o => o.employeeId || !all.some(x => x.employeeId && nameKey(x) === nameKey(o)));
  }, [operators]);
  const numbersOnly = useMemo(() => [...staff.keys()].every(id => /^\d+$/.test(id)), [staff]);
  const choose = (type: string, who: DefectiveOperatorItem) => {
    setProblem(null);
    setPeople(prev => {
      const filled = { ...nobody(type), employeeId: who.employeeId || '', name: who.name, process: who.process };
      const empty = prev.findIndex(p => p.defectType === type && !p.employeeId && !p.name.trim() && !p.process.trim());
      return empty < 0 ? [...prev, filled] : prev.map((p, n) => (n === empty ? { ...filled, defects: p.defects } : p));
    });
  };
  const setPerson = (i: number, key: keyof OperatorDraft, value: string) => {
    setProblem(null);
    setPeople(prev => prev.map((p, n) => {
      if (n !== i) return p;
      if (key === 'employeeId') return withId(p, value, staff, operators);
      // The same person usually sews the same process, so it is filled in from the last entry.
      const known = key === 'name' && value.trim() && !p.process ? operators.find(o => o.process && o.name.toLowerCase() === value.trim().toLowerCase()) : undefined;
      return { ...p, [key]: value, ...(known ? { process: known.process } : {}) };
    }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const named = asInList(people, staff);
    const wrong =
      // An audit from before this box existed can be corrected without it.
      kind === 'AUDIT' && !whole(lot) && (!saved || saved.lotSize) ? 'Enter the lot size: how many pieces the lot has.'
        : pieces <= 0 ? 'Enter how many pieces were checked.'
        : kind === 'AUDIT' && whole(lot) && whole(lot)! < pieces ? 'The lot cannot be smaller than the sample.'
        : bad === null ? 'Enter how many pieces were defective. Use 0 if none.'
        : bad > pieces ? 'Defective pieces cannot be more than checked pieces.'
        : totalDefects < bad ? 'Enter at least one defect for each defective piece.'
        : bad === 0 && totalDefects > 0 ? 'Defects are entered but defective pieces is 0. Correct one of them.'
        : problemWithOperators(named, counts);
    setProblem(wrong);
    if (wrong) return;
    const moved = (v: string) => (kind === 'END' ? whole(v) ?? 0 : 0);
    onSave({
      checkedGarments: pieces,
      defectiveGarments: bad!,
      defects: Object.entries(counts).filter(([, c]) => c > 0).map(([defectType, count]) => ({ defectType, count })),
      totalDefects,
      defectiveOperators: toOperators(named, counts),
      defectSent: moved(moves.defectSent),
      defectReceived: moved(moves.defectReceived),
      spotSent: moved(moves.spotSent),
      spotReceived: moved(moves.spotReceived),
      ...(kind === 'AUDIT' ? { auditResult: over || failByHand ? 'FAIL' as const : 'PASS' as const, ...(whole(lot) ? { lotSize: whole(lot)! } : {}) } : {})
    });
  };

  const personRow = (p: OperatorDraft, i: number) => {
    const at = p.defectType ? ` of ${p.defectType}` : '';
    // An empty box takes what the others left, so one operator needs no number.
    const left = p.defectType ? defectsLeft(p.defectType, counts, people) : 0;
    const withIds = staff.size > 0 || Boolean(p.employeeId);
    const known = personOf(staff, p.employeeId);
    const unknown = !p.name.trim() && isUnknownId(staff, p.employeeId);
    const nameBox = (place: string) => <input list="qe-names" aria-label={`Operator name${at}`} placeholder="Operator name" value={p.name} onChange={e => setPerson(i, 'name', e.target.value)} className={`${textInput} ${place}`} />;
    return (
      <div key={i} className={`grid grid-cols-[1fr_64px_44px] gap-2 ${withIds ? 'sm:grid-cols-[7rem_1fr_1fr_64px_44px]' : 'sm:grid-cols-[1fr_1fr_64px_44px]'}`}>
        {withIds && (
          <div className="col-span-3 grid grid-cols-[7rem_1fr] gap-2 sm:contents">
            <input inputMode={numbersOnly ? 'numeric' : 'text'} autoComplete="off" maxLength={30} aria-label={`Operator ID${at}`} placeholder="ID no" value={p.employeeId} onChange={e => setPerson(i, 'employeeId', e.target.value)} className={textInput} />
            {known
              ? <output aria-label={`Operator name${at}`} className="flex min-h-[48px] min-w-0 items-center break-words rounded-xl border-2 border-emerald-700 bg-emerald-50 px-3 text-base font-black leading-tight text-emerald-900">{known.name}</output>
              : nameBox('')}
          </div>
        )}
        {!withIds && nameBox('col-span-3 sm:col-span-1')}
        {unknown && <p role="status" className="col-span-3 text-sm font-bold text-amber-900 sm:order-last sm:col-span-5">ID {p.employeeId} is not in the operator list. Check it, or type the name. The entry can be saved without the name.</p>}
        <input list="qe-processes" aria-label={`Process${at}`} placeholder="Process" value={p.process} onChange={e => setPerson(i, 'process', e.target.value)} className={textInput} />
        <input inputMode="numeric" aria-label={`Quantity${at}`} placeholder={left > 0 ? String(left) : 'Qty'} value={p.defects} onChange={e => setPerson(i, 'defects', e.target.value.replace(/\D/g, ''))} className={`${textInput} px-1 text-center`} />
        <button type="button" aria-label={`Remove operator${at}`} onClick={() => setPeople(prev => prev.filter((_, n) => n !== i))} className="h-12 rounded-xl bg-slate-200 text-lg font-black text-slate-800">✕</button>
      </div>
    );
  };

  const failed = over || failByHand;
  return (
    <form className="space-y-3" onSubmit={submit}>
      {kind === 'AUDIT' && (
        <div className={card}>
          <NumberBox id="qe-lot" title="Lot size, pieces" value={lot} onChange={v => { setProblem(null); setLot(v); }} />
          {output !== null && output > 0 && (
            <button type="button" className={`mt-3 ${chip(whole(lot) === output)}`} onClick={() => { setProblem(null); setLot(String(output)); }}>This hour's output, {output}</button>
          )}
        </div>
      )}
      <div className={card}>
        <div className="grid grid-cols-2 gap-3">
          <NumberBox id="qe-checked" title={kind === 'AUDIT' ? 'Sample size' : 'Checked pieces'} value={checked} onChange={v => { setProblem(null); setChecked(v); }} />
          <NumberBox id="qe-defective" title="Defective pieces" value={defective} onChange={v => { setProblem(null); setDefective(v); }} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {kind === 'AUDIT' && AUDIT_SAMPLES.map(s => <button key={s} type="button" className={chip(pieces === s)} onClick={() => setChecked(String(s))}>{s} pcs</button>)}
          {kind === 'END' && output !== null && output > 0 && <button type="button" className={chip(pieces === output)} onClick={() => setChecked(String(output))}>All output checked, {output}</button>}
          <button type="button" className={chip(bad === 0)} onClick={() => { setDefective('0'); setCounts({}); setPeople([]); setProblem(null); }}>No defect</button>
        </div>
      </div>

      {kind === 'AUDIT' && pieces > 0 && bad !== null && (
        <div className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl p-4 text-white ${failed ? 'bg-red-700' : 'bg-emerald-800'}`}>
          <div>
            <p className="text-2xl font-black">{failed ? 'Fail' : 'Pass'}</p>
            <p className="text-sm font-bold">AQL 1.5: up to {accept} defective in {pieces} pieces</p>
          </div>
          {!over && <button type="button" onClick={() => setFailByHand(f => !f)} className="min-h-[44px] rounded-xl bg-white px-3 text-sm font-black text-slate-900">{failByHand ? 'Back to pass' : 'Critical defect, fail it'}</button>}
        </div>
      )}

      {bad !== 0 && (
        <div className={card}>
          <p className={label}>{view.typed ? 'Defects: type how many of each' : 'Defects: tap once for each one found'}{totalDefects > 0 ? ` (${totalDefects})` : ''}</p>
          <div className={`grid gap-2 ${view.columns === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
            {shownDefects.map(d => {
              const c = counts[d] || 0;
              if (view.typed) return (
                <label key={d} className={`flex min-h-[56px] items-center justify-between gap-2 rounded-xl border-2 py-0.5 pl-2 pr-1 ${view.columns === 2 ? 'max-[380px]:flex-col max-[380px]:items-stretch max-[380px]:gap-1 max-[380px]:py-1' : ''} ${c > 0 ? 'border-red-600 bg-red-50' : 'border-slate-300 bg-white'}`}>
                  <span className="min-w-0 break-words text-sm font-bold leading-tight text-slate-900">{d}</span>
                  <input data-defect inputMode="numeric" enterKeyHint="next" autoComplete="off" placeholder="0" maxLength={4} value={c > 0 ? String(c) : ''}
                    onChange={e => setCount(d, Number(e.target.value.replace(/\D/g, '')))} onBlur={() => { if (d in counts && c === 0) freeOperators(d); }} onKeyDown={nextDefect}
                    className={`h-11 w-14 shrink-0 rounded-lg border-2 border-slate-300 bg-white px-1 text-center text-lg font-black text-slate-900 focus:border-blue-600 focus:outline-none ${view.columns === 2 ? 'max-[380px]:w-full' : ''}`} />
                </label>
              );
              return (
                <div key={d} className={`flex overflow-hidden rounded-xl border-2 ${c > 0 ? 'border-red-600 bg-red-50' : 'border-slate-300 bg-white'}`}>
                  <button type="button" onClick={() => add(d, 1)} aria-label={`Add ${d}`} className={`flex min-h-[52px] min-w-0 flex-1 items-center justify-between gap-1 px-2 text-left text-sm font-bold text-slate-900 ${c > 0 && view.columns === 2 ? 'max-[400px]:flex-col max-[400px]:items-start max-[400px]:justify-center max-[400px]:py-1' : ''}`}>
                    <span className="min-w-0 break-words leading-tight">{d}</span>
                    {c > 0 && <span className="rounded-lg bg-red-700 px-2 py-0.5 text-base font-black text-white">{c}</span>}
                  </button>
                  {c > 0 && <button type="button" onClick={() => add(d, -1)} aria-label={`Take one ${d} away`} className="w-11 shrink-0 border-l-2 border-red-600 text-xl font-black text-red-800">−</button>}
                </div>
              );
            })}
          </div>
          {defectNames.length > COMMON_DEFECTS && <button type="button" onClick={() => setShowAll(s => !s)} className="mt-2 min-h-[44px] text-sm font-black text-blue-700 underline">{showAll ? 'Show fewer defects' : 'Show all defects'}</button>}
        </div>
      )}

      {bad !== 0 && (tapped.length > 0 || people.length > 0) && (
        <div className={card}>
          <p className={label}>Who made each defect <span className="font-semibold text-slate-600">(optional)</span></p>
          <div className="space-y-3">
            {tapped.map(type => {
              const chosen = people.filter(p => p.defectType === type).map(personKey);
              const offers = recent.filter(o => !chosen.includes(personKey(o))).slice(0, 4);
              return (
                <section key={type} aria-label={`Operators of ${type}`} className="overflow-hidden rounded-xl border-2 border-red-600">
                  <h3 className="flex items-center justify-between gap-2 bg-red-50 px-3 py-2 text-base font-black text-slate-900">{type}<span className="rounded-lg bg-red-700 px-2 py-0.5 text-white">{counts[type]}</span></h3>
                  <div className="space-y-3 p-3">
                    {offers.length > 0 && (
                      <div className="flex flex-wrap gap-2" role="group" aria-label={`Choose the operator of ${type}`}>
                        {offers.map(o => <button key={personKey(o)} type="button" onClick={() => choose(type, o)} className={chip(false)}>{o.name}{o.employeeId ? ` (${o.employeeId})` : ''}{o.process ? `, ${o.process}` : ''}</button>)}
                      </div>
                    )}
                    {people.map((p, i) => p.defectType === type && personRow(p, i))}
                    <button type="button" onClick={() => setPeople(prev => [...prev, nobody(type)])} className="min-h-[44px] text-sm font-black text-blue-700 underline">Add another operator</button>
                  </div>
                </section>
              );
            })}
            {people.some(p => !p.defectType) && (
              <section aria-label="Operators without a defect" className="space-y-3 rounded-xl border-2 border-slate-300 p-3">
                <h3 className="text-base font-black text-slate-900">Defect not chosen</h3>
                {people.map((p, i) => !p.defectType && (
                  <div key={i} className="space-y-2">
                    {personRow(p, i)}
                    <select aria-label={`Defect of ${p.name}`} value="" onChange={e => setPerson(i, 'defectType', e.target.value)} className={textInput}>
                      <option value="">Choose the defect</option>
                      {tapped.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </div>
                ))}
              </section>
            )}
          </div>
          <datalist id="qe-names">{Array.from(new Set(recent.map(o => o.name))).map(n => <option key={n} value={n} />)}</datalist>
          <datalist id="qe-processes">{Array.from(new Set(recent.flatMap(o => o.process || []))).map(n => <option key={n} value={n} />)}</datalist>
        </div>
      )}

      {kind === 'END' && (
        <div className={card}>
          <p className={label}>Repair in this hour</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {([['defectSent', 'Defect sent'], ['defectReceived', 'Defect received'], ['spotSent', 'Spot sent'], ['spotReceived', 'Spot received']] as const).map(([k, title]) => (
              <label key={k} className="block text-xs font-bold text-slate-700">{title}
                <input inputMode="numeric" autoComplete="off" placeholder="0" value={moves[k]} onChange={e => setMoves(prev => ({ ...prev, [k]: e.target.value.replace(/\D/g, '') }))} className={`${textInput} mt-1 text-center`} />
              </label>
            ))}
          </div>
        </div>
      )}

      <Problem text={problem} />
      <button type="submit" className={saveButton}>{saved ? 'Save correction' : 'Save'}</button>
    </form>
  );
};

const NptForm: React.FC<{ floor: string; manpower: number; onSave: (category: IncidentCategory, people: number, minutes: number | null, note: string) => void }> = ({ floor, manpower, onSave }) => {
  const [cause, setCause] = useState<string | null>(null);
  const [over, setOver] = useState(true);
  const [minutes, setMinutes] = useState('');
  const [people, setPeople] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const m = whole(minutes);
    const p = whole(people);
    const wrong = !cause ? 'Choose the cause.' : over && !m ? 'Enter how many minutes were lost.' : over && m! > 600 ? 'Minutes cannot be more than 600.' : !p ? 'Enter how many people stopped working.' : null;
    setProblem(wrong);
    if (!wrong) onSave(cause as IncidentCategory, p!, over ? m : null, note.trim());
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className={card}>
        <p className={label}>Cause</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {nptCategoriesFor(floor).map(c => <button key={c.id} type="button" className={chip(cause === c.id)} aria-pressed={cause === c.id} onClick={() => { setCause(c.id); setProblem(null); }}>{nptName(c.id)}</button>)}
        </div>
      </div>
      <div className={card}>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={chip(over)} aria-pressed={over} onClick={() => setOver(true)}>Already over</button>
          <button type="button" className={chip(!over)} aria-pressed={!over} onClick={() => setOver(false)}>Stopped now, start clock</button>
        </div>
        {over && (
          <div className="mt-3">
            <NumberBox id="qe-minutes" title="Minutes lost" value={minutes} onChange={v => { setProblem(null); setMinutes(v); }} />
            <div className="mt-2 flex flex-wrap gap-2">{[5, 10, 15, 30, 60].map(m => <button key={m} type="button" className={chip(whole(minutes) === m)} onClick={() => setMinutes(String(m))}>{m} min</button>)}</div>
          </div>
        )}
        <div className="mt-3">
          <NumberBox id="qe-people" title="People who stopped working" value={people} onChange={v => { setProblem(null); setPeople(v); }} />
          <div className="mt-2 flex flex-wrap gap-2">
            {[1, 2, 5, 10].map(p => <button key={p} type="button" className={chip(whole(people) === p)} onClick={() => setPeople(String(p))}>{p}</button>)}
            {manpower > 0 && <button type="button" className={chip(whole(people) === manpower)} onClick={() => setPeople(String(manpower))}>Whole line, {manpower}</button>}
          </div>
        </div>
        <label htmlFor="qe-note" className={`${label} mt-3`}>What happened (optional)</label>
        <input id="qe-note" value={note} onChange={e => setNote(e.target.value)} className={textInput} />
      </div>
      <Problem text={problem} />
      <button type="submit" className={saveButton}>{over ? 'Save' : 'Start clock'}</button>
    </form>
  );
};

/** One page for everyone who types numbers during the day: choose the job and the line once, then only the hour's numbers. */
export const QuickEntry: React.FC<QuickEntryProps> = ({
  user, lines, lockedFloor, targets, productions, qualities, incidents, onSaveProduction, onSaveQuality, onSaveSetup, onSaveNpt, onResolveNpt, onOpenTarget, staff, readOnlyDemo, refused = [], onRefusedSeen, unsent = 0, loading = false, trouble = null, onCheckSaved, onLook, onClose
}) => {
  const jobs = JOBS.filter(j => canUseEntryModule(j.module, user.role, user.permissions));
  const openLines = useMemo(() => lines.filter(l =>
    l.isActive !== false && !isDepartmentFloor(l.floor) &&
    (!lockedFloor || l.floor === lockedFloor) && (!user.allowedLines?.length || user.allowedLines.includes(l.id))
  ), [lines, lockedFloor, user.allowedLines]);
  const [remembered] = useState<{ job?: Job; line?: string; floor?: string; whole?: boolean }>(() => {
    try { return JSON.parse(localStorage.getItem(MEMORY_KEY) || '{}') || {}; } catch { return {}; }
  });
  const [job, setJob] = useState<Job | undefined>(() => (jobs.find(j => j.id === remembered.job) || jobs.find(j => j.id === usualJob(user)) || jobs[0])?.id);
  const [sewingLine, setSewingLine] = useState(remembered.line || '');
  const [chosenFloor, setChosenFloor] = useState(remembered.floor || openLines.find(l => l.id === remembered.line)?.floor || '');
  const [wantsWhole, setWantsWhole] = useState(Boolean(remembered.whole));
  const [picking, setPicking] = useState(false);
  // Iron and packing are counted for the whole floor, so there the choice ends at the floor.
  const ofUnit = job === 'IRON' || job === 'PACK';
  const ofOutput = job === 'OUTPUT' || ofUnit;
  const jobLines = openLines.filter(l => (ofUnit ? l.id.startsWith(`${job}-`) : !isFinishingUnit(l.id)));
  const floors = SEWING_FLOORS.filter(f => jobLines.some(l => l.floor === f));
  const floor = floors.find(f => f === chosenFloor) || (floors.length === 1 ? floors[0] : undefined);
  const floorLines = jobLines.filter(l => l.floor === floor);
  const wholeFloor = job === 'OUTPUT' && wantsWhole && floorLines.length > 1;
  // What is already known is not asked: one floor or one line is chosen by itself.
  const line = wholeFloor ? undefined : ofUnit || floorLines.length === 1 ? floorLines[0] : floorLines.find(l => l.id === sewingLine);
  const lineId = line?.id || '';
  const place = wholeFloor ? `all lines of ${floor}` : ofUnit ? lineDisplayName(lineId) : `line ${lineId}`;
  const [pickedHour, setPickedHour] = useState<number | null>(null);
  const [pickedJob, setPickedJob] = useState<{ at: string; jobNo: string; styleNo: string } | null>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [typedJob, setTypedJob] = useState<Record<string, PlannedJob>>({});
  const [leaving, setLeaving] = useState(false);
  const [hoursChoice, setHoursChoice] = useState<HoursChoice>(() => {
    try { return { date: '', floors: {}, ...JSON.parse(localStorage.getItem(HOURS_KEY) || '{}') }; } catch { return { date: '', floors: {} }; }
  });
  const [done, setDone] = useState<string | null>(null);
  /** Typed before it was known what is saved: the hour stays, whatever the cloud answers. */
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [clash, setClash] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [saveAnyway, setSaveAnyway] = useState<(() => void) | null>(null);
  const [refusedBefore, setRefusedBefore] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!job) return;
    try { localStorage.setItem(MEMORY_KEY, JSON.stringify({ job, line: sewingLine, floor: chosenFloor, whole: wantsWhole })); } catch { /* storage is off: the choice is just not remembered */ }
  }, [job, sewingLine, chosenFloor, wantsWhole]);

  const lookIds = (wholeFloor ? floorLines.map(l => l.id) : lineId ? [lineId] : []).join(' ');
  useEffect(() => {
    if (!job || !lookIds) return;
    const needs: EntryNeeds = { production: ofOutput || job === 'END', quality: !ofOutput && job !== 'NPT', npt: job === 'NPT' };
    onLook?.({ lineIds: lookIds.split(' '), needs, key: `${job} ${lookIds}` });
  }, [job, lookIds]);

  const today = getBangladeshTodayIso();
  const seen = (r: { isDemo?: boolean }) => readOnlyDemo || !r.isDemo;
  const setupOf = (id: string) => targets.find(t => t.lineId === id && t.date === today && seen(t));
  const setup = setupOf(lineId);
  const hoursKey = (id: string) => (lineShiftType(id) === 'GENERAL' ? `${floor}` : `${floor} ${lineShiftType(id)}`);
  // Today's own choice comes first, then the hours IE planned for the line, then a normal day.
  const hoursOf = (id: string) => Math.min(hourOptionsForLine(id).length, Math.max(leastHours(id), Math.ceil(
    (hoursChoice.date === today && hoursChoice.floors[hoursKey(id)]) || setupOf(id)?.totalShiftHours || normalHours(id, today))));
  const chooseHours = (n: number) => {
    const next: HoursChoice = { date: today, floors: { ...(hoursChoice.date === today ? hoursChoice.floors : {}), [hoursKey(longest)]: n } };
    setHoursChoice(next);
    try { localStorage.setItem(HOURS_KEY, JSON.stringify(next)); } catch { /* storage is off: the choice lasts until the page closes */ }
  };
  // On the page of a whole floor the longest line decides how many hours there are.
  const longest = wholeFloor ? floorLines.reduce((a, l) => (hourOptionsForLine(l.id).length > hourOptionsForLine(a.id).length ? l : a)).id : lineId;
  const options: HourOption[] = longest ? hourOptionsForLine(longest) : [];
  const entryIn = <T extends { lineId: string; date: string; hourSlot: string; isDemo?: boolean }>(list: T[], id: string, no: number, ok: (r: T) => boolean = () => true) =>
    list.find(r => r.lineId === id && r.date === today && seen(r) && hourNoOfSlot(id, r.hourSlot) === no && ok(r));
  const outputIn = (no: number, id = lineId) => entryIn(productions, id, no);
  const hasDefects = job === 'INLINE' || job === 'END' || job === 'AUDIT';
  const kind: QualityKind = job === 'INLINE' ? 'INLINE' : job === 'AUDIT' ? 'AUDIT' : 'END';
  const checkIn = (no: number) => entryIn(qualities, lineId, no, q => qualityKindOf(q) === kind);
  const hasTarget = (id: string) => (setupOf(id)?.hourlyTargetPcs || 0) > 0;
  /** The lines that should have a number: those with a target today, or all when nobody set targets */
  const working = floorLines.some(l => hasTarget(l.id)) ? floorLines.filter(l => hasTarget(l.id)) : floorLines;
  const planned = wholeFloor ? Math.max(...working.map(l => hoursOf(l.id))) : lineId ? hoursOf(lineId) : 0;

  // An hour is typed in after it ends, so the page opens on the first finished hour that is still empty.
  const clockHour = Math.floor((now + 6 * 3600000) / 3600000) % 24;
  const startOf = (o: HourOption) => Number(o.key.slice(0, 2));
  const finished = options.filter(o => startOf(o) < clockHour).length;
  const running = options.find(o => startOf(o) === clockHour && o.no <= planned)?.no;
  const isOver = (id: string, no: number) => { const o = hourOptionsForLine(id)[no - 1]; return Boolean(o) && startOf(o) < clockHour && no <= hoursOf(id); };
  const lacks = (no: number) => working.filter(l => isOver(l.id, no) && !outputIn(no, l.id)).length;
  const savedLines = (no: number) => floorLines.filter(l => outputIn(no, l.id)).length;
  const isSaved = (no: number) => (wholeFloor ? working.every(l => outputIn(no, l.id)) : Boolean(ofOutput ? outputIn(no) : checkIn(no)));
  const missing = options.filter(o => (wholeFloor ? lacks(o.no) > 0 : o.no <= Math.min(finished, planned) && !isSaved(o.no))).map(o => o.no);
  // As long as the saved hours are not known, the hour that ended last is the likely one.
  const hour = pickedHour ?? (loading ? missing[missing.length - 1] : missing[0]) ?? running ?? Math.max(1, Math.min(finished, planned));
  // A line with several jobs today: the reporter confirms which one this hour's pieces belong to.
  const jobsFor = (id: string) => { const s = setupOf(id); return s && s.hourlyTargetPcs > 0 ? jobsOf(s) : []; };
  /** One of `all`, the same object, so that the page can mark it as chosen */
  const usualJobOf = (id: string, all: PlannedJob[]) => {
    const entry = outputIn(hour, id);
    return all.length === 0 ? undefined : entry ? jobInHour(all, hour, entry) : expectedJobAt(all, hour, outputIn(hour - 1, id));
  };
  const lineJobs = jobsFor(lineId);
  const lineJob = lineJobs.find(j => pickedJob && pickedJob.at === `${lineId}|${hour}` && sameJob(j, pickedJob)) || usualJobOf(lineId, lineJobs);
  const shownHours = options.filter(o => o.no <= Math.max(planned, hour) || (wholeFloor ? savedLines(o.no) > 0 : isSaved(o.no)));
  const hourName = options[hour - 1]?.label || '';

  const forget = () => { setStartedAt(null); setClash(null); setSaveAnyway(null); };
  const choose = (change: () => void) => { change(); forget(); setPickedHour(null); setDone(null); setPicking(false); setLeaving(false); };
  const saved = (text: string) => {
    setDone(readOnlyDemo ? 'This is a demo, so nothing was saved.' : `Saved. ${wholeFloor ? floor : ofUnit ? place : `Line ${lineId}`}, ${text}`);
    setRefusedBefore(refused.length);
    setPickedHour(null);
    forget();
    document.getElementById('qe-top')?.scrollIntoView({ block: 'start' });
  };
  const baseOf = (id: string, sewn?: PlannedJob) => ({ lineId: id, floor: floor as PhysicalFloor, date: today, hourSlot: hourOptionsForLine(id)[hour - 1].key, styleNumber: ofUnit ? '' : sewn?.item || setupOf(id)?.styleNumber || '', remarks: '', reportedBy: user.name, isDemo: false });
  const base = () => baseOf(lineId, lineJob);
  const outputOf = (id: string, qty: number, sewn?: PlannedJob): NewProduction => ({ ...baseOf(id, sewn), ...(jobsFor(id).length > 1 && sewn ? { jobNo: sewn.jobNo, styleNo: sewn.styleNo } : {}), outputQty: qty, isConfirmedZero: qty === 0 });
  /** Saves at once when the saved hours are known. Otherwise it asks the cloud first about just these hours. */
  const saveSafely = async (hours: { productions?: NewProduction[]; qualities?: NewQuality[] }, save: () => void) => {
    if (checking) return;
    if (!loading || !onCheckSaved) return save();
    const asRecord = { id: '', submissionId: '', timestamp: 0, revision: 0 };
    setClash(null);
    setSaveAnyway(null);
    setChecking(true);
    const answer = await onCheckSaved({ productions: (hours.productions || []).map(p => ({ ...p, ...asRecord })), qualities: (hours.qualities || []).map(q => ({ ...q, ...asRecord })) });
    setChecking(false);
    if (answer === 'taken') setClash(wholeFloor ? `Nothing is saved yet: ${hourName} of some lines was saved before. Look at the lines marked "saved", then save again.` : `${hourName} was already saved, so what you typed was not saved over it.`);
    // The server itself refuses a second entry from a Reporter. The others could replace one without knowing.
    else if (answer === 'unknown' && !mayNotCorrect) setSaveAnyway(() => save);
    else save();
    if (answer !== 'free') document.getElementById('qe-top')?.scrollIntoView({ block: 'start' });
  };

  const lineChecks = useMemo(() => qualities.filter(q => q.lineId === lineId), [qualities, lineId]);
  const defectNames = useMemo(() => {
    const used = new Map<string, number>(STANDARD_DEFECT_TYPES.map(d => [d, 0]));
    lineChecks.forEach(q => q.defects.forEach(d => used.set(d.defectType, (used.get(d.defectType) || 0) + d.count)));
    return Array.from(used).sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [lineChecks]);
  const operators = useMemo(() => [...lineChecks].sort((a, b) => b.timestamp - a.timestamp).flatMap(q => q.defectiveOperators || []), [lineChecks]);

  const dayStart = Date.parse(`${today}T00:00:00+06:00`);
  const stoppages = incidents.filter(i => i.lineId === lineId && seen(i) && (i.status !== 'RESOLVED' || (i.endTimeMillis || 0) >= dayStart)).sort((a, b) => b.startTimeMillis - a.startTimeMillis);
  const minutesOf = (i: IncidentRecord) => Math.max(0, Math.round(((i.endTimeMillis || now) - i.startTimeMillis) / 60000));

  const record = ofOutput ? outputIn(hour) : job && job !== 'NPT' ? checkIn(hour) : undefined;
  // The server lets only Admin, IE and Auditor change an hour that is already saved.
  const [view, setView] = useState(() => readDefectView(user.id));
  const changeView = (change: Partial<DefectView>) => {
    const next = { ...view, ...change };
    setView(next);
    try { localStorage.setItem(defectViewKey(user.id), JSON.stringify(next)); } catch { /* storage is off: the choice lasts until the page closes */ }
  };
  const mayNotCorrect = !readOnlyDemo && (user.role === 'PRODUCTION_REPORTER' || user.role === 'QUALITY_REPORTER');
  const closedHour = Boolean(record) && mayNotCorrect;
  const rows: FloorRow[] = !wholeFloor ? [] : floorLines.filter(l => hourOptionsForLine(l.id).length >= hour).map(l => {
    const at = `${l.id}|${hour}`;
    const entry = outputIn(hour, l.id);
    const all = jobsFor(l.id);
    return { lineId: l.id, saved: entry, closed: Boolean(entry) && mayNotCorrect, missing: isOver(l.id, hour), jobs: all, job: all.find(j => typedJob[at] && sameJob(j, typedJob[at])) || usualJobOf(l.id, all), typed: typed[at] ?? (entry ? String(entry.outputQty) : '') };
  });
  const notSavedYet = Object.entries(typed).filter(([at, v]) => { const [id, no] = at.split('|'); return v !== '' && !(mayNotCorrect && outputIn(Number(no), id)); }).length;
  const close = () => { if (notSavedYet > 0 && !leaving) setLeaving(true); else onClose(); };
  const at = `${job}|${lineId || floor}|${hour}`;
  const onFormTouched = () => {
    setSaveAnyway(null);
    if (!loading || wholeFloor || job === 'NPT' || startedAt === at || record) return;
    setStartedAt(at);
    setPickedHour(hour);
  };
  useEffect(() => {
    if (!record || startedAt !== at) return;
    setStartedAt(null);
    setSaveAnyway(null);
    setClash(`${hourName} was already saved, so what you typed is not used. The saved numbers are shown now.`);
  }, [Boolean(record), startedAt, at]);
  const formKey = `${job}|${lineId}|${hour}|${record ? record.id : 'new'}`;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-100 text-slate-900" role="dialog" aria-modal="true" aria-label="Quick entry">
      <div id="qe-top" className="mx-auto max-w-2xl px-3 pb-10 lg:max-w-4xl">
        <div className="flex items-center justify-between py-3">
          <h2 className="text-xl font-black">Quick entry</h2>
          <button type="button" onClick={close} className="min-h-[44px] rounded-xl bg-nfl-nav px-4 text-sm font-black text-white">Close</button>
        </div>

        {leaving && notSavedYet > 0 && <p role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-base font-black text-amber-950">{notSavedYet === 1 ? '1 typed number is' : `${notSavedYet} typed numbers are`} not saved. Save first, or tap Close again to leave without them.</p>}

        {!job ? (
          <p className={`${card} text-base font-bold`}>Your account has no data entry access. Ask the Admin to give it in Users &amp; approvals.</p>
        ) : (
          <>
            {jobs.length > 1 && (
              <div className={`grid gap-2 ${jobs.length > 3 ? `${jobs.length === 4 ? 'grid-cols-2' : 'grid-cols-3 min-[350px]:grid-cols-4'} sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none` : 'auto-cols-fr grid-flow-col'}`} role="group" aria-label="What to enter">
                {jobs.map(j => (
                  <button key={j.id} type="button" aria-pressed={job === j.id} onClick={() => choose(() => setJob(j.id))} className={`min-h-[48px] rounded-xl border-2 px-0.5 font-black leading-tight sm:min-h-[56px] sm:text-sm ${jobs.length > 4 ? 'text-xs' : 'text-sm'} ${job === j.id ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-900'}`}>
                    {j.label}<span className="hidden text-xs font-semibold sm:block">{j.who}</span>
                  </button>
                ))}
              </div>
            )}

            {hasDefects && <DefectChoices view={view} onChange={changeView} />}

            {floors.length === 0 ? (
              <p className={`${card} mt-3 text-base font-bold`}>{ofUnit ? `${JOBS.find(j => j.id === job)!.label} is not open to your account.` : 'No sewing line is open to your account.'} Ask the Admin to add it in Users &amp; approvals.</p>
            ) : (
            <>
            <div className={`${card} mt-3 space-y-3 !p-3`}>
              {floors.length > 1 && (
                <div className="grid auto-cols-fr grid-flow-col gap-2" role="group" aria-label="Floor">
                  {floors.map(f => <button key={f} type="button" aria-pressed={f === floor} className={chip(f === floor)} onClick={() => choose(() => setChosenFloor(f))}>{f}</button>)}
                </div>
              )}
              {!floor ? <p className="text-base font-black">Choose the floor</p> : ofUnit ? (
                floors.length === 1 && <p className="text-lg font-black">{floor}, whole floor</p>
              ) : (
                <>
                  {job === 'OUTPUT' && floorLines.length > 1 && (
                    <div className="grid grid-cols-2 gap-2" role="group" aria-label="How to enter">
                      <button type="button" aria-pressed={!wholeFloor} className={chip(!wholeFloor)} onClick={() => choose(() => setWantsWhole(false))}>One line</button>
                      <button type="button" aria-pressed={wholeFloor} className={chip(wholeFloor)} onClick={() => choose(() => setWantsWhole(true))}>All lines</button>
                    </div>
                  )}
                  {!wholeFloor && line && (
                    <div className="flex items-center gap-3">
                      {floorLines.length > 1
                        ? <button type="button" aria-expanded={picking} onClick={() => setPicking(p => !p)} className="min-h-[48px] shrink-0 rounded-xl border-2 border-slate-300 bg-white px-3 text-xl font-black">Line {lineId} <span className="text-sm font-black text-blue-700">{picking ? 'Keep' : 'Change'}</span></button>
                        : <p className="shrink-0 text-xl font-black">Line {lineId}</p>}
                      <span className="min-w-0 text-sm font-bold text-slate-700">{lineJob ? [lineJob.jobNo && `Job ${lineJob.jobNo}`, lineJob.styleNo, lineJob.item].filter(Boolean).join(', ') : 'No target set today'}</span>
                    </div>
                  )}
                  {!wholeFloor && (picking || !line) && (
                    <div>
                      {!line && <p className="mb-2 text-base font-black">Choose the line</p>}
                      <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8" role="group" aria-label="Line">
                        {floorLines.map(l => (
                          <button key={l.id} type="button" aria-pressed={l.id === lineId} onClick={() => choose(() => setSewingLine(l.id))}
                            className={`min-h-[44px] rounded-lg border-2 text-xs font-black min-[350px]:text-sm ${l.id === lineId ? 'border-blue-700 bg-blue-700 text-white' : hasTarget(l.id) ? 'border-slate-400 bg-white text-slate-900' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>{l.id}</button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {refused.length > 0 && (
              <div role="alert" className="mt-3 flex items-start gap-3 rounded-xl bg-red-700 p-3 text-white">
                <div className="min-w-0 flex-1 text-sm font-bold">
                  <p className="text-base font-black">Not saved</p>
                  <p>{refused.slice(0, 4).join('; ')}{refused.length > 4 ? ` and ${refused.length - 4} more` : ''}</p>
                  <p className="mt-1 font-semibold">The server refused it. You may not have permission for this line. Ask an Admin or IE to enter it.</p>
                </div>
                <button type="button" onClick={onRefusedSeen} className="min-h-[44px] shrink-0 rounded-lg bg-white px-4 text-sm font-black text-red-800">OK</button>
              </div>
            )}
            {unsent > 0 ? (
              <p role="status" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-base font-black text-amber-950">{unsent === 1 ? '1 entry is' : `${unsent} entries are`} saved only on this phone. The app sends {unsent === 1 ? 'it' : 'them'} when the connection is back. Do not log out before that.</p>
            ) : done && refused.length <= refusedBefore && <p role="status" className="mt-3 rounded-xl bg-emerald-800 p-3 text-base font-black text-white">{done}</p>}

            {(line || wholeFloor) && <>
            {loading && <p role="status" className={`mt-3 rounded-xl p-3 text-sm font-bold ${trouble ? 'bg-amber-200' : 'bg-blue-100'}`}>{checking ? `Checking if ${hourName} is already saved` : trouble ? `${trouble} Hours that are already saved may not show here. You can still type and save.` : `Checking what is already saved for ${place}. You can start typing.`}</p>}
            {clash && <p role="alert" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-base font-black text-amber-950">{clash}</p>}
            {saveAnyway && loading && (
              <div role="alert" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
                <p className="text-base font-black">Not saved yet. The cloud does not say if {hourName} is already saved.</p>
                <p className="mt-1 text-sm font-semibold">If somebody saved it before, your numbers will replace theirs.</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" onClick={saveAnyway} className="min-h-[48px] rounded-xl bg-nfl-nav px-3 text-sm font-black text-white">Save anyway</button>
                  <button type="button" onClick={() => setSaveAnyway(null)} className="min-h-[48px] rounded-xl bg-white px-3 text-sm font-black">Wait</button>
                </div>
              </div>
            )}
            <div aria-busy={checking} className={checking ? 'pointer-events-none opacity-60' : undefined} onInput={e => { if ((e.target as Element).closest('form')) onFormTouched(); }} onClick={e => { if ((e.target as Element).closest('form button[type=button]')) onFormTouched(); }}>

            {job !== 'NPT' && (
              <div className="mt-3">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <label htmlFor="qe-hours" className="text-base font-black">Working hours today</label>
                  <select id="qe-hours" value={planned} onChange={e => { chooseHours(Number(e.target.value)); setPickedHour(null); forget(); }} className="h-11 rounded-xl border-2 border-slate-300 bg-white px-3 text-lg font-black text-slate-900">
                    {options.filter(o => o.no >= leastHours(longest)).map(o => <option key={o.no} value={o.no}>{o.no} hours</option>)}
                  </select>
                </div>
                <div className={`grid gap-2 sm:grid-cols-5 ${shownHours.length > 8 ? 'grid-cols-4 min-[350px]:grid-cols-5' : 'grid-cols-4'}`} role="group" aria-label="Hour">
                  {shownHours.map(o => {
                    const p = outputIn(o.no);
                    const q = checkIn(o.no);
                    const state = wholeFloor ? (savedLines(o.no) > 0 || lacks(o.no) > 0 ? `${savedLines(o.no)} of ${savedLines(o.no) + lacks(o.no)}` : o.no === running ? 'Running' : '') : isSaved(o.no) ? (ofOutput ? `${p?.outputQty} pcs` : kind === 'AUDIT' ? q?.auditResult === 'FAIL' ? 'Fail' : 'Pass' : `${q?.checkedGarments} pcs`) : missing.includes(o.no) ? (loading ? '' : 'Missing') : o.no === running ? 'Running' : '';
                    return (
                      <button key={o.no} type="button" aria-pressed={hour === o.no} onClick={() => { setPickedHour(o.no); setDone(null); forget(); }}
                        className={`min-h-[50px] rounded-xl border-2 px-0.5 text-sm font-black leading-tight ${hour === o.no ? 'border-blue-700 bg-blue-700 text-white' : isSaved(o.no) ? 'border-emerald-700 bg-emerald-50 text-emerald-900' : !loading && missing.includes(o.no) ? 'border-orange-600 bg-orange-50 text-orange-900' : 'border-slate-300 bg-white text-slate-700'}`}>
                        {o.label}<span className="block text-xs font-bold">{state || '\u00a0'}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="my-3 text-lg font-black">{JOBS.find(j => j.id === job)!.label}, {wholeFloor || ofUnit ? floor : `line ${lineId}`}, {hourName}</p>
              </div>
            )}

            {closedHour && (
              <p className={`${card} mb-3 text-base font-bold`}>{hourName} is already saved{ofOutput ? `: ${(record as ProductionEntryRecord).outputQty} pieces` : `: ${(record as QualityEntryRecord).checkedGarments} checked, ${(record as QualityEntryRecord).defectiveGarments} defective`}. If it is wrong, tell IE or Admin the right number. They can change it.</p>
            )}

            {wholeFloor && (
              <FloorSheet rows={rows} hourName={hourName}
                onType={(id, v) => { setDone(null); setTyped(prev => { const { [`${id}|${hour}`]: _, ...rest } = prev; return v === '' && !outputIn(hour, id) ? rest : { ...rest, [`${id}|${hour}`]: v }; }); }}
                onJob={(id, j) => setTypedJob(prev => ({ ...prev, [`${id}|${hour}`]: j }))}
                onSave={list => void saveSafely({ productions: list.filter(r => !r.saved).map(r => outputOf(r.lineId, whole(r.typed)!, r.job)) }, () => {
                  list.forEach(r => onSaveProduction(outputOf(r.lineId, whole(r.typed)!, r.job)));
                  setTyped(prev => Object.fromEntries(Object.entries(prev).filter(([at]) => !list.some(r => at === `${r.lineId}|${hour}`))));
                  saved(`${hourName}: ${list.length} ${list.length === 1 ? 'line' : 'lines'}, ${list.reduce((a, r) => a + whole(r.typed)!, 0)} pieces.`);
                })} />
            )}

            {ofOutput && !wholeFloor && (
              <>
                {lineJobs.length > 1 && (
                  <div className={`${card} mb-3`} role="group" aria-label="Job sewn in this hour">
                    <p className={label}>Job sewn in this hour</p>
                    <div className="flex flex-wrap gap-2">
                      {lineJobs.map((j, i) => (
                        <button key={i} type="button" aria-pressed={j === lineJob} className={chip(j === lineJob)} onClick={() => setPickedJob({ at: `${lineId}|${hour}`, jobNo: j.jobNo, styleNo: j.styleNo })}>
                          {[j.jobNo, j.styleNo || j.item].filter(Boolean).join(', ')}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {!closedHour && <OutputForm key={formKey} title={job === 'IRON' ? 'Pieces ironed in this hour' : job === 'PACK' ? 'Pieces packed in this hour' : 'Pieces made in this hour'} saved={record as ProductionEntryRecord | undefined} target={lineJob?.hourly || 0}
                  onSave={qty => { const entry = outputOf(lineId, qty, lineJob); void saveSafely({ productions: record ? [] : [entry] }, () => { onSaveProduction(entry); saved(`${hourName}: ${qty} pieces.`); }); }} />}
                {job === 'OUTPUT' && setup && lineJob?.jobNo && canUseEntryModule('TARGET', user.role, user.permissions) && (
                  <InputTotal key={`${lineId}|${lineJob.jobNo}|${lineJob.styleNo}|${lineJob.inputQty}`} lineJob={lineJob} onSave={qty => { onSaveSetup(withInput(setup, lineJob, qty)); saved(`total input ${qty} pieces.`); }} />
                )}
              </>
            )}

            {!closedHour && hasDefects && (
              <QualityForm key={formKey} view={view} kind={kind} saved={record as QualityEntryRecord | undefined} output={outputIn(hour)?.outputQty ?? null} defectNames={defectNames} operators={operators} staff={staff}
                onSave={v => {
                  const entry: NewQuality = { ...base(), ...v, isConfirmedZero: v.defectiveGarments === 0, entryType: kind === 'END' ? 'DHU' : kind };
                  void saveSafely({ qualities: record ? [] : [entry] }, () => {
                    onSaveQuality(entry);
                    saved(`${hourName}: ${kind === 'AUDIT' ? `audit ${v.auditResult === 'FAIL' ? 'failed' : 'passed'}` : `${v.checkedGarments} checked, ${v.totalDefects} defects`}.`);
                  });
                }} />
            )}

            {job === 'NPT' && line && (
              <div className="mt-3 space-y-3">
                {stoppages.filter(i => i.status !== 'RESOLVED').map(i => (
                  <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-red-700 p-4 text-white">
                    <p className="text-lg font-black">{nptName(i.category)}: stopped for {minutesOf(i)} min</p>
                    <button type="button" onClick={() => { onResolveNpt(i.id, user.name, 'Line running again'); saved('stoppage ended.'); }} className="min-h-[44px] rounded-xl bg-white px-4 text-sm font-black text-red-800">Running again</button>
                  </div>
                ))}
                <NptForm key={`${lineId}|${stoppages.length}`} floor={line.floor} manpower={setup ? setup.operatorsCount + setup.helpersCount + (setup.finishingStaffCount ?? 0) : 0}
                  onSave={(category, people, minutes, note) => {
                    onSaveNpt({
                      floor: line.floor as PhysicalFloor, lineId, category, machineRef: '', description: note || nptName(category), reportedCause: '',
                      impactLevel: people >= 20 ? 'FULL_LINE' : people >= 6 ? 'HIGH' : people >= 3 ? 'MEDIUM' : 'LOW',
                      affectedManpower: people, reportedBy: user.name, isDemo: false
                    }, minutes);
                    saved(`${nptName(category)}${minutes ? `, ${minutes} min` : ', clock started'}.`);
                  }} />
                {stoppages.some(i => i.status === 'RESOLVED') && (
                  <div className={card}>
                    <p className={label}>NPT entered today</p>
                    {stoppages.filter(i => i.status === 'RESOLVED').map(i => (
                      <p key={i.id} className="flex justify-between border-t border-slate-200 py-2 text-sm font-bold"><span>{nptName(i.category)}</span><span>{minutesOf(i)} min, {i.affectedManpower} people</span></p>
                    ))}
                  </div>
                )}
                {canUseEntryModule('TARGET', user.role, user.permissions) && <button type="button" onClick={onOpenTarget} className={`${chip(false)} w-full`}>Open Target Setting</button>}
              </div>
            )}
            </div>
            </>}
            </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
