/**
 * Whether the numbers on the screen are fresh, and if not, why.
 * 'limit' means that Firebase refuses because the free daily limit is used up. The internet is fine then.
 */
export type CloudState = 'connecting' | 'live' | 'offline' | 'limit';

export const isLimitError = (e: unknown) => (e as { code?: string } | null)?.code === 'resource-exhausted';

/** Firebase resets the daily limit at midnight in California: 2 PM in Bangladesh in winter, 1 PM in summer. */
export function limitResetText(now = Date.now()): string {
  const californiaHour = (t: number) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(t));
  const hour = 3600 * 1000;
  let reset = Math.floor(now / hour) * hour + hour;
  while (californiaHour(reset) !== 0) reset += hour;
  const day = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(t);
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric' }).format(reset);
  return `${clock} ${day(reset) === day(now) ? 'today' : 'tomorrow'}`;
}

export interface CloudReport {
  /** The server itself has answered */
  live: () => void;
  /** Only the copy on this device has answered so far */
  cached: () => void;
  /** The listener has stopped for good: Firestore never restarts it by itself */
  stopped: (error: unknown) => void;
}

/**
 * Keeps listeners running and says how they are doing.
 * A stopped listener would leave a TV with old numbers until somebody reloads it, so all are started again later.
 * findCause is asked only after a few seconds without the server, and tells the used-up limit from a dead line.
 */
export function watchCloud(
  start: (report: CloudReport) => () => void,
  findCause: () => Promise<'limit' | 'offline'>,
  onState: (state: CloudState) => void,
  { patience = 4000, retry = 5 * 60000, sooner = 60000 } = {}
): () => void {
  let ended = false;
  let stopAll = () => {};
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let restarting: ReturnType<typeof setTimeout> | undefined;

  const calm = () => { clearTimeout(waiting); waiting = undefined; };
  const ask = () => {
    waiting = setTimeout(async () => {
      const cause = await findCause();
      // The server may have answered while the question was on its way.
      if (ended || waiting === undefined || restarting) return;
      onState(cause);
      waiting = setTimeout(() => { if (!ended && !restarting) ask(); }, retry);
    }, patience);
  };
  const run = () => {
    let current = true;
    const stopListeners = start({
      live: () => {
        if (!current || ended || restarting) return;
        calm();
        onState('live');
      },
      cached: () => {
        if (current && !ended && !restarting && waiting === undefined) ask();
      },
      stopped: error => {
        if (!current || ended || restarting) return;
        calm();
        const limited = isLimitError(error);
        onState(limited ? 'limit' : 'offline');
        // A used-up limit often looks like a dead line at first.
        if (!limited) void findCause().then(cause => { if (current && !ended && restarting) onState(cause); });
        restarting = setTimeout(() => {
          stopAll();
          restarting = undefined;
          run();
        }, limited ? retry : sooner);
      }
    });
    stopAll = () => { current = false; stopListeners(); };
    if (waiting === undefined && !restarting) ask();
  };
  onState('connecting');
  run();
  return () => {
    ended = true;
    calm();
    clearTimeout(restarting);
    stopAll();
  };
}
