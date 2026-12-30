import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AlertComment, IncidentRecord, UserAccount } from '../types';
import { lineDisplayName, unitWord } from '../data/masterData';
import { resolveCommentDesignation } from '../data/designations';
import { alarmReady, onAlarmReady, playAlarm, playNote } from '../services/alarmSound';
import { deviceKey } from '../services/demoMode';
import { CommentThread, formatCommentAgo } from './CommentThread';
import { alertLinesOf, alertsFor, commentNotices, dueAlarms, dutiesOf, dutyNames, LineAlert } from '../services/lineAlerts';

const RUNG_KEY = deviceKey('nfl_rung_alarms');
const CLOSED_KEY = deviceKey('nfl_closed_alerts');
const HEARD_KEY = deviceKey('nfl_heard_comments');
const READ_KEY = deviceKey('nfl_read_comments');
const readList = (key: string): string[] => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
const keepList = (key: string, list: string[]) => { try { localStorage.setItem(key, JSON.stringify(list.slice(-500))); } catch {} };
/** An alarm this late is old news, for example when a phone was off: the alert is shown without the sound. */
const LATE_MS = 15 * 60000;
/** A card stays on top of the page, and a stopped line goes on ringing, at most this long. The alert stays in the list. */
const CARD_MS = 60 * 60000;
/** Pause between two alarms of a line that is still stopped. One alarm lasts 3 seconds. */
const RING_EVERY_MS = 7000;

/** Alarms whose sound this person has turned off on this device. The page of alerts and the cards share them. */
const QUIET_KEY = deviceKey('nfl_quiet_alarms');
let quiet = readList(QUIET_KEY);
const quietListeners = new Set<() => void>();
const makeQuiet = (names: string[]) => {
  quiet = [...quiet, ...names.filter(n => !quiet.includes(n))].slice(-500);
  keepList(QUIET_KEY, quiet);
  quietListeners.forEach(tell => tell());
};
const useQuiet = () => useSyncExternalStore(tell => { quietListeners.add(tell); return () => { quietListeners.delete(tell); }; }, () => quiet);

/** When an alarm was due: its name ends with the minutes after the start. */
const dueAtOf = (alert: LineAlert, id: string) => alert.at + Number(id.slice(id.lastIndexOf('#') + 1)) * 60000;
/** The alarms of stopped lines that ring for this person now, by name. */
const ringingOf = (alerts: LineAlert[], user: UserAccount, now: number, off: string[]): string[] => alerts.flatMap(a => {
  const last = a.kind === 'NPT' ? dueAlarms(a, user, now).pop() : undefined;
  return last && now - dueAtOf(a, last) < CARD_MS && !off.includes(`${user.id} ${last}`) ? [`${user.id} ${last}`] : [];
});

const SoundOff: React.FC<{ names: string[]; className: string }> = ({ names, className }) => (
  <button type="button" onClick={() => makeQuiet(names)} className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 text-sm font-black ${className}`}>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6" /></svg>
    Sound off
  </button>
);

/** The time, again every so often and as soon as `news` changes: a stoppage that comes in must ring at once. */
function useNow(everyMs: number, news: unknown): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => setNow(Date.now()), [news]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(timer);
  }, [everyMs]);
  return now;
}

const useAlarmReady = () => useSyncExternalStore(onAlarmReady, alarmReady);

const minutesText = (ms: number) => { const min = Math.max(0, Math.round(ms / 60000)); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`; };

function agoText(alert: LineAlert, now: number): string {
  const min = Math.max(0, Math.floor((now - alert.at) / 60000));
  const time = min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
  return alert.kind === 'NPT' ? `Stopped for ${time}` : min < 1 ? 'Just now' : `${time} ago`;
}

const nameOf = (a: LineAlert) => `${unitWord(a.floor)} ${lineDisplayName(a.lineId).replace(/^(Table|Machine) /, '')}: ${a.title}`;

const TakeButton: React.FC<{ onClick: () => void; className: string }> = ({ onClick, className }) => (
  <button type="button" onClick={onClick} className={`min-h-[44px] rounded-lg px-3 text-sm font-black leading-tight ${className}`}>
    I am on it
  </button>
);

