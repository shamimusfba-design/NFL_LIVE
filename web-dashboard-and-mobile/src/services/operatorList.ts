import { DefectiveOperatorItem } from '../types';
import { OperatorDraft } from './defectOperators';

/** One person of the factory's manpower list */
export interface Operator {
  id: string;
  name: string;
  /** The operation the person usually sews. Empty when the factory's file does not say it. */
  process: string;
}

/** The people by idKey */
export type OperatorList = Map<string, Operator>;

const BANGLA_ZERO = 0x09e6;
const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

/** An ID as it is kept and shown: a phone's Bangla number keyboard gives the same ID as an English one. */
export const cleanId = (raw: string): string =>
  raw.replace(/[০-৯]/g, d => String(d.charCodeAt(0) - BANGLA_ZERO)).replace(/\s+/g, '').toUpperCase();

/** What two ways of writing one ID have in common. Excel drops the zeros in front of a number, a person may type them. */
export const idKey = (raw: string): string => cleanId(raw).replace(/^0+(?=\d)/, '');

export const listOf = (people: Operator[]): OperatorList => {
  const list: OperatorList = new Map();
  people.forEach(p => {
    const id = cleanId(p.id);
    const name = clean(p.name);
    if (id && name) list.set(idKey(id), { id, name, process: clean(p.process) });
  });
  return list;
};

// ---- how the list is kept in the cloud ----

/**
 * The whole list is one text in one record, so a phone reads all names as one read of the free daily limit,
 * not one for each person. One record can hold 1 MB, that is well over 10,000 people.
 */
export const LARGEST_LIST = 1_000_000;
export const listToText = (list: OperatorList): string => [...list.values()].map(p => [p.id, p.name, p.process].join('\t')).join('\n');
export const listFromText = (text: string): OperatorList =>
  listOf(text.split('\n').map(line => { const [id = '', name = '', process = ''] = line.split('\t'); return { id, name, process }; }));

// ---- typing an ID on an entry form ----

export const personOf = (list: OperatorList, id?: string): Operator | undefined => (id ? list.get(idKey(id)) : undefined);

/** Nobody has this ID, and no ID starts with it either, so it is not just half typed. */
export const isUnknownId = (list: OperatorList, id?: string): boolean => {
  const key = idKey(id || '');
  if (!key || list.has(key)) return false;
  for (const known of list.keys()) if (known.startsWith(key)) return false;
  return true;
};

/**
 * Puts the name to a typed ID, and the process: the one of the latest entry of this person, or the one of the list.
 * What an earlier ID had filled in goes away again when the ID changes; what the person typed stays.
 */
export function withId(draft: OperatorDraft, typed: string, list: OperatorList, latest: DefectiveOperatorItem[]): OperatorDraft {
  const usual = (p?: Operator) => (p && (latest.find(o => o.process && o.employeeId && idKey(o.employeeId) === idKey(p.id))?.process || p.process)) || '';
  const before = personOf(list, draft.employeeId);
  const now = personOf(list, typed);
  const ownProcess = draft.process === usual(before) ? '' : draft.process;
  return {
    ...draft,
    employeeId: cleanId(typed),
    name: now ? now.name : before && draft.name === before.name ? '' : draft.name,
    process: ownProcess || usual(now)
  };
}

/** What is saved is what the page shows: the ID and the name as the list has them, also when an earlier entry had them differently. */
export const asInList = (drafts: OperatorDraft[], list: OperatorList): OperatorDraft[] =>
  drafts.map(d => { const p = personOf(list, d.employeeId); return p ? { ...d, employeeId: p.id, name: p.name } : d; });

// ---- reading the factory's own file ----

export interface FileReading {
  people: Operator[];
  /** Headings the ID and the name were taken from */
  from: { id: string; name: string; process: string } | null;
  /** Rows with only an ID or only a name */
  incomplete: number;
  /** IDs that stand in the file for two different names. The first one is used. */
  doubles: string[];
}

/** A heading without its spaces, dots and capitals: "Emp. ID No" is empidno */
const heading = (cell: string) => cell.toLowerCase().replace(/[^a-z\u0980-\u09ff]/g, '');
const WHO = '(employee|emp|operator|worker|staff|person|personnel)s?';
const ID_HEADS = [new RegExp(`^(${WHO}|card|punch)?(id|code)(card)?(no|number|num)?$`), new RegExp(`^(${WHO}|card|punch)(card)?(no|number|num)$`), /^আইডি/];
const NAME_HEADS = [new RegExp(`^(${WHO}|full)?name(of(the)?${WHO})?$`), /^নাম$/, /^name(?!.*(father|mother|husband))/];
const PROCESS_HEADS = [/^(main|sewing)?(process|operation)(name)?$/];

const columnOf = (row: string[], patterns: RegExp[]): number => {
  for (const p of patterns) {
    const at = row.findIndex(cell => p.test(heading(cell)));
    if (at >= 0) return at;
  }
  return -1;
};

/** Finds the ID and name columns by their headings, on every sheet, wherever the table starts. */
export function peopleFromSheets(sheets: string[][][]): FileReading {
  const found: OperatorList = new Map();
  const reading: FileReading = { people: [], from: null, incomplete: 0, doubles: [] };
  for (const rows of sheets) {
    const top = rows.slice(0, 30).findIndex(r => columnOf(r, ID_HEADS) >= 0 && columnOf(r, NAME_HEADS) >= 0);
    if (top < 0) continue;
    const [idAt, nameAt, processAt] = [ID_HEADS, NAME_HEADS, PROCESS_HEADS].map(p => columnOf(rows[top], p));
    reading.from ||= { id: clean(rows[top][idAt]), name: clean(rows[top][nameAt]), process: processAt < 0 ? '' : clean(rows[top][processAt]) };
    rows.slice(top + 1).forEach(row => {
      const id = cleanId(row[idAt] || '');
      const name = clean(row[nameAt] || '');
      if (!id && !name) return;
      // The heading can be repeated on every printed page.
      if (ID_HEADS.some(p => p.test(heading(id))) || heading(name) === heading(rows[top][nameAt])) return;
      if (!id || !name) { reading.incomplete++; return; }
      const same = found.get(idKey(id));
      if (!same) found.set(idKey(id), { id, name, process: processAt < 0 ? '' : clean(row[processAt] || '') });
      else if (same.name.toLowerCase() !== name.toLowerCase() && !reading.doubles.includes(same.id)) reading.doubles.push(same.id);
    });
  }
  reading.people = [...found.values()];
  return reading;
}

export interface ListChange { list: OperatorList; added: number; changed: number; removed: number }

/** The list after a file is taken in. A person without a process in the file keeps the one the list has. */
export function mergeFile(list: OperatorList, people: Operator[], removeOthers: boolean): ListChange {
  const next: OperatorList = removeOthers ? new Map() : new Map(list);
  let added = 0, changed = 0;
  people.forEach(p => {
    const old = list.get(idKey(p.id));
    const person = { ...p, process: p.process || old?.process || '' };
    if (!old) added++;
    else if (old.id !== person.id || old.name !== person.name || old.process !== person.process) changed++;
    next.set(idKey(p.id), person);
  });
  return { list: next, added, changed, removed: removeOthers ? [...list.keys()].filter(k => !next.has(k)).length : 0 };
}
