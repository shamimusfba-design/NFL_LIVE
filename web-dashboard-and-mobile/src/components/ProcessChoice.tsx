import React, { useState } from 'react';
import { PROCESS_GROUPS } from '../data/processData';

const ANOTHER = '\u0000another';

/** An operator's process from a list, or typed when it is not there. `own` are the factory's own processes, from ownProcesses. */
export const ProcessChoice: React.FC<{ id?: string; name: string; value: string; onChange: (v: string) => void; own: string[]; className: string; empty?: string }> = ({ id, name, value, onChange, own, className, empty = 'Process' }) => {
  const [typing, setTyping] = useState(false);
  const all = [...own, ...PROCESS_GROUPS.flatMap(g => g.processes)];
  // The same process written with other capitals is the one of the list.
  const listed = all.find(p => p.toLowerCase() === value.trim().toLowerCase());
  return (
    <div className="min-w-0">
      <select id={id} aria-label={name} value={typing ? ANOTHER : listed || value} onChange={e => { const v = e.target.value; setTyping(v === ANOTHER); onChange(v === ANOTHER ? '' : v); }} className={className}>
        <option value="">{empty}</option>
        {value && !listed && !typing && <option value={value}>{value}</option>}
        {own.length > 0 && <optgroup label="Used in this factory">{own.map(p => <option key={p} value={p}>{p}</option>)}</optgroup>}
        {PROCESS_GROUPS.map(g => <optgroup key={g.group} label={g.group}>{g.processes.map(p => <option key={p} value={p}>{p}</option>)}</optgroup>)}
        <option value={ANOTHER}>Another process</option>
      </select>
      {typing && <input aria-label={`${name}, typed`} placeholder="Process name" autoComplete="off" maxLength={80} value={value} onChange={e => onChange(e.target.value)} className={`${className} mt-2`} />}
    </div>
  );
};
