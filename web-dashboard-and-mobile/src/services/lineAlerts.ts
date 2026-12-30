import type { AlertComment, IncidentRecord, QualityEntryRecord, UserAccount } from '../types';
import { auditResultOf, hourLabelOfSlot, hourNoOfSlot, nptName, qualityKindOf } from '../data/masterData';
import { isRepair, machineOf, machineText } from '../data/nptData';

/**
 * Who is told about a line's problem, when, and with or without the alarm.
 * People of a floor hear of their own floor at once. Central people see every floor in their list at once,
 * and hear the alarm when nobody takes it or when it is serious.
 * The alarm of a stopped line goes on until somebody takes it, or until the person turns the sound off on that device.
 */

/** What a person answers for. One person can have more than one. */
export type Duty = 'PRODUCTION' | 'QUALITY' | 'MAINTENANCE' | 'IE' | 'HEAD_PRODUCTION' | 'HEAD_QUALITY' | 'HEAD_IE' | 'MANAGEMENT';

export const DUTY_NAMES: Record<Duty, string> = {
  PRODUCTION: 'Production',
  QUALITY: 'Quality',
  MAINTENANCE: 'Maintenance',
  IE: 'IE',
  HEAD_PRODUCTION: 'Production heads',
  HEAD_QUALITY: 'Quality heads',
  HEAD_IE: 'IE heads',
  MANAGEMENT: 'Management'
};

/** An hour's DHU, or an audit's OQL, above this is a problem of its own */
export const ALERT_PCT = 10;
/** A DHU from fewer pieces than this says too little to disturb anybody */
export const ALERT_MIN_CHECKED = 20;
/** Minutes without "I am on it" until the alarm starts again where it was turned off, and the heads hear it for a stoppage */
export const REMIND_AFTER_MIN = 10;
/** Minutes a line stands still until Management hears of it */
export const MANAGEMENT_AFTER_MIN = 30;

/** What "I am on it" writes under an audit or DHU alert */
export const TAKEN_TEXT = 'I am on it';

export interface LineAlert {
  /** The incident's id, or the text its comments are kept under */
  key: string;
  kind: 'NPT' | 'AUDIT' | 'DHU';
  lineId: string;
  floor: string;
  /** When it began (NPT) or was entered */
  at: number;
  title: string;
  detail: string;
  reportedBy: string;
  takenBy: string | null;
  /** A mechanic comes for it. `mechanic` is the one who has arrived, `arrivedAt` when. */
  repair?: boolean;
  mechanic?: string | null;
  arrivedAt?: number | null;
  tells: Partial<Record<Duty, Told>>;
}

/** Minutes after the problem began until it is in the person's list, and until the alarm sounds. null = no alarm. */
interface Told {
  after: number;
  alarm: number | null;
}

const NPT_DUTY: Record<string, Duty> = {
  MACHINE_BREAKDOWN: 'MAINTENANCE',
  POWER_FAILURE: 'MAINTENANCE',
  MACHINE_SETTING: 'MAINTENANCE',
  DRYER_CURING: 'MAINTENANCE',
  QUALITY_PROBLEM: 'QUALITY',
  FABRIC_FAULT: 'QUALITY'
};

/** Who is told of a stoppage at once: the floor's production people and IE always, Maintenance or Quality by its cause. */
export function nptDuties(category: string, responsible = ''): Duty[] {
  // IE can name another department than the type usually has. That one is told as well.
  const named: Duty | undefined = /^(Maintenance|Utility)/.test(responsible) ? 'MAINTENANCE' : responsible === 'Quality' ? 'QUALITY' : undefined;
  return Array.from(new Set([NPT_DUTY[category], named, 'PRODUCTION', 'IE'].filter((d): d is Duty => Boolean(d))));
}

export const dutyNames = (duties: Duty[]) => duties.map(d => DUTY_NAMES[d]).join(', ');

type Person = Pick<UserAccount, 'role' | 'designation' | 'department' | 'floor'>;

