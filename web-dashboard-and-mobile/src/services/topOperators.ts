import { DefectiveOperatorItem, QualityEntryRecord } from '../types';
import { idKey } from './operatorList';

/** One operator with the defects found in their work */
export interface OperatorFigures {
  name: string;
  process: string;
  lineId: string;
  /** Kinds of defect, most pieces first */
  made: string[];
  defects: number;
  /** Their defects per 100 pieces checked on their own line */
  dhuPct: number;
}

/**
 * The five operators with the highest DHU in these checks, whether they are of one line, one floor or the factory.
 * Every operator is measured by the pieces checked on their own line, so a big floor does not make anyone look better.
 */
export function topOperators(checks: QualityEntryRecord[]): OperatorFigures[] {
  const checked = new Map<string, number>();
  // The ID tells two people of one name apart. An entry without an ID still counts for the one person of that name.
  const nameKey = (lineId: string, o: DefectiveOperatorItem) => `${lineId}|${o.name}|${o.process}`.toLowerCase().replace(/\s+/g, ' ');
  const idsOf = new Map<string, Set<string>>();
  checks.forEach(q => (q.defectiveOperators || []).forEach(o => {
    if (o.employeeId) idsOf.set(nameKey(q.lineId, o), (idsOf.get(nameKey(q.lineId, o)) || new Set()).add(idKey(o.employeeId)));
  }));
  const people = new Map<string, OperatorFigures & { types: Map<string, number> }>();
  checks.forEach(q => {
    checked.set(q.lineId, (checked.get(q.lineId) || 0) + (q.checkedGarments || 0));
    // An older entry does not say who made what, but with one kind of defect there is no doubt.
    const kinds = q.defects.filter(d => d.count > 0);
    const onlyKind = kinds.length === 1 ? kinds[0].defectType : undefined;
    (q.defectiveOperators || []).forEach(o => {
      if (!o.name || !(o.defects > 0)) return;
      // The same name on the same process of a line is taken as the same person, unless the IDs say otherwise.
      const byName = nameKey(q.lineId, o);
      const key = o.employeeId && idsOf.get(byName)!.size > 1 ? `${byName}|${idKey(o.employeeId)}` : byName;
      const cur = people.get(key) || { name: o.name, process: o.process || '—', lineId: q.lineId, made: [], defects: 0, dhuPct: 0, types: new Map<string, number>() };
      const type = o.defectType || onlyKind;
      if (type) cur.types.set(type, (cur.types.get(type) || 0) + o.defects);
      cur.defects += o.defects;
      people.set(key, cur);
    });
  });
  return Array.from(people.values(), ({ types, ...o }) => ({
    ...o,
    made: Array.from(types).sort((a, b) => b[1] - a[1]).map(([name]) => name),
    dhuPct: checked.get(o.lineId) ? (o.defects / checked.get(o.lineId)!) * 100 : 0
  })).sort((a, b) => b.dhuPct - a.dhuPct || b.defects - a.defects).slice(0, 5);
}
