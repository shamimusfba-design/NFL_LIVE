import React, { useEffect, useRef, useState } from 'react';
import { loadNewVersion, mayLoadByItself, watchForNewVersion } from '../services/newVersion';

const QUIET_MS = 2 * 60 * 1000;

/** Loads a new release by itself when nobody is using the page. Otherwise it shows a small button. */
export const NewVersion: React.FC<{ busy: boolean; unsaved: () => boolean; raised: boolean; keep: () => Record<string, string> }> = ({ busy, unsaved, raised, keep }) => {
  const [program, setProgram] = useState<string | null>(null);
  const latest = useRef({ busy, unsaved, keep });
  latest.current = { busy, unsaved, keep };

  useEffect(() => watchForNewVersion(setProgram), []);

  useEffect(() => {
    if (!program) return;
    let touched = Date.now();
    let typed: Element | null = null;
    const touch = () => { touched = Date.now(); };
    const type = (e: Event) => { typed = e.target as Element; };
    const signs = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    signs.forEach(s => window.addEventListener(s, touch, { passive: true, capture: true }));
    window.addEventListener('input', type, true);
    const timer = window.setInterval(() => {
      // Something typed and still on the screen may not be saved yet.
      if (latest.current.busy || latest.current.unsaved() || typed?.isConnected || Date.now() - touched < QUIET_MS || !mayLoadByItself(program)) return;
      // A browser gives full screen back only after a touch, so a full screen TV waits for the night.
      const night = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', hour12: false })) % 24 < 5;
      if (document.fullscreenElement && !night) return;
      loadNewVersion(program, latest.current.keep());
    }, 15_000);
    return () => { window.clearInterval(timer); signs.forEach(s => window.removeEventListener(s, touch, true)); window.removeEventListener('input', type, true); };
  }, [program]);

  if (!program || busy) return null;
  return (
    <button type="button" onClick={() => loadNewVersion(program, keep())}
      className={`fixed ${raised ? 'bottom-20 md:bottom-3' : 'bottom-3'} right-3 z-[60] min-h-[44px] rounded-lg bg-nfl-action px-4 text-sm font-bold text-white shadow-lg ring-1 ring-white/30`}>
      New version ready. Update
    </button>
  );
};
