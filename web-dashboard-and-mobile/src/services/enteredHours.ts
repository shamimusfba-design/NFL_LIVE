import type { LinePerformanceSummary, PeriodId, ProductionEntryRecord, QualityEntryRecord } from '../types';
import { hourNoOfSlot, isAuditEntry, lineShiftType, ordinalHr } from '../data/masterData';

/** The last hour of the day entered for one line. 0 = nothing yet. */
export interface LineHours { output: number; check: number; audit: number }
export type HoursByLine = Map<string, LineHours>;
export type EntryKind = keyof LineHours;

/** The one day a period shows, or null when it covers several days and "up to which hour" has no meaning. */
export function dayOfPeriod(period: PeriodId, todayIso: string): string | null {
  if (period === 'Today') return todayIso;
  if (period === 'Yesterday') return new Date(Date.parse(`${todayIso}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return null;
}

/** How far the entries of one day have come, line by line. A typed 0 counts as entered. */
export function hoursByLine(productions: ProductionEntryRecord[], qualities: QualityEntryRecord[], date: string | null): HoursByLine {
  const map: HoursByLine = new Map();
  const note = (r: { lineId: string; date: string; hourSlot: string }, kind: EntryKind) => {
    if (r.date !== date) return;
    const row = map.get(r.lineId) || { output: 0, check: 0, audit: 0 };
    row[kind] = Math.max(row[kind], hourNoOfSlot(r.lineId, r.hourSlot) ?? 0);
    map.set(r.lineId, row);
  };
  productions.forEach(p => note(p, 'output'));
  qualities.forEach(q => note(q, isAuditEntry(q) ? 'audit' : 'check'));
  return map;
}

/**
 * "7th hr". The second shift counts its hours from 3 PM, so it is named apart when it stands at another hour:
 * "8th hr, shift B 2nd hr". Null when nothing is entered.
 */
export function enteredUpTo(hours: HoursByLine, lineIds: string[], kind: EntryKind): string | null {
  const last = (ids: string[]) => Math.max(0, ...ids.map(id => hours.get(id)?.[kind] ?? 0));
  const second = last(lineIds.filter(id => lineShiftType(id) === 'SHIFT_B'));
  const first = last(lineIds.filter(id => lineShiftType(id) !== 'SHIFT_B'));
  if (!first && !second) return null;
  if (!first) return `shift B ${ordinalHr(second)} hr`;
  return second && second !== first ? `${ordinalHr(first)} hr, shift B ${ordinalHr(second)} hr` : `${ordinalHr(first)} hr`;
}

/** Lines whose output stands at an earlier hour than the other lines of their shift, and that still work in that hour. */
export function linesBehindInEntry(hours: HoursByLine, lines: LinePerformanceSummary[]): Array<{ lineId: string; hour: number }> {
  const newest = new Map<string, number>();
  lines.forEach(l => {
    const shift = lineShiftType(l.lineId);
    newest.set(shift, Math.max(newest.get(shift) ?? 0, hours.get(l.lineId)?.output ?? 0));
  });
  return lines
    .map(l => ({ lineId: l.lineId, hour: hours.get(l.lineId)?.output ?? 0, due: Math.min(newest.get(lineShiftType(l.lineId)) ?? 0, l.dayPlan?.hours ?? 0) }))
    .filter(l => l.hour < l.due)
    .map(({ lineId, hour }) => ({ lineId, hour }));
}
