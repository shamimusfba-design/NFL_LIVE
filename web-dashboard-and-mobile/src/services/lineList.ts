import { LineMasterItem, LineTargetConfig } from '../types';
import { isDepartmentFloor, isFinishingUnit } from '../data/masterData';

/** Lines switched off before the closing day was recorded count as closed on this day. */
const CLOSED_BEFORE = '2026-12-23';

/** Puts a line after the lines of its floor that come before it by name. */
function insertLine(lines: LineMasterItem[], line: LineMasterItem): LineMasterItem[] {
  const own = lines.map((l, i) => ({ l, i })).filter(x => x.l.floor === line.floor && !isFinishingUnit(x.l.id));
  const before = own.filter(x => x.l.id.localeCompare(line.id, 'en', { numeric: true }) < 0).pop();
  const at = before ? before.i + 1 : own.length > 0 ? own[0].i : lines.length;
  return [...lines.slice(0, at), line, ...lines.slice(at)];
}

/**
 * The line list with the lines the IE added. A line is added by saving a target for it, so the saved
 * targets themselves carry it to every screen. A closed line comes back the same way.
 */
export function withAddedLines(lines: LineMasterItem[], targets: LineTargetConfig[]): LineMasterItem[] {
  const lastTarget = new Map<string, LineTargetConfig>();
  targets.forEach(t => {
    if (t.isDemo || !(t.dailyTargetPcs > 0) || isDepartmentFloor(t.floor) || isFinishingUnit(t.lineId)) return;
    const seen = lastTarget.get(t.lineId);
    if (!seen || seen.date < t.date) lastTarget.set(t.lineId, t);
  });
  let next = lines;
  lastTarget.forEach((t, id) => {
    const known = lines.find(l => l.id === id);
    if (!known) next = insertLine(next, { id, floor: t.floor, isActive: true });
    else if (!known.isActive && known.closedOn && t.date > known.closedOn) next = next.map(l => (l.id === id ? { ...l, isActive: true } : l));
  });
  return next;
}

/** The saved on/off choices put on top of the built-in list. */
export function applySavedLines(lines: LineMasterItem[], saved: LineMasterItem[]): LineMasterItem[] {
  return saved.reduce((all, s) => {
    if (!s?.id) return all;
    const known = all.find(l => l.id === s.id);
    if (!known) return insertLine(all, s);
    // A list saved before the line was closed still calls it active.
    if (known.closedOn && !s.closedOn) return all;
    const isActive = s.isActive !== false;
    return all.map(l => (l.id === s.id ? { ...l, isActive, closedOn: s.closedOn || (isActive ? undefined : CLOSED_BEFORE) } : l));
  }, lines);
}

/** Why a new line cannot get this name on this floor, or null. */
export function problemWithNewLine(id: string, lines: LineMasterItem[], date: string): string | null {
  if (!/^[A-Z][A-Z0-9]{0,5}$/.test(id)) return 'Type the line name in letters and numbers, such as R2.';
  const same = lines.find(l => l.id === id);
  if (same && same.isActive !== false) return `Line ${id} is already on ${same.floor}.`;
  if (same?.closedOn && same.closedOn >= date) return `Line ${id} was closed today. It can be added again from tomorrow.`;
  return null;
}
