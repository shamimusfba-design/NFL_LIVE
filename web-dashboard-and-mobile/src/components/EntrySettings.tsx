import React, { useState } from 'react';
import { canUseEntryModule } from '../data/entryModules';
import { UserAccount } from '../types';

/** How a person likes the defect list of Quick entry. Kept on the device for each person, because phones are shared. */
export interface DefectView { columns: 1 | 2; typed: boolean }

const USUAL: DefectView = { columns: 1, typed: false };
// Not "nfl_quick_defects_": what was kept there started as Double, so it would hide the Single everybody starts with now.
const keyOf = (userId: string) => `nfl_defect_list_${userId}`;
/** Holds the choice until the page closes when the browser does not let the app remember it */
const chosen = new Map<string, DefectView>();

export function readDefectView(userId: string): DefectView {
  const now = chosen.get(userId);
  if (now) return now;
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(userId)) || '{}') || {};
    return { columns: kept.columns === 2 ? 2 : 1, typed: kept.typed === true };
  } catch {
    return USUAL;
  }
}

function keepDefectView(userId: string, view: DefectView) {
  chosen.set(userId, view);
  try { localStorage.setItem(keyOf(userId), JSON.stringify(view)); } catch { /* It then lasts until the page is closed. */ }
}

/** Only In line, End line and Audit have a defect list. */
export const hasDefectList = (user: UserAccount) =>
  canUseEntryModule('DHU', user.role, user.permissions) || canUseEntryModule('AUDIT', user.role, user.permissions);

/** The two choices for the defect list, as a part of a settings page */
export const DefectListSettings: React.FC<{ userId: string }> = ({ userId }) => {
  const [view, setView] = useState(() => readDefectView(userId));
  const change = (part: Partial<DefectView>) => {
    const next = { ...view, ...part };
    setView(next);
    keepDefectView(userId, next);
  };
  const pair = (title: string, choices: [string, string, boolean, Partial<DefectView>][]) => (
    <div role="group" aria-label={title}>
      <p className="mb-1.5 text-sm font-bold text-slate-900">{title}</p>
      <div className="grid grid-cols-2 gap-2">
        {choices.map(([name, what, on, part]) => (
          <button key={name} type="button" aria-pressed={on} onClick={() => change(part)} className={`min-h-[60px] rounded-xl border-2 px-2 py-2 text-base font-black leading-tight ${on ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-300 bg-white text-slate-900'}`}>
            {name}<span className="mt-0.5 block text-xs font-semibold">{what}</span>
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm" aria-label="Defect list in Quick entry">
      <div>
        <h3 className="text-base font-black">Defect list in Quick entry</h3>
        <p className="text-sm font-semibold text-slate-600">For In line, End line and Audit. Only for you, on this device.</p>
      </div>
      {pair('Defect columns', [
        ['Single', 'One defect in a row', view.columns === 1, { columns: 1 }],
        ['Double', 'Two defects in a row', view.columns === 2, { columns: 2 }]
      ])}
      {pair('Defect quantity', [
        ['Click', 'Each tap adds one', !view.typed, { typed: false }],
        ['Manual entry', 'Type the number', view.typed, { typed: true }]
      ])}
    </section>
  );
};

/** Settings for everybody who enters defects. The Admin has the same choices in the Admin settings. */
export const SettingsPage: React.FC<{ userId: string; onClose: () => void }> = ({ userId, onClose }) => (
  <div className="fixed inset-0 z-[60] overflow-y-auto bg-slate-100 text-slate-900" role="dialog" aria-modal="true" aria-label="Settings">
    <div className="mx-auto max-w-2xl px-3 pb-10">
      <div className="flex items-center justify-between py-3">
        <h2 className="text-xl font-black">Settings</h2>
        <button type="button" autoFocus onClick={onClose} className="min-h-[44px] rounded-xl bg-nfl-nav px-4 text-sm font-black text-white">Done</button>
      </div>
      <DefectListSettings userId={userId} />
    </div>
  </div>
);
