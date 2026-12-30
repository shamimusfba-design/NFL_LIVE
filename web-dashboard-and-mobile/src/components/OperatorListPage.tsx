import React, { useMemo, useState } from 'react';
import { ownProcesses } from '../data/processData';
import { ProcessChoice } from './ProcessChoice';
import { downloadFile, EXCEL_TYPE, excelFile } from '../services/excelFile';
import { FileReading, Operator, OperatorList, cleanId, idKey, listOf, mergeFile, peopleFromSheets, personOf } from '../services/operatorList';
import { CannotRead, readTable } from '../services/readTable';

interface OperatorListPageProps {
  /** null while the list is still on its way */
  list: OperatorList | null;
  /** Why the list did not come, when that is known */
  trouble: string | null;
  /** Gives back why the change was not saved, or null */
  onChange: (change: (list: OperatorList) => OperatorList) => Promise<string | null>;
  onClose: () => void;
}

const card = 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const input = 'h-12 w-full min-w-0 rounded-xl border-2 border-slate-300 bg-white px-3 text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none';
const label = 'mb-1 block text-sm font-bold text-slate-700';
const mainButton = 'min-h-[48px] rounded-xl bg-blue-700 px-4 text-base font-black text-white hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-600';
const plainButton = 'min-h-[44px] rounded-xl border-2 border-slate-300 bg-white px-3 text-sm font-black text-slate-800 hover:border-blue-500';
const SHOWN = 50;
const NOBODY: Operator = { id: '', name: '', process: '' };

