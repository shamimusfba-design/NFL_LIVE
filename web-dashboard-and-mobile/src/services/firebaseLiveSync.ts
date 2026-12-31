import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  inMemoryPersistence,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  deleteUser,
  signOut as firebaseSignOut,
  Auth,
  User as FirebaseUser
} from 'firebase/auth';
import {
  getCountFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  getDocFromServer,
  getDocsFromServer,
  writeBatch,
  onSnapshot,
  runTransaction,
  query,
  orderBy,
  limit,
  where,
  getDoc,
  Query,
  QueryDocumentSnapshot,
  Firestore
} from 'firebase/firestore';
import {
  LineJob,
  LineTargetConfig,
  NextJob,
  ProductionEntryRecord,
  QualityEntryRecord,
  IncidentRecord,
  UserAccount,
  WeeklyQualityRecord,
  MonthlyTargetConfig,
  FloorManpowerRecord,
  AlertComment,
  LineMasterItem
} from '../types';
import { ManyReads, follow, forgetOnDevice, keepOnDevice, pastDays, readFromDevice } from './cloudShelf';
import { CloudReport, CloudState, isLimitError, watchCloud } from './cloudWatch';
import { jobsOf, sameJob } from './lineJobs';
import { needsAlert } from './lineAlerts';
import { LARGEST_LIST, OperatorList, listFromText, listToText } from './operatorList';
import { DEMO_MODE } from './demoMode';
import { ErpLink, FedCollection, erpLink, heardFromCloud, isErpLink, sendToErp, setErpLink } from './erpFeed';
import { normalizeHourSlot24h } from '../data/masterData';
import { formatUserDesignation } from '../data/designations';

const FIREBASE_CONFIG = {
  apiKey: ['AIzaSyD2cLbgk', '-35grtBXRju3gg8OgD4LHYnEs8'].join(''),
  authDomain: 'nfl-live-72213.firebaseapp.com',
  projectId: 'nfl-live-72213',
  storageBucket: 'nfl-live-72213.firebasestorage.app',
  messagingSenderId: '716260096216',
  appId: '1:716260096216:android:5137b22da9c1e1a76abfad'
};

const FIRESTORE_DATABASE_ID = 'ai-studio-android-nfllivea-664f462a-fb9e-483d-9567-6ac2c98cf7a4';

let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let secondaryAuthInstance: Auth | null = null;

function getSecondaryFirebaseAuth(): Auth | null {
  try {
    if (secondaryAuthInstance) return secondaryAuthInstance;
    const existing = getApps().find(a => a.name === 'nfl-admin-pwd-helper');
    const secApp = existing || initializeApp(FIREBASE_CONFIG, 'nfl-admin-pwd-helper');
    try {
      secondaryAuthInstance = initializeAuth(secApp, { persistence: inMemoryPersistence });
    } catch {
      secondaryAuthInstance = getAuth(secApp);
    }
    return secondaryAuthInstance;
  } catch (e) {
    console.warn('Secondary Firebase Auth initialization notice:', e);
    return null;
  }
}

let demoSession = false;

/** While the demo account or demo mode is in use, nothing here reads or writes the factory's real database. */
export function setDemoSession(on: boolean): void {
  demoSession = on;
}

function getDb(): Firestore | null {
  if (demoSession || DEMO_MODE) return null;
  try {
    if (dbInstance) return dbInstance;
    const app = getApps().find(a => a.name === '[DEFAULT]') || getApps()[0] || initializeApp(FIREBASE_CONFIG);
    try {
      // Records already read stay on the device, so opening the app or a line again reads (and pays for) only what changed.
      dbInstance = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }, FIRESTORE_DATABASE_ID);
    } catch {
      dbInstance = getFirestore(app, FIRESTORE_DATABASE_ID);
    }
    return dbInstance;
  } catch (e) {
    console.warn('Firestore initialization notice:', e);
    return null;
  }
}

export function getFirebaseAuth(): Auth | null {
  try {
    if (authInstance) return authInstance;
    const app = getApps().find(a => a.name === '[DEFAULT]') || getApps()[0] || initializeApp(FIREBASE_CONFIG);
    authInstance = getAuth(app);
    return authInstance;
  } catch (e) {
    console.warn('Firebase Auth initialization notice:', e);
    return null;
  }
}

export async function signInWebWithGoogle(employeeIdToBind?: string): Promise<FirebaseUser | null> {
  const auth = getFirebaseAuth();
  if (!auth) return null;
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(auth, provider);
  if (cred.user && employeeIdToBind) {
    await bindFirebaseUidToEmployee(cred.user.uid, employeeIdToBind, cred.user.email || '');
  }
  return cred.user;
}

export async function signInWebWithCustomToken(customToken: string, employeeIdToBind?: string): Promise<FirebaseUser | null> {
  const auth = getFirebaseAuth();
  if (!auth || !customToken) return null;
  const cred = await signInWithCustomToken(auth, customToken);
  if (cred.user && employeeIdToBind) {
    await bindFirebaseUidToEmployee(cred.user.uid, employeeIdToBind, cred.user.email || '');
  }
  return cred.user;
}