type AddComment = (targetId: string, text: string, parentId: string | null) => void;

interface PopupProps {
  incidents: IncidentRecord[];
  comments: AlertComment[];
  onComment: AddComment;
  /** The person has seen this comment here, so nothing else has to announce it */
  onCommentRead: (id: string) => void;
  user: UserAccount;
  alerts: LineAlert[];
  /** Incidents whose alarm the person has switched off on this device */
  muted: string[];
  /** The list itself is on the screen: only the alarm sounds, without a card over the list */
  listOpen: boolean;
  onTake: (alert: LineAlert) => void;
  /** Left out while something is being typed, which leaving the page would lose */
  onOpenList?: () => void;
}

/** Watches the alerts of the signed-in person: a stopped line rings until somebody takes it, a failed audit or a high DHU once. Both show a card. */
export const LineAlertPopups: React.FC<PopupProps> = ({ user, alerts, incidents, comments, muted, listOpen, onTake, onOpenList, onComment, onCommentRead }) => {
  const now = useNow(10000, alerts);
  const ready = useAlarmReady();
  const [closed, setClosed] = useState(() => readList(CLOSED_KEY));
  useEffect(() => keepList(CLOSED_KEY, closed), [closed]);
  const armed = useRef(false);
  const rung = useRef<Set<string>>(new Set());

  useEffect(() => {
    armed.current = false;
    rung.current = new Set(readList(RUNG_KEY));
    // What was already there when the page opened makes no sound.
    const timer = window.setTimeout(() => { armed.current = true; }, 8000);
    return () => window.clearTimeout(timer);
  }, [user.id]);

  const reached = useMemo(
    () => alertsFor(alerts, user, now)
      .filter(a => !muted.includes(a.key))
      .map(alert => ({ alert, alarms: dueAlarms(alert, user, now) }))
      .filter(x => x.alarms.length > 0),
    [alerts, user, now, muted]
  );

  useEffect(() => {
    let ring = false;
    let added = false;
    reached.forEach(({ alert, alarms }) => alarms.forEach(id => {
      const name = `${user.id} ${id}`;
      if (rung.current.has(name)) return;
      rung.current.add(name);
      added = true;
      // A stopped line has a bell of its own below.
      if (alert.kind !== 'NPT' && Date.now() - dueAtOf(alert, id) < LATE_MS) ring = true;
    }));
    if (!added) return;
    keepList(RUNG_KEY, [...rung.current]);
    if (ring && armed.current) playAlarm();
  }, [reached, user.id]);

  // ---------- the bell of stopped lines ----------
  const off = useQuiet();
  const ringing = useMemo(() => ringingOf(alerts.filter(a => !muted.includes(a.key)), user, now, off), [alerts, user, now, off, muted]);
  const rings = ringing.length > 0;
  useEffect(() => {
    if (!rings) return;
    const ring = () => { if (armed.current) playAlarm(); };
    ring();
    const timer = window.setInterval(ring, RING_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [rings]);

  // ---------- new comments of other people ----------
  const [read, setRead] = useState(() => readList(READ_KEY));
  useEffect(() => keepList(READ_KEY, read), [read]);
  const notices = useMemo(
    () => commentNotices(comments, alerts, incidents, user, now).filter(n => !muted.includes(n.alert.key) && !read.includes(`${user.id} ${n.comment.id}`)),
    [comments, alerts, incidents, user, now, muted, read]
  );
  useEffect(() => {
    const before = readList(HEARD_KEY);
    const fresh = notices.filter(n => !before.includes(`${user.id} ${n.comment.id}`));
    if (fresh.length === 0) return;
    keepList(HEARD_KEY, [...before, ...fresh.map(n => `${user.id} ${n.comment.id}`)]);
    if (armed.current && fresh.some(n => n.sound)) playNote();
  }, [notices, user.id]);
  const markRead = (key: string) => {
    const seen = notices.filter(n => n.alert.key === key);
    if (seen.length === 0) return;
    setRead(prev => [...prev, ...seen.map(n => `${user.id} ${n.comment.id}`)]);
    seen.forEach(n => onCommentRead(n.comment.id));
  };

  /** The alert whose comments are open in a card. It stays, also when somebody takes the alert meanwhile, so that no text is lost. */
  const [writing, setWriting] = useState<LineAlert | null>(null);
  const write = (alert: LineAlert) => { markRead(alert.key); setWriting(alert); };

  // A closed card comes back once, with the second alarm.
  const cards = reached
    .map(x => ({ ...x, last: x.alarms[x.alarms.length - 1] }))
    .filter(x => !closed.includes(x.last) && now - dueAtOf(x.alert, x.last) < CARD_MS);
  const shown = listOpen ? [] : cards;
  // The newest comment of each alert. An alert with its own card on the screen carries it there.
  const talks = notices.filter((n, i) => notices.findIndex(x => x.alert.key === n.alert.key) === i);

  if (writing) {
    return (
      <div role="dialog" aria-label={`Comments, ${nameOf(writing)}`} className="fixed inset-x-2 top-2 z-[85] mx-auto max-h-[85vh] max-w-md overflow-y-auto rounded-xl bg-white p-3 text-slate-900 shadow-2xl ring-2 ring-nfl-mark md:left-auto md:right-4 md:top-4 md:mx-0 md:w-[420px]">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-black leading-tight">{nameOf(writing)}</p>
            <p className="text-sm font-semibold text-slate-700">{writing.detail}, {writing.floor}</p>
          </div>
          <button type="button" aria-label="Close" onClick={() => { markRead(writing.key); setWriting(null); }} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-slate-200 text-lg font-black">✕</button>
        </div>
        {rings && <SoundOff names={ringing} className="mt-2 w-full bg-red-700 text-white" />}
        <CommentThread key={writing.key} bare targetId={writing.key} comments={comments} onAdd={onComment} />
      </div>
    );
  }
  if (shown.length === 0 && talks.length === 0) return null;

  return (
    <div role="alert" className="fixed inset-x-2 top-2 z-[85] mx-auto max-h-[96vh] max-w-md space-y-2 overflow-y-auto md:left-auto md:right-4 md:top-4 md:mx-0 md:w-[420px]">
      {rings && shown.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-950 p-2 pl-3 text-white shadow-2xl ring-2 ring-white/70">
          <p className="text-sm font-black">{ringing.length} NPT {ringing.length === 1 ? 'is' : 'are'} ringing</p>
          <SoundOff names={ringing} className="shrink-0 bg-white text-slate-950" />
        </div>
      )}
      {shown.slice(0, 2).map(({ alert, last }) => (
        <div key={alert.key} className="rounded-xl bg-red-700 p-3 text-white shadow-2xl ring-2 ring-white/70">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-black leading-tight">{nameOf(alert)}</p>
              <p className="mt-0.5 text-sm font-semibold">{alert.detail}</p>
              <p className="text-sm font-bold">{agoText(alert, now)}, {alert.floor}</p>
            </div>
            <button type="button" aria-label="Close" onClick={() => { setClosed(prev => [...prev, last]); makeQuiet([`${user.id} ${last}`]); }} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-red-900 text-lg font-black">✕</button>
          </div>
          <div className="mt-2 flex gap-2">
            <TakeButton onClick={() => onTake(alert)} className="flex-1 bg-white text-red-800" />
            <button type="button" onClick={() => write(alert)} className="min-h-[44px] rounded-lg bg-red-900 px-3 text-sm font-black">Comment</button>
            {onOpenList && <button type="button" onClick={onOpenList} className="min-h-[44px] rounded-lg bg-red-900 px-3 text-sm font-black">All alerts</button>}
          </div>
        </div>
      ))}
      {shown.length > 2 && (
        <button type="button" disabled={!onOpenList} onClick={onOpenList} className="min-h-[44px] w-full rounded-xl bg-red-900 px-4 text-sm font-black text-white shadow-2xl">{shown.length - 2} more</button>
      )}
      {talks.slice(0, shown.length > 0 ? 1 : 2).map(({ alert, comment }) => (
        <div key={comment.id} className="rounded-xl bg-nfl-nav p-3 text-white shadow-2xl ring-2 ring-white/70">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-blue-100">New comment, {alert.floor}, {formatCommentAgo(comment.createdMillis)}</p>
              <p className="text-base font-black leading-tight">{nameOf(alert)}</p>
              <p className="mt-1 line-clamp-3 break-words text-sm font-semibold"><b className="font-black">{comment.authorName}, {resolveCommentDesignation(comment)}:</b> {comment.text}</p>
            </div>
            <button type="button" aria-label="Close" onClick={() => markRead(alert.key)} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-[#ffffff26] text-lg font-black">✕</button>
          </div>
          <button type="button" onClick={() => write(alert)} className="mt-2 min-h-[44px] w-full rounded-lg bg-white px-3 text-sm font-black text-nfl-heading">Read and reply</button>
        </div>
      ))}
      {!ready && shown.length > 0 && <p className="rounded-xl border border-amber-300 bg-amber-50 p-2 text-center text-sm font-black text-amber-950">The alarm sound is off. Touch the page once to turn it on.</p>}
    </div>
  );
};

/** Keeps the screen on while `on`: a locked phone gets no alerts. The lock is lost when the page is hidden, so it is taken again. */
function useScreenOn(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let lock: any = null;
    let gone = false;
    const take = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await (navigator as any).wakeLock?.request('screen');
        if (gone) void lock?.release();
      } catch {
        // Refused, for example with a low battery: the phone's own setting applies.
      }
    };
    void take();
    document.addEventListener('visibilitychange', take);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', take);
      void lock?.release?.();
    };
  }, [on]);
}

