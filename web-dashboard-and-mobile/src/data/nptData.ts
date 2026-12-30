import type { IncidentCategory, IncidentRecord } from '../types';
import { SEWING_MACHINES, isDepartmentFloor, nptName } from './masterData';

/** The choices of an NPT entry: machine, reason and who answers for it. The types themselves are in masterData (nptCategoriesFor). */

export const OTHER_MACHINE = 'Other (Specify)';
export const NOT_KNOWN = 'Not known yet';
export const OTHER_REASON = 'Other (write below)';

// ---------- machines ----------

const between = (from: string, to: string) => SEWING_MACHINES.slice(SEWING_MACHINES.indexOf(from), SEWING_MACHINES.indexOf(to) + 1);
const SEWING_GROUPS: Array<{ group: string; machines: string[] }> = [
  { group: 'Lockstitch and chainstitch', machines: between('SNLS — Single Needle Lockstitch', 'DNCS — Double Needle Chainstitch') },
  { group: 'Overlock', machines: between('3T O/L — 3-Thread Overlock', '6T O/L — 6-Thread Overlock') },
  { group: 'Flatlock', machines: between('Flatlock — Cylinder Bed (Top & Bottom Cover)', 'Flatlock — Piping / Folder') },
  { group: 'Kansai and feed of the arm', machines: between('FOTA — Feed of the Arm', 'Kansai — Elastic / Smocking') },
  { group: 'Button, buttonhole, bartack', machines: between('Bartack Machine', 'Eyelet / Rivet Machine') },
  { group: 'Special machines', machines: between('Zigzag Machine', 'Collar / Cuff Turning & Blocking') },
  { group: 'Pressing, sealing, trimming', machines: between('Heat Seal / Fusing Machine', 'Spot Removing / Vacuum Table') }
];
const FLOOR_MACHINES: Record<string, string[]> = {
  Cutting: ['Fabric Spreading / Cutting Machine', 'Straight Knife Cutting Machine', 'Band Knife Cutting Machine', 'Auto Cutter', 'End Cutter', 'Heat Seal / Fusing Machine', 'Numbering Machine', 'Plotter'],
  Print: ['Auto Print Machine', 'Manual Print Table', 'Flash Dryer', 'Conveyor Dryer', 'Heat Press Machine', 'Exposure Machine', 'Ink Mixer'],
  Embroidery: ['Multi-Head Embroidery Machine', 'Single-Head Embroidery Machine', 'Laser Cutter', 'Backing / Trimming Machine']
};

/** The machines offered on a floor, in groups, with "Other" at the end. */
export function machineGroupsFor(floor: string): Array<{ group: string; machines: string[] }> {
  const own = isDepartmentFloor(floor) ? [{ group: floor, machines: FLOOR_MACHINES[floor] || [] }] : SEWING_GROUPS;
  return [...own, { group: 'Not in the list', machines: [OTHER_MACHINE] }];
}

const EVERY_MACHINE = [...SEWING_MACHINES, ...Object.values(FLOOR_MACHINES).flat()].filter(m => m !== OTHER_MACHINE).sort((a, b) => b.length - a.length);
/** Both in one text, the way the old Android app shows it */
export const machineText = (type?: string, no?: string) => (type && no ? `${type} (${no})` : type || no || '');

/** Type and number of a record. Older ones have both in one text. */
export function machineOf(i: Pick<IncidentRecord, 'machineType' | 'machineNo' | 'machineRef'>): { type: string; no: string } {
  if (i.machineType || i.machineNo) return { type: i.machineType || '', no: i.machineNo || '' };
  const text = (i.machineRef || '').trim();
  const type = EVERY_MACHINE.find(m => text.startsWith(m));
  if (!type) return { type: text, no: '' };
  return { type, no: text.slice(type.length).replace(/^\s*\(|\)\s*$/g, '').trim() };
}

