import React, { useEffect, useRef, useState } from 'react';

const TIMES = [30, 60, 10, 15];
const KEY = 'nfl_slide';

const saved = (): { sec: number; on: boolean | null } => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { sec: TIMES.includes(s.sec) ? s.sec : TIMES[0], on: typeof s.on === 'boolean' ? s.on : null };
  } catch {
    return { sec: TIMES[0], on: null };
  }
};

/**
 * Changes the page every so many seconds until it is paused. Each device keeps its own choice.
 * On a phone it starts paused, because the page would change while it is being read.
 */
export function useSlides(phone: boolean, possible: boolean, pageKey: string, onNext: () => void) {
  const [{ sec, on }, setChoice] = useState(saved);
  const [left, setLeft] = useState(sec);
  const running = on ?? !phone;
  const choose = (next: { sec?: number; on?: boolean }) => {
    const choice = { sec, on, ...next };
    setChoice(choice);
    try { localStorage.setItem(KEY, JSON.stringify(choice)); } catch { /* It then lasts until the page is closed. */ }
  };
  const next = useRef(onNext);
  next.current = onNext;
  // Every page gets its full time, also one that was chosen by hand.
  useEffect(() => setLeft(sec), [pageKey, sec]);
  useEffect(() => {
    if (!running || !possible) return;
    const timer = window.setTimeout(() => {
      if (left > 1) setLeft(left - 1);
      else { setLeft(sec); next.current(); }
    }, 1000);
    return () => window.clearTimeout(timer);
    // The dashboard draws itself again every second for its clock; that must not start this second anew.
  }, [running, possible, left, sec, pageKey]);
  return {
    possible, running, sec, left,
    toggle: () => choose({ on: !running }),
    changeTime: () => choose({ sec: TIMES[(TIMES.indexOf(sec) + 1) % TIMES.length] })
  };
}

const ICON = { pause: 'M8 5v14M16 5v14', play: 'M8 5l11 7-11 7z' };

/** Pause or start, with a word beside the sign so nobody has to guess. */
export const PauseButton: React.FC<{ running: boolean; note?: string; onClick: () => void; className?: string; style?: React.CSSProperties }> = ({ running, note, onClick, className, style }) => (
  <button type="button" onClick={onClick} className={className} style={style} title={running ? 'Stay on this page' : 'Change the page by itself'}>
    <svg viewBox="0 0 24 24" width="1.1em" height="1.1em" fill={running ? 'none' : 'currentColor'} stroke="currentColor" strokeWidth={running ? 5 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={running ? ICON.pause : ICON.play} /></svg>
    {running ? 'Pause' : 'Auto change'}{note && <small>{note}</small>}
  </button>
);

/** The dashboard's pause button and the time each page stays. */
export const SlideControl: React.FC<{ slides: ReturnType<typeof useSlides>; tall?: boolean; /** Leaves out the choice of seconds where room is short */ noTime?: boolean }> = ({ slides: s, tall, noTime }) => {
  if (!s.possible) return null;
  const size = tall ? 'h-10 px-3 text-sm' : 'px-2.5 py-1 text-[11px]';
  return (
    <div role="group" aria-label="Page change" className="flex shrink-0 items-stretch gap-1.5">
      <PauseButton running={s.running} note={s.running ? `${s.left} s` : undefined} onClick={s.toggle}
        className={`flex items-center gap-1.5 rounded-lg font-black tabular-nums [&>small]:min-w-[2em] [&>small]:text-right [&>small]:font-bold ${size}`}
        style={s.running ? { backgroundColor: 'var(--wb-blue)', color: 'var(--wb-on-selected)' } : { backgroundColor: 'var(--wb-bg)', color: 'var(--wb-txt)', boxShadow: 'inset 0 0 0 1px var(--wb-muted)' }} />
      {!noTime && <button type="button" onClick={s.changeTime} title="Change how long each page stays" className={`rounded-lg border font-bold ${size}`} style={{ backgroundColor: 'var(--wb-bg)', borderColor: 'var(--wb-line)', color: 'var(--wb-txt)' }}>Every {s.sec} s</button>}
    </div>
  );
};
