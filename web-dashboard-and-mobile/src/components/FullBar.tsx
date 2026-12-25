import React from 'react';
import type { PeriodId } from '../types';
import { Choice } from './PhoneFilters';
import { SlideControl, useSlides } from './SlideControl';

interface Props<Floor extends string, Page extends string> {
  onLeave: () => void;
  onEntry: () => void;
  onAlerts?: () => void;
  alerts: number;
  clock: string;
  floors: Array<{ id: Floor; label: string }>;
  floor: Floor;
  onFloor: (floor: Floor) => void;
  period: PeriodId;
  onPeriod: (period: PeriodId) => void;
  pages: Array<{ id: Page; label: string }>;
  page: Page;
  onPage: (page: Page) => void;
  counts: Array<{ label: string; count: number; color: string; text: string }>;
  live: boolean;
  slides: ReturnType<typeof useSlides>;
  theme: 'light' | 'dark';
  onToggleTheme?: () => void;
}

const PERIODS: PeriodId[] = ['Today', 'Yesterday', 'Week', 'Month'];
const box = { backgroundColor: 'var(--wb-bg)', borderColor: 'var(--wb-line)', color: 'var(--wb-txt)' };
const button = 'flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-bold';

/** The one row above a dashboard that covers the whole screen. */
export function FullBar<Floor extends string, Page extends string>({ onLeave, onEntry, onAlerts, alerts, clock, floors, floor, onFloor, period, onPeriod, pages, page, onPage, counts, live, slides, theme, onToggleTheme }: Props<Floor, Page>) {
  return (
    <div className="flex flex-wrap items-center gap-2 tabular-nums max-2xl:gap-1.5">
      <button type="button" data-leaves-full onClick={onLeave} title="Leave full screen and show the menu" className={button} style={box}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5l-7 7 7 7M4 12h16" /></svg>
        Back
      </button>
      {floors.length > 1
        ? <Choice slim label="Floor" value={floor} options={floors} onPick={onFloor} />
        : <span className={button} style={box}>{floors[0]?.label}</span>}
      <Choice slim label="Period" value={period} options={PERIODS.map(p => ({ id: p, label: p }))} onPick={onPeriod} />
      {pages.length > 0 && (
        <div className="flex h-8 items-stretch rounded-lg border p-0.5" style={box}>
          {pages.map(p => (
            <button key={p.id} type="button" aria-pressed={page === p.id} onClick={() => onPage(p.id)}
              style={page === p.id ? { backgroundColor: 'var(--nfl-nav)', color: 'var(--wb-on-selected)' } : { color: 'var(--wb-muted)' }}
              className="rounded-md px-3 text-[13px] font-bold max-2xl:px-2">{p.label}</button>
          ))}
        </div>
      )}
      <SlideControl slides={slides} noTime />
      <div className="ml-auto flex items-center gap-1.5 max-2xl:gap-1">
        {counts.map(c => (
          <span key={c.label} className="flex h-8 items-center whitespace-nowrap rounded-lg px-2 text-[13px] max-2xl:px-1.5 font-bold" style={{ backgroundColor: c.color, color: c.text }}>{c.count} {c.label}</span>
        ))}
      </div>
      {!live && <span className="flex h-8 items-center whitespace-nowrap rounded-lg border px-2.5 text-[13px] font-bold max-2xl:px-1.5" style={{ backgroundColor: 'var(--nfl-warning-bg)', color: 'var(--nfl-warning-text)', borderColor: 'var(--nfl-warning-line)' }}>Not live</span>}
      {alerts > 0 && <button type="button" onClick={onAlerts} title="Open stoppages, failed audits and hours with a DHU above 10% today" className="h-8 shrink-0 rounded-lg bg-nfl-bad-fill px-2.5 text-[13px] font-bold text-white">{alerts} alerts</button>}
      <button type="button" data-leaves-full onClick={onEntry} className="h-8 shrink-0 rounded-lg bg-nfl-action px-3 text-[13px] font-bold text-white hover:bg-nfl-action-hover">Entry</button>
      {onToggleTheme && <button type="button" onClick={onToggleTheme} title={`Switch to ${theme === 'light' ? 'Night' : 'Day'} mode`} className={button} style={box}>{theme === 'light' ? 'Day' : 'Night'}</button>}
      <b className="whitespace-nowrap text-[15px]">{clock.replace(/:\d\d(?= )/, '')}</b>
    </div>
  );
}
