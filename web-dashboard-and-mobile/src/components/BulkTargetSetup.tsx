import React, { useEffect, useMemo, useState } from 'react';
import { LineMasterItem, LineTargetConfig, FloorManpowerRecord, PhysicalFloor } from '../types';
import { isDepartmentFloor, lineDisplayName, unitWord, isFinishingUnit, finishingUnitId, GARMENT_ITEMS, floorMatches } from '../data/masterData';

type FloorName = PhysicalFloor;

interface Row {
  style: string;
  smv: string;
  total: string;
  eff: string;
  /** Cutting / Print / Embroidery: the hourly target is typed directly, in pieces */
  hr: string;
  hours: string;
  job: string;
  styleNo: string;
  order: string;
  input: string;
  earlier: string;
}

const JOB_FIELDS: Array<{ key: 'job' | 'styleNo' | 'order' | 'input' | 'earlier'; label: string; numeric: boolean }> = [
  { key: 'job', label: 'Job No', numeric: false },
  { key: 'styleNo', label: 'Style No', numeric: false },
  { key: 'order', label: 'Order qty', numeric: true },
  { key: 'input', label: 'Total input qty', numeric: true },
  { key: 'earlier', label: 'Earlier output', numeric: true }
];

interface Props {
  /** A floor-bound person sees only their own floor */
  onlyFloor?: PhysicalFloor | null;
  lines: LineMasterItem[];
  targets: LineTargetConfig[];
  floorTotals: FloorManpowerRecord[];
  date: string;
  userName: string;
  onSaveSetup: (setup: LineTargetConfig) => void;
  onSaveFloorManpower: (record: FloorManpowerRecord) => void;
}

