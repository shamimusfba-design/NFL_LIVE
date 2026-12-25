import React from 'react';
import type { FloorId, PeriodId } from '../types';
import { SlideControl, useSlides } from './SlideControl';

const PERIODS: PeriodId[] = ['Today', 'Yesterday', 'Week', 'Month'];

interface Props<Page extends string> {
  floors: Array<{ id: FloorId; label: string }>;
  floor: FloorId;
  onFloor: (floor: FloorId) => void;
  period: PeriodId;
  onPeriod: (period: PeriodId) => void;
  /** Empty for Cutting, Print and Embroidery, which have one page */
  pages: Array<{ id: Page; label: string }>;
  page: Page;
  onPage: (page: Page) => void;
  /** How many lines are in each state. Empty when the period is not today. */
  counts: Array<{ label: string; count: number; color: string; text: string }>;
  live: boolean;
  /** The pages can change by themselves, once somebody starts it */
  slides: ReturnType<typeof useSlides>;
}

const box = { backgroundColor: 'var(--wb-bg)', borderColor: 'var(--wb-line)', color: 'var(--wb-txt)' };

export function Choice<T extends string>({ label, value, options, onPick, wide, slim }: { wide?: boolean; /** For a mouse or remote on a big screen */ slim?: boolean; label: string; value: T; options: Array<{ id: T; label: string }>; onPick: (v: T) => void }) {
  return (
    <span className={`relative block min-w-0 ${slim ? 'shrink-0' : wide ? 'flex-[1.45]' : 'flex-1'}`}>
      <select aria-label={label} value={value} onChange={e => onPick(e.target.value as T)} style={box}
        className={`page-choice appearance-none truncate rounded-lg border pl-2.5 pr-7 font-bold ${slim ? 'h-8 text-[13px]' : 'h-11 w-full text-[15px] tracking-tight'}`}>
        {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      <svg aria-hidden="true" viewBox="0 0 24 24" className={`pointer-events-none absolute right-2.5 ${slim ? 'top-2.5 h-3 w-3' : 'top-3.5 h-4 w-4'}`} fill="none" stroke="var(--wb-muted)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 9l7 7 7-7" /></svg>
    </span>
  );
}

/** The dashboard's filters on a phone: floor and period, then the page, then how the lines are doing. */
export function PhoneFilters<Page extends string>({ floors, floor, onFloor, period, onPeriod, pages, page, onPage, counts, live, slides }: Props<Page>) {
  return (
    <div className="space-y-2 rounded-xl border p-2" style={{ backgroundColor: 'var(--wb-panel)', borderColor: 'var(--wb-line)' }}>
      <div className="flex items-center gap-2">
        {floors.length > 1
          ? <Choice wide label="Floor" value={floor} options={floors} onPick={onFloor} />
          : <span className="flex h-11 min-w-0 flex-1 items-center rounded-lg border px-3 text-base font-black" style={box}>{floors[0]?.label}</span>}
        <Choice label="Period" value={period} options={PERIODS.map(p => ({ id: p, label: p }))} onPick={onPeriod} />
      </div>
      {pages.length > 0 && (
        <div className="flex rounded-lg border p-0.5" style={box}>
          {pages.map(p => (
            <button key={p.id} type="button" aria-pressed={page === p.id} onClick={() => onPage(p.id)}
              style={page === p.id ? { backgroundColor: 'var(--nfl-nav)', color: 'var(--wb-on-selected)' } : { color: 'var(--wb-muted)' }}
              className="h-10 min-w-0 flex-auto rounded-md px-1 text-xs font-black">{p.label}</button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="flex shrink-0 items-center gap-1.5 px-1 text-sm font-black" style={{ color: live ? 'var(--wb-green)' : 'var(--wb-amber)' }}>
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: 'currentColor' }} />{live ? 'Live' : 'Not live'}
        </span>
        <SlideControl slides={slides} tall />
      </div>
      {counts.length > 0 && (
        <div className="flex gap-1.5">
          {counts.map(c => (
            <span key={c.label} className="min-w-0 flex-1 rounded-lg px-1 py-1 text-center leading-tight" style={{ backgroundColor: c.color, color: c.text }}>
              <b className="block text-base font-black">{c.count}</b>
              <span className="block text-[11px] font-bold">{c.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
