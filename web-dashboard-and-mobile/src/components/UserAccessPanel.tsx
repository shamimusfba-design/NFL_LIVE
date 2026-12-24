import React, { useMemo, useState } from 'react';
import { UserAccount, LineMasterItem } from '../types';
import { ENTRY_MODULES } from '../data/entryModules';
import { lineDisplayName, isFinishingUnit } from '../data/masterData';
import { dutiesOf, dutyNames } from '../services/lineAlerts';
import { DESIGNATIONS, FLOOR_CHOICES } from '../data/designations';

interface Props {
  users: UserAccount[];
  lines: LineMasterItem[];
  onSaveAccess: (u: UserAccount, permissions: string[] | null, allowedLines: string[] | null, alertLines: string[] | null) => Promise<boolean>;
  onBlock: (u: UserAccount, blocked: boolean) => Promise<boolean>;
  onDelete: (u: UserAccount) => Promise<boolean>;
  onSaveProfile: (u: UserAccount, designation: string, floorKey: string) => Promise<boolean>;
  onResetPassword?: (u: UserAccount, newPassword: string) => Promise<{ ok: boolean; message: string }>;
}

/** Admin: for every registered person, which entry modules and lines they may use; block, reset password, or delete. */
export const UserAccessPanel: React.FC<Props> = ({ users, lines, onSaveAccess, onBlock, onDelete, onSaveProfile, onResetPassword }) => {
  const [desig, setDesig] = useState('');
  const [fkey, setFkey] = useState('SEW_2');
  const [openId, setOpenId] = useState<string | null>(null);
  const [mods, setMods] = useState<string[] | null>(null);
  const [lineSel, setLineSel] = useState<string[] | null>(null);
  const [alertSel, setAlertSel] = useState<string[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [resetPw, setResetPw] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<{ ok: boolean; text: string; sharedId?: string; sharedPw?: string } | null>(null);

  const people = useMemo(
    () => users
      .filter(u => u.accountStatus === 'APPROVED' || u.accountStatus === 'SUSPENDED')
      .filter(u => !q.trim() || `${u.name} ${u.id} ${u.designation || ''}`.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [users, q]
  );

  const open = (u: UserAccount) => {
    if (openId === u.id) {
      setOpenId(null);
      setResetPw('');
      setShowResetPw(false);
      setResetNotice(null);
      return;
    }
    setOpenId(u.id);
    setMods(Array.isArray(u.permissions) ? [...u.permissions] : null);
    setLineSel(Array.isArray(u.allowedLines) && u.allowedLines.length > 0 ? [...u.allowedLines] : null);
    setAlertSel(u.alertLines?.length ? [...u.alertLines] : null);
    setDesig(DESIGNATIONS.some(d => d.name === u.designation) ? (u.designation as string) : DESIGNATIONS[0].name);
    const f = FLOOR_CHOICES.find(c => c.label === u.floor);
    setFkey(f ? f.key : 'SEW_2');
    setMsg(null);
    setResetPw('');
    setShowResetPw(false);
    setResetNotice(null);
  };
  /** Iron and packing can be opened for entry like a line, but they raise no line alerts. */
  const floorLines = (u: UserAccount, withUnits: boolean) =>
    lines.filter(l => l.isActive && (withUnits || !isFinishingUnit(l.id)) && (!u.floor || u.floor === 'Factory' || u.floor === 'All Sewing' || l.floor === u.floor));
  const lineButtons = (u: UserAccount, chosen: string[], choose: (ids: string[]) => void, withUnits = false) => (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {floorLines(u, withUnits).map(l => {
        const on = chosen.includes(l.id);
        return (
          <button key={l.id} type="button" aria-pressed={on} onClick={() => choose(on ? chosen.filter(x => x !== l.id) : [...chosen, l.id])}
            className={`rounded-md px-2 py-1 text-[11px] font-black ${on ? 'bg-[#1976D2] text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
            {lineDisplayName(l.id)}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-sm font-black text-slate-900 flex-1">Access control: who may enter what</div>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name or ID" className="rounded-lg border border-slate-300 p-2 text-xs" />
      </div>
      <div className="text-[11px] text-slate-500">
        Everyone can see the dashboards. Here you choose, for each person, the entry modules they may write, reset their password, or block/delete their account.
      </div>
      {msg && <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{msg}</div>}
      <div className="divide-y divide-slate-100">
        {people.map(u => {
          const blocked = u.accountStatus === 'SUSPENDED';
          const owner = u.id === '1015198';
          return (
            <div key={u.id} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-black text-slate-900">{u.name} <span className="font-mono text-[11px] text-slate-500">{u.id}</span></div>
                  <div className="text-[11px] text-slate-500">
                    {u.designation || u.role} · {u.floor || 'All'} · {Array.isArray(u.permissions) ? `${u.permissions.length} module(s)` : 'role defaults'} · {Array.isArray(u.allowedLines) && u.allowedLines.length ? `${u.allowedLines.length} line(s)` : 'all lines'}
                    {blocked && <b className="ml-1 text-red-600">BLOCKED</b>}
                  </div>
                </div>
                {!owner && (
                  <>
                    <button type="button" onClick={() => open(u)} className="rounded-lg bg-slate-100 px-3 py-1.5 text-[11px] font-black text-slate-700">Access</button>
                    <button type="button" onClick={async () => { if (await onBlock(u, !blocked)) setMsg(`${u.name} ${blocked ? 'unblocked' : 'blocked'}.`); }}
                      className={`rounded-lg px-3 py-1.5 text-[11px] font-black ${blocked ? 'bg-emerald-600 text-white' : 'bg-amber-100 text-amber-900'}`}>
                      {blocked ? 'Unblock' : 'Block'}
                    </button>
                    <button type="button"
                      onClick={async () => {
                        if (!window.confirm(`Delete ${u.name} (${u.id})? They will immediately lose all access, and can register again with Employee ID ${u.id} if needed.`)) return;
                        if (await onDelete(u)) {
                          if (openId === u.id) setOpenId(null);
                          setMsg(`${u.name} (${u.id}) deleted. They can re-register anytime with the same Employee ID.`);
                        }
                      }}
                      className="rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-black text-white">Delete</button>
                  </>
                )}
              </div>
              {openId === u.id && (
                <div className="mt-2 space-y-3 rounded-lg bg-slate-50 p-3">
                  <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                    <div className="mb-1.5 text-xs font-black text-slate-800">Designation and floor (fix a wrong registration)</div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <select value={desig} onChange={e => setDesig(e.target.value)} className="rounded-lg border border-slate-300 p-2 text-xs font-bold">
                        {DESIGNATIONS.map(d => <option key={d.name} value={d.name}>{d.name} ({d.department})</option>)}
                      </select>
                      {DESIGNATIONS.find(d => d.name === desig)?.scope === null ? (
                        <select value={fkey} onChange={e => setFkey(e.target.value)} className="rounded-lg border border-slate-300 p-2 text-xs font-bold">
                          {FLOOR_CHOICES.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
                        </select>
                      ) : (
                        <div className="rounded-lg bg-slate-100 p-2 text-xs font-bold text-slate-600">
                          {DESIGNATIONS.find(d => d.name === desig)?.scope === 'ALL' ? 'All floors' : 'Finishing'}
                        </div>
                      )}
                      <button type="button" onClick={async () => { if (await onSaveProfile(u, desig, fkey)) setMsg(`${u.name} is now ${desig}. It applies the next time they open the app.`); }}
                        className="rounded-lg bg-[#1976D2] px-3 py-2 text-xs font-black text-white">Save designation</button>
                    </div>
                  </div>

                  {onResetPassword && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 space-y-2">
                      <div>
                        <div className="text-xs font-black text-amber-950">🔑 Password Management (Reset Employee Password)</div>
                        <div className="text-[11px] text-amber-900/80 mt-0.5">
                          For account security, existing passwords are encrypted and cannot be viewed. If {u.name} forgot their password, set a new password below and share it with them.
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[180px]">
                          <input
                            type={showResetPw ? 'text' : 'password'}
                            value={resetPw}
                            onChange={e => { setResetPw(e.target.value); setResetNotice(null); }}
                            placeholder="New password (min 6 characters)"
                            autoComplete="new-password"
                            className="w-full rounded-lg border border-amber-300 bg-white py-2 pl-2.5 pr-14 text-xs font-bold text-slate-900"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setShowResetPw(s => !s)}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-[10px] font-black text-slate-600 hover:bg-slate-100"
                          >
                            {showResetPw ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={resetBusy || resetPw.trim().length < 6}
                          onClick={async () => {
                            const pw = resetPw.trim();
                            if (pw.length < 6) {
                              setResetNotice({ ok: false, text: 'Password must be at least 6 characters.' });
                              return;
                            }
                            setResetBusy(true);
                            setResetNotice(null);
                            try {
                              const res = await onResetPassword(u, pw);
                              if (res.ok) {
                                setResetNotice({ ok: true, text: res.message, sharedId: u.id, sharedPw: pw });
                                setResetPw('');
                              } else {
                                setResetNotice({ ok: false, text: res.message });
                              }
                            } finally {
                              setResetBusy(false);
                            }
                          }}
                          className="rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-slate-400 px-3 py-2 text-xs font-black text-white shrink-0"
                        >
                          {resetBusy ? 'Updating...' : 'Set New Password'}
                        </button>
                      </div>
                      {resetNotice && (
                        <div className={`rounded-lg px-2.5 py-2 text-[11px] font-bold border ${resetNotice.ok ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-red-50 border-red-300 text-red-800'}`}>
                          <div>{resetNotice.text}</div>
                          {resetNotice.ok && resetNotice.sharedPw && (
                            <div className="mt-1 rounded bg-white/90 px-2 py-1 font-mono text-xs text-slate-900 border border-emerald-200">
                              Employee ID: <b>{resetNotice.sharedId}</b> · New Password: <b>{resetNotice.sharedPw}</b>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div>
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                      <input type="checkbox" checked={mods === null} onChange={e => setMods(e.target.checked ? null : [])} />
                      Use the role's default modules
                    </label>
                    {mods !== null && (
                      <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                        {ENTRY_MODULES.map(m => (
                          <label key={m.id} className="flex items-center gap-2 text-xs text-slate-800">
                            <input type="checkbox" checked={mods.includes(m.id)} onChange={e => setMods(e.target.checked ? [...mods, m.id] : mods.filter(x => x !== m.id))} />
                            {m.label}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                      <input type="checkbox" checked={lineSel === null} onChange={e => setLineSel(e.target.checked ? null : [])} />
                      All lines of their floor
                    </label>
                    {lineSel !== null && lineButtons(u, lineSel, setLineSel, true)}
                  </div>
                  <div>
                    <div className="text-xs font-black text-slate-800">
                      {dutiesOf(u).length > 0 ? `Gets line alerts as ${dutyNames(dutiesOf(u))}` : 'This designation gets no line alerts'}
                    </div>
                    {dutiesOf(u).length > 0 && (
                      <>
                        <label className="mt-1 flex items-center gap-2 text-xs font-bold text-slate-800">
                          <input type="checkbox" checked={alertSel === null} onChange={e => setAlertSel(e.target.checked ? null : [])} />
                          {lineSel !== null && lineSel.length > 0 ? 'Alerts of the lines chosen above' : 'Alerts of all lines of their floor'}
                        </label>
                        {alertSel !== null && lineButtons(u, alertSel, setAlertSel)}
                      </>
                    )}
                  </div>
                  <button type="button"
                    onClick={async () => {
                      const lns = lineSel && lineSel.length > 0 ? lineSel : null;
                      if (await onSaveAccess(u, mods, lns, alertSel && alertSel.length > 0 ? alertSel : null)) { setMsg(`Access saved for ${u.name}.`); setOpenId(null); }
                    }}
                    className="w-full rounded-lg bg-[#0A2558] py-2 text-xs font-black text-white">Save access for {u.name}</button>
                </div>
              )}
            </div>
          );
        })}
        {people.length === 0 && <div className="py-3 text-xs text-slate-500">No approved people yet.</div>}
      </div>
    </div>
  );
};