export async function bindFirebaseUidToEmployee(uid: string, employeeId: string, email = ''): Promise<boolean> {
  const db = getDb();
  if (!db || !uid || !employeeId) return false;
  try {
    const cleanId = employeeId.trim().replace(/\//g, '_');
    const now = Date.now();
    await setDoc(
      doc(db, 'auth_bindings', uid),
      {
        uid,
        firebaseUid: uid,
        employeeId: cleanId,
        email,
        boundAtMillis: now,
        updatedAtMillis: now
      },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('bindFirebaseUidToEmployee error:', e);
    return false;
  }
}

export async function signOutWebCloudSession(): Promise<void> {
  const auth = getFirebaseAuth();
  if (!auth) return;
  try {
    await firebaseSignOut(auth);
  } catch (e) {
    console.warn('signOutWebCloudSession notice:', e);
  }
}

/** The hidden Firebase e-mail of an employee. Version 1 uses id@staff.nfl-live.app; reset/re-registered versions use id.v2@staff.nfl-live.app etc. */
export function employeeEmail(employeeId: string, version = 1): string {
  const clean = employeeId.trim().toLowerCase();
  return version <= 1 ? `${clean}@staff.nfl-live.app` : `${clean}.v${version}@staff.nfl-live.app`;
}

function authVersionCacheKey(employeeId: string): string {
  return `nfl_auth_ver_${employeeId.trim().toLowerCase()}`;
}

export function saveAuthVersionHint(employeeId: string, version: number): void {
  try {
    if (version >= 1) localStorage.setItem(authVersionCacheKey(employeeId), String(version));
  } catch {}
}

function readAuthVersionHint(employeeId: string): number {
  try {
    const n = Number(localStorage.getItem(authVersionCacheKey(employeeId)) || '0');
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

export type EmployeeAuthOutcome =
  | { ok: true; user: FirebaseUser; authVersion?: number; isNewlyCreated?: boolean }
  | { ok: false; message: string; alreadyExists?: boolean };

function describeAuthError(err: any, whenCreating: boolean): EmployeeAuthOutcome {
  const code = String(err?.code || '');
  if (code === 'auth/network-request-failed') return { ok: false, message: 'No internet connection. This needs internet.' };
  if (code === 'auth/too-many-requests') return { ok: false, message: 'Too many attempts. Wait a few minutes and try again.' };
  if (whenCreating && code === 'auth/email-already-in-use') {
    return { ok: false, alreadyExists: true, message: 'This Employee ID already has an account. Sign in instead. If you forgot the password, ask the Administrator to reset it.' };
  }
  if (whenCreating && code === 'auth/weak-password') return { ok: false, message: 'The password is too weak. Use at least 6 characters.' };
  if (whenCreating) return { ok: false, message: 'Could not create the account. Check the internet and try again.' };
  const wrongCredential = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-login-credentials', 'auth/invalid-email'];
  if (wrongCredential.includes(code)) return { ok: false, message: 'Employee ID or password is not correct.' };
  if (code === 'auth/user-disabled') return { ok: false, message: 'This account has been disabled. Please contact the Administrator.' };
  // Anything else is NOT a wrong password: show the real reason so it can be fixed.
  return { ok: false, message: `Sign-in could not be completed (${code || 'unknown error'}).` };
}

/** Employee ID + password, checked by Firebase. Supports versioned accounts after Admin password reset or re-registration. */
export async function signInWebEmployee(idOrEmail: string, password: string): Promise<EmployeeAuthOutcome> {
  const auth = getFirebaseAuth();
  if (!auth) return { ok: false, message: 'Cloud sign-in is not available. Check the internet connection.' };
  const input = idOrEmail.trim();
  const cleanPw = password.trim();
  if (input.includes('@')) {
    try {
      const cred = await signInWithEmailAndPassword(auth, input, cleanPw);
      return { ok: true, user: cred.user, authVersion: 1 };
    } catch (err: any) {
      return describeAuthError(err, false);
    }
  }

  // Build ordered version list: cached version first, then v1..v6
  const hint = readAuthVersionHint(input);
  const candidates: number[] = [];
  if (hint >= 1) candidates.push(hint);
  for (let v = 1; v <= 6; v++) {
    if (!candidates.includes(v)) candidates.push(v);
  }
  if (hint > 6 && !candidates.includes(hint + 1)) candidates.push(hint + 1);

  let lastErr: any = null;
  let staleMatchedUser: FirebaseUser | null = null;
  let staleMatchedVersion = 1;

  for (const v of candidates) {
    try {
      const cred = await signInWithEmailAndPassword(auth, employeeEmail(input, v), cleanPw);
      // Verify whether this UID actually matches the active Firestore user doc (in case an older password was typed)
      const rec = await fetchOwnUserRecord(input);
      if (rec && rec.firebaseUid && rec.firebaseUid !== cred.user.uid) {
        staleMatchedUser = cred.user;
        staleMatchedVersion = v;
        continue;
      }
      saveAuthVersionHint(input, v);
      return { ok: true, user: cred.user, authVersion: v };
    } catch (err: any) {
      lastErr = err;
      const code = String(err?.code || '');
      if (code === 'auth/network-request-failed' || code === 'auth/too-many-requests' || code === 'auth/user-disabled') {
        return describeAuthError(err, false);
      }
    }
  }

  if (staleMatchedUser) {
    // Re-sign-in or return stale match so LoginView can show the exact mismatch message
    return { ok: true, user: staleMatchedUser, authVersion: staleMatchedVersion };
  }
  return describeAuthError(lastErr, false);
}

/**
 * Sends a password-reset link to a real e-mail address (the project owner / Administrator).
 * Employee accounts have no mailbox: for them the Administrator resets the password in Access Control.
 */
export async function sendOwnerPasswordReset(email: string): Promise<{ ok: boolean; message: string }> {
  const auth = getFirebaseAuth();
  if (!auth) return { ok: false, message: 'Cloud is not available. Check the internet connection.' };
  const clean = email.trim();
  if (!clean.includes('@')) return { ok: false, message: 'Type your Administrator e-mail address (with @) first.' };
  try {
    await sendPasswordResetEmail(auth, clean);
    return { ok: true, message: `Password reset email sent to ${clean}. Please check your Inbox and Spam folder.` };
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/invalid-email') return { ok: false, message: 'That e-mail address is not valid.' };
    if (code === 'auth/user-not-found') return { ok: false, message: 'No Administrator account was found for that e-mail address.' };
    if (code === 'auth/network-request-failed') return { ok: false, message: 'No internet connection. Try again.' };
    return { ok: false, message: `Could not send the reset link (${code || 'error'}). Try again later.` };
  }
}

/** Deletes the currently signed-in Firebase Auth user (used to roll back an unused auth account if Firestore rejects registration). */
export async function deleteCurrentAuthUser(): Promise<void> {
  const auth = getFirebaseAuth();
  const u = auth?.currentUser;
  if (!u) return;
  try {
    await deleteUser(u);
  } catch (e) {
    console.warn('deleteCurrentAuthUser notice:', e);
  }
}

/**
 * Creates the Firebase account of a new employee (or re-registers a deleted employee with a new versioned auth alias).
 * Firestore security rules guarantee an active employee's ID can never be overwritten.
 */
export async function createWebEmployeeAccount(employeeId: string, password: string): Promise<EmployeeAuthOutcome> {
  const auth = getFirebaseAuth();
  if (!auth) return { ok: false, message: 'Cloud sign-in is not available. Check the internet connection.' };
  const cleanId = employeeId.trim();
  const cleanPw = password.trim();

  // Try v1 first
  try {
    const cred = await createUserWithEmailAndPassword(auth, employeeEmail(cleanId, 1), cleanPw);
    saveAuthVersionHint(cleanId, 1);
    return { ok: true, user: cred.user, authVersion: 1, isNewlyCreated: true };
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code !== 'auth/email-already-in-use') {
      return describeAuthError(err, true);
    }
  }

  // v1 already exists in Firebase Auth.
  // Case A: User typed their same old password after Admin deleted their Firestore profile -> reuse v1.
  try {
    const existingCred = await signInWithEmailAndPassword(auth, employeeEmail(cleanId, 1), cleanPw);
    const rec = await fetchOwnUserRecord(cleanId);
    if (rec === null) {
      saveAuthVersionHint(cleanId, 1);
      return { ok: true, user: existingCred.user, authVersion: 1, isNewlyCreated: false };
    }
    await firebaseSignOut(auth);
    return {
      ok: false,
      alreadyExists: true,
      message: 'This Employee ID already has an account. Sign in instead.'
    };
  } catch {
    // Password did not match v1 (e.g. deleted user chose a new password, or active user ID).
    // Try creating a fresh versioned alias (v2..v12). Firestore create rules will allow it ONLY if users/{id} does NOT exist!
  }

  for (let v = 2; v <= 12; v++) {
    try {
      const cred = await createUserWithEmailAndPassword(auth, employeeEmail(cleanId, v), cleanPw);
      saveAuthVersionHint(cleanId, v);
      return { ok: true, user: cred.user, authVersion: v, isNewlyCreated: true };
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/email-already-in-use') {
        continue;
      }
      return describeAuthError(err, true);
    }
  }

  return {
    ok: false,
    alreadyExists: true,
    message: 'This Employee ID already has too many previous accounts. Please contact the Administrator.'
  };
}

/** Resolves with the signed-in Firebase user (the browser remembers the sign-in) or null. Waits up to 12 seconds on a slow phone. */
export function waitForAuthReady(): Promise<FirebaseUser | null> {
  const auth = getFirebaseAuth();
  if (!auth) return Promise.resolve(null);
  return new Promise(resolve => {
    let done = false;
    const finish = (u: FirebaseUser | null) => { if (!done) { done = true; resolve(u); } };
    const unsubscribe = onAuthStateChanged(auth, u => { unsubscribe(); finish(u); }, () => finish(null));
    setTimeout(() => finish(null), 12000);
  });
}

export type RestoreResult =
  | { status: 'none' }                                   // nobody was signed in
  | { status: 'denied'; reason: string }                 // signed in, but not (or no longer) an approved, active employee
  | { status: 'error'; uid: string }                     // could not check because of the network: do NOT sign the person out
  | { status: 'ok'; uid: string; rec: Record<string, any> };

/**
 * Brings back the person who is still signed in from an earlier visit, so nobody has to sign in again and again.
 * The record is checked again (approved, active, same account). A network problem never counts as "signed out".
 */
export async function restoreWebSession(): Promise<RestoreResult> {
  const user = await waitForAuthReady();
  if (!user) return { status: 'none' };
  const db = getDb();
  if (!db) return { status: 'error', uid: user.uid };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const binding = await getDoc(doc(db, 'auth_bindings', user.uid));
      const employeeId = binding.exists() ? String((binding.data() as any).employeeId || '') : '';
      if (!employeeId) return { status: 'denied', reason: 'This sign-in is not linked to an Employee ID yet.' };
      if (employeeId.toUpperCase() === 'DEMO') return { status: 'denied', reason: 'Open the demo again from the sign-in page.' };
      const rec = await fetchOwnUserRecord(employeeId);
      if (rec === undefined) throw new Error('record could not be read');
      if (!rec) return { status: 'denied', reason: `No registration found for Employee ID ${employeeId}.` };
      // Same rule as the sign-in screen: a record without a stored uid is accepted, a record of a different account is not.
      if (rec.firebaseUid && rec.firebaseUid !== user.uid) return { status: 'denied', reason: 'This Employee ID belongs to a different account.' };
      if (String(rec.accountStatus || '') !== 'APPROVED' || rec.isActive === false) {
        return { status: 'denied', reason: 'This account is not approved or is not active.' };
      }
      return { status: 'ok', uid: user.uid, rec };
    } catch (e) {
      console.warn('restoreWebSession attempt notice:', e);
      await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  return { status: 'error', uid: user.uid };
}

export function currentFirebaseUid(): string {
  return getFirebaseAuth()?.currentUser?.uid || '';
}

/** Reads one user record: undefined = could not read, null = no such record. */
export async function fetchOwnUserRecord(employeeId: string): Promise<Record<string, any> | null | undefined> {
  const db = getDb();
  if (!db) return undefined;
  try {
    const snap = await getDoc(doc(db, 'users', employeeId.trim().replace(/\//g, '_')));
    return snap.exists() ? (snap.data() as Record<string, any>) : null;
  } catch (e: any) {
    // The rules show people their own record only. So a refusal means that this sign-in has no record of its own, not a bad network.
    if (e?.code === 'permission-denied') return null;
    console.warn('fetchOwnUserRecord notice:', e);
    return undefined;
  }
}

/** Creates the Administrator record 1015198. The cloud rules allow this only for the project owner's Firebase account. */
export async function bootstrapOwnerAdminRecord(uid: string, email: string): Promise<Record<string, any> | null> {
  const db = getDb();
  if (!db || !uid) return null;
  const now = Date.now();
  const rec: Record<string, any> = {
    id: '1015198', employeeId: '1015198', name: 'Administrator', password: '', passwordHash: '', passwordSalt: '',
    designation: 'Admin', department: 'Administration', requestedDesignation: 'Admin', requestedFloor: 'SEW_1',
    role: 'ADMIN', floor: 'SEW_1', assignedFloor: 'All Floor', authorizedFloorScope: 'ALL', assignedLine: 'All',
    isActive: true, accountStatus: 'APPROVED', isAdmin: true, mustChangePassword: false,
    activeSessionId: '', authorizedDeviceId: '', authorizedDeviceName: '', rejectionReason: '',
    createdAtMillis: now, updatedAtMillis: now, approvedBy: 'owner', approvedAtMillis: now,
    firebaseUid: uid, googleEmail: email, fcmToken: '', fcmDeviceId: '', fcmUpdatedAtMillis: 0,
    canViewDashboard: true, canViewTvDashboard: true, canViewMonthlyEfficiency: true, canViewMonthlyDhu: true,
    canViewMonthlyOql: true, canViewLineDeepDive: true, canViewAuditLogs: true, canExportReports: true,
    canProductionWrite: true, canFinishingWrite: true, canQualityWrite: true, canOqlWrite: true,
    canNptWrite: true, canMorningTargetWrite: true, canMonthlyTargetWrite: true, canTargetRevisionWrite: true,
    isDeleted: false
  };
  try {
    await setDoc(doc(db, 'users', '1015198'), rec);
    return rec;
  } catch (e) {
    console.warn('bootstrapOwnerAdminRecord notice:', e);
    return null;
  }
}

export interface WebRegistrationInput {
  employeeId: string;
  name: string;
  designationName: string;     // e.g. "Production Supervisor"
  department: string;
  role: string;                // role name chosen by the designation policy, e.g. SUPERVISOR
  physicalFloor: string | 'FINISHING';
  scopeName: string;           // FloorScope name, e.g. SEW_2 or ALL
  scopeDisplay: string;        // e.g. "Sew 2" or "All Floor"
  authVersion?: number;
}

/** Writes the pending user record and the approval request. Must be called while signed in as the new account. */
export async function submitWebRegistration(input: WebRegistrationInput): Promise<{ ok: boolean; message: string }> {
  const db = getDb();
  const uid = currentFirebaseUid();
  if (!db || !uid) return { ok: false, message: 'You are not signed in to the cloud. Please try again.' };
  const id = input.employeeId.trim();
  const docId = id.replace(/\//g, '_');
  const now = Date.now();
  try {
    await setDoc(doc(db, 'users', docId), {
      id, employeeId: id, name: input.name.trim(), password: '', passwordHash: '', passwordSalt: '',
      designation: input.designationName, department: input.department, requestedDesignation: input.designationName,
      requestedFloor: input.physicalFloor, role: input.role, floor: input.physicalFloor,
      assignedFloor: input.scopeDisplay, authorizedFloorScope: input.scopeName, assignedLine: 'K1',
      isActive: false, accountStatus: 'PENDING_APPROVAL', isAdmin: false, mustChangePassword: false,
      activeSessionId: '', authorizedDeviceId: '', authorizedDeviceName: '', rejectionReason: '',
      createdAtMillis: now, updatedAtMillis: now, approvedBy: '', approvedAtMillis: 0,
      firebaseUid: uid, authVersion: input.authVersion || 1, googleEmail: '', fcmToken: '', fcmDeviceId: '', fcmUpdatedAtMillis: 0,
      canViewDashboard: true, canViewTvDashboard: true, canViewMonthlyEfficiency: true, canViewMonthlyDhu: true,
      canViewMonthlyOql: true, canViewLineDeepDive: true, canViewAuditLogs: false, canExportReports: false,
      canProductionWrite: ['SUPERVISOR', 'PRODUCTION_REPORTER', 'PRODUCTION_MANAGER', 'IE'].includes(input.role),
      canFinishingWrite: input.scopeName === 'FINISHING' || input.role === 'IE',
      canQualityWrite: ['QUALITY_REPORTER', 'AUDITOR', 'QUALITY_MANAGER', 'IE'].includes(input.role),
      canOqlWrite: input.role === 'AUDITOR' || input.role === 'IE',
      canNptWrite: true,
      canMorningTargetWrite: ['IE', 'PRODUCTION_REPORTER', 'SUPERVISOR', 'PRODUCTION_MANAGER'].includes(input.role),
      canMonthlyTargetWrite: input.role === 'IE',
      canTargetRevisionWrite: input.role === 'IE',
      isDeleted: false
    });
    // Use unique timestamped requestId so re-registration after deletion never collides with legacy request docs
    const requestId = `REG_${docId}_${now}`;
    try {
      await setDoc(doc(db, 'registration_requests', requestId), {
        requestId, employeeId: id, name: input.name.trim(), requestedRole: input.role,
        assignedFloor: input.scopeDisplay, department: input.department, status: 'PENDING',
        requestedByUid: uid, createdAtMillis: now, updatedAtMillis: now
      });
    } catch (reqErr) {
      console.warn('registration_requests write notice:', reqErr);
    }
    try {
      const notifId = `NOTIF_${requestId}`;
      await setDoc(doc(db, 'admin_notifications', notifId), {
        notificationId: notifId, requestId, requestType: 'EMPLOYEE_REGISTRATION', targetUserId: id,
        title: 'New Employee Registration',
        summary: `${input.name.trim()} (ID: ${id}) • ${input.designationName} • ${input.scopeDisplay}`,
        requestedRoleOrDevice: input.designationName, requestedFloor: input.scopeDisplay,
        status: 'PENDING', createdByUid: uid, createdAtMillis: now
      });
    } catch (notifErr) {
      console.warn('admin_notifications write notice:', notifErr);
    }
    return { ok: true, message: `Registration submitted for Employee ID ${id}. Waiting for Admin approval.` };
  } catch (e: any) {
    console.warn('submitWebRegistration notice:', e);
    const code = String(e?.code || '');
    if (code === 'permission-denied') {
      return { ok: false, message: 'This Employee ID is already registered. Sign in instead or ask the Administrator.' };
    }
    return { ok: false, message: 'Could not send the registration. Check the internet and try again.' };
  }
}

function sanitizeKeyPart(raw: string): string {
  return (raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
}

function cleanHourSlotKey(raw: string): string {
  const normSlot = normalizeHourSlot24h(raw);
  return (normSlot || '').trim().replace(/\s+/g, '').replace(/:/g, '').replace(/\//g, '_');
}

export function canonicalProdDocId(entry: ProductionEntryRecord): string {
  const cleanLine = (entry.lineId || '').trim().toUpperCase().replace(/\//g, '_');
  const cleanDate = (entry.date || '').trim().replace(/\//g, '_');
  const cleanHour = cleanHourSlotKey(entry.hourSlot);
  return `PROD_${cleanLine}_${cleanDate}_${cleanHour}`;
}

export function canonicalQaDocId(entry: QualityEntryRecord): string {
  const cleanLine = (entry.lineId || '').trim().toUpperCase().replace(/\//g, '_');
  const cleanDate = (entry.date || '').trim().replace(/\//g, '_');
  const cleanHour = cleanHourSlotKey(entry.hourSlot);
  // An hourly OQL audit and an in-line check share their hour with the end-line DHU record, so each gets its own document.
  const auditSuffix = entry.entryType === 'AUDIT' ? '_AUDIT' : entry.entryType === 'INLINE' ? '_INLINE' : '';
  return `QA_${cleanLine}_${cleanDate}_${cleanHour}${auditSuffix}`;
}

export function canonicalSetupDocId(setup: LineTargetConfig): string {
  const cleanLine = (setup.lineId || '').trim().replace(/\//g, '_');
  const cleanDate = (setup.date || '').trim().replace(/\//g, '_');
  return `${cleanLine}_${cleanDate}`;
}

export interface LiveCloudCallbacks {
  /** The signed-in person is an Admin and may see the list of users */
  admin?: boolean;
  /** Only what an entry page needs beside its own line: set-ups, line list, demo switch */
  basicsOnly?: boolean;
  /** The server, not the device's own copy, has answered for these entries */
  onEntriesSynced?: (what: 'production' | 'quality' | 'setups') => void;
  onCloudState?: (state: CloudState) => void;
  /** New and changed entries; the ones shown before stay as they are */
  onProductionUpdated?: (records: ProductionEntryRecord[]) => void;
  /** Entries that were deleted, by their id */
  onProductionRemoved?: (ids: string[]) => void;
  onQualityRemoved?: (ids: string[]) => void;
  onProductionUpdate?: (records: ProductionEntryRecord[]) => void;
  onQualityUpdated?: (records: QualityEntryRecord[]) => void;
  onQualityUpdate?: (records: QualityEntryRecord[]) => void;
  onIncidentsUpdated?: (records: IncidentRecord[]) => void;
  onIncidentUpdate?: (records: IncidentRecord[]) => void;
  onSetupsUpdated?: (records: LineTargetConfig[]) => void;
  onSetupUpdate?: (records: LineTargetConfig[]) => void;
  onWeeklyQualityUpdated?: (records: WeeklyQualityRecord[]) => void;
  onFloorManpowerUpdated?: (records: FloorManpowerRecord[]) => void;
  onAlertCommentsUpdated?: (records: AlertComment[]) => void;
  onWeeklyQualityUpdate?: (records: WeeklyQualityRecord[]) => void;
  onMonthlyTargetsUpdated?: (records: MonthlyTargetConfig[]) => void;
  onMonthlyTargetsUpdate?: (records: MonthlyTargetConfig[]) => void;
  onLineMasterUpdated?: (lines: LineMasterItem[]) => void;
  onUsersUpdated?: (users: UserAccount[]) => void;
}

/** yyyy-MM-dd for "today minus N days" in Bangladesh time. */
function bangladeshIsoDaysAgo(days: number): string {
  const ms = Date.now() + 6 * 3600 * 1000 - days * 86400 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Login data of one employee, as stored by the Android app. Passwords are never stored in plain text. */
export interface CloudLoginUser {
  id: string;
  name: string;
  role: string;
  floor: string;
  passwordHash: string;
  passwordSalt: string;
  accountStatus: string;
  isActive: boolean;
  mustChangePassword: boolean;
}

export async function fetchCloudLoginUser(employeeId: string): Promise<CloudLoginUser | null> {
  const db = getDb();
  if (!db) throw new Error('Cloud is not reachable. Check the internet connection.');
  const clean = employeeId.trim().replace(/\//g, '_');
  if (!clean) return null;
  for (const candidate of Array.from(new Set([clean, clean.toLowerCase()]))) {
    const snap = await getDoc(doc(db, 'users', candidate));
    if (snap.exists()) {
      const d = snap.data();
      return {
        id: String(d.id || snap.id),
        name: String(d.name || snap.id),
        role: String(d.role || ''),
        floor: String(d.authorizedFloorScope || d.floor || 'ALL'),
        passwordHash: String(d.passwordHash || ''),
        passwordSalt: String(d.passwordSalt || ''),
        accountStatus: String(d.accountStatus || ''),
        isActive: d.isActive !== false,
        mustChangePassword: d.mustChangePassword === true
      };
    }
  }
  return null;
}

function sha256FallbackHex(ascii: string): string {
  const rightRotate = (value: number, amount: number) => (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words: number[] = [];
  const utf8 = unescape(encodeURIComponent(ascii));
  const asciiBitLength = utf8.length * 8;

  let hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;
  const isComposite: Record<number, number> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) {
        isComposite[i] = candidate;
      }
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }

  let str = utf8 + '\x80';
  while ((str.length % 64) - 56) str += '\x00';
  for (let i = 0; i < str.length; i++) {
    const j = str.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    hash = hash.slice(0, 8);

    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));

      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
    }

    for (let i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? 0 : '') + b.toString(16);
    }
  }
  return result;
}

async function sha256Hex(text: string): Promise<string> {
  const subtle = (globalThis.crypto && globalThis.crypto.subtle) || null;
  if (subtle) {
    try {
      const bytes = new TextEncoder().encode(text);
      const digest = await subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return sha256FallbackHex(text);
    }
  }
  return sha256FallbackHex(text);
}

/** Same rule as the Android app: sha256("salt:password"), with the old unsalted hash still accepted. */
export async function verifyCloudPassword(input: string, storedHash: string, salt: string): Promise<boolean> {
  const clean = input.trim();
  if (!clean || !storedHash) return false;
  if (salt && (await sha256Hex(`${salt}:${clean}`)).toLowerCase() === storedHash.toLowerCase()) return true;
  return (await sha256Hex(clean)).toLowerCase() === storedHash.toLowerCase();
}

function productionFromDoc(d: QueryDocumentSnapshot): ProductionEntryRecord | null {
  const data = d.data();
  if (data.isDeleted === true) return null;
  if (!data.lineId || !data.date || !data.hourSlot) return null;
  return {
    id: data.id || d.id,
    submissionId: data.submissionId || d.id,
    lineId: String(data.lineId),
    floor: (data.floor as any) || 'Sew 2',
    date: String(data.date),
    hourSlot: normalizeHourSlot24h(String(data.hourSlot)),
    styleNumber: String(data.styleNumber || ''),
    outputQty: Number(data.outputQty || 0),
    ...(data.jobNo ? { jobNo: String(data.jobNo), styleNo: String(data.styleNo || '') } : {}),
    isConfirmedZero: Boolean(data.isConfirmedZero),
    remarks: String(data.remarks || ''),
    reportedBy: String(data.modifiedBy || 'Production Reporter'),
    timestamp: Number(data.timestamp || Date.now()),
    revision: Number(data.revision || 1),
    isDemo: false
  };
}

function qualityFromDoc(d: QueryDocumentSnapshot): QualityEntryRecord | null {
  const data = d.data();
  if (data.isDeleted === true) return null;
  // In-line numbers and their hour sit apart in 'inline' (see pushQualityToCloud).
  const counts = data.entryType === 'INLINE' ? data.inline || {} : data;
  if (!data.lineId || !data.date || !counts.hourSlot) return null;
  const defects = Array.isArray(counts.defects)
    ? counts.defects.map((item: any) => ({
        defectType: String(item.defectType || ''),
        count: Number(item.count || 0)
      }))
    : [];
  return {
    id: data.id || d.id,
    submissionId: data.submissionId || d.id,
    lineId: String(data.lineId),
    floor: (data.floor as any) || 'Sew 2',
    date: String(data.date),
    hourSlot: normalizeHourSlot24h(String(counts.hourSlot)),
    styleNumber: String(data.styleNumber || ''),
    checkedGarments: Number(counts.checkedGarments || 0),
    defectiveGarments: Number(counts.defectiveGarments || 0),
    defects,
    totalDefects: Number(counts.totalDefects || 0),
    defectiveOperators: Array.isArray(counts.defectiveOperators)
      ? counts.defectiveOperators.map((o: any) => ({
          name: String(o.name || ''),
          ...(o.employeeId ? { employeeId: String(o.employeeId) } : {}),
          process: String(o.process || ''),
          defects: Number(o.defects || 0),
          ...(o.defectType ? { defectType: String(o.defectType) } : {})
        }))
      : [],
    defectSent: Number(data.defectSent || 0),
    defectReceived: Number(data.defectReceived || 0),
    spotSent: Number(data.spotSent || 0),
    spotReceived: Number(data.spotReceived || 0),
    isConfirmedZero: Boolean(data.isConfirmedZero),
    remarks: String(data.remarks || ''),
    reportedBy: String(data.modifiedBy || 'Quality Inspector'),
    timestamp: Number(data.timestamp || Date.now()),
    revision: Number(data.revision || 1),
    entryType: data.entryType === 'AUDIT' || data.entryType === 'INLINE' ? data.entryType : undefined,
    auditResult: data.auditResult === 'PASS' || data.auditResult === 'FAIL' ? data.auditResult : undefined,
    lotSize: Number(data.lotSize) > 0 ? Number(data.lotSize) : undefined,
    isDemo: false
  };
}

function jobFromDoc(j: any): LineJob {
  const n = (v: unknown) => Number(v) || 0;
  return {
    jobNo: String(j?.jobNo || ''), buyer: String(j?.buyer || ''), styleNo: String(j?.styleNo || ''), item: String(j?.item || ''),
    smv: n(j?.smv), hours: n(j?.hours), targetPct: n(j?.targetPct),
    operators: n(j?.operators), helpers: n(j?.helpers), finishing: n(j?.finishing), reqOperators: n(j?.reqOperators), reqHelpers: n(j?.reqHelpers),
    orderQty: n(j?.orderQty), inputQty: n(j?.inputQty), earlierOutputQty: n(j?.earlierOutputQty)
  };
}

function nextJobFromDoc(j: any): NextJob | null {
  const { jobNo, styleNo, item, orderQty } = jobFromDoc(j);
  return jobNo ? { jobNo, styleNo, item, orderQty } : null;
}

function setupFromDoc(d: QueryDocumentSnapshot): LineTargetConfig | null {
  const data = d.data();
  if (!data.lineId || !data.date) return null;
  const dailyTarget = Number(data.targetDailyPcs || data.dailyTargetPcs || 0);
  return {
    lineId: String(data.lineId),
    floor: (data.floor as any) || 'Sew 2',
    date: String(data.date),
    dailyTargetPcs: dailyTarget,
    hourlyTargetPcs: Number(data.targetHourlyPcs || Math.round(dailyTarget / 8)),
    targetEfficiencyPct: Number(data.targetEfficiencyPct || 75),
    buyer: String(data.buyer || 'NFL Global'),
    styleNumber: String(data.itemName || data.styleNumber || ''),
    smv: Number(data.smv || 0),
    operatorsCount: Number(data.operatorsCount ?? 0),
    machinesCount: Number(data.machinesCount ?? 0),
    helpersCount: Number(data.helpersCount ?? 0),
    finishingStaffCount: Number(data.finishingStaffCount ?? 0),
    includeHelpersInEfficiency: true,
    workingHoursSoFar: Number(data.workingHoursSoFar || 7),
    totalShiftHours: Number(data.totalShiftHours || 8),
    jobNo: String(data.jobNo || ''),
    styleNo: String(data.styleNo || ''),
    orderQty: Number(data.orderQty || 0),
    inputQty: Number(data.inputQty || 0),
    earlierOutputQty: Number(data.earlierOutputQty || 0),
    jobs: Array.isArray(data.jobs) ? data.jobs.map(jobFromDoc) : undefined,
    nextJob: data.nextJob === undefined ? undefined : nextJobFromDoc(data.nextJob),
    isDemo: false
  };
}

function incidentFromDoc(d: QueryDocumentSnapshot, keepOld = false): IncidentRecord | null {
  const data = d.data();
  if (data.isDeleted === true) return null;
  if (data.isDemo === true || d.id.startsWith('demo-') || d.id.startsWith('inc-demo-')) return null;
  const startMs = Number(data.startTimeMillis || 0);
  // Stale demo/test alerts older than 48 hours are excluded (e.g. 280h old test alerts)
  if (!keepOld && startMs > 0 && startMs < Date.now() - 48 * 3600 * 1000) return null;
  return {
    id: data.id || d.id,
    floor: (data.floor as any) || 'Sew 2',
    lineId: String(data.lineId || 'K1'),
    category: (data.category as any) || 'MACHINE_BREAKDOWN',
    machineRef: String(data.machineNumber || data.machineRef || ''),
    machineType: String(data.machineType || ''),
    machineNo: String(data.machineNo || ''),
    responsible: String(data.responsible || ''),
    mechanicId: String(data.mechanicId || ''),
    mechanicName: String(data.mechanicName || ''),
    repairStartMillis: data.repairStartMillis ? Number(data.repairStartMillis) : null,
    description: String(data.description || ''),
    reportedCause: String(data.reportedCause || ''),
    impactLevel: (data.impactLevel as any) || 'HIGH',
    affectedManpower: Number(data.affectedManpower || 1),
    startTimeMillis: Number(data.startTimeMillis || Date.now()),
    acknowledgedTimeMillis: data.acknowledgedTimeMillis ? Number(data.acknowledgedTimeMillis) : null,
    acknowledgedBy: data.acknowledgedBy ? String(data.acknowledgedBy) : null,
    endTimeMillis: data.endTimeMillis ? Number(data.endTimeMillis) : null,
    resolvedBy: data.resolvedBy ? String(data.resolvedBy) : null,
    resolutionNote: String(data.resolutionNote || ''),
    status: (data.status as any) || 'OPEN',
    reportedBy: String(data.reportedBy || 'Supervisor'),
    isDemo: false
  };
}

function commentFromDoc(d: QueryDocumentSnapshot): AlertComment | null {
  const data = d.data();
  if (!data.targetId || !data.text) return null;
  return {
    id: d.id,
    targetId: String(data.targetId),
    parentId: data.parentId ? String(data.parentId) : null,
    authorId: String(data.authorId || ''),
    authorName: String(data.authorName || ''),
    authorRole: String(data.authorRole || ''),
    authorDesignation: data.authorDesignation ? String(data.authorDesignation) : undefined,
    // On the morning of 24 December 2026 this text was saved with its Bangla words in front.
    text: String(data.text).replace(/^.* \(I am on it\)$/, 'I am on it'),
    createdMillis: Number(data.createdMillis || 0)
  };
}

function floorManpowerFromDoc(d: QueryDocumentSnapshot): FloorManpowerRecord | null {
  const data = d.data();
  if (!data.floor || !data.date) return null;
  return {
    floor: data.floor as any,
    date: String(data.date),
    totalMachines: Number(data.totalMachines || 0),
    machinesRunning: Number(data.machinesRunning || 0),
    operatorsPresent: Number(data.operatorsPresent || 0),
    helpersPresent: Number(data.helpersPresent || 0),
    operatorsOnHandwork: Number(data.operatorsOnHandwork || 0),
    updatedBy: String(data.updatedBy || ''),
    updatedMillis: Number(data.updatedMillis || 0)
  };
}

export interface LineLiveData {
  productions: ProductionEntryRecord[];
  qualities: QualityEntryRecord[];
  setups: LineTargetConfig[];
  incidents: IncidentRecord[];
}

/** How far back a line's TV reads production and targets, so a long-running job is still counted in full. */
export const LINE_HISTORY_DAYS = 90;

/**
 * Live data of ONE line, for the TV hanging over it: a TV never downloads the whole factory.
 * Stoppages of the last two days are read for all lines, because their ids carry no line; they are few.
 * onData is called once production, quality and targets have answered, then on every change.
 */
export function startLineListeners(
  lineId: string,
  onData: (data: LineLiveData) => void,
  onState: (state: CloudState) => void
): () => void {
  const db = getDb();
  if (!db) {
    onState('offline');
    return () => {};
  }
  return watchCloud(report => listenToLine(db, lineId, onData, report), whyNoCloud, onState);
}

/** Asks for one small count, which the server answers or refuses at once, unlike a listener. */
export async function whyNoCloud(): Promise<'limit' | 'offline'> {
  const db = getDb();
  if (!db) return 'offline';
  try {
    await Promise.race([
      getCountFromServer(query(collection(db, 'weekly_quality'), limit(1))),
      new Promise((_, reject) => setTimeout(() => reject(new Error('No answer')), 8000))
    ]);
  } catch (e) {
    if (isLimitError(e)) return 'limit';
  }
  return 'offline';
}

/**
 * What a device keeps of one line: days before `through` are not read again,
 * except that everything is read anew after three days, for corrections of older days.
 */
interface LineShelf {
  productions: ProductionEntryRecord[];
  qualities: QualityEntryRecord[];
  setups: LineTargetConfig[];
  through: string;
  fullAt: number;
}

function listenToLine(db: Firestore, lineId: string, onData: (data: LineLiveData) => void, report: CloudReport): () => void {
  const line = idPart(lineId);
  const shelfKey = `line:${line}`;
  const range = (name: string, from: string) => ofLine(db, name, lineId, from, '9999');
  const today = bangladeshIsoDaysAgo(0);
  const oldest = bangladeshIsoDaysAgo(LINE_HISTORY_DAYS);
  // Yesterday can still be corrected until 2 PM.
  const settledBefore = new Date(Date.now() + 6 * 3600 * 1000).getUTCHours() >= 14 ? today : bangladeshIsoDaysAgo(1);
  let ended = false;
  const stops: Array<() => void> = [];

  const go = async () => {
    let kept = await readFromDevice<LineShelf>(shelfKey);
    if (kept && Date.now() - kept.fullAt > 3 * 24 * 3600 * 1000) kept = null;
    let setupsFrom = oldest;
    let productionsFrom = oldest;
    if (kept) {
      setupsFrom = productionsFrom = kept.through;
    } else {
      // The first time on this device: only as far back as the job on the line, or the month when it has no job number.
      const setups = (await getDocsFromServer(range('daily_setups', oldest))).docs.map(setupFromDoc).filter((r): r is LineTargetConfig => r !== null);
      if (ended) return;
      const last = [...setups].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
      const jobs = last ? jobsOf(last).filter(j => j.jobNo) : [];
      const ofJob = setups.filter(t => jobsOf(t).some(j => jobs.some(k => sameJob(j, k)))).map(t => t.date);
      productionsFrom = [`${today.slice(0, 7)}-01`, bangladeshIsoDaysAgo(6), ...ofJob].sort()[0];
      setupsFrom = today;
      kept = { productions: [], qualities: [], setups: setups.filter(t => t.date < today), through: '', fullAt: Date.now() };
    }
    if (ended) return;
    const before = kept;
    const qualitiesFrom = [before.through, bangladeshIsoDaysAgo(6)].sort()[1];
    const got: Partial<LineLiveData> = {};
    const fresh = new Set<string>();
    const old = {
      productions: before.productions.filter(r => r.date < productionsFrom && r.date >= oldest),
      qualities: before.qualities.filter(r => r.date < qualitiesFrom && r.date >= bangladeshIsoDaysAgo(6)),
      setups: before.setups.filter(r => r.date < setupsFrom && r.date >= oldest),
      incidents: [] as IncidentRecord[]
    };
    const tell = () => {
      if (!got.productions || !got.qualities || !got.setups) return;
      const data = { productions: got.productions, qualities: got.qualities, setups: got.setups };
      onData({ ...data, incidents: (got.incidents || []).filter(i => i.lineId === lineId) });
      if (fresh.has('productions') && fresh.has('qualities') && fresh.has('setups')) {
        void keepOnDevice(shelfKey, { ...data, through: settledBefore, fullAt: before.fullAt } satisfies LineShelf);
      }
    };
    const watch = <K extends keyof LineLiveData>(key: K, q: Query, toRecord: (d: QueryDocumentSnapshot) => LineLiveData[K][number] | null) =>
      onSnapshot(
        q,
        { includeMetadataChanges: true },
        snap => {
          if (snap.metadata.fromCache) report.cached();
          else {
            report.live();
            fresh.add(key);
          }
          // An empty cache answers first when the network is down; that is not "no data".
          if (snap.metadata.fromCache && snap.empty && !got[key]) return;
          got[key] = [...old[key], ...(snap.docs.map(toRecord).filter(Boolean) as LineLiveData[K])] as LineLiveData[K];
          tell();
        },
        err => {
          console.warn(`Line TV ${key} listener:`, err);
          report.stopped(err);
        }
      );
    stops.push(
      watch('productions', range('production_entries', productionsFrom), productionFromDoc),
      watch('qualities', range('quality_entries', qualitiesFrom), qualityFromDoc),
      watch('setups', range('daily_setups', setupsFrom), setupFromDoc),
      followIncidents(db, list => {
        got.incidents = list;
        tell();
      }, report)
    );
  };
  go().catch(err => { if (!ended) report.stopped(err); });
  return () => {
    ended = true;
    stops.forEach(stop => stop());
  };
}

const idPart = (lineId: string) => lineId.trim().toUpperCase().replace(/\//g, '_');

/**
 * One line's records between two dates. Needs the index on lineId and date (firestore.indexes.json). Never ask for a
 * range of document names instead: this database has no index of the names and reads through the whole collection.
 */
const ofLine = (db: Firestore, name: string, lineId: string, from: string, to: string) =>
  query(collection(db, name), where('lineId', '==', lineId), where('date', '>=', from), where('date', '<=', to), orderBy('date'));

function queriesBetween(db: Firestore, from: string, to: string, lineId: string) {
  const byDate = (name: string) =>
    lineId
      ? ofLine(db, name, lineId, from, to)
      : query(collection(db, name), where('date', '>=', from), where('date', '<=', to), orderBy('date'));
  return {
    productions: byDate('production_entries'),
    qualities: byDate('quality_entries'),
    setups: byDate('daily_setups'),
    incidents: query(collection(db, 'factory_alerts'), where('startTimeMillis', '>=', Date.parse(`${from}T00:00:00+06:00`)), where('startTimeMillis', '<=', Date.parse(`${to}T23:59:59.999+06:00`)))
  };
}

/** The stoppages that began on these days, from the server. One small query, also for a whole month. */
export async function fetchIncidentsBetween(from: string, to: string): Promise<IncidentRecord[]> {
  const db = getDb();
  if (!db) throw new Error('Cloud unavailable');
  const snap = await getDocsFromServer(queriesBetween(db, from, to, '').incidents);
  return snap.docs.map(d => incidentFromDoc(d, true)).filter((i): i is IncidentRecord => i !== null);
}

/** How many records an export of these days has to read. Counting costs almost nothing, reading does. */
export async function countRecordsBetween(from: string, to: string, lineId: string): Promise<number> {
  const db = getDb();
  if (!db) throw new Error('Cloud unavailable');
  const counts = await Promise.all(Object.values(queriesBetween(db, from, to, lineId)).map(q => getCountFromServer(q)));
  return counts.reduce((a, c) => a + c.data().count, 0);
}

/**
 * Everything saved between two dates (both included), for the Excel export. It asks the server, never the
 * device's cache, so a file is either complete or not made at all.
 */
export async function fetchRecordsBetween(from: string, to: string, lineId: string): Promise<LineLiveData & { floorManpower: FloorManpowerRecord[] }> {
  const db = getDb();
  if (!db) throw new Error('Cloud unavailable');
  const q = queriesBetween(db, from, to, lineId);
  const [productions, qualities, setups, incidents, manpower] = await Promise.all([
    getDocsFromServer(q.productions),
    getDocsFromServer(q.qualities),
    getDocsFromServer(q.setups),
    getDocsFromServer(q.incidents),
    getDocsFromServer(query(collection(db, 'floor_manpower'), where('date', '>=', from), where('date', '<=', to), orderBy('date')))
  ]);
  const list = <T>(docs: QueryDocumentSnapshot[], toRecord: (d: QueryDocumentSnapshot) => T | null) => docs.map(toRecord).filter((r): r is T => r !== null);
  return {
    productions: list(productions.docs, productionFromDoc),
    qualities: list(qualities.docs, qualityFromDoc),
    setups: list(setups.docs, setupFromDoc),
    incidents: list(incidents.docs, d => incidentFromDoc(d, true)),
    floorManpower: list(manpower.docs, floorManpowerFromDoc)
  };
}

export function startLiveFirestoreListeners(callbacks: LiveCloudCallbacks): () => void {
  const db = getDb();
  if (!db) {
    callbacks.onCloudState?.('offline');
    return () => {};
  }
  return watchCloud(report => listenToAll(db, callbacks, report), whyNoCloud, state => callbacks.onCloudState?.(state));
}

const TWO_DAYS = 48 * 3600 * 1000;

/**
 * Stoppages of the last two days. A stoppage has no time of its last change, but it is either still open or has an end:
 * so everything since the oldest open one is followed, and everything that ended since the last look.
 */
function followIncidents(db: Firestore, onList: (list: IncidentRecord[]) => void, report: CloudReport): () => void {
  let ended = false;
  const stops: Array<() => void> = [];
  const alerts = collection(db, 'factory_alerts');
  const go = async () => {
    const now = Date.now();
    const shelf = (await readFromDevice<{ list: IncidentRecord[]; cursor: number; fullAt: number }>('incidents')) || { list: [], cursor: 0, fullAt: 0 };
    const all = new Map(shelf.list.filter(i => i.startTimeMillis > now - TWO_DAYS).map(i => [i.id, i]));
    const put = (docs: QueryDocumentSnapshot[]) => {
      heardFromCloud('factory_alerts', docs);
      docs.forEach(d => {
        const i = incidentFromDoc(d);
        if (i) all.set(i.id, i);
        else all.delete(String(d.data().id || d.id));
      });
    };
    const keep = (heardAt: number) => {
      onList([...all.values()]);
      shelf.cursor = Math.max(shelf.cursor, heardAt);
      void keepOnDevice('incidents', { list: [...all.values()], cursor: shelf.cursor, fullAt: shelf.fullAt });
    };
    if (all.size > 0) onList([...all.values()]);
    if (now - shelf.fullAt > 12 * 3600 * 1000) {
      try {
        const snap = await getDocsFromServer(query(alerts, where('startTimeMillis', '>=', now - TWO_DAYS)));
        all.clear();
        put(snap.docs);
        shelf.fullAt = now;
        keep(now);
      } catch (error) {
        if (isLimitError(error)) throw error;
      }
    }
    if (ended) return;
    const known = shelf.cursor > now - TWO_DAYS ? shelf.cursor - 10 * 60 * 1000 : now - TWO_DAYS;
    const open = [...all.values()].filter(i => i.status !== 'RESOLVED').map(i => i.startTimeMillis);
    const listen = (field: string, from: number) =>
      onSnapshot(query(alerts, where(field, '>=', from)), { includeMetadataChanges: true }, snap => {
        if (snap.metadata.fromCache) return;
        put(snap.docChanges({ includeMetadataChanges: true }).filter(c => c.type !== 'removed').map(c => c.doc));
        keep(Date.now());
      }, report.stopped);
    stops.push(listen('startTimeMillis', Math.min(known, ...open)), listen('endTimeMillis', known));
  };
  go().catch(error => { if (!ended) report.stopped(error); });
  return () => {
    ended = true;
    stops.forEach(stop => stop());
  };
}

export interface EntryNeeds { production: boolean; quality: boolean; npt: boolean }

/** The entry page of a phone follows only the lines that are being typed in, not the whole factory. */
export function startEntryLineListeners(
  lineIds: string[],
  needs: EntryNeeds,
  on: { production: (list: ProductionEntryRecord[], lineId: string) => void; quality: (list: QualityEntryRecord[], lineId: string) => void; incidents: (list: IncidentRecord[]) => void; ready: () => void },
  onState: (state: CloudState) => void
): () => void {
  const db = getDb();
  if (!db) {
    onState('offline');
    return () => {};
  }
  const today = bangladeshIsoDaysAgo(0);
  const waiting = new Set((['production', 'quality'] as const).filter(k => needs[k]).flatMap(k => lineIds.map(id => `${k} ${id}`)));
  return watchCloud(report => {
    const stops: Array<() => void> = [];
    const listen = <T,>(key: 'production' | 'quality', lineId: string, name: string, toRecord: (d: QueryDocumentSnapshot) => T | null, give: (list: T[], lineId: string) => void) => {
      stops.push(onSnapshot(
        ofLine(db, name, lineId, today, today),
        { includeMetadataChanges: true },
        snap => {
          if (snap.metadata.fromCache) return report.cached();
          give(snap.docs.map(toRecord).filter((r): r is Awaited<T> & T => r !== null), lineId);
          report.live();
          waiting.delete(`${key} ${lineId}`);
          if (waiting.size === 0) on.ready();
        },
        report.stopped
      ));
    };
    lineIds.forEach(id => {
      if (needs.production) listen('production', id, 'production_entries', productionFromDoc, on.production);
      if (needs.quality) listen('quality', id, 'quality_entries', qualityFromDoc, on.quality);
    });
    if (needs.npt) {
      stops.push(followIncidents(db, list => { on.incidents(list); report.live(); on.ready(); }, report));
    }
    return () => stops.forEach(stop => stop());
  }, whyNoCloud, onState);
}

/**
 * Only the problems of today, for a phone that does not show the dashboard: open stoppages, hours marked needsAlert, and who
 * took what. That is a handful of reads where the dashboard needs every hour of every line.
 */
export function startAlertListeners(
  on: { incidents: (list: IncidentRecord[]) => void; problems: (list: QualityEntryRecord[]) => void; comments: (list: AlertComment[]) => void },
  onState: (state: CloudState) => void
): () => void {
  const db = getDb();
  if (!db) {
    onState('offline');
    return () => {};
  }
  const today = bangladeshIsoDaysAgo(0);
  return watchCloud(report => {
    const listen = <T,>(q: Query, toRecord: (d: QueryDocumentSnapshot) => T | null, give: (list: T[]) => void) =>
      onSnapshot(q, { includeMetadataChanges: true }, snap => {
        if (snap.metadata.fromCache) return report.cached();
        report.live();
        give(snap.docs.map(toRecord).filter((r): r is Awaited<T> & T => r !== null));
      }, report.stopped);
    const stops = [
      followIncidents(db, on.incidents, report),
      listen(query(collection(db, 'quality_entries'), where('date', '==', today), where('needsAlert', '==', true)), qualityFromDoc, on.problems),
      listen(query(collection(db, 'alert_comments'), where('createdMillis', '>=', Date.parse(`${today}T00:00:00+06:00`))), commentFromDoc, on.comments)
    ];
    return () => stops.forEach(stop => stop());
  }, whyNoCloud, onState);
}

function listenToBasics(db: Firestore, callbacks: LiveCloudCallbacks, quiet: CloudReport): Array<() => void> {
  const refused = quiet.stopped;
  const today = bangladeshIsoDaysAgo(0);
  const unsubscribers: Array<() => void> = [];
  // Daily set-ups: two weeks, so that a line's last job is known in the morning
  unsubscribers.push(
    follow(db, {
      name: 'daily_setups',
      changedField: 'snapshotTimestamp',
      toRecord: d => {
        const setup = setupFromDoc(d);
        return setup && { ...setup, id: d.id };
      },
      full: empty => query(collection(db, 'daily_setups'), where('date', '>=', empty ? bangladeshIsoDaysAgo(14) : today)),
      fullEveryHours: 'count',
      onRecords: list => { callbacks.onSetupsUpdated?.(list); callbacks.onSetupUpdate?.(list); },
      onSynced: () => callbacks.onEntriesSynced?.('setups')
    }, quiet)
  );

  // Line Master Active/Inactive Settings
  unsubscribers.push(
    onSnapshot(
      doc(db, 'app_settings', 'line_master'),
      snap => {
        if (snap.exists()) {
          const data = snap.data();
          setErpLink(data?.erp);
          if (Array.isArray(data?.lines) && callbacks.onLineMasterUpdated) {
            callbacks.onLineMasterUpdated(data.lines as LineMasterItem[]);
          }
        }
      },
      refused
    )
  );
  return unsubscribers;
}

function listenToAll(db: Firestore, callbacks: LiveCloudCallbacks, report: CloudReport): () => void {
  // Some lists are closed to some roles; only the used-up limit is a reason to start them again.
  const refused = (err: unknown) => { if (isLimitError(err)) report.stopped(err); };
  // One collection speaks for the connection; the others only say when the limit is used up.
  const quiet: CloudReport = callbacks.basicsOnly ? { ...report, stopped: refused } : { live: () => {}, cached: () => {}, stopped: refused };
  const unsubscribers: Array<() => void> = [];
  const today = bangladeshIsoDaysAgo(0);
  const everything = (name: string, most: number) => () => query(collection(db, name), limit(most));

  try {
    // Daily set-ups, the line list and the demo switch: entry pages need them too
    unsubscribers.push(...listenToBasics(db, callbacks, quiet));
    if (callbacks.basicsOnly) return () => unsubscribers.forEach(stop => stop());

    // 1. Production and 2. quality entries (hourly DHU and hourly OQL audit)
    unsubscribers.push(
      follow(db, {
        name: 'production_entries',
        changedField: 'timestamp',
        toRecord: productionFromDoc,
        full: () => query(collection(db, 'production_entries'), where('date', '==', today)),
        fullEveryHours: 'count',
        onRecords: list => { callbacks.onProductionUpdated?.(list); callbacks.onProductionUpdate?.(list); },
        onRemoved: callbacks.onProductionRemoved,
        onSynced: () => callbacks.onEntriesSynced?.('production')
      }, report),
      follow(db, {
        name: 'quality_entries',
        changedField: 'timestamp',
        toRecord: qualityFromDoc,
        full: () => query(collection(db, 'quality_entries'), where('date', '==', today)),
        fullEveryHours: 'count',
        onRecords: list => { callbacks.onQualityUpdated?.(list); callbacks.onQualityUpdate?.(list); },
        onRemoved: callbacks.onQualityRemoved,
        onSynced: () => callbacks.onEntriesSynced?.('quality')
      }, quiet)
    );

    // 3. Factory alerts: older ones are not shown on the dashboard
    unsubscribers.push(
      followIncidents(db, list => {
        callbacks.onIncidentsUpdated?.(list);
        callbacks.onIncidentUpdate?.(list);
      }, quiet)
    );

    // 5. Weekly BS OQL & NFL AQC
    unsubscribers.push(
      follow(db, {
        name: 'alert_comments',
        changedField: 'createdMillis',
        toRecord: commentFromDoc,
        full: () => query(collection(db, 'alert_comments'), orderBy('createdMillis', 'desc'), limit(200)),
        fullEveryHours: 24 * 7,
        onRecords: list => callbacks.onAlertCommentsUpdated?.(list)
      }, quiet)
    );

    unsubscribers.push(
      follow(db, {
        name: 'floor_manpower',
        changedField: 'updatedMillis',
        toRecord: d => {
          const totals = floorManpowerFromDoc(d);
          return totals && { ...totals, id: d.id };
        },
        full: () => query(collection(db, 'floor_manpower'), orderBy('date', 'desc'), limit(30)),
        fullEveryHours: 24,
        onRecords: list => callbacks.onFloorManpowerUpdated?.(list)
      }, quiet)
    );

    unsubscribers.push(
      follow(db, {
        name: 'weekly_quality',
        changedField: 'lastUpdatedMillis',
        toRecord: d => {
          const data = d.data();
          const weekKey = String(data.weekKey || d.id);
          return {
            id: d.id,
            weekKey,
            weekStartIso: String(data.weekStartIso || ''),
            bsOqlPct: typeof data.bsOqlPct === 'number' ? data.bsOqlPct : null,
            nflAqcPct: typeof data.nflAqcPct === 'number' ? data.nflAqcPct : null,
            bsPassRatePct: typeof data.bsPassRatePct === 'number' ? data.bsPassRatePct : null,
            nflAqcPassRatePct: typeof data.nflAqcPassRatePct === 'number' ? data.nflAqcPassRatePct : null,
            lastUpdatedBy: String(data.lastUpdatedBy || 'Auditor'),
            lastUpdatedMillis: Number(data.lastUpdatedMillis || Date.now()),
            isDemo: false
          };
        },
        full: everything('weekly_quality', 100),
        fullEveryHours: 24 * 7,
        onRecords: list => callbacks.onWeeklyQualityUpdate?.(list)
      }, quiet)
    );

    // 6. Monthly targets. The old Android app saves them without a time, so those show up with the daily full reading.
    unsubscribers.push(
      follow(db, {
        name: 'monthly_targets',
        changedField: 'updatedAt',
        toRecord: d => ({ id: d.id, months: monthlyFromDoc(d) }),
        full: everything('monthly_targets', 500),
        fullEveryHours: 24,
        onRecords: list => callbacks.onMonthlyTargetsUpdate?.(list.flatMap(t => t.months))
      }, quiet)
    );

    // 7. Users & Pending Registrations / TV Setup Requests
    // The rules show this list to the Admin only.
    const usersQ = query(collection(db, 'users'), limit(500));
    if (callbacks.admin) unsubscribers.push(
      onSnapshot(
        usersQ,
        snap => {
          const list: UserAccount[] = [];
          snap.forEach(d => {
            const data = d.data();
            const id = String(data.id || d.id);
            const rawFloor = String(data.authorizedFloorScope || data.floor || 'All');
            const normFloor =
              rawFloor.toUpperCase().includes('SEW_1') || rawFloor === 'Sew 1'
                ? 'Sew 1'
                : rawFloor.toUpperCase().includes('SEW_2') || rawFloor === 'Sew 2'
                ? 'Sew 2'
                : rawFloor.toUpperCase().includes('SEW_3') || rawFloor === 'Sew 3'
                ? 'Sew 3'
                : /cut/i.test(rawFloor)
                ? 'Cutting'
                : /print/i.test(rawFloor)
                ? 'Print'
                : /emb/i.test(rawFloor)
                ? 'Embroidery'
                : 'Factory';
            list.push({
              id,
              name: String(data.name || id),
              username: String(data.employeeId || id),
              role: (data.role as any) || 'SUPERVISOR',
              floor: normFloor as any,
              assignedLine: String(data.assignedLine || ''),
              designation: formatUserDesignation({
                designation: String(data.designation || data.requestedDesignation || ''),
                role: String(data.role || ''),
                department: String(data.department || ''),
                floor: rawFloor
              }),
              department: String(data.department || ''),
              accountStatus: String(data.accountStatus || 'APPROVED'),
              isActive: data.isActive !== false,
              authorizedDeviceId: String(data.authorizedDeviceId || ''),
              authorizedDeviceName: String(data.authorizedDeviceName || ''),
              permissions: Array.isArray(data.permissions) ? data.permissions.map(String) : null,
              allowedLines: Array.isArray(data.allowedLines) ? data.allowedLines.map(String) : null,
              alertLines: Array.isArray(data.alertLines) ? data.alertLines.map(String) : null,
              firebaseUid: String(data.firebaseUid || ''),
              authVersion: Number(data.authVersion || 1),
              rejectionReason: String(data.rejectionReason || ''),
              updatedAtMillis: Number(data.updatedAtMillis || 0)
            });
          });
          callbacks.onUsersUpdated?.(list);
        },
        refused
      )
    );

  } catch (e) {
    console.warn('Error subscribing to Firestore:', e);
  }

  return () => {
    unsubscribers.forEach(u => {
      try {
        u();
      } catch {
        // Ignore
      }
    });
  };
}

/**
 * Whether somebody has already saved the hours about to be saved, with the records when they arrive in time.
 * 'unknown' when the cloud does not answer. Asked only when the page has not heard yet what is saved.
 */
export async function findSavedHours(
  hours: { productions: ProductionEntryRecord[]; qualities: QualityEntryRecord[] },
  patience = 4000
): Promise<{ taken: boolean; productions: ProductionEntryRecord[]; qualities: QualityEntryRecord[] } | 'unknown'> {
  const db = getDb();
  if (!db || !navigator.onLine) return 'unknown';
  const inTime = <T,>(answer: Promise<T>, wait: number) =>
    Promise.race([answer, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('No answer')), wait))]);
  const look = async <T,>(name: string, entries: Array<{ lineId: string; date: string }>, ids: string[], toRecord: (d: QueryDocumentSnapshot) => T | null) => {
    if (ids.length === 0) return { taken: false, records: [] as T[] };
    // A count is a request of its own. A record comes over the listeners' connection, which may be the one that hangs.
    // It counts all hours of these lines and days: asking for the documents by name would read the whole collection.
    const counts = await inTime(Promise.all([...new Set(entries.map(e => e.date))].map(date => getCountFromServer(
      query(collection(db, name), where('lineId', 'in', [...new Set(entries.filter(e => e.date === date).map(e => e.lineId))]), where('date', '==', date))
    ))), patience);
    if (counts.every(c => c.data().count === 0)) return { taken: false, records: [] as T[] };
    // Other hours of the line may be the ones counted, so without this answer it is not known whether these are taken.
    const docs = await inTime(Promise.all(ids.map(id => getDocFromServer(doc(db, name, id)))), 2000);
    const records = docs.flatMap(d => { const r = d.exists() ? toRecord(d) : null; return r ? [r] : []; });
    return { taken: records.length > 0, records };
  };
  try {
    const [p, q] = await Promise.all([
      look('production_entries', hours.productions, hours.productions.map(canonicalProdDocId), productionFromDoc),
      look('quality_entries', hours.qualities, hours.qualities.map(canonicalQaDocId), qualityFromDoc)
    ]);
    return { taken: p.taken || q.taken, productions: p.records, qualities: q.records };
  } catch {
    return 'unknown';
  }
}

export async function pushProductionToCloud(entry: ProductionEntryRecord): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const normSlot = normalizeHourSlot24h(entry.hourSlot);
    const docId = canonicalProdDocId(entry);
    const record = {
      id: entry.id,
      submissionId: entry.submissionId,
      lineId: entry.lineId,
      floor: entry.floor,
      date: entry.date,
      hourSlot: normSlot,
      styleNumber: entry.styleNumber,
      outputQty: entry.outputQty,
      ...(entry.jobNo ? { jobNo: entry.jobNo, styleNo: entry.styleNo || '' } : {}),
      remarks: entry.remarks || '',
      timestamp: entry.timestamp,
      revision: entry.revision,
      modifiedBy: entry.reportedBy,
      isConfirmedZero: entry.isConfirmedZero,
      isDeleted: false
    };
    await setDoc(doc(db, 'production_entries', docId), record, { merge: true });
    void sendToErp([{ collection: 'production_entries', id: docId, data: record }]);
    return true;
  } catch (e) {
    console.warn('pushProductionToCloud error:', e);
    return false;
  }
}

/** Today's records as last read for a report. */
const justRead = new Map<string, { at: number; records: Promise<any[]> }>();

export async function pushQualityToCloud(entry: QualityEntryRecord): Promise<boolean> {
  justRead.clear();
  const db = getDb();
  if (!db) return false;
  try {
    const normSlot = normalizeHourSlot24h(entry.hourSlot);
    const docId = canonicalQaDocId(entry);
    const inline = entry.entryType === 'INLINE';
    const counts = {
      checkedGarments: entry.checkedGarments,
      defectiveGarments: entry.defectiveGarments,
      defects: entry.defects,
      totalDefects: entry.totalDefects,
      ...(entry.defectiveOperators ? { defectiveOperators: entry.defectiveOperators } : {})
    };
    const record = {
      id: entry.id,
      submissionId: entry.submissionId,
      lineId: entry.lineId,
      floor: entry.floor,
      date: entry.date,
      // The Android app adds up every record it reads and keeps one record per line, date and hour. So an in-line
      // check keeps its hour and counts in its own field: the shared counts stay 0, and the shared hour is a text
      // without a dash, which Android does not read as that hour. Otherwise it would replace the end-line record.
      hourSlot: inline ? `In line ${normSlot.replace(' - ', ' to ')}` : normSlot,
      styleNumber: entry.styleNumber,
      ...(inline
        ? { inline: { ...counts, hourSlot: normSlot }, checkedGarments: 0, defectiveGarments: 0, defects: [], totalDefects: 0 }
        : counts),
      defectSent: entry.defectSent || 0,
      defectReceived: entry.defectReceived || 0,
      spotSent: entry.spotSent || 0,
      spotReceived: entry.spotReceived || 0,
      remarks: entry.remarks || '',
      timestamp: entry.timestamp,
      revision: entry.revision,
      modifiedBy: entry.reportedBy,
      isConfirmedZero: entry.isConfirmedZero,
      entryType: entry.entryType || 'DHU',
      ...(entry.auditResult ? { auditResult: entry.auditResult } : {}),
      ...(entry.lotSize ? { lotSize: entry.lotSize } : {}),
      needsAlert: needsAlert(entry),
      isDeleted: false
    };
    await setDoc(doc(db, 'quality_entries', docId), record, { merge: true });
    void sendToErp([{ collection: 'quality_entries', id: docId, data: record }]);
    return true;
  } catch (e) {
    console.warn('pushQualityToCloud error:', e);
    return false;
  }
}

export async function pushWeeklyQualityToCloud(record: WeeklyQualityRecord): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const docId = sanitizeKeyPart(record.weekKey);
    await setDoc(
      doc(db, 'weekly_quality', docId),
      {
        weekKey: record.weekKey,
        weekStartIso: record.weekStartIso,
        bsOqlPct: record.bsOqlPct,
        nflAqcPct: record.nflAqcPct,
        bsPassRatePct: record.bsPassRatePct ?? null,
        nflAqcPassRatePct: record.nflAqcPassRatePct ?? null,
        lastUpdatedBy: record.lastUpdatedBy,
        lastUpdatedMillis: record.lastUpdatedMillis
      },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('pushWeeklyQualityToCloud error:', e);
    return false;
  }
}

const MONTH = /^\d{4}-\d{2}$/;
const monthlyDocId = (t: { floor: string; lineId: string }) => {
  const clean = (v: string) => (v || '').trim().replace(/\//g, '_');
  const line = clean(t.lineId);
  return line && line.toUpperCase() !== 'ALL' ? `${clean(t.floor)}_${line}` : clean(t.floor);
};
/** On the web every month of a floor or line is a record of its own */
export const monthlyKey = (t: MonthlyTargetConfig) => `${monthlyDocId(t)}__${t.monthYear}`;

const optional = (v: unknown) => (v === undefined || v === null ? undefined : Number(v));

/**
 * One document holds one floor or line. Its own fields are the newest month, which is all the Android app knows;
 * `months` keeps every month, so a new one no longer replaces the last.
 */
function monthlyFromDoc(d: QueryDocumentSnapshot): MonthlyTargetConfig[] {
  const data = d.data();
  const read = (m: any, monthYear: string): MonthlyTargetConfig => {
    const target = {
      floor: (data.floor as any) || 'Sew 2',
      lineId: String(data.lineId || ''),
      monthYear,
      targetEfficiencyPct: Number(m.targetEfficiencyPct || 75),
      targetDhuPct: Number(m.targetDhuPct || 2.0),
      targetOqlPct: Number(m.targetOqlPct || 4.5),
      bsQaOqlPct: Number(m.bsQaOqlPct || 2.4),
      friPassRatePct: Number(m.friPassRatePct || 98.5),
      targetAchievePct: optional(m.targetAchievePct),
      actualEfficiencyPct: optional(m.actualEfficiencyPct),
      actualAchievePct: optional(m.actualAchievePct),
      actualOqlPct: optional(m.actualOqlPct),
      actualDhuPct: optional(m.actualDhuPct)
    };
    return { id: monthlyKey({ ...target, id: '' }), ...target };
  };
  const newest = String(data.monthYear || '');
  const kept = Object.entries(data.months || {}).filter(([month]) => month !== newest);
  return [read(data, newest), ...kept.map(([month, m]) => read(m, month))];
}

/** `known` are the months already saved: the newest one keeps its place, and one from before `months` existed is kept too. */
export async function pushMonthlyTargetToCloud(target: MonthlyTargetConfig, known: MonthlyTargetConfig[]): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const docId = monthlyDocId(target);
    const values = (t: MonthlyTargetConfig) => ({
      targetEfficiencyPct: t.targetEfficiencyPct,
      targetDhuPct: t.targetDhuPct,
      targetOqlPct: t.targetOqlPct,
      bsQaOqlPct: t.bsQaOqlPct,
      friPassRatePct: t.friPassRatePct,
      targetAchievePct: t.targetAchievePct ?? null,
      actualEfficiencyPct: t.actualEfficiencyPct ?? null,
      actualAchievePct: t.actualAchievePct ?? null,
      actualOqlPct: t.actualOqlPct ?? null,
      actualDhuPct: t.actualDhuPct ?? null
    });
    const others = known.filter(t => monthlyDocId(t) === docId && MONTH.test(t.monthYear) && t.monthYear !== target.monthYear);
    const months = Object.fromEntries([...others, target].map(t => [t.monthYear, values(t)]));
    const isNewest = others.every(t => t.monthYear < target.monthYear);
    await setDoc(
      doc(db, 'monthly_targets', docId),
      {
        id: docId,
        floor: target.floor,
        lineId: target.lineId,
        ...(isNewest ? { monthYear: target.monthYear, ...values(target) } : {}),
        months,
        updatedAt: Date.now()
      },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('pushMonthlyTargetToCloud error:', e);
    return false;
  }
}

/** Production, quality and set-ups of past days. See pastDays for what is read and when it asks first. */
export async function fetchPastDays(days: string[], maxReads: number): Promise<Omit<LineLiveData, 'incidents'>> {
  const db = getDb();
  if (!db) throw new Error('Cloud unavailable');
  const [productions, qualities, setups] = await pastDays<any>(db, [
    { name: 'production_entries', toRecord: productionFromDoc },
    { name: 'quality_entries', toRecord: qualityFromDoc },
    { name: 'daily_setups', toRecord: d => { const s = setupFromDoc(d); return s && { ...s, id: d.id }; } }
  ], days, maxReads);
  return { productions, qualities, setups };
}

/** The shelf on this device forgets days older than this. */
const SHELF_DAYS = 38;

/**
 * The quality records of some days, and the set-ups when asked, for the company's report formats. Past days come from
 * the device where it has them. Today comes from the server. It is good for 20 seconds, so that two reports made right
 * after each other are paid for once, and never longer than the next save on this device.
 */
export async function fetchReportRecords(days: string[], withSetups: boolean, maxReads: number): Promise<{ qualities: QualityEntryRecord[]; setups: LineTargetConfig[] }> {
  const db = getDb();
  if (!db) throw new Error('Cloud unavailable');
  const isoDay = (millis: number) => new Date(millis + 6 * 3600000).toISOString().slice(0, 10);
  const today = isoDay(Date.now());
  const oldest = isoDay(Date.now() - SHELF_DAYS * 86400000);
  const wanted = [
    { name: 'quality_entries', toRecord: qualityFromDoc as (d: QueryDocumentSnapshot) => any },
    ...(withSetups ? [{ name: 'daily_setups', toRecord: (d: QueryDocumentSnapshot) => { const s = setupFromDoc(d); return s && { ...s, id: d.id }; } }] : [])
  ];
  const onShelf = days.filter(d => d < today && d >= oldest);
  const old = days.filter(d => d < oldest).sort();
  const between = (name: string, from: string, to: string) => query(collection(db, name), where('date', '>=', from), where('date', '<=', to));
  const read = (w: (typeof wanted)[number], from: string, to: string): Promise<any[]> => {
    const key = `${w.name}|${from}|${to}`;
    const known = justRead.get(key);
    if (known && Date.now() - known.at < 20000) return known.records;
    const records = getDocsFromServer(between(w.name, from, to)).then(all => all.docs.map(w.toRecord).filter(Boolean));
    justRead.set(key, { at: Date.now(), records });
    records.catch(() => justRead.delete(key));
    return records;
  };
  if (old.length > 0 && Number.isFinite(maxReads)) {
    const counts = await Promise.all(wanted.map(w => getCountFromServer(between(w.name, old[0], old[old.length - 1]))));
    const reads = counts.reduce((sum, c) => sum + c.data().count, 0);
    if (reads > maxReads) throw new ManyReads(reads);
  }
  const past = onShelf.length > 0 ? await pastDays<any>(db, wanted, onShelf, maxReads) : wanted.map(() => []);
  const [qualities, setups = []] = await Promise.all(wanted.map(async (w, i) => [
    ...past[i],
    ...(old.length > 0 ? await read(w, old[0], old[old.length - 1]) : []),
    ...(days.includes(today) ? await read(w, today, today) : [])
  ]));
  return { qualities, setups };
}

export async function pushLineMasterToCloud(lines: LineMasterItem[]): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const serialized = lines.map(l => ({
      id: l.id,
      floor: l.floor,
      isActive: l.isActive !== false,
      ...(l.closedOn ? { closedOn: l.closedOn } : {}),
      notes: l.notes || ''
    }));
    await setDoc(
      doc(db, 'app_settings', 'line_master'),
      {
        lines: serialized,
        updatedAt: Date.now()
      },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('pushLineMasterToCloud error:', e);
    return false;
  }
}

/**
 * The ERP has told an Admin where it wants the entries. It is kept beside the line list, which every phone follows already. What was entered
 * today before that follows at once.
 */
export async function saveErpLink(link: ErpLink, lines: LineMasterItem[]): Promise<void> {
  const db = getDb();
  if (!db || !isErpLink(link)) return;
  try {
    const ref = doc(db, 'app_settings', 'line_master');
    const saved = await getDocFromServer(ref);
    const old = saved.data()?.erp;
    if (old?.url === link.url && old?.key === link.key) return;
    if (!saved.exists() && !(await pushLineMasterToCloud(lines))) return;
    await setDoc(ref, { erp: { url: link.url, key: link.key } }, { merge: true });
    setErpLink(link);
    const today = bangladeshIsoDaysAgo(0);
    const midnight = Date.parse(`${today}T00:00:00+06:00`);
    const names: FedCollection[] = ['daily_setups', 'production_entries', 'quality_entries', 'factory_alerts'];
    for (const name of names) {
      const records = collection(db, name);
      const all = await getDocsFromServer(name === 'factory_alerts' ? query(records, where('startTimeMillis', '>=', midnight)) : query(records, where('date', '==', today)));
      await sendToErp(all.docs.map(d => ({ collection: name, id: d.id, data: d.data() })));
    }
  } catch (e) {
    console.warn('saveErpLink error:', e);
  }
}

export async function softDeleteCloudRecord(
  collectionName: 'production_entries' | 'quality_entries',
  docId: string,
  deletedBy: string,
  deleteReason: string
): Promise<boolean> {
  justRead.clear();
  const db = getDb();
  if (!db) return false;
  try {
    const timestamp = Date.now();
    await setDoc(
      doc(db, collectionName, docId),
      {
        isDeleted: true,
        deletedBy,
        deleteReason,
        timestamp
      },
      { merge: true }
    );
    void sendToErp([{ collection: collectionName, id: docId, data: { isDeleted: true, timestamp } }]);
    return true;
  } catch (e) {
    console.warn('softDeleteCloudRecord error:', e);
    return false;
  }
}

/**
 * Saves a stoppage. With `changed` only those fields are written: several people work on one stoppage at the same time,
 * and an older copy on one phone must not undo what another has just saved.
 */
export async function pushIncidentToCloud(inc: IncidentRecord, changed?: Array<keyof IncidentRecord>): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const all: Record<string, unknown> = {
        id: inc.id,
        floor: inc.floor,
        lineId: inc.lineId,
        category: inc.category,
        machineNumber: inc.machineRef || '',
        machineType: inc.machineType || '',
        machineNo: inc.machineNo || '',
        responsible: inc.responsible || '',
        mechanicId: inc.mechanicId || '',
        mechanicName: inc.mechanicName || '',
        repairStartMillis: inc.repairStartMillis || null,
        description: inc.description,
        reportedCause: inc.reportedCause || '',
        impactLevel: inc.impactLevel,
        affectedManpower: inc.affectedManpower,
        startTimeMillis: inc.startTimeMillis,
        acknowledgedTimeMillis: inc.acknowledgedTimeMillis || null,
        acknowledgedBy: inc.acknowledgedBy || null,
        endTimeMillis: inc.endTimeMillis || null,
        resolvedBy: inc.resolvedBy || null,
        resolutionNote: inc.resolutionNote || '',
        status: inc.status,
        reportedBy: inc.reportedBy,
        isDeleted: false
    };
    const wanted = changed && ['id', 'floor', 'lineId', ...changed.map(k => (k === 'machineRef' ? 'machineNumber' : k))];
    await setDoc(doc(db, 'factory_alerts', inc.id), wanted ? Object.fromEntries(wanted.filter(k => k in all).map(k => [k, all[k]])) : all, { merge: true });
    // Another phone may have saved the other fields, so the whole record is read.
    if (erpLink()) void getDoc(doc(db, 'factory_alerts', inc.id)).then(d => sendToErp([{ collection: 'factory_alerts', id: inc.id, data: d.data() || all }])).catch(() => {});
    return true;
  } catch (e) {
    console.warn('pushIncidentToCloud error:', e);
    return false;
  }
}

export async function pushAlertCommentToCloud(c: AlertComment): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await setDoc(doc(db, 'alert_comments', c.id), { ...c });
    return true;
  } catch (err) {
    console.warn('pushAlertCommentToCloud error:', err);
    return false;
  }
}

export async function pushFloorManpowerToCloud(e: FloorManpowerRecord): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const docId = `${e.floor.trim().replace(/ /g, '_')}_${e.date}`;
    await setDoc(doc(db, 'floor_manpower', docId), { ...e }, { merge: true });
    return true;
  } catch (err) {
    console.warn('pushFloorManpowerToCloud error:', err);
    return false;
  }
}