/** A machine's own number, written the same way by everybody */
export const cleanMachineNo = (raw: string) => raw.replace(/[০-৯]/g, d => String(d.charCodeAt(0) - 0x09e6)).replace(/\s+/g, ' ').trim().replace(/^#\s*/, '').toUpperCase();

// ---------- types that a mechanic ends ----------

const REPAIRS: string[] = ['MACHINE_BREAKDOWN', 'MACHINE_SETTING', 'DRYER_CURING', 'THREAD_NEEDLE'];
/** A mechanic comes for this type, so it has a waiting time and a repair time. */
export const isRepair = (category: string) => REPAIRS.includes(category);

// ---------- reasons ----------

const DRIVE = ['Belt / pulley problem', 'Motor / servo problem', 'Pedal problem', 'Sensor / control panel error', 'Plug / wire problem', 'Air pressure problem', 'Machine does not start', 'Noise / machine jammed'];
const STITCH = [
  'Skip stitch', 'Thread breakage', 'Needle breakage', 'Loose / uneven tension', 'Uneven stitch / SPI problem', 'Seam puckering', 'Feed problem', 'Looper / hook timing out',
  'Looper / hook / bobbin case damaged', 'Knife not cutting', 'Folder / attachment problem', 'Presser foot problem', 'Thread trimmer not working', 'Oil leak / oil stain'
];
const REASONS: Record<string, string[]> = {
  MACHINE_SETTING: ['New style setting', 'Folder / attachment setting', 'Stitch or tension setting', 'Needle / thread change', 'Machine moved or replaced'],
  QUALITY_PROBLEM: ['Skip stitch', 'Broken stitch / open seam', 'Uneven or wavy stitch', 'Measurement out', 'Shade problem', 'Oil or dirty spot', 'Fabric fault', 'High alteration / rework', 'Waiting for the quality decision'],
  INPUT_MATERIAL: ['Cut panels late', 'Cut panels short or missing', 'Wrong size or bundle', 'Print / embroidery panels late', 'Thread not available', 'Label or trims not available', 'Wrong accessories', 'Rib or fabric not available'],
  LINE_BALANCING: ['Bottleneck process', 'Operator absent', 'New or low skill operator', 'Process changed', 'Too many pieces before one process', 'Machine layout not right'],
  LOW_PRODUCTION: ['Difficult process', 'New style, still learning', 'Slow operator', 'Rework'],
  MANPOWER_SHORTAGE: ['Operator absent', 'Helper absent', 'Late attendance', 'Moved to another line', 'Left the job'],
  POWER_FAILURE: ['Main power gone', 'Generator changeover', 'Line or panel board problem', 'Compressor or air line stopped', 'Steam or boiler stopped'],
  CHANGEOVER: ['Machine layout change', 'First piece approval', 'Folder / attachment setting', 'Thread or colour change', 'Waiting for input of the new style'],
  APPROVAL_WAIT: ['Size set or sample approval', 'PP meeting not held', 'Buyer approval', 'Quality approval', 'Technical instruction'],
  FABRIC_ISSUE: ['Fabric not received', 'Fabric received late', 'Short quantity', 'Fabric not relaxed'],
  MARKER_PATTERN: ['Marker not ready', 'Pattern not ready', 'Consumption not approved', 'Wrong marker'],
  FABRIC_FAULT: ['Shade problem', 'Hole or knitting fault', 'GSM or dia problem', 'Dirty or oil spot'],
  WAITING_CUT_PANELS: ['Panels not cut yet', 'Panels short', 'Wrong panels'],
  SCREEN_PREP: ['Screen not ready', 'Screen damaged', 'Artwork not approved'],
  INK_COLOR: ['Colour not matched', 'Ink not available', 'Mixing takes time'],
  DRYER_CURING: ['Temperature low', 'Temperature too high', 'Belt problem', 'Curing not passed'],
  DESIGN_FILE: ['File not ready', 'Wrong file', 'Artwork not approved'],
  THREAD_NEEDLE: ['Thread breakage', 'Needle breakage', 'Thread colour not available', 'Tension problem'],
  FRAME_HOOP: ['Frame change', 'Frame not available', 'Placement problem']
};

const sews = (floor: string, machine: string) =>
  floor === 'Embroidery' ? /Embroidery/.test(machine) || !machine : !isDepartmentFloor(floor) && !SEWING_GROUPS[6].machines.includes(machine);

/** The reasons of a type. Those of a breakdown depend on the machine: a steam iron has no skip stitch. Empty for "Other". */
export function reasonsFor(category: string, floor: string, machine = ''): string[] {
  const own = category === 'MACHINE_BREAKDOWN'
    ? sews(floor, machine) ? [...STITCH, ...DRIVE]
      : [...(floor === 'Cutting' ? ['Knife or blade problem', 'Lay end or clamp problem'] : floor === 'Print' ? ['Squeegee problem', 'Registration out', 'Pallet problem'] : []), 'Heating problem', 'Steam or vacuum problem', ...DRIVE]
    : REASONS[category];
  return own ? [...own, NOT_KNOWN, OTHER_REASON] : [];
}

/** The reason of a record as the reports count it */
export const reasonOf = (i: Pick<IncidentRecord, 'reportedCause'>) => (i.reportedCause || '').trim() || 'Not given';

// ---------- who answers for the lost time ----------

export const RESPONSIBLES = ['Maintenance', 'Quality', 'Production', 'IE', 'Input management', 'Cutting', 'Store', 'CAD', 'Print & embroidery', 'Planning & merchandising', 'Utility (power)', 'HR & admin'];

const ANSWERS: Record<string, string> = {
  MACHINE_BREAKDOWN: 'Maintenance', MACHINE_SETTING: 'Maintenance', DRYER_CURING: 'Maintenance', THREAD_NEEDLE: 'Maintenance', POWER_FAILURE: 'Utility (power)',
  QUALITY_PROBLEM: 'Quality', FABRIC_FAULT: 'Quality',
  INPUT_MATERIAL: 'Input management', WAITING_CUT_PANELS: 'Cutting', FABRIC_ISSUE: 'Store', MARKER_PATTERN: 'CAD',
  LINE_BALANCING: 'IE', CHANGEOVER: 'IE', MANPOWER_SHORTAGE: 'IE', LOW_PRODUCTION: 'Production', APPROVAL_WAIT: 'Planning & merchandising',
  SCREEN_PREP: 'Print & embroidery', INK_COLOR: 'Print & embroidery', DESIGN_FILE: 'Print & embroidery', FRAME_HOOP: 'Print & embroidery'
};
/** Empty for "Other": there the person has to say it. */
export const usualResponsible = (category: string) => ANSWERS[category] || '';
export const responsibleOf = (i: Pick<IncidentRecord, 'category' | 'responsible'>) => i.responsible || usualResponsible(i.category) || 'Not given';

// ---------- one entry ----------

/** What a person fills in for one NPT */
export interface NptDraft {
  category: IncidentCategory;
  responsible: string;
  machineType: string;
  machineNo: string;
  reason: string;
  description: string;
  people: number;
  /** null: the line is stopped now and the clock runs */
  minutes: number | null;
  /** Minutes until the mechanic came. null when nobody knows. */
  waited: number | null;
  mechanicId: string;
  mechanicName: string;
}

/** The fields of the record that come from the form alone, without the times */
export const fieldsOf = (d: NptDraft) => ({
  category: d.category, responsible: d.responsible, machineType: d.machineType, machineNo: d.machineNo, machineRef: machineText(d.machineType, d.machineNo),
  reportedCause: d.reason, description: d.description || nptName(d.category), affectedManpower: d.people, mechanicId: d.mechanicId, mechanicName: d.mechanicName,
  impactLevel: (d.people >= 20 ? 'FULL_LINE' : d.people >= 6 ? 'HIGH' : d.people >= 3 ? 'MEDIUM' : 'LOW') as IncidentRecord['impactLevel']
});

export const draftOf = (i: IncidentRecord): NptDraft => {
  const machine = machineOf(i);
  const over = i.status === 'RESOLVED' && Boolean(i.endTimeMillis);
  return {
    category: i.category, responsible: responsibleOf(i) === 'Not given' ? '' : responsibleOf(i), machineType: machine.type, machineNo: machine.no, reason: i.reportedCause || '',
    description: i.description === nptName(i.category) ? '' : i.description, people: i.affectedManpower, mechanicId: i.mechanicId || '', mechanicName: i.mechanicName || '',
    minutes: over ? Math.max(1, Math.round((i.endTimeMillis! - i.startTimeMillis) / 60000)) : null,
    waited: i.repairStartMillis ? Math.max(0, Math.round((i.repairStartMillis - i.startTimeMillis) / 60000)) : null
  };
};

/**
 * What a correction changes: only what is different from the form as it was opened, so that a mechanic who arrived
 * meanwhile is not wiped out. The start stays; the end and the arrival move only when their minutes were changed.
 */
export function correctionOf(i: IncidentRecord, before: NptDraft, d: NptDraft): Partial<IncidentRecord> {
  const at = (minutes: number) => i.startTimeMillis + minutes * 60000;
  const old = fieldsOf(before) as Record<string, unknown>;
  return {
    ...Object.fromEntries(Object.entries(fieldsOf(d)).filter(([k, v]) => v !== old[k])),
    ...(d.minutes !== null && d.minutes !== before.minutes ? { endTimeMillis: at(d.minutes) } : {}),
    ...(d.waited !== before.waited ? { repairStartMillis: d.waited === null ? null : at(d.waited) } : {})
  };
}