const many = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`;

/** The factory's manpower list: the entry pages take the operator's name from here when an ID is typed. */
export const OperatorListPage: React.FC<OperatorListPageProps> = ({ list, trouble, onChange, onClose }) => {
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<(FileReading & { fileName: string }) | null>(null);
  const [removeOthers, setRemoveOthers] = useState(false);
  const [person, setPerson] = useState<Operator>(NOBODY);
  const [removing, setRemoving] = useState(false);
  const [search, setSearch] = useState('');

  const people = useMemo(() => [...(list || new Map<string, Operator>()).values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })), [list]);
  const processes = useMemo(() => ownProcesses(['Mechanic', ...people.map(p => p.process)]), [people]);
  const wanted = search.trim().toLowerCase();
  const found = useMemo(() => {
    const id = idKey(wanted).toLowerCase();
    return wanted ? people.filter(p => p.name.toLowerCase().includes(wanted) || (id && p.id.toLowerCase().includes(id)) || p.process.toLowerCase().includes(wanted)) : people;
  }, [people, wanted]);
  const change = file && list ? mergeFile(list, file.people, removeOthers) : null;
  const others = file && list ? mergeFile(list, file.people, true).removed : 0;
  const known = list ? personOf(list, person.id) : undefined;
  const sameAsKnown = known && known.id === person.id && known.name === person.name.trim() && known.process === person.process.trim();

  const save = async (edit: (l: OperatorList) => OperatorList, done: string): Promise<boolean> => {
    setBusy(true);
    setMessage(null);
    const problem = await onChange(edit);
    setBusy(false);
    setMessage(problem ? { text: `Not saved. ${problem}`, bad: true } : { text: done, bad: false });
    document.getElementById('op-top')?.scrollIntoView({ block: 'start' });
    return !problem;
  };

  const choose = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    // The same file can be chosen again after it was corrected.
    e.target.value = '';
    if (!picked) return;
    setMessage(null);
    setFile(null);
    setRemoveOthers(false);
    setBusy(true);
    try {
      const reading = peopleFromSheets(await readTable(picked));
      if (!reading.from) setMessage({ text: 'No ID and Name columns were found. Write "ID" and "Name" as the headings above those two columns, save the file and choose it again.', bad: true });
      else if (reading.people.length === 0) setMessage({ text: 'The file has the headings, but no person below them.', bad: true });
      else setFile({ ...reading, fileName: picked.name });
    } catch (err) {
      setMessage({ text: err instanceof CannotRead ? err.message : 'This file could not be read. Save it again in Excel as "Excel Workbook (.xlsx)" and choose that file.', bad: true });
    }
    setBusy(false);
  };

  const saveFile = async () => {
    if (!file || !change) return;
    const { people: read } = file;
    if (await save(l => mergeFile(l, read, removeOthers).list, `Saved. The list now has ${many(change.list.size)}.`)) setFile(null);
  };

  const pick = (p: Operator) => {
    setPerson(p);
    setRemoving(false);
    setMessage(null);
    document.getElementById('op-person')?.scrollIntoView({ block: 'center' });
  };
  const savePerson = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = listOf([person]);
    if (next.size === 0) return;
    if (await save(l => new Map([...l, ...next]), `Saved. ID ${person.id} is ${person.name.trim()}.`)) setPerson(NOBODY);
  };
  const removePerson = async () => {
    if (!known) return;
    if (!removing) return setRemoving(true);
    setRemoving(false);
    if (await save(l => { const next = new Map(l); next.delete(idKey(known.id)); return next; }, `${known.name}, ID ${known.id}, is no longer in the list.`)) setPerson(NOBODY);
  };
  const download = () => downloadFile('NFL LIVE operator list.xlsx', excelFile([{
    name: 'Operators', columns: [{ title: 'ID', width: 14 }, { title: 'Name', width: 32 }, { title: 'Process', width: 28 }], rows: people.map(p => [p.id, p.name, p.process])
  }]), EXCEL_TYPE);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-100 text-slate-900" role="dialog" aria-modal="true" aria-label="Operator list">
      <div id="op-top" className="mx-auto max-w-2xl px-3 pb-10 lg:max-w-6xl">
        <div className="flex items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <h2 className="text-xl font-black">Operator list</h2>
            <p className="text-sm font-semibold text-slate-700">{list ? `${many(list.size)}. ` : ''}When an ID is typed in an entry, the name comes from here.</p>
          </div>
          <button type="button" onClick={onClose} className="min-h-[44px] shrink-0 rounded-xl bg-nfl-nav px-4 text-sm font-black text-white">Close</button>
        </div>

        {message && <p role={message.bad ? 'alert' : 'status'} className={`mb-3 rounded-xl border-2 p-3 text-base font-bold ${message.bad ? 'border-red-300 bg-red-50 text-red-800' : 'border-emerald-300 bg-emerald-50 text-emerald-900'}`}>{message.text}</p>}
        {!list ? (
          <p role={trouble ? 'alert' : 'status'} className={`${card} text-base font-bold`}>{trouble || 'Reading the list.'}</p>
        ) : (
          <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start">
            <div className="space-y-3">
              <section className={card} aria-label="Load from Excel">
                <h3 className="text-lg font-black">Load from Excel</h3>
                <p className="mb-3 mt-1 text-sm font-semibold text-slate-700">The file needs a column with the heading ID and one with the heading Name. A column with the heading Process is used too, if there is one.</p>
                <label className={`${mainButton} inline-flex cursor-pointer items-center focus-within:ring-4 focus-within:ring-blue-300 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
                  Choose the file
                  <input type="file" accept=".xlsx,.xlsm,.xls,.csv,.txt" onChange={choose} disabled={busy} className="sr-only" />
                </label>
                {file && change && (
                  <div className="mt-4 space-y-3 border-t-2 border-slate-200 pt-4">
                    <p className="break-words text-base font-black">{many(file.people.length)} found in {file.fileName}</p>
                    <div className="overflow-x-auto rounded-xl border-2 border-slate-200">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-100 text-slate-800"><tr>{[file.from!.id, file.from!.name, file.from!.process].map((h, i) => (h ? <th key={i} className="px-3 py-2 font-black">{h}</th> : null))}</tr></thead>
                        <tbody>{file.people.slice(0, 5).map(p => (
                          <tr key={p.id} className="border-t border-slate-200 font-semibold"><td className="px-3 py-1.5">{p.id}</td><td className="px-3 py-1.5">{p.name}</td>{file.from!.process && <td className="px-3 py-1.5">{p.process}</td>}</tr>
                        ))}</tbody>
                      </table>
                    </div>
                    <p className="text-sm font-bold text-slate-800">{change.added.toLocaleString('en-US')} new, {change.changed.toLocaleString('en-US')} changed, {(file.people.length - change.added - change.changed).toLocaleString('en-US')} already the same.</p>
                    {file.incomplete > 0 && <p className="text-sm font-bold text-amber-900">{file.incomplete} {file.incomplete === 1 ? 'row has' : 'rows have'} only an ID or only a name, and {file.incomplete === 1 ? 'is' : 'are'} left out.</p>}
                    {file.doubles.length > 0 && <p className="break-words text-sm font-bold text-amber-900">Two different names have the same ID: {file.doubles.slice(0, 10).join(', ')}{file.doubles.length > 10 ? ` and ${file.doubles.length - 10} more` : ''}. The first name in the file is used.</p>}
                    {others > 0 && (
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm font-bold text-slate-900">
                        <input type="checkbox" checked={removeOthers} onChange={e => setRemoveOthers(e.target.checked)} className="h-6 w-6 shrink-0" />
                        Also remove {many(others)} who {others === 1 ? 'is' : 'are'} not in this file
                      </label>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={busy || change.added + change.changed + change.removed === 0} onClick={saveFile} className={mainButton}>{busy ? 'Saving' : 'Save to the list'}</button>
                      <button type="button" disabled={busy} onClick={() => setFile(null)} className={plainButton}>Cancel</button>
                    </div>
                  </div>
                )}
              </section>

              <form id="op-person" className={card} onSubmit={savePerson} aria-label="Add or correct one person">
                <h3 className="mb-3 text-lg font-black">Add or correct one person</h3>
                <div className="space-y-3">
                  <div>
                    <label htmlFor="op-id" className={label}>ID number</label>
                    <input id="op-id" autoComplete="off" maxLength={30} value={person.id} className={input}
                      onChange={e => {
                        const id = cleanId(e.target.value);
                        const now = personOf(list, id);
                        setRemoving(false);
                        // An ID that is in the list brings that person, to be corrected.
                        setPerson(p => (now ? { ...now, id } : known && p.name === known.name ? { ...NOBODY, id } : { ...p, id }));
                      }} />
                  </div>
                  <div>
                    <label htmlFor="op-name" className={label}>Name</label>
                    <input id="op-name" autoComplete="off" maxLength={80} value={person.name} onChange={e => setPerson(p => ({ ...p, name: e.target.value }))} className={input} />
                  </div>
                  <div>
                    <label htmlFor="op-process" className={label}>Process (optional)</label>
                    <ProcessChoice id="op-process" name="Process (optional)" empty="Choose the process" value={person.process} onChange={v => setPerson(p => ({ ...p, process: v }))} own={processes} className={input} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" disabled={busy || !person.id || !person.name.trim() || Boolean(sameAsKnown)} className={mainButton}>{known ? 'Save correction' : 'Add to the list'}</button>
                    {known && <button type="button" disabled={busy} onClick={removePerson} className="min-h-[48px] rounded-xl border-2 border-red-700 bg-white px-3 text-sm font-black text-red-800">{removing ? `Tap again to remove ${known.name}` : 'Remove from the list'}</button>}
                    {(person.id || person.name || person.process) && <button type="button" disabled={busy} onClick={() => { setPerson(NOBODY); setRemoving(false); }} className={plainButton}>Clear</button>}
                  </div>
                </div>
              </form>
            </div>

            <section className={card} aria-label="People in the list">
              <div className="mb-3 flex flex-wrap items-end gap-2">
                <div className="min-w-[180px] flex-1">
                  <label htmlFor="op-search" className={label}>Find by ID or name</label>
                  <input id="op-search" type="search" autoComplete="off" value={search} onChange={e => setSearch(e.target.value)} className={input} />
                </div>
                <button type="button" disabled={people.length === 0} onClick={download} className={`${plainButton} min-h-[48px] disabled:opacity-50`}>Download Excel</button>
              </div>
              {people.length === 0 ? <p className="text-base font-semibold text-slate-700">Nobody is in the list yet. Load the Excel file, or add one person.</p>
                : found.length === 0 ? <p className="text-base font-semibold text-slate-700">Nobody has this ID or name.</p> : (
                <ul className="divide-y divide-slate-200">
                  {found.slice(0, SHOWN).map(p => (
                    <li key={p.id}>
                      <button type="button" onClick={() => pick(p)} aria-label={`Correct ${p.name}, ID ${p.id}`} className="flex min-h-[48px] w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-slate-100">
                        <span className="w-24 shrink-0 break-all text-base font-black text-blue-800">{p.id}</span>
                        <span className="min-w-0 flex-1 break-words text-base font-bold leading-tight">{p.name}{p.process && <span className="block text-sm font-semibold text-slate-600">{p.process}</span>}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {found.length > SHOWN && <p className="mt-3 text-sm font-bold text-slate-700">{SHOWN} of {many(found.length)} shown. Type an ID or a name to find the others.</p>}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
