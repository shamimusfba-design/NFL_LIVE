/** The sewing processes that can be chosen for an operator. What the factory's own operator list says comes before these. */
export const PROCESS_GROUPS: Array<{ group: string; processes: string[] }> = [
  { group: 'Shoulder, neck, collar', processes: ['Shoulder join', 'Neck rib make', 'Neck join', 'Neck top stitch', 'Back neck tape', 'Collar make', 'Collar join', 'Placket make', 'Placket join', 'Placket top stitch', 'Hood make', 'Hood join'] },
  { group: 'Sleeve', processes: ['Sleeve join', 'Sleeve hem', 'Cuff make', 'Cuff attach', 'Armhole top stitch'] },
  { group: 'Body', processes: ['Side seam', 'Bottom hem', 'Bottom rib join', 'Panel join', 'Yoke join', 'Pocket make', 'Pocket attach', 'Zipper attach', 'Zipper top stitch'] },
  { group: 'Pant, shorts, leggings', processes: ['Front rise', 'Back rise', 'Inseam', 'Waistband make', 'Waistband join', 'Waistband top stitch', 'Elastic attach', 'Drawstring', 'Leg hem'] },
  { group: 'Label, button, finish', processes: ['Label attach', 'Buttonhole', 'Button attach', 'Snap button attach', 'Bartack', 'Eyelet', 'Thread trimming'] }
];
const STANDARD = new Set(PROCESS_GROUPS.flatMap(g => g.processes).map(p => p.toLowerCase()));
export const isStandardProcess = (name: string) => STANDARD.has(name.trim().toLowerCase());

/** The processes in use that the lists above do not have, each once. */
export function ownProcesses(used: Iterable<string | undefined>): string[] {
  const found = new Map<string, string>();
  for (const raw of used) {
    const name = (raw || '').trim();
    if (name && !isStandardProcess(name) && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), name);
  }
  return [...found.values()].sort((a, b) => a.localeCompare(b));
}

/** The same for an entry about a sewing operator, where a mechanic's work is not a process. */
export const operatorProcesses = (used: Iterable<string | undefined>) => ownProcesses(used).filter(p => !/mechanic|maintenance|technician/i.test(p));