/** Central people (Admin, Management, GM, Director, heads, finishing) work for every floor. Everybody else belongs to one. */
export const isCentral = (u: Pick<UserAccount, 'role' | 'floor'>) =>
  u.role === 'ADMIN' || !u.floor || u.floor === 'Factory' || u.floor === 'All Sewing';

export function dutiesOf(u: Person): Duty[] {
  const name = (u.designation || '').toLowerCase();
  const finishing = /finish|iron|pack/.test(`${name} ${u.department || ''}`.toLowerCase());
  switch (u.role) {
    case 'ADMIN': {
      const own: Duty[] = /head of production|gm \(production|production director/.test(name) ? ['HEAD_PRODUCTION'] : /head of quality|gm \(quality/.test(name) ? ['HEAD_QUALITY'] : [];
      return [...own, 'MANAGEMENT'];
    }
    case 'SUPERVISOR':
      return finishing ? [] : ['PRODUCTION'];
    case 'QUALITY_REPORTER':
      return finishing ? [] : ['QUALITY'];
    case 'MECHANIC':
      return ['MAINTENANCE'];
    case 'IE':
      return [isCentral(u) ? 'HEAD_IE' : 'IE'];
    case 'PRODUCTION_MANAGER':
      // A PM or APM runs one floor. A GM, a Director or the Head of Production runs them all.
      return finishing ? [] : [isCentral(u) ? 'HEAD_PRODUCTION' : 'PRODUCTION'];
    case 'QUALITY_MANAGER':
      return [isCentral(u) ? 'HEAD_QUALITY' : 'QUALITY'];
    case 'MANAGEMENT_VIEW':
      // "Other" people have the same view-only role, but nobody expects them to act.
      return /management/.test(name) && !/^other$/i.test(u.department || '') ? ['MANAGEMENT'] : [];
    default:
      return [];
  }
}

/** The lines a person gets alerts of: those the Admin chose, or else the lines they enter for, or else their whole floor. */
export function alertLinesOf(u: Pick<UserAccount, 'alertLines' | 'allowedLines'>): string[] | null {
  if (u.alertLines?.length) return u.alertLines;
  return u.allowedLines?.length ? u.allowedLines : null;
}

function answersForLine(u: UserAccount, lineId: string, floor: string): boolean {
  // A Cutting, Print or Embroidery Supervisor answers for that department only, whatever floor was typed at registration.
  const own = u.role === 'SUPERVISOR' && /cutting|print|embroidery/i.exec(u.designation || '');
  if (own && own[0].toLowerCase() !== floor.toLowerCase()) return false;
  if (!isCentral(u) && u.floor !== floor) return false;
  const lines = alertLinesOf(u);
  return !lines || lines.includes(lineId);
}

const dhuOf = (q: QualityEntryRecord) => (q.checkedGarments > 0 ? (q.totalDefects / q.checkedGarments) * 100 : 0);
const oqlOf = (q: QualityEntryRecord) => (q.checkedGarments > 0 ? (q.defectiveGarments / q.checkedGarments) * 100 : 0);

export const isHighDhu = (q: QualityEntryRecord) =>
  qualityKindOf(q) !== 'AUDIT' && q.checkedGarments >= ALERT_MIN_CHECKED && dhuOf(q) > ALERT_PCT;

export const isFailedAudit = (q: QualityEntryRecord) =>
  qualityKindOf(q) === 'AUDIT' && auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult) === 'FAIL';

/** Saved with the record, so that a phone can ask the cloud for the problems alone instead of every hour of every line. */
export const needsAlert = (q: QualityEntryRecord) => isHighDhu(q) || isFailedAudit(q);

/** What the comments of a failed audit or a high DHU are kept under */
export const alertKeyOf = (q: QualityEntryRecord) => (qualityKindOf(q) === 'AUDIT'
  ? `auditfail|${q.lineId}|${q.date}|${q.hourSlot}`
  : `dhu|${q.lineId}|${q.date}|${q.hourSlot}|${qualityKindOf(q)}`);

export interface AlertSources {
  incidents: IncidentRecord[];
  qualities: QualityEntryRecord[];
  comments: AlertComment[];
  todayIso: string;
}

const heard: Told = { after: 0, alarm: 0 };
const listed: Told = { after: 0, alarm: null };

/** One stoppage as an alert, whether it is open or over */
const nptAlert = (i: IncidentRecord): LineAlert => ({
  key: i.id,
  kind: 'NPT',
  lineId: i.lineId,
  floor: i.floor,
  at: i.startTimeMillis,
  title: nptName(i.category),
  detail: [machineText(machineOf(i).type, machineOf(i).no), i.reportedCause, i.description !== nptName(i.category) ? i.description : '', `${i.affectedManpower} ${i.affectedManpower === 1 ? 'person' : 'people'}`].filter(Boolean).join(' · '),
  reportedBy: i.reportedBy,
  takenBy: i.status === 'ACKNOWLEDGED' ? i.acknowledgedBy || 'Someone' : null,
  repair: isRepair(i.category),
  mechanic: i.repairStartMillis ? i.mechanicName || null : null,
  arrivedAt: i.repairStartMillis || null,
  tells: {
    MANAGEMENT: { after: MANAGEMENT_AFTER_MIN, alarm: MANAGEMENT_AFTER_MIN },
    HEAD_PRODUCTION: { after: 0, alarm: REMIND_AFTER_MIN },
    HEAD_IE: { after: 0, alarm: REMIND_AFTER_MIN },
    // The factory's quality manager is called to a quality problem at once, like the floor's own people.
    HEAD_QUALITY: nptDuties(i.category, i.responsible).includes('QUALITY') ? heard : listed,
    ...Object.fromEntries(nptDuties(i.category, i.responsible).map(d => [d, heard]))
  }
});

/** Open stoppages, and today's failed audits and hours with a high DHU, newest first. */
export function lineAlerts({ incidents, qualities, comments, todayIso }: AlertSources): LineAlert[] {
  const takenBy = new Map<string, string>();
  [...comments].sort((a, b) => b.createdMillis - a.createdMillis)
    .forEach(c => { if (c.text === TAKEN_TEXT) takenBy.set(c.targetId, c.authorName); });

  const alerts = incidents.filter(i => i.status !== 'RESOLVED').map(nptAlert);

  // One line's checks of one kind, in the order of the hours
  const runs = new Map<string, QualityEntryRecord[]>();
  qualities.filter(q => q.date === todayIso && needsAlert(q)).forEach(q => {
    const run = `${q.lineId}|${qualityKindOf(q)}`;
    runs.set(run, [...(runs.get(run) || []), q]);
  });
  const hourNo = (q: QualityEntryRecord) => hourNoOfSlot(q.lineId, q.hourSlot);
  runs.forEach(list => {
    list.sort((a, b) => (hourNo(a) ?? 0) - (hourNo(b) ?? 0) || a.timestamp - b.timestamp);
    let inARow = 0;
    list.forEach((q, i) => {
      const kind = qualityKindOf(q);
      const audit = kind === 'AUDIT';
      const before = i > 0 ? hourNo(list[i - 1]) : null;
      inARow = before !== null && hourNo(q) === before + 1 ? inARow + 1 : 1;
      const hour = hourLabelOfSlot(q.lineId, q.hourSlot);
      const key = alertKeyOf(q);
      // The heads hear an OQL above the limit and the second fail of the day. After that they know, so a further one only joins their list.
      // Of a high DHU they hear the second hour in a row. From the third on everybody knows already.
      const floorHears = audit || inARow <= 2;
      const headsHear = audit ? oqlOf(q) > ALERT_PCT || i === 1 : inARow === 2;
      const tells: LineAlert['tells'] = {
        QUALITY: floorHears ? heard : listed,
        PRODUCTION: floorHears ? heard : listed,
        HEAD_QUALITY: headsHear ? heard : listed,
        HEAD_PRODUCTION: headsHear ? heard : listed
      };
      alerts.push({
        key,
        kind: audit ? 'AUDIT' : 'DHU',
        lineId: q.lineId,
        floor: q.floor,
        at: q.timestamp,
        title: audit ? 'OQL audit failed' : `DHU ${dhuOf(q).toFixed(1)}%`,
        detail: audit
          ? `${hour} · OQL ${oqlOf(q).toFixed(1)}% · ${q.defectiveGarments} of ${q.checkedGarments} pcs defective`
          : `${kind === 'INLINE' ? 'In line' : 'End line'} · ${hour} · ${q.totalDefects} defects in ${q.checkedGarments} pcs${inARow > 1 ? ` · ${inARow} hours in a row` : ''}`,
        reportedBy: q.reportedBy,
        takenBy: takenBy.get(key) || null,
        tells
      });
    });
  });
  return alerts.sort((a, b) => b.at - a.at);
}

/** When this person is told of the alert, or null when it is not theirs. */
export function toldAfter(alert: LineAlert, u: UserAccount): Told | null {
  if (!answersForLine(u, alert.lineId, alert.floor)) return null;
  const mine = dutiesOf(u).flatMap(d => alert.tells[d] ?? []);
  if (mine.length === 0) return null;
  const alarms = mine.flatMap(t => t.alarm ?? []);
  return { after: Math.min(...mine.map(t => t.after)), alarm: alarms.length ? Math.min(...alarms) : null };
}

/** What is due at once does not wait for the clock: this phone's may be behind the one the entry was typed on. */
const isDue = (alert: LineAlert, after: number, now: number) => after === 0 || now - alert.at >= after * 60000;

/** The alerts that have reached this person by now */
export const alertsFor = (alerts: LineAlert[], u: UserAccount, now: number): LineAlert[] =>
  alerts.filter(a => {
    const told = toldAfter(a, u);
    return told !== null && isDue(a, told.after, now);
  });

/**
 * The alarms of this alert that are due for this person by now, each with a name of its own, so that a device sounds each only once.
 * Nobody hears an alarm for what someone has taken, or for what they entered themselves.
 */
export function dueAlarms(alert: LineAlert, u: UserAccount, now: number): string[] {
  const told = toldAfter(alert, u);
  if (!told || told.alarm === null || alert.takenBy || alert.reportedBy === u.name) return [];
  const times = told.alarm === 0 ? [0, REMIND_AFTER_MIN] : [told.alarm];
  return times.filter(t => isDue(alert, t, now)).map(t => `${alert.key}#${t}`);
}

/** A comment under an alert that this person has to hear of */
export interface CommentNotice {
  comment: AlertComment;
  alert: LineAlert;
  /** They are part of it: called to the line, entered the problem or wrote under it. Others see the comment without a sound. */
  sound: boolean;
}

/** A comment stays a notification of its own this long. After that it is found under its alert. */
const NOTICE_MS = 60 * 60000;

/**
 * New comments of other people, newest first. They go to those who were told of the alert, who entered it or who wrote
 * under it, and to the Admin. "I am on it" is no comment of its own: the alert itself says who took it.
 */
export function commentNotices(comments: AlertComment[], alerts: LineAlert[], incidents: IncidentRecord[], u: UserAccount, now: number): CommentNotice[] {
  const over = new Map(incidents.filter(i => i.status === 'RESOLVED').map(i => [i.id, i]));
  const byKey = new Map([...alerts, ...[...over.values()].map(nptAlert)].map(a => [a.key, a]));
  return comments
    .filter(c => c.authorId !== u.id && c.text !== TAKEN_TEXT && now - c.createdMillis < NOTICE_MS && byKey.has(c.targetId))
    .sort((a, b) => b.createdMillis - a.createdMillis)
    .flatMap(comment => {
      const alert = byKey.get(comment.targetId)!;
      const until = over.get(alert.key)?.endTimeMillis || now;
      const told = toldAfter(alert, u);
      const reached = (after: number | null | undefined) => after != null && isDue(alert, after, until);
      const part = alert.reportedBy === u.name || comments.some(c => c.targetId === alert.key && c.authorId === u.id);
      const sound = part || reached(told?.alarm);
      return sound || reached(told?.after) || u.role === 'ADMIN' ? [{ comment, alert, sound }] : [];
    });
}