const operatorListDoc = (db: Firestore) => doc(db, 'operator_list', 'all');

/** The names of all operators. One read of the free limit, however many people there are; without a connection the names of last time. */
export function followOperatorList(onList: (list: OperatorList) => void, onProblem?: (text: string) => void): () => void {
  const db = getDb();
  if (!db) return () => {};
  return onSnapshot(operatorListDoc(db), snap => {
    // Nothing on this device yet is not the same as an empty list.
    if (!snap.exists() && snap.metadata.fromCache) return onProblem?.('The list is not on this device yet, and the cloud does not answer. It comes by itself when the connection is back.');
    onList(listFromText(String(snap.data()?.people || '')));
  }, err => {
    console.warn('followOperatorList error:', err);
    onProblem?.(operatorListProblem(err));
  });
}

const operatorListProblem = (err: unknown): string => {
  const code = (err as { code?: string } | null)?.code;
  if (code === 'permission-denied') return 'The database does not allow this account to use the operator list.';
  if (isLimitError(err)) return "Today's free cloud limit is used up.";
  return 'No answer from the cloud. Check the internet and try again.';
};

/**
 * Changes the list as it is in the cloud at that moment, so two people working on it do not undo each other.
 * Gives back why it was not saved, or null.
 */
export async function changeOperatorList(change: (list: OperatorList) => OperatorList, by: string): Promise<string | null> {
  const db = getDb();
  if (!db) return 'The cloud is not available. Check the internet and try again.';
  if (!navigator.onLine) return 'There is no internet connection. Try again when it is back.';
  try {
    return await runTransaction(db, async t => {
      const snap = await t.get(operatorListDoc(db));
      const list = change(listFromText(String(snap.data()?.people || '')));
      const people = listToText(list);
      if (new TextEncoder().encode(people).length > LARGEST_LIST) return 'The list is too long for one record. Leave out people who have left the factory.';
      t.set(operatorListDoc(db), { people, count: list.size, updatedBy: by, updatedAtMillis: Date.now() });
      return null;
    });
  } catch (err) {
    console.warn('changeOperatorList error:', err);
    return operatorListProblem(err);
  }
}

