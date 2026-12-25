/**
 * The dashboard fills the whole screen as soon as it is opened, like a line's own page.
 * A browser gives full screen only after a click or a key. Until then the dashboard fills the window, without menu and top bar,
 * and the first click or key on it brings the full screen.
 */
import { useEffect, useRef, useState } from 'react';
import { isClientDemoSession } from '../data/clientDemo';
import { IN_ERP } from './erpFrame';
import { KEPT_VIEW } from './newVersion';

export const goFullScreen = () => {
  if (document.fullscreenElement) return;
  try {
    void document.documentElement.requestFullscreen?.()?.catch(() => {});
  } catch {
    // Some TV browsers have no full screen call; the page already covers the whole window.
  }
};
export const leaveFullScreen = () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); };

/** A phone keeps its menu and filters, inside the ERP the ERP's own menu stays, and buyers see the demo's own bar. */
const canFill = () => !IN_ERP && !isClientDemoSession() && window.innerWidth >= 900;
/** The keys of a TV remote or a keyboard that choose or move */
const KEYS = ['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

export function useFullView(onDashboard: boolean) {
  const [wanted, setWanted] = useState(KEPT_VIEW.full !== 'no');
  const [, setWidth] = useState(0);
  const on = wanted && onDashboard && canFill();

  useEffect(() => {
    // Esc, or a full screen button, was used: the menu comes back.
    const change = () => { if (!document.fullscreenElement) setWanted(false); };
    const resize = () => setWidth(window.innerWidth);
    document.addEventListener('fullscreenchange', change);
    window.addEventListener('resize', resize);
    return () => { document.removeEventListener('fullscreenchange', change); window.removeEventListener('resize', resize); };
  }, []);

  useEffect(() => {
    if (!on) return;
    // Opening a list of choices and leaving are the two clicks that must not start the full screen.
    const click = (e: MouseEvent) => {
      const at = e.target as Element;
      if (at.closest('.tv-dashboard-root') && !at.closest('select, [data-leaves-full]')) goFullScreen();
    };
    const key = (e: KeyboardEvent) => {
      const at = e.target as Element;
      if (KEYS.includes(e.key) && (at === document.body || at.closest('.tv-dashboard-root')) && !at.closest('select, [data-leaves-full]')) goFullScreen();
    };
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('click', click, true); document.removeEventListener('keydown', key, true); };
  }, [on]);

  const latest = useRef(wanted);
  latest.current = wanted;
  return {
    on,
    wanted,
    /** Opens the dashboard over the whole screen. Called from a click. */
    enter: () => { setWanted(true); if (canFill()) goFullScreen(); },
    leave: () => { setWanted(false); leaveFullScreen(); },
    /** A line's page was left: the dashboard comes back the way it was. */
    backToDashboard: () => { if (!latest.current || !canFill()) leaveFullScreen(); else goFullScreen(); }
  };
}
