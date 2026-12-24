/** The alarm of a new alert: about 3 seconds, once. A browser allows sound only after the person has touched the page. */
let ctx: AudioContext | null = null;
const listeners = new Set<() => void>();

export const alarmReady = () => ctx?.state === 'running';

/** For useSyncExternalStore: says when the browser starts or stops allowing the sound. */
export function onAlarmReady(changed: () => void): () => void {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
}

function unlock() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      ctx.onstatechange = () => listeners.forEach(tell => tell());
    }
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  } catch {
    // No sound on this device: the alert is still shown.
  }
}

/** Any touch, click or key turns the sound on, also after a call or a locked screen has stopped it. */
export function unlockAlarmOnTouch(): () => void {
  const events = ['pointerdown', 'pointerup', 'keydown'] as const;
  events.forEach(e => window.addEventListener(e, unlock, true));
  return () => events.forEach(e => window.removeEventListener(e, unlock, true));
}

export function playAlarm(): void {
  try { navigator.vibrate?.([350, 150, 350, 150, 350]); } catch {}
  // Beeps planned while the sound is off would all come later, at the next touch.
  if (!ctx || ctx.state !== 'running') return;
  for (let k = 0; k < 6; k++) {
    const at = ctx.currentTime + k * 0.5;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(k % 2 ? 740 : 988, at);
    gain.gain.setValueAtTime(0.5, at);
    gain.gain.setValueAtTime(0.5, at + 0.28);
    gain.gain.exponentialRampToValueAtTime(0.01, at + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.4);
  }
}