export async function pushSetupToCloud(setup: LineTargetConfig): Promise<boolean> {
  justRead.clear();
  const db = getDb();
  if (!db) return false;
  try {
    const docId = canonicalSetupDocId(setup);
    const record = {
      id: docId,
      lineId: setup.lineId,
      floor: setup.floor,
      date: setup.date,
      styleNumber: setup.styleNumber,
      itemName: setup.styleNumber,
      targetDailyPcs: setup.dailyTargetPcs,
      targetHourlyPcs: setup.hourlyTargetPcs,
      targetEfficiencyPct: setup.targetEfficiencyPct ?? 75.0,
      smv: setup.smv,
      operatorsCount: setup.operatorsCount,
      machinesCount: setup.machinesCount,
      helpersCount: setup.helpersCount,
      finishingStaffCount: setup.finishingStaffCount ?? 0,
      workingMinutesPerHour: 60,
      includeHelpersInEfficiency: true,
      workingHoursSoFar: setup.workingHoursSoFar,
      totalShiftHours: setup.totalShiftHours,
      ...(setup.jobNo !== undefined
        ? {
            jobNo: setup.jobNo,
            styleNo: setup.styleNo || '',
            orderQty: setup.orderQty || 0,
            inputQty: setup.inputQty || 0,
            earlierOutputQty: setup.earlierOutputQty || 0
          }
        : {}),
      ...(setup.jobs ? { jobs: setup.jobs } : {}),
      ...(setup.nextJob !== undefined ? { nextJob: setup.nextJob } : {}),
      snapshotTimestamp: Date.now()
    };
    await setDoc(doc(db, 'daily_setups', docId), record, { merge: true });
    void sendToErp([{ collection: 'daily_setups', id: docId, data: record }]);
    return true;
  } catch (e) {
    console.warn('pushSetupToCloud error:', e);
    return false;
  }
}

