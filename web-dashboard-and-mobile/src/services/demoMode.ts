/**
 * Demo mode: this device shows made-up figures on every page, just for show.
 * Nothing of it reaches the cloud, and the factory's own records on this device are neither shown nor changed.
 */
const KEY = 'nfl_demo_mode';
const OWN = 'demo:';

/** Fixed for as long as the page is open. Switching loads the page again, so real and made-up records never meet. */
export const DEMO_MODE: boolean = (() => {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
})();

/** Where a page keeps its notes on this device. In demo mode they are kept apart from the real ones. */
export const deviceKey = (key: string): string => (DEMO_MODE ? `${OWN}${key}` : key);

/** False when this browser does not let the app remember anything, so the mode cannot be changed. */
export function switchDemoMode(on: boolean): boolean {
  try {
    if (on) {
      localStorage.setItem(KEY, 'on');
    } else {
      localStorage.removeItem(KEY);
      Object.keys(localStorage).filter(k => k.startsWith(OWN)).forEach(k => localStorage.removeItem(k));
    }
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
