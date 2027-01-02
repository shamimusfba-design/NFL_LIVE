/** Stands in for 'firebase/auth' on the company's own server: the same calls and the same error codes, as far as this app uses them. */
import { type FirebaseApp, getApp } from './app';
import { ServerError, serverAddress } from './link';

export interface User { uid: string; email: string | null }
interface Session extends User { token: string }
export interface UserCredential { user: User }
type Listener = (user: User | null) => void;

const KEPT_AS = 'nfl_own_sign_in';
export const inMemoryPersistence = { type: 'NONE' as const };
export class GoogleAuthProvider {}

export class Auth {
  currentUser: User | null = null;
  private session: Session | null = null;
  private listeners = new Set<Listener>();

  constructor(public app: FirebaseApp, private kept: boolean) {
    if (kept) {
      this.take(this.read(), false);
      // Another tab of this browser signed in or out.
      globalThis.addEventListener?.('storage', e => { if ((e as StorageEvent).key === KEPT_AS) this.take(this.read(), false); });
    }
    app.link.onSignedOut = () => this.take(null);
  }

  private read(): Session | null {
    try {
      const s = JSON.parse(localStorage.getItem(KEPT_AS) || 'null');
      return s && typeof s.token === 'string' && typeof s.uid === 'string' ? s : null;
    } catch {
      return null;
    }
  }

  take(session: Session | null, write = true): void {
    if (this.kept && write) {
      try {
        if (session) localStorage.setItem(KEPT_AS, JSON.stringify(session));
        else localStorage.removeItem(KEPT_AS);
      } catch { /* A private window: signed in until it is closed. */ }
    }
    const changed = this.session?.uid !== session?.uid;
    this.session = session;
    if (changed) this.currentUser = session && { uid: session.uid, email: session.email };
    this.app.link.signedInAs(session);
    if (changed) this.listeners.forEach(tell => tell(this.currentUser));
  }

  get token(): string | null { return this.session?.token ?? null; }
  listen(tell: Listener): () => void {
    this.listeners.add(tell);
    void Promise.resolve().then(() => { if (this.listeners.has(tell)) tell(this.currentUser); });
    return () => { this.listeners.delete(tell); };
  }
}

const auths = new Map<string, Auth>();
export function initializeAuth(app: FirebaseApp, { persistence }: { persistence?: unknown } = {}): Auth {
  let auth = auths.get(app.name);
  if (!auth) auths.set(app.name, auth = new Auth(app, persistence !== inMemoryPersistence));
  return auth;
}
export const getAuth = (app: FirebaseApp = getApp()) => initializeAuth(app);

async function post(act: string, body: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${serverAddress()}/api/auth/${act}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new ServerError('auth/network-request-failed');
  }
  const answer = await res.json().catch(() => null);
  if (res.ok && answer) return answer;
  // A gateway's error page, or the server in trouble, says nothing about the password.
  throw new ServerError(answer?.error?.code?.startsWith?.('auth/') ? answer.error.code : 'auth/network-request-failed');
}

async function enter(auth: Auth, act: 'signin' | 'signup', email: string, password: string): Promise<UserCredential> {
  const { token, uid, email: clean } = await post(act, { email, password });
  auth.take({ token, uid, email: clean });
  return { user: { uid, email: clean } };
}
export const signInWithEmailAndPassword = (auth: Auth, email: string, password: string) => enter(auth, 'signin', email, password);
export const createUserWithEmailAndPassword = (auth: Auth, email: string, password: string) => enter(auth, 'signup', email, password);

export async function signOut(auth: Auth): Promise<void> {
  const token = auth.token;
  auth.take(null);
  if (token) await post('signout', { token }).catch(() => {});
}
export async function deleteUser(user: User): Promise<void> {
  const auth = [...auths.values()].find(a => a.currentUser?.uid === user.uid);
  if (!auth?.token) throw new ServerError('auth/requires-recent-login');
  await post('delete', { token: auth.token });
  auth.take(null);
}
export const onAuthStateChanged = (auth: Auth, tell: Listener, _onError?: (e: Error) => void) => auth.listen(tell);

const notHere = async (..._: unknown[]): Promise<never> => { throw new ServerError('auth/operation-not-allowed', 'Not available on this server.'); };
export const signInWithPopup = notHere;
export const signInWithCustomToken = notHere;
/** No mail is sent from here. On the server: node tools/set-password.mjs */
export const sendPasswordResetEmail = notHere;