export async function purgeAllDemoAlertsFromCloud(): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  let totalDeleted = 0;
  try {
    const snap = await getDocs(collection(db, 'factory_alerts'));
    // Only demo records. Real stoppages are history and stay, however old they are.
    const docsToDelete = snap.docs.filter(d => {
      const data = d.data();
      if (data.isDemo === true) return true;
      if (d.id.startsWith('demo-') || d.id.startsWith('inc-demo-')) return true;
      if (String(data.reportedBy || '').toLowerCase().includes('demo')) return true;
      return false;
    });

    for (let i = 0; i < docsToDelete.length; i += 400) {
      const chunk = docsToDelete.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach(d => batch.delete(d.ref));
      await batch.commit();
      totalDeleted += chunk.length;
    }
    console.log(`[firebaseLiveSync] Purged ${totalDeleted} demo alerts from cloud.`);
  } catch (e) {
    console.warn('Failed purging demo alerts from cloud:', e);
  }
  return totalDeleted;
}

export async function purgeAllOperationalCloudRecords(): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  await forgetOnDevice();
  const collectionsToPurge = [
    'production_entries',
    'quality_entries',
    'factory_alerts',
    'daily_setups',
    'weekly_quality'
  ];
  let totalDeleted = 0;

  for (const colName of collectionsToPurge) {
    try {
      const snap = await getDocs(collection(db, colName));
      const docs = snap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const chunk = docs.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach(d => batch.delete(d.ref));
        await batch.commit();
        if (colName !== 'weekly_quality') {
          await sendToErp(chunk.map(d => ({ collection: colName as FedCollection, id: d.id, data: { ...d.data(), isDeleted: true, timestamp: Date.now(), snapshotTimestamp: Date.now() } })));
        }
        totalDeleted += chunk.length;
      }
    } catch (e) {
      console.warn(`Failed purging ${colName}:`, e);
    }
  }
  return totalDeleted;
}