const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a * 100) / b)}%` : '—');

/** Hourly target = total manpower x 60 x target % / SMV. 0 when something is missing. */
export function autoHourlyTarget(total: number, smv: number, effPct: number): number {
  if (!(total > 0) || !(smv > 0) || !(effPct > 0)) return 0;
  return Math.round((total * 60 * (effPct / 100)) / smv);
}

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

const box = 'w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500';

/** Item of a sewing line: a dropdown of the basic items, plus "Custom item" for anything else. */
const ItemPicker: React.FC<{ value: string; onChange: (v: string) => void; className?: string }> = ({ value, onChange, className = '' }) => {
  const isItem = (GARMENT_ITEMS as string[]).includes(value);
  const [custom, setCustom] = useState(!isItem && value.trim() !== '');
  return (
    <div className={className}>
      <select
        value={custom ? '__custom' : isItem ? value : ''}
        onChange={e => {
          if (e.target.value === '__custom') { setCustom(true); onChange(''); }
          else { setCustom(false); onChange(e.target.value); }
        }}
        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold text-slate-900"
      >
        <option value="">Choose item</option>
        {GARMENT_ITEMS.map(it => <option key={it} value={it}>{it}</option>)}
        <option value="__custom">Custom item…</option>
      </select>
      {custom && (
        <input type="text" placeholder="Type the item name" value={value} onChange={e => onChange(e.target.value)}
          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold text-slate-900" />
      )}
    </div>
  );
};

export const BulkTargetSetup: React.FC<Props> = ({ onlyFloor = null, lines, targets, floorTotals, date, userName, onSaveSetup, onSaveFloorManpower }) => {
  const [floor, setFloor] = useState<FloorName>(onlyFloor || 'Sew 2');
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [fm, setFm] = useState<Record<string, string>>({});
  const [fmMessage, setFmMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const isDesktop = useIsDesktop();
  const dept = isDepartmentFloor(floor);
  const unit = unitWord(floor);

  const floorLines = useMemo(
    () => lines.filter(l => l.isActive !== false && floorMatches(l.floor, floor) && !isFinishingUnit(l.id)),
    [lines, floor]
  );

  /** The job details of a line's most recent set-up: a job runs for days, so nobody types it again each morning. */
  const jobOf = (id: string) => {
    const last = targets
      .filter(t => t.lineId === id && !t.isDemo && t.date <= date && t.jobNo)
      .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const text = (v?: number) => (v ? String(v) : '');
    return {
      job: last?.jobNo || '', styleNo: last?.styleNo || '',
      order: text(last?.orderQty), input: text(last?.inputQty), earlier: text(last?.earlierOutputQty)
    };
  };

  // What is already saved for today is shown. A line never set up starts blank with Target % 100.
  const rowFor = (id: string): Row => {
    if (rows[id]) return rows[id];
    const saved = targets.find(t => t.lineId === id && t.date === date && !t.isDemo);
    if (saved) {
      const total = (saved.operatorsCount || 0) + (saved.helpersCount || 0) + (saved.finishingStaffCount || 0);
      return {
        style: saved.styleNumber || '',
        smv: saved.smv ? String(saved.smv) : '',
        total: total > 0 ? String(total) : '',
        eff: String(saved.targetEfficiencyPct ?? 100),
        hr: saved.hourlyTargetPcs ? String(saved.hourlyTargetPcs) : '',
        hours: String(saved.totalShiftHours || 8),
        ...jobOf(id)
      };
    }
    return { style: '', smv: '', total: '', eff: '100', hr: '', hours: '8', ...jobOf(id) };
  };

  const setField = (id: string, key: keyof Row, value: string) => {
    setMessage(null);
    setRows(prev => {
      const row = { ...rowFor(id), ...prev[id] };
      // A new job must not keep the quantities of the job before it.
      const carried = jobOf(id);
      const newJob = key === 'job' && carried.job !== '' && row.job === carried.job && value !== carried.job;
      return { ...prev, [id]: { ...row, ...(newJob ? { styleNo: '', order: '', input: '', earlier: '' } : {}), [key]: value } };
    });
  };

  const problemWith = (id: string, r: Row): string | null => {
    if (!(num(r.hours) >= 1 && num(r.hours) <= 15 && Number.isInteger(num(r.hours)))) return `${dept ? lineDisplayName(id) : `Line ${id}`}: planned hours must be a whole number from 1 to 15.`;
    if (dept) return num(r.hr) > 0 ? null : `${lineDisplayName(id)}: enter the hourly target (pcs).`;
    if (!(num(r.smv) > 0)) return `Line ${id}: enter the SMV.`;
    if (!(num(r.total) > 0)) return `Line ${id}: enter the total manpower.`;
    if (!(num(r.eff) > 0)) return `Line ${id}: enter the target %.`;
    const bad = JOB_FIELDS.find(f => f.numeric && r[f.key].trim() !== '' && !(num(r[f.key]) >= 0));
    if (bad) return `Line ${id}: ${bad.label} must be 0 or more.`;
    if (r.job.trim() === '' && JOB_FIELDS.some(f => f.key !== 'job' && r[f.key].trim() !== '')) return `Line ${id}: enter the Job No.`;
    return null;
  };

  const toSetup = (id: string, r: Row): LineTargetConfig => {
    const total = dept ? 0 : num(r.total), smv = dept ? 0 : num(r.smv), eff = dept ? 100 : num(r.eff);
    const hourly = dept ? Math.round(num(r.hr)) : autoHourlyTarget(total, smv, eff);
    return {
      lineId: id,
      floor,
      date,
      dailyTargetPcs: hourly * num(r.hours),
      hourlyTargetPcs: hourly,
      targetEfficiencyPct: eff,
      buyer: '',
      styleNumber: r.style.trim(),
      smv,
      // The line's total manpower is kept in operatorsCount; helpers and finishing stay 0, so the total is the same everywhere.
      operatorsCount: total,
      machinesCount: total,
      helpersCount: 0,
      finishingStaffCount: 0,
      includeHelpersInEfficiency: true,
      workingHoursSoFar: num(r.hours),
      totalShiftHours: num(r.hours),
      ...(dept
        ? {}
        : {
            jobNo: r.job.trim(),
            styleNo: r.styleNo.trim(),
            orderQty: num(r.order) || 0,
            inputQty: num(r.input) || 0,
            earlierOutputQty: num(r.earlier) || 0
          }),
      isDemo: false
    };
  };

  const touched = (r: Row) => (dept ? r.hr.trim() !== '' : r.smv.trim() !== '' || r.total.trim() !== '');

  const saveAll = () => {
    const active = floorLines.map(l => ({ id: l.id, r: rowFor(l.id) })).filter(x => touched(x.r));
    const first = active.map(x => problemWith(x.id, x.r)).find(Boolean);
    if (first) { setMessage({ ok: false, text: `${first} Nothing was saved.` }); return; }
    if (active.length === 0) { setMessage({ ok: false, text: dept ? `Enter the hourly target for at least one ${unit.toLowerCase()}.` : 'Enter SMV and total manpower for at least one line.' }); return; }
    active.forEach(x => onSaveSetup(toSetup(x.id, x.r)));
    setMessage({ ok: true, text: dept ? `Saved ${active.length} ${unit.toLowerCase()}${active.length === 1 ? '' : 's'} for ${floor}.` : `Saved ${active.length} lines for ${floor}. Hourly targets were worked out automatically.` });
  };

  const saveOne = (id: string) => {
    const r = rowFor(id);
    const p = problemWith(id, r);
    if (p) { setMessage({ ok: false, text: p }); return; }
    onSaveSetup(toSetup(id, r));
    setMessage({ ok: true, text: `Saved ${lineDisplayName(id)}.` });
  };

  const lineStats = floorLines.map(l => {
    const r = rowFor(l.id);
    const total = dept ? 0 : num(r.total) || 0;
    const hourly = dept ? Math.max(0, Math.round(num(r.hr) || 0)) : autoHourlyTarget(total, num(r.smv), num(r.eff));
    return { id: l.id, r, total, hourly, daily: hourly * (num(r.hours) || 0), ready: hourly > 0 };
  });
  const setCount = lineStats.filter(x => x.ready).length;
  const sumTotal = lineStats.reduce((a, x) => a + (x.ready ? x.total : 0), 0);
  const sumHourly = lineStats.reduce((a, x) => a + x.hourly, 0);
  const sumDaily = lineStats.reduce((a, x) => a + x.daily, 0);

  // ---------- floor-wise totals (typed once for the floor, not line by line) ----------
  const savedFloor = floorTotals.find(f => f.floor === floor && f.date === date);
  const fmVal = (k: keyof FloorManpowerRecord & string, saved: number | undefined) =>
    fm[`${floor}|${k}`] !== undefined ? fm[`${floor}|${k}`] : saved !== undefined ? String(saved) : '';
  const setFmVal = (k: string, v: string) => { setFmMessage(null); setFm(prev => ({ ...prev, [`${floor}|${k}`]: v })); };
  const n = (k: keyof FloorManpowerRecord & string, saved: number | undefined) => Number(fmVal(k, saved)) || 0;
  const tm = n('totalMachines', savedFloor?.totalMachines);
  const mr = n('machinesRunning', savedFloor?.machinesRunning);
  const op = n('operatorsPresent', savedFloor?.operatorsPresent);
  const hp = n('helpersPresent', savedFloor?.helpersPresent);
  const hw = n('operatorsOnHandwork', savedFloor?.operatorsOnHandwork);
  const plannedManpower = floorLines.reduce((s, l) => {
    const r = rowFor(l.id);
    return s + (num(r.total) || 0);
  }, 0);

  const saveFloor = () => {
    const keys: Array<[keyof FloorManpowerRecord & string, number | undefined]> = [
      ['totalMachines', savedFloor?.totalMachines], ['machinesRunning', savedFloor?.machinesRunning],
      ['operatorsPresent', savedFloor?.operatorsPresent], ['helpersPresent', savedFloor?.helpersPresent],
      ['operatorsOnHandwork', savedFloor?.operatorsOnHandwork]
    ];
    if (keys.some(([k, s]) => fmVal(k, s).trim() === '')) { setFmMessage({ ok: false, text: 'Fill all five boxes (use 0 if none).' }); return; }
    if (mr > tm) { setFmMessage({ ok: false, text: 'Machines running cannot be more than total machines.' }); return; }
    if (hw > op) { setFmMessage({ ok: false, text: 'Operators on handwork cannot be more than operators present.' }); return; }
    onSaveFloorManpower({
      floor, date, totalMachines: tm, machinesRunning: mr, operatorsPresent: op, helpersPresent: hp,
      operatorsOnHandwork: hw, updatedBy: userName, updatedMillis: Date.now()
    });
    setFmMessage({ ok: true, text: `Saved ${floor} totals for today.` });
  };

  const fmFields: Array<[keyof FloorManpowerRecord & string, string, number | undefined]> = [
    ['totalMachines', 'Total machines', savedFloor?.totalMachines],
    ['machinesRunning', 'Total running machines today', savedFloor?.machinesRunning],
    ['operatorsPresent', 'Operators present today', savedFloor?.operatorsPresent],
    ['helpersPresent', 'Helpers present today', savedFloor?.helpersPresent],
    ['operatorsOnHandwork', 'Operators doing handwork (helper work)', savedFloor?.operatorsOnHandwork]
  ];

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="text-sm font-black text-slate-900">Target Setting: all {dept ? `${unit.toLowerCase()}s` : 'lines'} of {floor} at once</div>
        <div className="mt-1 text-[11px] text-slate-500">
          {dept ? `Type the hourly target of each ${unit.toLowerCase()} in pieces. Daily = hourly x planned hours.` : 'Hourly target = total manpower x 60 x target % / SMV. It is worked out for you. Daily = hourly x planned hours.'}
          {!dept && ' Job No, Style No and quantities appear on the line TV and stay filled in until the job changes. Earlier output is only for a job that was already running before its Job No was entered here.'}
          {' '}A line without a target today is treated as not running that day.
        </div>
        <div className="mt-3 grid grid-cols-3 gap-1.5 sm:inline-grid">
          {(onlyFloor ? [onlyFloor] : (['Sew 1', 'Sew 2', 'Sew 3', 'Cutting', 'Print', 'Embroidery'] as FloorName[])).map(f => (
            <button
              key={f}
              type="button"
              onClick={() => { setFloor(f); setRows({}); setMessage(null); setFmMessage(null); }}
              className={`rounded-lg px-4 py-2 text-xs font-black ${floor === f ? 'bg-[#1976D2] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {message && (
        <div className={`rounded-lg border px-3 py-2 text-xs font-bold ${message.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-red-300 bg-red-50 text-red-800'}`}>
          {message.ok ? '✓ ' : '⚠️ '}{message.text}
        </div>
      )}

      {/* summary strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          [dept ? `${unit}s set` : 'Lines set', `${setCount} / ${floorLines.length}`],
          ...(dept ? [] : [['Total manpower', String(sumTotal)]]),
          ['Hourly target (floor)', String(sumHourly)],
          ['Daily target (floor)', String(sumDaily)]
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{k}</div>
            <div className="text-lg font-black text-[#0A2558]">{v}</div>
          </div>
        ))}
      </div>

      {isDesktop ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className={`w-full text-sm ${dept ? 'min-w-[760px]' : 'min-w-[1240px]'}`}>
            <thead>
              <tr className="bg-[#0A2558] text-[11px] uppercase tracking-wide text-white">
                <th className="px-3 py-2.5 text-left">{unit}</th>
                {!dept && JOB_FIELDS.map(f => <th key={f.key} className="px-2 py-2.5">{f.label}</th>)}
                {!dept && <th className="px-2 py-2.5 text-left">Item</th>}
                {dept ? (
                  <th className="px-2 py-2.5">Hourly target (pcs)</th>
                ) : (
                  <>
                    <th className="px-2 py-2.5">SMV</th>
                    <th className="px-2 py-2.5">Total manpower</th>
                    <th className="px-2 py-2.5">Target %</th>
                  </>
                )}
                <th className="px-2 py-2.5">Planned hours</th>
                <th className="px-2 py-2.5">Hourly</th>
                <th className="px-2 py-2.5">Daily</th>
                <th className="px-2 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {lineStats.map((x, idx) => {
                const cell = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-center text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500';
                return (
                  <tr key={x.id} className={idx % 2 ? 'bg-slate-50' : 'bg-white'}>
                    <td className="px-3 py-1.5"><span className="rounded bg-[#0A2558] px-2.5 py-1 text-xs font-black text-white">{lineDisplayName(x.id)}</span></td>
                    {!dept && JOB_FIELDS.map(f => (
                      <td key={f.key} className="w-28 px-1 py-1.5">
                        <input type={f.numeric ? 'number' : 'text'} min={f.numeric ? 0 : undefined} aria-label={`${f.label}, line ${x.id}`} value={x.r[f.key]} onChange={e => setField(x.id, f.key, e.target.value)} className={cell} />
                      </td>
                    ))}
                    {!dept && <td className="min-w-[130px] px-2 py-1.5"><ItemPicker value={x.r.style} onChange={v => setField(x.id, 'style', v)} /></td>}
                    {dept ? (
                      <td className="w-40 px-2 py-1.5"><input type="number" inputMode="numeric" min={0} value={x.r.hr} onChange={e => setField(x.id, 'hr', e.target.value)} className={cell} /></td>
                    ) : (
                      <>
                    <td className="w-24 px-2 py-1.5"><input type="number" inputMode="decimal" step="any" min={0} value={x.r.smv} onChange={e => setField(x.id, 'smv', e.target.value)} className={cell} /></td>
                    <td className="w-32 px-2 py-1.5"><input type="number" inputMode="numeric" min={0} value={x.r.total} onChange={e => setField(x.id, 'total', e.target.value)} className={cell} /></td>
                    <td className="w-24 px-2 py-1.5"><input type="number" inputMode="decimal" step="any" min={0} value={x.r.eff} onChange={e => setField(x.id, 'eff', e.target.value)} className={cell} /></td>
                      </>
                    )}
                    <td className="w-20 px-2 py-1.5"><input type="number" inputMode="numeric" min={1} max={15} aria-label={`Planned hours, ${lineDisplayName(x.id)}`} value={x.r.hours} onChange={e => setField(x.id, 'hours', e.target.value)} className={cell} /></td>
                    <td className="w-24 px-2 py-1.5 text-center font-black text-emerald-700">{x.ready ? x.hourly : '—'}</td>
                    <td className="w-24 px-2 py-1.5 text-center font-black text-slate-700">{x.ready ? x.daily : '—'}</td>
                    <td className="w-20 px-2 py-1.5"><button type="button" onClick={() => saveOne(x.id)} className="rounded-md bg-slate-100 px-3 py-1.5 text-[11px] font-black text-slate-700 hover:bg-slate-200">Save</button></td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-100 font-black text-slate-900">
                <td className="px-3 py-2" colSpan={dept ? 2 : 3 + JOB_FIELDS.length}>Floor total ({setCount} {dept ? `${unit.toLowerCase()}s` : 'lines'})</td>
                {dept ? <td /> : (<><td className="px-2 py-2 text-center">{sumTotal}</td><td className="px-2 py-2" /></>)}
                <td />
                <td className="px-2 py-2 text-center text-emerald-700">{sumHourly}</td>
                <td className="px-2 py-2 text-center">{sumDaily}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <div className="space-y-2">
          {lineStats.map(x => (
            <div key={x.id} className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="mb-2 flex items-center gap-2">
                <span className="rounded bg-[#0A2558] px-2.5 py-1 text-xs font-black text-white">{lineDisplayName(x.id)}</span>
                <span className={`ml-auto rounded-lg px-2.5 py-1 text-xs font-black ${x.ready ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-400'}`}>
                  {x.ready ? `${x.hourly} /hr · ${x.daily}/day` : '— /hr'}
                </span>
                <button type="button" onClick={() => saveOne(x.id)} className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-black text-slate-700">Save</button>
              </div>
              {!dept && (
                <div className="mb-2 grid grid-cols-2 gap-2">
                  {JOB_FIELDS.map(f => (
                    <label key={f.key}>
                      <span className="mb-0.5 block text-[10px] font-bold text-slate-500">{f.label}</span>
                      <input type={f.numeric ? 'number' : 'text'} inputMode={f.numeric ? 'numeric' : undefined} min={f.numeric ? 0 : undefined} value={x.r[f.key]} onChange={e => setField(x.id, f.key, e.target.value)} className={box} />
                    </label>
                  ))}
                  <div>
                    <span className="mb-0.5 block text-[10px] font-bold text-slate-500">Item</span>
                    <ItemPicker value={x.r.style} onChange={v => setField(x.id, 'style', v)} />
                  </div>
                </div>
              )}
              {dept ? (
                <label className="block">
                  <span className="mb-0.5 block text-[10px] font-bold text-slate-500">Hourly target (pcs)</span>
                  <input type="number" inputMode="numeric" min={0} value={x.r.hr} onChange={e => setField(x.id, 'hr', e.target.value)} className={box} />
                </label>
              ) : (
              <div className="grid grid-cols-3 gap-2">
                  <label>
                    <span className="mb-0.5 block text-[10px] font-bold text-slate-500">SMV</span>
                    <input type="number" inputMode="decimal" step="any" min={0} value={x.r.smv} onChange={e => setField(x.id, 'smv', e.target.value)} className={box} />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-bold text-slate-500">Manpower</span>
                    <input type="number" inputMode="numeric" min={0} value={x.r.total} onChange={e => setField(x.id, 'total', e.target.value)} className={box} />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-bold text-slate-500">Target %</span>
                    <input type="number" inputMode="decimal" step="any" min={0} value={x.r.eff} onChange={e => setField(x.id, 'eff', e.target.value)} className={box} />
                  </label>
                </div>
              )}
              <label className="mt-2 block">
                <span className="mb-0.5 block text-[10px] font-bold text-slate-500">Planned hours today</span>
                <input type="number" inputMode="numeric" min={1} max={15} value={x.r.hours} onChange={e => setField(x.id, 'hours', e.target.value)} className={box} />
              </label>
            </div>
          ))}
        </div>
      )}

      <button type="button" onClick={saveAll} className="w-full rounded-xl bg-[#1976D2] py-3 text-sm font-black text-white hover:bg-blue-700">
        Save all {floorLines.length} {dept ? `${unit.toLowerCase()}s` : 'lines'} for {floor}
      </button>

      {/* ---------- Iron and Packing: hourly target on the floor total (sewing floors only) ---------- */}
      {!dept && (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-sm font-black text-slate-900">{floor}: Iron &amp; Packing target (floor total)</div>
          <div className="mt-1 text-[11px] text-slate-500">One hourly target each for the whole floor, not line-wise. Daily = hourly x 8.</div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {([['IRON', 'Iron'], ['PACK', 'Packing']] as Array<['IRON' | 'PACK', string]>).map(([kind, name]) => {
              const id = finishingUnitId(kind, floor);
              const r = rowFor(id);
              return (
                <label key={id}>
                  <span className="mb-0.5 block text-[10px] font-bold text-slate-500">{name} {floor.replace('Sew ', '')}: hourly target (pcs)</span>
                  <input type="number" inputMode="numeric" min={0} value={r.hr} onChange={e => setField(id, 'hr', e.target.value)} className={box} />
                </label>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              const items = (['IRON', 'PACK'] as const).map(k => finishingUnitId(k, floor)).filter(id => rowFor(id).hr.trim() !== '');
              if (items.length === 0) { setMessage({ ok: false, text: 'Enter the Iron or Packing hourly target.' }); return; }
              if (items.some(id => !(Number(rowFor(id).hr) > 0))) { setMessage({ ok: false, text: 'The hourly target must be more than 0.' }); return; }
              items.forEach(id => {
                const hourly = Math.round(Number(rowFor(id).hr));
                onSaveSetup({
                  lineId: id, floor, date, dailyTargetPcs: hourly * 8, hourlyTargetPcs: hourly, targetEfficiencyPct: 100,
                  buyer: '', styleNumber: '', smv: 0, operatorsCount: 0, machinesCount: 0, helpersCount: 0, finishingStaffCount: 0,
                  includeHelpersInEfficiency: true, workingHoursSoFar: 8, totalShiftHours: 8, isDemo: false
                });
              });
              setMessage({ ok: true, text: `Saved the Iron/Packing target for ${floor}.` });
            }}
            className="mt-3 w-full rounded-xl bg-[#0A2558] py-2.5 text-sm font-black text-white hover:bg-blue-900"
          >
            Save Iron &amp; Packing target for {floor}
          </button>
        </div>
      )}

      {/* ---------- floor-wise total data (sewing floors only) ---------- */}
      {!dept && (
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="text-sm font-black text-slate-900">{floor}: floor-wise total data (today)</div>
        <div className="mt-1 text-[11px] text-slate-500">
          Typed once for the whole floor, not line by line. When helpers are short, operators do the helper work: put how many on handwork here.
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {fmFields.map(([k, label, saved]) => (
            <label key={k}>
              <span className="mb-0.5 block text-[10px] font-bold text-slate-500">{label}</span>
              <input type="number" inputMode="numeric" min={0} value={fmVal(k, saved)} onChange={e => setFmVal(k, e.target.value)} className={box} />
            </label>
          ))}
        </div>
        <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-xs text-slate-800">
          <div>Running machines: <b>{mr}</b> of {tm} ({pct(mr, tm)})</div>
          <div>Running machines per present operator: <b>{pct(mr, op)}</b></div>
          <div>Helpers as % of machines: <b>{pct(hp, tm)}</b></div>
          <div>Operators on handwork: <b>{hw}</b> ({pct(hw, op)} of operators present)</div>
          <div>Present operators + helpers: <b>{op + hp}</b> of {plannedManpower} total manpower set for the lines ({pct(op + hp, plannedManpower)})</div>
        </div>
        {fmMessage && (
          <div className={`mt-3 rounded-lg border px-3 py-2 text-xs font-bold ${fmMessage.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-red-300 bg-red-50 text-red-800'}`}>
            {fmMessage.ok ? '✓ ' : '⚠️ '}{fmMessage.text}
          </div>
        )}
        <button type="button" onClick={saveFloor} className="mt-3 w-full rounded-xl bg-[#0A2558] py-2.5 text-sm font-black text-white hover:bg-blue-900">
          Save {floor} totals
        </button>
      </div>
      )}
    </div>
  );
};
