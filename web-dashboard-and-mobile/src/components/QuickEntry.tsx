import React, { useEffect, useMemo, useState } from 'react';
import {
  DefectiveOperatorItem, IncidentCategory, IncidentRecord, LineMasterItem, LineTargetConfig, PhysicalFloor,
  ProductionEntryRecord, QualityEntryRecord, UserAccount
} from '../types';
import {
  HourOption, QualityKind, STANDARD_DEFECT_TYPES, aqlAcceptNumber, getBangladeshTodayIso, hourNoOfSlot, hourOptionsForLine,
  isDepartmentFloor, isFinishingUnit, lineDisplayName, nptCategoriesFor, nptName, qualityKindOf
} from '../data/masterData';
import { EntryModuleId, canUseEntryModule } from '../data/entryModules';
import { EntryNeeds } from '../services/firebaseLiveSync';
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

const MEMORY_KEY = 'nfl_quick_entry';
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
  readOnlyDemo: boolean;
  /** Entries the server refused, so the page must not say they were saved */
  refused?: string[];
  onRefusedSeen?: () => void;
  /** How many entries are still waiting on this phone for the connection */
  unsent?: number;
  /** The hours already saved for this line are not known yet */
  loading?: boolean;
  /** Tells which line and which records this page needs */
  onLook?: (look: { lineId: string; needs: EntryNeeds; key: string }) => void;
  onClose: () => void;
}

const bigInput = 'h-16 w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-center text-3xl font-black text-slate-900 focus:border-blue-600 focus:outline-none';
const textInput = 'h-12 w-full min-w-0 rounded-xl border-2 border-slate-300 bg-white px-3 text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none';
const label = 'mb-1 block text-sm font-bold text-slate-700';
const card = 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const chip = (on: boolean) => `min-h-[44px] rounded-xl border-2 px-3 text-sm font-black ${on ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:border-blue-500'}`;
const saveButton = 'h-14 w-full rounded-xl bg-blue-700 text-lg font-black text-white hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-600';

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

/** Pieces that have gone into the line for the running job. It is one running total, not an hourly number. */
const InputTotal: React.FC<{ lineJob: PlannedJob; onSave: (qty: number) => void }> = ({ lineJob, onSave }) => {
  const [qty, setQty] = useState(lineJob.inputQty ? String(lineJob.inputQty) : '');
  const n = whole(qty);
  return (
    <form className={`${card} mt-3`} onSubmit={e => { e.preventDefault(); if (n !== null) onSave(n); }}>
      <label htmlFor="qe-input" className={label}>Total input so far, job {lineJob.jobNo}</label>
      <div className="flex gap-2">
        <input id="qe-input" inputMode="numeric" autoComplete="off" value={qty} onChange={e => setQty(e.target.value.replace(/\D/g, ''))} className={textInput} />
        <button type="submit" disabled={n === null || n === lineJob.inputQty} className="h-12 shrink-0 rounded-xl bg-slate-800 px-4 text-sm font-black text-white disabled:bg-slate-300 disabled:text-slate-600">Save input</button>
      </div>
      <p className="mt-1 text-xs font-semibold text-slate-600">Change it only when new input goes into the line.</p>
    </form>
  );
};

interface QualityFormProps {
  kind: QualityKind;
  saved?: QualityEntryRecord;
  /** This hour's output, offered as the checked quantity of the end line */
  output: number | null;
  /** Defect names in the order this line uses them most */
  defectNames: string[];
  operators: DefectiveOperatorItem[];
  onSave: (values: Pick<NewQuality, 'checkedGarments' | 'defectiveGarments' | 'defects' | 'totalDefects' | 'defectiveOperators' | 'defectSent' | 'defectReceived' | 'spotSent' | 'spotReceived' | 'auditResult'>) => void;
}

