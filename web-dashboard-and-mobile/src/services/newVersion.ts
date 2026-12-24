/**
 * An open page keeps the program it was opened with. A TV that is never switched off would stay on an old version
 * for days, so the page asks the site now and then which version it has. This is a file from the website, not a cloud read.
 */
const CHECK_EVERY_MS = 10 * 60 * 1000;
const TRIED = 'nfl_update_tried';
const KEPT = 'nfl_update_keep';

const programIn = (text: string): string | null => text.match(/assets\/index-[\w-]+\.js/)?.[0] ?? null;
const running = (): string | null =>
  [...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map(s => programIn(s.src)).find(Boolean) ?? null;

/** The program of a newer release, or null when this page is up to date or the site cannot be reached. */
async function newerProgram(): Promise<string | null> {
  const mine = running();
  if (!mine) return null;
  try {
    // The added text keeps the saved copy of the service worker from answering.
    const answer = await fetch(`./index.html?check=${Date.now()}`, { cache: 'no-store' });
    const theirs = answer.ok ? programIn(await answer.text()) : null;
    return theirs && theirs !== mine ? theirs : null;
  } catch {
    return null;
  }
}

/** Calls back when a newer release is on the site. Returns the function that stops the checks. */
export function watchForNewVersion(onNew: (program: string) => void): () => void {
  let last = 0;
  const check = () => {
    if (document.hidden || Date.now() - last < 60_000) return;
    last = Date.now();
    void newerProgram().then(program => { if (program) onNew(program); });
  };
  const timer = window.setInterval(check, CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', check);
  check();
  return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', check); };
}

/** One try for each release: if the page still comes back old, it must not load again and again. */
export function mayLoadByItself(program: string): boolean {
  try { return sessionStorage.getItem(TRIED) !== program; } catch { return false; }
}

export function loadNewVersion(program: string, keep: Record<string, string>): void {
  try {
    sessionStorage.setItem(TRIED, program);
    sessionStorage.setItem(KEPT, JSON.stringify(keep));
  } catch { /* The page then opens on its usual first view. */ }
  window.location.reload();
}

/** What the screen showed before it loaded the new version, so that a TV comes back to the same view. */
export const KEPT_VIEW: Record<string, string> = (() => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEPT) || '{}');
    sessionStorage.removeItem(KEPT);
    return kept && typeof kept === 'object' ? kept : {};
  } catch {
    return {};
  }
})();
