import { DefectiveOperatorItem } from '../types';

/** An operator as typed on a form. `defectType` is undefined only on entries saved before an operator was tied to a defect. */
export interface OperatorDraft { defectType?: string; employeeId: string; name: string; process: string; defects: string }

export const operatorDrafts = (saved: DefectiveOperatorItem[] = [], tapped: string[] = []): OperatorDraft[] => saved.map(o => ({
  // An older entry with one kind of defect leaves no doubt which one its operators made.
  defectType: o.defectType || (tapped.length === 1 ? tapped[0] : undefined), employeeId: o.employeeId || '', name: o.name, process: o.process, defects: String(o.defects)
}));

const isTyped = (o: OperatorDraft) => Boolean(o.employeeId || o.name.trim() || o.process.trim() || o.defects);

/** Pieces of a defect that no operator has yet. An empty quantity box stands for this number. */
export const defectsLeft = (type: string, counts: Record<string, number>, list: OperatorDraft[]): number =>
  (counts[type] || 0) - list.filter(o => o.defectType === type).reduce((a, o) => a + (Number(o.defects) || 0), 0);

export function problemWithOperators(list: OperatorDraft[], counts: Record<string, number>): string | null {
  const typed = list.filter(isTyped);
  const nameless = typed.find(o => o.employeeId && !o.name.trim());
  if (nameless) return `ID ${nameless.employeeId} is not in the operator list. Correct the ID, or type the operator's name.`;
  if (typed.some(o => !o.name.trim() || !o.process.trim())) return 'Each operator needs a name and a process.';
  if (typed.some(o => o.defectType === '')) return 'Choose which defect each operator made.';
  if (typed.some(o => o.defectType === undefined && !(Number(o.defects) > 0))) return 'Each operator needs a defect count.';
  for (const type of new Set(typed.flatMap(o => (o.defectType ? [o.defectType] : [])))) {
    const own = typed.filter(o => o.defectType === type);
    const left = defectsLeft(type, counts, own);
    const open = own.filter(o => o.defects === '').length;
    if (own.some(o => o.defects !== '' && Number(o.defects) === 0)) return `${type}: an operator's quantity must be more than 0.`;
    if (left < 0) return `${type}: the operators have ${(counts[type] || 0) - left}, but the defect was found ${counts[type] || 0} times.`;
    if (open > 1 || (open === 1 && left === 0)) return `${type}: enter how many each operator made.`;
  }
  return null;
}

export const toOperators = (list: OperatorDraft[], counts: Record<string, number>): DefectiveOperatorItem[] => {
  const typed = list.filter(isTyped);
  return typed.map(o => ({
    ...(o.employeeId ? { employeeId: o.employeeId } : {}), name: o.name.trim(), process: o.process.trim(),
    defects: Number(o.defects) || defectsLeft(o.defectType!, counts, typed),
    ...(o.defectType ? { defectType: o.defectType } : {})
  }));
};