const QualityForm: React.FC<QualityFormProps> = ({ kind, saved, output, defectNames, operators, onSave }) => {
  const start = (v?: number) => (v ? String(v) : '');
  const [checked, setChecked] = useState(saved ? String(saved.checkedGarments) : kind === 'AUDIT' ? String(AUDIT_SAMPLES[0]) : '');
  const [defective, setDefective] = useState(saved ? String(saved.defectiveGarments) : '');
  const [counts, setCounts] = useState<Record<string, number>>(() => Object.fromEntries((saved?.defects || []).map(d => [d.defectType, d.count])));
  const [showAll, setShowAll] = useState(false);
  const [people, setPeople] = useState((saved?.defectiveOperators || []).map(o => ({ name: o.name, process: o.process, defects: String(o.defects) })));
  const [moves, setMoves] = useState({ defectSent: start(saved?.defectSent), defectReceived: start(saved?.defectReceived), spotSent: start(saved?.spotSent), spotReceived: start(saved?.spotReceived) });
  const pieces = whole(checked) ?? 0;
  const bad = whole(defective);
  const accept = aqlAcceptNumber(pieces);
  const over = bad !== null && bad > accept;
  const [failByHand, setFailByHand] = useState(kind === 'AUDIT' && saved?.auditResult === 'FAIL' && saved.defectiveGarments <= aqlAcceptNumber(saved.checkedGarments));
  const [problem, setProblem] = useState<string | null>(null);

  const totalDefects = Object.values(counts).reduce((a, c) => a + c, 0);
  const shownDefects = showAll ? defectNames : defectNames.filter((d, i) => i < COMMON_DEFECTS || counts[d] > 0);
  const add = (name: string, by: number) => { setProblem(null); setCounts(prev => ({ ...prev, [name]: Math.max(0, (prev[name] || 0) + by) })); };
  const setPerson = (i: number, key: 'name' | 'process' | 'defects', value: string) => {
    setProblem(null);
    setPeople(prev => prev.map((p, n) => {
      if (n !== i) return p;
      // The same person usually sews the same process, so it is filled in from the last entry.
      const known = key === 'name' && !p.process ? operators.find(o => o.name.toLowerCase() === value.trim().toLowerCase()) : undefined;
      return { ...p, [key]: value, ...(known ? { process: known.process } : {}) };
    }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const typed = people.filter(p => p.name.trim() || p.process.trim() || p.defects);
    const wrong =
      pieces <= 0 ? 'Enter how many pieces were checked.'
        : bad === null ? 'Enter how many pieces were defective. Use 0 if none.'
        : bad > pieces ? 'Defective pieces cannot be more than checked pieces.'
        : totalDefects < bad ? 'Tap at least one defect for each defective piece.'
        : bad === 0 && totalDefects > 0 ? 'Defects are tapped but defective pieces is 0. Correct one of them.'
        : typed.some(p => !p.name.trim() || !p.process.trim() || !(Number(p.defects) > 0)) ? 'Each operator needs a name, a process and a defect count.'
        : null;
    setProblem(wrong);
    if (wrong) return;
    const moved = (v: string) => (kind === 'END' ? whole(v) ?? 0 : 0);
    onSave({
      checkedGarments: pieces,
      defectiveGarments: bad!,
      defects: Object.entries(counts).filter(([, c]) => c > 0).map(([defectType, count]) => ({ defectType, count })),
      totalDefects,
      defectiveOperators: typed.map(p => ({ name: p.name.trim(), process: p.process.trim(), defects: Number(p.defects) })),
      defectSent: moved(moves.defectSent),
      defectReceived: moved(moves.defectReceived),
      spotSent: moved(moves.spotSent),
      spotReceived: moved(moves.spotReceived),
      ...(kind === 'AUDIT' ? { auditResult: over || failByHand ? 'FAIL' as const : 'PASS' as const } : {})
    });
  };

  const failed = over || failByHand;
  return (
    <form className="space-y-3" onSubmit={submit}>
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
          <p className={label}>Defects: tap once for each one found{totalDefects > 0 ? ` (${totalDefects})` : ''}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {shownDefects.map(d => {
              const c = counts[d] || 0;
              return (
                <div key={d} className={`flex overflow-hidden rounded-xl border-2 ${c > 0 ? 'border-red-600 bg-red-50' : 'border-slate-300 bg-white'}`}>
                  <button type="button" onClick={() => add(d, 1)} aria-label={`Add ${d}`} className="flex min-h-[52px] min-w-0 flex-1 items-center justify-between gap-1 px-2 text-left text-sm font-bold text-slate-900">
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

      {bad !== 0 && (
        <div className={card}>
          <p className={label}>Operators who made the defects</p>
          {people.map((p, i) => (
            <div key={i} className="mb-3 grid grid-cols-[1fr_64px_44px] gap-2 sm:grid-cols-[1fr_1fr_64px_44px]">
              <input list="qe-names" aria-label="Operator name" placeholder="Name" value={p.name} onChange={e => setPerson(i, 'name', e.target.value)} className={`${textInput} col-span-3 sm:col-span-1`} />
              <input list="qe-processes" aria-label="Process" placeholder="Process" value={p.process} onChange={e => setPerson(i, 'process', e.target.value)} className={textInput} />
              <input inputMode="numeric" aria-label="Defects" placeholder="Qty" value={p.defects} onChange={e => setPerson(i, 'defects', e.target.value.replace(/\D/g, ''))} className={`${textInput} px-1 text-center`} />
              <button type="button" aria-label="Remove operator" onClick={() => setPeople(prev => prev.filter((_, n) => n !== i))} className="h-12 rounded-xl bg-slate-200 text-lg font-black text-slate-800">✕</button>
            </div>
          ))}
          <button type="button" onClick={() => setPeople(prev => [...prev, { name: '', process: '', defects: '' }])} className={chip(false)}>Add operator</button>
          <datalist id="qe-names">{Array.from(new Set(operators.map(o => o.name))).map(n => <option key={n} value={n} />)}</datalist>
          <datalist id="qe-processes">{Array.from(new Set(operators.map(o => o.process))).map(n => <option key={n} value={n} />)}</datalist>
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
  user, lines, lockedFloor, targets, productions, qualities, incidents, onSaveProduction, onSaveQuality, onSaveSetup, onSaveNpt, onResolveNpt, onOpenTarget, readOnlyDemo, refused = [], onRefusedSeen, unsent = 0, loading = false, onLook, onClose
}) => {
  const jobs = JOBS.filter(j => canUseEntryModule(j.module, user.role, user.permissions));
  const openLines = useMemo(() => lines.filter(l =>
    l.isActive !== false && !isDepartmentFloor(l.floor) &&
    (!lockedFloor || l.floor === lockedFloor) && (!user.allowedLines?.length || user.allowedLines.includes(l.id))
  ), [lines, lockedFloor, user.allowedLines]);
  const myLines = openLines.filter(l => !isFinishingUnit(l.id));
  const [remembered] = useState<{ job?: Job; line?: string; floor?: string }>(() => {
    try { return JSON.parse(localStorage.getItem(MEMORY_KEY) || '{}') || {}; } catch { return {}; }
  });
  const [job, setJob] = useState<Job | undefined>(() => (jobs.find(j => j.id === remembered.job) || jobs.find(j => j.id === usualJob(user)) || jobs[0])?.id);
  const [sewingLine, setSewingLine] = useState(() => (myLines.find(l => l.id === remembered.line) || myLines[0])?.id || '');
  // Iron and packing are counted for the whole floor, so there the choice is a floor and not a line.
  const [unitFloor, setUnitFloor] = useState(remembered.floor || '');
  const ofOutput = job === 'OUTPUT' || job === 'IRON' || job === 'PACK';
  const ofUnit = job === 'IRON' || job === 'PACK';
  const units = ofUnit ? openLines.filter(l => l.id.startsWith(`${job}-`)) : [];
  const lineId = ofUnit ? (units.find(l => l.floor === unitFloor) || units[0])?.id || '' : sewingLine;
  const place = ofUnit ? lineDisplayName(lineId) : `line ${lineId}`;
  const [pickedHour, setPickedHour] = useState<number | null>(null);
  const [pickedJob, setPickedJob] = useState<{ at: string; jobNo: string; styleNo: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [refusedBefore, setRefusedBefore] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!job) return;
    try { localStorage.setItem(MEMORY_KEY, JSON.stringify({ job, line: sewingLine, floor: unitFloor })); } catch { /* storage is off: the choice is just not remembered */ }
  }, [job, sewingLine, unitFloor]);

  useEffect(() => {
    if (!job || !lineId) return;
    const needs: EntryNeeds = { production: ofOutput || job === 'END', quality: !ofOutput && job !== 'NPT', npt: job === 'NPT' };
    onLook?.({ lineId, needs, key: `${job} ${lineId}` });
  }, [job, lineId]);

  const today = getBangladeshTodayIso();
  const line = openLines.find(l => l.id === lineId);
  const seen = (r: { isDemo?: boolean }) => readOnlyDemo || !r.isDemo;
  const setup = targets.find(t => t.lineId === lineId && t.date === today && seen(t));
  const planned = Math.ceil(setup?.totalShiftHours || 8);
  const options: HourOption[] = lineId ? hourOptionsForLine(lineId) : [];
  const inHour = <T extends { lineId: string; date: string; hourSlot: string; isDemo?: boolean }>(list: T[], no: number, ok: (r: T) => boolean = () => true) =>
    list.find(r => r.lineId === lineId && r.date === today && seen(r) && hourNoOfSlot(lineId, r.hourSlot) === no && ok(r));
  const outputIn = (no: number) => inHour(productions, no);
  const kind: QualityKind = job === 'INLINE' ? 'INLINE' : job === 'AUDIT' ? 'AUDIT' : 'END';
  const checkIn = (no: number) => inHour(qualities, no, q => qualityKindOf(q) === kind);
  const isSaved = (no: number) => Boolean(ofOutput ? outputIn(no) : checkIn(no));

  // An hour is typed in after it ends, so the page opens on the first finished hour that is still empty.
  const clockHour = Math.floor((now + 6 * 3600000) / 3600000) % 24;
  const startOf = (o: HourOption) => Number(o.key.slice(0, 2));
  const finished = options.filter(o => startOf(o) < clockHour).length;
  const running = options.find(o => startOf(o) === clockHour)?.no;
  const missing = options.filter(o => o.no <= Math.min(finished, planned) && !isSaved(o.no)).map(o => o.no);
  const hour = pickedHour ?? missing[0] ?? running ?? Math.max(1, Math.min(finished, planned));
  // A line with several jobs today: the reporter confirms which one this hour's pieces belong to.
  const lineJobs = setup && setup.hourlyTargetPcs > 0 ? jobsOf(setup) : [];
  const hourEntry = outputIn(hour);
  const usualLineJob = lineJobs.length > 0 ? (hourEntry ? jobInHour(lineJobs, hour, hourEntry) : expectedJobAt(lineJobs, hour, outputIn(hour - 1))) : undefined;
  const lineJob = lineJobs.find(j => pickedJob && pickedJob.at === `${lineId}|${hour}` && sameJob(j, pickedJob)) || usualLineJob;
  const shownHours = options.filter(o => o.no <= Math.max(planned, running ?? 0, hour) || isSaved(o.no));
  const hourName = options[hour - 1]?.label || '';

  const choose = (change: () => void) => { change(); setPickedHour(null); setDone(null); };
  const saved = (text: string) => {
    setDone(readOnlyDemo ? 'This is a demo, so nothing was saved.' : `Saved. ${ofUnit ? place : `Line ${lineId}`}, ${text}`);
    setRefusedBefore(refused.length);
    setPickedHour(null);
    document.getElementById('qe-top')?.scrollIntoView({ block: 'start' });
  };
  const base = () => ({ lineId, floor: line!.floor as PhysicalFloor, date: today, hourSlot: options[hour - 1].key, styleNumber: ofUnit ? '' : lineJob?.item || setup?.styleNumber || '', remarks: '', reportedBy: user.name, isDemo: false });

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
  const closedHour = Boolean(record) && !readOnlyDemo && (user.role === 'PRODUCTION_REPORTER' || user.role === 'QUALITY_REPORTER');
  const formKey = `${job}|${lineId}|${hour}|${record ? record.id : 'new'}`;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-100 text-slate-900" role="dialog" aria-modal="true" aria-label="Quick entry">
      <div id="qe-top" className="mx-auto max-w-2xl px-3 pb-10">
        <div className="flex items-center justify-between py-3">
          <h2 className="text-xl font-black">Quick entry</h2>
          <button type="button" onClick={onClose} className="min-h-[44px] rounded-xl bg-slate-800 px-4 text-sm font-black text-white">Close</button>
        </div>

        {!job ? (
          <p className={`${card} text-base font-bold`}>Your account has no data entry access. Ask the Admin to give it in Users &amp; approvals.</p>
        ) : (
          <>
            {jobs.length > 1 && (
              <div className={`grid gap-2 ${jobs.length > 3 ? `${jobs.length === 4 ? 'grid-cols-2' : 'grid-cols-3'} sm:grid-flow-col sm:auto-cols-fr sm:grid-cols-none` : 'auto-cols-fr grid-flow-col'}`} role="group" aria-label="What to enter">
                {jobs.map(j => (
                  <button key={j.id} type="button" aria-pressed={job === j.id} onClick={() => choose(() => setJob(j.id))} className={`min-h-[56px] rounded-xl border-2 px-1 text-sm font-black leading-tight ${job === j.id ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-900'}`}>
                    {j.label}<span className="hidden text-xs font-semibold sm:block">{j.who}</span>
                  </button>
                ))}
              </div>
            )}

            {!line ? (
              <p className={`${card} mt-3 text-base font-bold`}>{ofUnit ? `${JOBS.find(j => j.id === job)!.label} is not open to your account.` : 'No sewing line is open to your account.'} Ask the Admin to add it in Users &amp; approvals.</p>
            ) : (
            <>
            <div className={`${card} mt-3 flex items-center gap-3`}>
              {ofUnit && units.length === 1 ? (
                <p className="text-lg font-black">{line.floor}, whole floor</p>
              ) : ofUnit ? (
                <div className="grid flex-1 auto-cols-fr grid-flow-col gap-2" role="group" aria-label="Floor">
                  {units.map(l => <button key={l.id} type="button" aria-pressed={l.id === lineId} className={chip(l.id === lineId)} onClick={() => choose(() => setUnitFloor(l.floor))}>{l.floor}</button>)}
                </div>
              ) : (
              <>
              <label htmlFor="qe-line" className="shrink-0 text-lg font-black">Line</label>
              <select id="qe-line" value={lineId} onChange={e => { const v = e.target.value; choose(() => setSewingLine(v)); }} className="h-12 rounded-xl border-2 border-slate-300 bg-white px-3 text-xl font-black text-slate-900">
                {(['Sew 1', 'Sew 2', 'Sew 3'] as const).map(f => {
                  const own = myLines.filter(l => l.floor === f);
                  return own.length > 0 && <optgroup key={f} label={f}>{own.map(l => <option key={l.id} value={l.id}>{l.id}</option>)}</optgroup>;
                })}
              </select>
              <span className="min-w-0 text-sm font-bold text-slate-700">{lineJob ? [lineJob.jobNo && `Job ${lineJob.jobNo}`, lineJob.styleNo, lineJob.item].filter(Boolean).join(', ') : 'No target set today'}</span>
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
              <p role="status" className="mt-3 rounded-xl bg-amber-300 p-3 text-base font-black text-slate-900">{unsent === 1 ? '1 entry is' : `${unsent} entries are`} saved only on this phone. The app sends {unsent === 1 ? 'it' : 'them'} when the connection is back. Do not log out before that.</p>
            ) : done && refused.length <= refusedBefore && <p role="status" className="mt-3 rounded-xl bg-emerald-800 p-3 text-base font-black text-white">{done}</p>}

            {loading && <p className={`${card} mt-3 text-base font-bold`}>Loading what is already saved for {place}</p>}
            <div hidden={loading}>

            {job !== 'NPT' && (
              <div className="mt-3">
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-5" role="group" aria-label="Hour">
                  {shownHours.map(o => {
                    const p = outputIn(o.no);
                    const q = checkIn(o.no);
                    const state = isSaved(o.no) ? (ofOutput ? `${p?.outputQty} pcs` : kind === 'AUDIT' ? q?.auditResult === 'FAIL' ? 'Fail' : 'Pass' : `${q?.checkedGarments} pcs`) : missing.includes(o.no) ? 'Missing' : o.no === running ? 'Running' : '';
                    return (
                      <button key={o.no} type="button" aria-pressed={hour === o.no} onClick={() => { setPickedHour(o.no); setDone(null); }}
                        className={`min-h-[54px] rounded-xl border-2 px-1 text-sm font-black leading-tight ${hour === o.no ? 'border-blue-700 bg-blue-700 text-white' : isSaved(o.no) ? 'border-emerald-700 bg-emerald-50 text-emerald-900' : missing.includes(o.no) ? 'border-orange-600 bg-orange-50 text-orange-900' : 'border-slate-300 bg-white text-slate-700'}`}>
                        {o.label}<span className="block text-xs font-bold">{state || '\u00a0'}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="my-3 text-lg font-black">{JOBS.find(j => j.id === job)!.label}, {ofUnit ? line.floor : `line ${lineId}`}, {hourName}</p>
              </div>
            )}

            {closedHour && (
              <p className={`${card} mb-3 text-base font-bold`}>{hourName} is already saved{ofOutput ? `: ${(record as ProductionEntryRecord).outputQty} pieces` : `: ${(record as QualityEntryRecord).checkedGarments} checked, ${(record as QualityEntryRecord).defectiveGarments} defective`}. If it is wrong, tell IE or Admin the right number. They can change it.</p>
            )}

            {ofOutput && (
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
                  onSave={qty => { onSaveProduction({ ...base(), ...(lineJobs.length > 1 && lineJob ? { jobNo: lineJob.jobNo, styleNo: lineJob.styleNo } : {}), outputQty: qty, isConfirmedZero: qty === 0 }); saved(`${hourName}: ${qty} pieces.`); }} />}
                {job === 'OUTPUT' && setup && lineJob?.jobNo && canUseEntryModule('TARGET', user.role, user.permissions) && (
                  <InputTotal key={`${lineId}|${lineJob.jobNo}|${lineJob.styleNo}|${lineJob.inputQty}`} lineJob={lineJob} onSave={qty => { onSaveSetup(withInput(setup, lineJob, qty)); saved(`total input ${qty} pieces.`); }} />
                )}
              </>
            )}

            {!closedHour && (job === 'INLINE' || job === 'END' || job === 'AUDIT') && (
              <QualityForm key={formKey} kind={kind} saved={record as QualityEntryRecord | undefined} output={outputIn(hour)?.outputQty ?? null} defectNames={defectNames} operators={operators}
                onSave={v => {
                  onSaveQuality({ ...base(), ...v, isConfirmedZero: v.defectiveGarments === 0, entryType: kind === 'END' ? 'DHU' : kind });
                  saved(`${hourName}: ${kind === 'AUDIT' ? `audit ${v.auditResult === 'FAIL' ? 'failed' : 'passed'}` : `${v.checkedGarments} checked, ${v.totalDefects} defects`}.`);
                }} />
            )}

            {job === 'NPT' && (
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
            </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