/** Admin: which entry modules and lines a person may use (null = role defaults / all lines). */
export async function updateCloudUserAccess(
  userId: string,
  access: { permissions: string[] | null; allowedLines: string[] | null; alertLines: string[] | null },
  by: string
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await setDoc(
      doc(db, 'users', userId),
      { permissions: access.permissions, allowedLines: access.allowedLines, alertLines: access.alertLines, accessUpdatedBy: by, updatedAtMillis: Date.now() },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('updateCloudUserAccess error:', e);
    return false;
  }
}

/** Admin: correct a person's designation, department, role and floor (e.g. registered under the wrong one). */
export async function updateCloudUserProfile(userId: string, fields: Record<string, string>, by: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await setDoc(doc(db, 'users', userId), { ...fields, profileUpdatedBy: by, updatedAtMillis: Date.now() }, { merge: true });
    return true;
  } catch (e) {
    console.warn('updateCloudUserProfile error:', e);
    return false;
  }
}

/** Admin: block (no access at all, reversible) or unblock a person. */
export async function setCloudUserBlocked(userId: string, blocked: boolean, by: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await setDoc(
      doc(db, 'users', userId),
      { accountStatus: blocked ? 'SUSPENDED' : 'APPROVED', isActive: !blocked, blockedBy: blocked ? by : '', updatedAtMillis: Date.now() },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('setCloudUserBlocked error:', e);
    return false;
  }
}