interface PageProps {
  user: UserAccount;
  alerts: LineAlert[];
  muted: string[];
  comments: AlertComment[];
  onComment: AddComment;
  /** Said on top when the list may be old */
  problem: string | null;
  loading: boolean;
  onTake: (alert: LineAlert) => void;
  /** The mechanic is at the machine: the waiting ends and the repair begins. */
  onArrived: (alert: LineAlert) => void;
  onRunningAgain: (alert: LineAlert) => void;
  onQuickEntry: () => void;
  onDashboard: () => void;
}

/** One person's alerts of today. The first page on a phone for people who are called to a line. */
export const MyAlerts: React.FC<PageProps> = ({ user, alerts, muted, comments, onComment, problem, loading, onTake, onArrived, onRunningAgain, onQuickEntry, onDashboard }) => {
  const now = useNow(10000, alerts);
  const ready = useAlarmReady();
  const [screenOn, setScreenOn] = useState(false);
  useScreenOn(screenOn);
  const canStayOn = 'wakeLock' in navigator;

  const duties = dutiesOf(user);
  const lines = alertLinesOf(user);
  const where = lines ? `${lines.length === 1 ? 'line' : 'lines'} ${lines.map(lineDisplayName).join(', ')}` : !user.floor || user.floor === 'Factory' || user.role === 'ADMIN' ? 'all floors' : `all of ${user.floor}`;
  const mine = alertsFor(alerts, user, now);
  const ringing = ringingOf(alerts.filter(a => !muted.includes(a.key)), user, now, useQuiet());
  const repairs = duties.includes('MAINTENANCE');
  const open = mine.filter(a => !a.takenBy);
  const taken = mine.filter(a => a.takenBy);

  const row = (a: LineAlert) => (
    <li key={a.key} className={`rounded-xl border-2 bg-white p-3 ${a.takenBy ? 'border-slate-300' : 'border-red-600'}`}>
      <div className="flex items-start gap-3">
        <span className={`shrink-0 rounded-lg px-3 py-2 text-xl font-black text-white ${a.takenBy ? 'bg-slate-600' : 'bg-red-700'}`}>{lineDisplayName(a.lineId)}</span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-black leading-tight">{a.title}</p>
          <p className="text-sm font-semibold text-slate-700">{a.detail}</p>
          <p className="text-sm font-bold text-slate-700">{agoText(a, now)}, {a.floor}, entered by {a.reportedBy}</p>
          {a.arrivedAt
            ? <p className="mt-1 text-sm font-black text-emerald-800">{a.mechanic || 'The mechanic'} is repairing, {minutesText(now - a.arrivedAt)}. Waited {minutesText(a.arrivedAt - a.at)}.</p>
            : a.takenBy && <p className="mt-1 text-sm font-black text-emerald-800">{a.takenBy} is on it</p>}
        </div>
      </div>
      {(!a.takenBy || a.kind === 'NPT') && (
        <div className="mt-2 flex flex-wrap gap-2">
          {!a.takenBy && <TakeButton onClick={() => onTake(a)} className="flex-1 bg-red-700 text-white" />}
          {repairs && a.repair && !a.arrivedAt && <button type="button" onClick={() => onArrived(a)} className="min-h-[44px] flex-1 rounded-lg bg-blue-700 px-3 text-sm font-black text-white">I have arrived</button>}
          {a.kind === 'NPT' && <button type="button" onClick={() => onRunningAgain(a)} className="min-h-[44px] flex-1 rounded-lg bg-emerald-800 px-3 text-sm font-black text-white">Running again</button>}
        </div>
      )}
      <CommentThread targetId={a.key} comments={comments} onAdd={onComment} />
    </li>
  );

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-100 text-slate-900" role="dialog" aria-modal="true" aria-label="My alerts">
      <div className="mx-auto max-w-2xl px-3 pb-10">
        <div className="flex flex-wrap items-center justify-between gap-2 py-3">
          <h2 className="text-xl font-black">My alerts</h2>
          <div className="flex gap-2">
            <button type="button" onClick={onQuickEntry} className="min-h-[44px] rounded-xl bg-blue-700 px-4 text-sm font-black text-white">Quick entry</button>
            <button type="button" onClick={onDashboard} className="min-h-[44px] rounded-xl bg-nfl-nav px-4 text-sm font-black text-white">Dashboard</button>
          </div>
        </div>

        <p className="text-sm font-bold text-slate-700">
          {duties.length > 0 ? `${user.name}: alerts for ${dutyNames(duties)}, ${where}.` : `${user.name}: your designation gets no line alerts.`}
        </p>
        {duties.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className={`rounded-lg px-3 py-2 text-sm font-black ${ready ? 'bg-emerald-800 text-white' : 'border border-amber-300 bg-amber-50 text-amber-950'}`}>{ready ? 'Alarm sound is on' : 'Touch the page once to turn the alarm sound on'}</span>
            {canStayOn && (
              <label className="flex min-h-[44px] items-center gap-2 rounded-lg bg-white px-3 text-sm font-black">
                <input type="checkbox" checked={screenOn} onChange={e => setScreenOn(e.target.checked)} className="h-5 w-5" />
                Keep the screen on
              </label>
            )}
          </div>
        )}
        {ringing.length > 0 && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-red-700 p-2 pl-3 text-white">
            <p className="text-base font-black">{ringing.length} NPT {ringing.length === 1 ? 'is' : 'are'} ringing</p>
            <SoundOff names={ringing} className="shrink-0 bg-white text-red-800" />
          </div>
        )}
        {duties.length > 0 && <p className="mt-2 text-sm font-semibold text-slate-700">Alerts come only while the app is open on the screen. A locked phone gets none.</p>}
        {problem && <p role="status" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 p-3 text-sm font-black">{problem}</p>}

        {loading && mine.length === 0 && !problem ? <p className="mt-4 rounded-xl bg-white p-4 text-base font-bold">Loading today's alerts</p>
          : mine.length === 0 && duties.length > 0 && !problem && <p className="mt-4 rounded-xl bg-white p-4 text-base font-bold">No problem on your lines now.</p>}
        <ul className="mt-4 space-y-3">{open.map(row)}</ul>
        {taken.length > 0 && <h3 className="mt-5 text-base font-black">Someone is on it</h3>}
        <ul className="mt-2 space-y-3">{taken.map(row)}</ul>
      </div>
    </div>
  );
};
