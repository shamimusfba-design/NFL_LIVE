import React, { useState, useEffect, useRef } from 'react';
import { ProductionEntryRecord, LineTargetConfig } from '../types';
import { hourOptionsForLine, ordinalHr, finishingUnitId, normalizeHourSlot24h } from '../data/masterData';

type SewFloor = 'Sew 1' | 'Sew 2' | 'Sew 3';

interface Props {
  onlyFloor?: string | null;
  date: string;
  userName: string;
  targets: LineTargetConfig[];
  productions?: ProductionEntryRecord[];
  onSaveProduction: (entry: Omit<ProductionEntryRecord, 'id' | 'submissionId' | 'timestamp' | 'revision'>) => void;
}

/** Iron and Packing output of a sewing floor, hour by hour, on the floor total (not line-wise). */
export const FinishingEntry: React.FC<Props> = ({ onlyFloor = null, date, userName, targets, productions = [], onSaveProduction }) => {
  const fixed = onlyFloor === 'Sew 1' || onlyFloor === 'Sew 2' || onlyFloor === 'Sew 3' ? (onlyFloor as SewFloor) : null;
  const [floor, setFloor] = useState<SewFloor>(fixed || 'Sew 2');
  const [hourNo, setHourNo] = useState(1);
  const [iron, setIron] = useState('');
  const [pack, setPack] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const loadedKeyRef = useRef<string>('');

  const ironId = finishingUnitId('IRON', floor);
  const packId = finishingUnitId('PACK', floor);
  const hours = hourOptionsForLine(ironId);
  const activeSlot = hours[hourNo - 1]?.key ?? hours[0].key;
  const hourlyTargetOf = (id: string) =>
    targets.find(t => t.lineId === id && t.date === date && !t.isDemo)?.hourlyTargetPcs ?? 0;

  const findSaved = (unitId: string, slotKey: string) =>
    productions.find(
      p => !p.isDemo && p.lineId === unitId && p.date === date && normalizeHourSlot24h(p.hourSlot) === normalizeHourSlot24h(slotKey)
    );

  const existingIron = findSaved(ironId, activeSlot);
  const existingPack = findSaved(packId, activeSlot);
  const isEditing = Boolean(existingIron || existingPack);

  // Auto-load saved values whenever floor, date, or hour changes (without clobbering active typing)
  useEffect(() => {
    const key = `${date}|${floor}|${activeSlot}`;
    if (loadedKeyRef.current === key) return;
    loadedKeyRef.current = key;
    setIron(existingIron ? String(existingIron.outputQty) : '');
    setPack(existingPack ? String(existingPack.outputQty) : '');
  }, [date, floor, activeSlot, existingIron, existingPack]);

  const savedHours = hours
    .map(h => {
      const ir = findSaved(ironId, h.key);
      const pk = findSaved(packId, h.key);
      return ir || pk ? { no: h.no, label: h.label, iron: ir?.outputQty ?? null, pack: pk?.outputQty ?? null } : null;
    })
    .filter((x): x is { no: number; label: string; iron: number | null; pack: number | null } => Boolean(x));

  const save = () => {
    setMsg(null);
    const entries: Array<[string, string, string]> = [[ironId, iron, 'Iron'], [packId, pack, 'Packing']];
    const filled = entries.filter(([, v]) => v.trim() !== '');
    if (filled.length === 0) { setMsg({ ok: false, text: 'Enter the Iron output, the Packing output, or both.' }); return; }
    if (filled.some(([, v]) => !(Number(v) >= 0))) { setMsg({ ok: false, text: 'Output must be 0 or more pieces.' }); return; }
    const slot = activeSlot;
    filled.forEach(([id, v]) => {
      const q = Math.round(Number(v));
      onSaveProduction({
        lineId: id,
        floor,
        date,
        hourSlot: slot,
        styleNumber: '',
        outputQty: q,
        isConfirmedZero: q === 0,
        remarks: '',
        reportedBy: userName,
        isDemo: false
      });
    });
    setMsg({
      ok: true,
      text: `${isEditing ? 'Updated' : 'Saved'} ${filled.map(([, v, n]) => `${n} ${floor.replace('Sew ', '')}: ${Math.round(Number(v))} pcs`).join(' · ')} for the ${ordinalHr(hourNo)} hr.`
    });
  };

  const box = 'w-full rounded-lg border border-slate-300 bg-white p-2.5 text-lg font-black text-slate-900';
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="text-sm font-black text-slate-900">Iron &amp; Packing output (floor total)</div>
        <div className="mt-1 text-[11px] text-slate-500">Hour by hour, for the whole floor. Select any saved hour to view or correct it.</div>
        <div className="mt-3 grid grid-cols-3 gap-1.5 sm:inline-grid">
          {(fixed ? [fixed] : (['Sew 1', 'Sew 2', 'Sew 3'] as SewFloor[])).map(f => (
            <button key={f} type="button" onClick={() => { setFloor(f); setMsg(null); }}
              className={`rounded-lg px-4 py-2 text-xs font-black ${floor === f ? 'bg-nfl-action text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
              {f}
            </button>
          ))}
        </div>
        <label className="mt-3 block">
          <span className="mb-1 block text-xs font-bold text-slate-600">Hour</span>
          <select value={hourNo} onChange={e => { setHourNo(Number(e.target.value)); setMsg(null); }} className="w-full rounded-lg border border-blue-400 bg-blue-50 p-2 text-sm font-black text-nfl-heading">
            {hours.map(h => {
              const ir = findSaved(ironId, h.key);
              const pk = findSaved(packId, h.key);
              const tag = ir || pk ? ` ✓ (Iron ${ir?.outputQty ?? '—'} · Pack ${pk?.outputQty ?? '—'})` : '';
              return <option key={h.no} value={h.no}>{h.label}{tag}</option>;
            })}
          </select>
        </label>
        {isEditing && (
          <div className="mt-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
            Editing saved entry for {floor} · {ordinalHr(hourNo)} hr — change any value and tap Update to save correction.
          </div>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {([['Iron', ironId, iron, setIron], ['Packing', packId, pack, setPack]] as Array<[string, string, string, (v: string) => void]>).map(([name, id, v, set]) => (
          <label key={id} className="rounded-xl border border-slate-200 bg-white p-4">
            <span className="flex items-center justify-between text-sm font-black text-slate-900">
              {name} {floor.replace('Sew ', '')}
              <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                Target {hourlyTargetOf(id) > 0 ? `${hourlyTargetOf(id)} /hr` : 'not set'}
              </span>
            </span>
            <span className="mt-2 mb-1 block text-xs font-bold text-slate-600">Output this hour (pcs)</span>
            <input type="number" inputMode="numeric" min={0} value={v} onChange={e => { set(e.target.value); setMsg(null); }} className={box} />
          </label>
        ))}
      </div>
      {msg && (
        <div className={`rounded-lg border px-3 py-2 text-xs font-bold ${msg.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-red-300 bg-red-50 text-red-800'}`}>
          {msg.ok ? '✓ ' : ''}{msg.text}
        </div>
      )}
      <button type="button" onClick={save} className={`w-full rounded-xl py-3 text-sm font-black text-white ${isEditing ? 'bg-nfl-weak-fill hover:opacity-90' : 'bg-nfl-action hover:bg-nfl-action-hover'}`}>
        {isEditing ? `Update ${floor} · ${ordinalHr(hourNo)} hr (Correction)` : `Save ${floor} · ${ordinalHr(hourNo)} hr`}
      </button>

      {savedHours.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
          <div className="text-xs font-black text-slate-800">
            Saved Hours ({floor} · {date}) — Tap any hour to Edit / Correct
          </div>
          <div className="flex flex-wrap gap-2">
            {savedHours.map(h => (
              <button
                key={h.no}
                type="button"
                onClick={() => {
                  loadedKeyRef.current = '';
                  setHourNo(h.no);
                  setMsg(null);
                }}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
                  hourNo === h.no
                    ? 'border-amber-500 bg-amber-50 text-amber-950 ring-1 ring-amber-400'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50 hover:border-blue-300'
                }`}
              >
                <span className="font-black text-nfl-heading">{h.label}:</span> Iron {h.iron ?? '—'} · Pack {h.pack ?? '—'} <span className="ml-1 text-blue-700"></span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
