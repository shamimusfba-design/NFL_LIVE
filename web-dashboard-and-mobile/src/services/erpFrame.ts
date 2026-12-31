/**
 * NFL LIVE inside the ERP (nfl-erp.web.app/nfl-live). The ERP opens this same site in a frame with ?in=erp. There it has no
 * menu, top bar, Day/Night switch or Logout of its own: the ERP shows this menu in its own look and tells which entry was chosen.
 * The menu is read from the page itself, so an entry added to the side menu is in the ERP too without any work there.
 */
import { useEffect, useRef } from 'react';

export const IN_ERP = window.parent !== window && new URLSearchParams(window.location.search).get('in') === 'erp';

/** Where the ERP runs. Any website can put this one in a frame, so the menu and the name go to these addresses only, and only they may choose an entry. */
const ERP_ORIGINS = ['https://nfl-erp.web.app'];

/** Entries that only make sense outside the ERP carry this attribute. */
export const NOT_IN_ERP = { 'data-not-in-erp': '' };
/** The one entry the ERP keeps in sight as a button. */
export const MAIN_ENTRY = { 'data-main-entry': '' };

type MenuItem = { id: string; group: string; name: string; count: string; main: boolean };

function readMenu(nav: HTMLElement): { item: MenuItem; button: HTMLButtonElement }[] {
  const found: { item: MenuItem; button: HTMLButtonElement }[] = [];
  let group = '';
  for (const el of Array.from(nav.children)) {
    if (!(el instanceof HTMLButtonElement)) { group = el.textContent?.trim() || ''; continue; }
    if (el.hasAttribute('data-not-in-erp')) continue;
    const [name, count] = Array.from(el.querySelectorAll('span')).map(s => s.textContent?.trim() || '');
    found.push({
      button: el,
      item: { id: `${group}/${name}`, group, name, count: count || '', main: el.hasAttribute('data-main-entry') }
    });
  }
  return found;
}

const findNav = () => document.querySelector<HTMLElement>('[data-main-menu]');

/** The person logged out of the ERP since NFL LIVE was last open there, so whoever comes next must sign in here too. */
export const erpAsksSignOut = () => IN_ERP && new URLSearchParams(window.location.search).has('signout');
export function erpSignOutDone(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('signout');
  window.history.replaceState(null, '', url);
}

/** What the ERP hears about a sign-in it asked for: the person's name, or why it was refused. */
export type ErpSignInAnswer = { user: string } | { refused: string };

/**
 * One sign-in for both. The ERP's login page opens this site unseen, and once the sign-in screen says it is there, passes on the ID and
 * password that were typed. They go through the same checks as when typed here, and only the ERP's own address can send them.
 */
export function useErpSignIn(signIn: (id: string, password: string) => Promise<ErpSignInAnswer>): void {
  const latest = useRef(signIn);
  latest.current = signIn;
  useEffect(() => {
    if (!IN_ERP) return;
    let busy = false;
    const onMessage = async (e: MessageEvent) => {
      if (e.source !== window.parent || !ERP_ORIGINS.includes(e.origin) || e.data?.erp !== 'signIn' || busy) return;
      const { id, password } = e.data;
      if (typeof id !== 'string' || typeof password !== 'string') return;
      busy = true;
      const answer = await latest.current(id, password);
      busy = false;
      window.parent.postMessage({ nflLive: 'signIn', ...answer }, e.origin);
    };
    window.addEventListener('message', onMessage);
    ERP_ORIGINS.forEach(origin => window.parent.postMessage({ nflLive: 'signInReady' }, origin));
    return () => window.removeEventListener('message', onMessage);
  }, []);
}

export function useErpFrame(now: {
  /** Known who is signed in, or that nobody is. */
  ready: boolean;
  userName?: string;
  /** Leaves a page that covers everything, such as a line's TV, so that the menu is there again. */
  leaveFullPage: () => void;
  onTheme: (theme: 'light' | 'dark') => void;
  /** Where the ERP wants to hear of the entries (erpFeed.ts). */
  onFeed: (link: { url: string; key: string }) => void;
}): void {
  const latest = useRef(now);
  latest.current = now;
  const sent = useRef('');

  // After every draw: the menu can have changed. Only a difference is sent.
  useEffect(() => {
    if (!IN_ERP || !now.ready) return;
    const nav = findNav();
    if (now.userName && !nav) return; // a line's TV: the ERP keeps the menu it has
    const text = JSON.stringify({ nflLive: 'menu', user: now.userName || '', items: now.userName && nav ? readMenu(nav).map(m => m.item) : [] });
    if (text === sent.current) return;
    sent.current = text;
    ERP_ORIGINS.forEach(origin => window.parent.postMessage(JSON.parse(text), origin));
  });

  useEffect(() => {
    if (!IN_ERP) return;
    let waiting = 0;
    const choose = (id: string, tries: number) => {
      const nav = findNav();
      if (nav) { readMenu(nav).find(m => m.item.id === id)?.button.click(); return; }
      if (tries === 20) latest.current.leaveFullPage();
      if (tries > 0) waiting = window.setTimeout(() => choose(id, tries - 1), 50);
    };
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent || !ERP_ORIGINS.includes(e.origin) || !e.data || typeof e.data !== 'object') return;
      if (e.data.erp === 'open' && typeof e.data.id === 'string') { window.clearTimeout(waiting); choose(e.data.id, 20); }
      if (e.data.erp === 'theme' && (e.data.theme === 'light' || e.data.theme === 'dark')) latest.current.onTheme(e.data.theme);
      if (e.data.erp === 'feed') latest.current.onFeed({ url: String(e.data.url), key: String(e.data.key) });
    };
    window.addEventListener('message', onMessage);
    return () => { window.clearTimeout(waiting); window.removeEventListener('message', onMessage); };
  }, []);
}