/** Admin: reset an employee's password using a secondary in-memory Firebase Auth instance (keeps Admin signed in and never stores plaintext passwords in Firestore). */
export async function resetEmployeePasswordByAdmin(
  userId: string,
  newPassword: string,
  currentAuthVersion = 1,
  oldFirebaseUid?: string,
  by = 'Admin'
): Promise<{ ok: boolean; message: string; newUid?: string; authVersion?: number }> {
  const db = getDb();
  const secAuth = getSecondaryFirebaseAuth();
  if (!db || !secAuth) {
    return { ok: false, message: 'Cloud service is not available. Check the internet connection.' };
  }
  const cleanId = userId.trim().replace(/\//g, '_');
  const cleanPw = newPassword.trim();
  if (cleanPw.length < 6) {
    return { ok: false, message: 'New password must be at least 6 characters long.' };
  }

  let newUid = '';
  let usedVersion = Math.max(2, (Number(currentAuthVersion) || 1) + 1);
  let createdOk = false;
  let lastErr: any = null;

  for (let v = usedVersion; v <= usedVersion + 12; v++) {
    try {
      const cred = await createUserWithEmailAndPassword(secAuth, employeeEmail(cleanId, v), cleanPw);
      newUid = cred.user.uid;
      usedVersion = v;
      createdOk = true;
      await firebaseSignOut(secAuth).catch(() => {});
      break;
    } catch (err: any) {
      lastErr = err;
      if (String(err?.code || '') === 'auth/email-already-in-use') {
        continue;
      }
      return { ok: false, message: `Could not create new login (${err?.code || 'error'}).` };
    }
  }

  if (!createdOk || !newUid) {
    return { ok: false, message: `Could not reset password (${lastErr?.code || 'limit reached'}).` };
  }

  try {
    const now = Date.now();
    await setDoc(
      doc(db, 'users', cleanId),
      {
        firebaseUid: newUid,
        authVersion: usedVersion,
        password: '',
        passwordResetBy: by,
        passwordResetAtMillis: now,
        updatedAtMillis: now
      },
      { merge: true }
    );
    if (oldFirebaseUid && oldFirebaseUid !== newUid) {
      try {
        await deleteDoc(doc(db, 'auth_bindings', oldFirebaseUid));
      } catch {}
    }
    await setDoc(
      doc(db, 'auth_bindings', newUid),
      {
        uid: newUid,
        firebaseUid: newUid,
        employeeId: cleanId,
        email: employeeEmail(cleanId, usedVersion),
        boundAtMillis: now,
        updatedAtMillis: now
      },
      { merge: true }
    );
    return {
      ok: true,
      message: `New password set for Employee ID ${cleanId}. They can sign in immediately with this password.`,
      newUid,
      authVersion: usedVersion
    };
  } catch (e: any) {
    console.warn('resetEmployeePasswordByAdmin Firestore update error:', e);
    return { ok: false, message: 'Password created, but could not update Firestore user record. Check permissions.' };
  }
}

/** Admin: delete a person. Their record, sign-in link, and legacy request docs are removed so they can re-register cleanly. */
export async function deleteCloudUser(userId: string, firebaseUid?: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const cleanId = userId.trim().replace(/\//g, '_');
  try {
    await deleteDoc(doc(db, 'users', cleanId));
  } catch (e) {
    console.warn('deleteCloudUser error:', e);
    return false;
  }
  if (firebaseUid) {
    try { await deleteDoc(doc(db, 'auth_bindings', firebaseUid)); } catch {}
  }
  try { await deleteDoc(doc(db, 'registration_requests', `REG_${cleanId}`)); } catch {}
  try { await deleteDoc(doc(db, 'registration_requests', `reg_${cleanId}`)); } catch {}
  try { await deleteDoc(doc(db, 'admin_notifications', `NOTIF_REG_${cleanId}`)); } catch {}
  return true;
}

export async function approveCloudUserRegistration(
  userId: string,
  approvedBy: string
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const clean = userId.trim().replace(/\//g, '_');
    const now = Date.now();
    await setDoc(
      doc(db, 'users', clean),
      {
        id: clean,
        employeeId: clean,
        password: '',
        accountStatus: 'APPROVED',
        isActive: true,
        rejectionReason: '',
        approvedBy,
        approvedAtMillis: now,
        updatedAtMillis: now
      },
      { merge: true }
    );
    await setDoc(
      doc(db, 'registration_requests', `reg_${clean}`),
      {
        id: `reg_${clean}`,
        employeeId: clean,
        status: 'APPROVED',
        reviewedBy: approvedBy,
        reviewedAtMillis: now
      },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('approveCloudUserRegistration error:', e);
    return false;
  }
}

export async function rejectCloudUserRegistration(
  userId: string,
  reason: string
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const clean = userId.trim().replace(/\//g, '_');
    const now = Date.now();
    await setDoc(
      doc(db, 'users', clean),
      {
        id: clean,
        employeeId: clean,
        password: '',
        accountStatus: 'REJECTED',
        isActive: false,
        rejectionReason: reason || 'Rejected by Administrator',
        updatedAtMillis: now
      },
      { merge: true }
    );
    await setDoc(
      doc(db, 'registration_requests', `reg_${clean}`),
      {
        id: `reg_${clean}`,
        employeeId: clean,
        status: 'REJECTED',
        rejectionReason: reason || 'Rejected by Administrator',
        reviewedAtMillis: now
      },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('rejectCloudUserRegistration error:', e);
    return false;
  }
}

export async function approveCloudDeviceOrTvRequest(
  userId: string,
  deviceId: string,
  deviceName: string,
  approvedBy: string
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    const clean = userId.trim().replace(/\//g, '_');
    const now = Date.now();
    const sessionId = `WEB-APPROVED-${now}`;
    await setDoc(
      doc(db, 'users', clean),
      {
        id: clean,
        employeeId: clean,
        name: clean === 'tv_display' ? 'Factory Floor Smart TV' : clean,
        password: '',
        accountStatus: 'APPROVED',
        isActive: true,
        authorizedDeviceId: deviceId,
        authorizedDeviceName: deviceName,
        activeSessionId: sessionId,
        approvedDevices: [
          {
            deviceId,
            deviceName,
            approvedAtMillis: now,
            approvedBy,
            lastActiveMillis: now
          }
        ],
        rejectionReason: '',
        approvedBy,
        approvedAtMillis: now,
        updatedAtMillis: now
      },
      { merge: true }
    );
    const reqId = `devreq_${clean}_${deviceId.replace(/\//g, '_')}`;
    await setDoc(
      doc(db, 'device_approval_requests', reqId),
      {
        id: reqId,
        employeeId: clean,
        deviceId,
        deviceName,
        status: 'APPROVED',
        reviewedBy: approvedBy,
        reviewedAtMillis: now
      },
      { merge: true }
    );
    return true;
  } catch (e) {
    console.warn('approveCloudDeviceOrTvRequest error:', e);
    return false;
  }
}


