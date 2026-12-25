import React, { useState, useRef } from 'react';
import { UserAccount } from '../types';
import {
  signInWebEmployee,
  createWebEmployeeAccount,
  deleteCurrentAuthUser,
  sendOwnerPasswordReset,
  fetchOwnUserRecord,
  whyNoCloud,
  bootstrapOwnerAdminRecord,
  bindFirebaseUidToEmployee,
  submitWebRegistration,
  signOutWebCloudSession,
  setDemoSession
} from '../services/firebaseLiveSync';
import { limitResetText } from '../services/cloudWatch';
import { useErpSignIn, type ErpSignInAnswer } from '../services/erpFrame';
import { accountFromRecord, saveSessionCache } from '../services/sessionUser';
import { DESIGNATIONS, FLOOR_CHOICES } from '../data/designations';
import {
  CLIENT_DEMO_ID,
  CLIENT_DEMO_PASS,
  isClientDemoUrl,
  matchesClientDemoCredentials,
  createClientDemoAccount,
  getUpworkUrl
} from '../data/clientDemo';

interface LoginViewProps {
  // Kept for compatibility with the caller. Sign-in is checked by Firebase, never against these.
  users?: UserAccount[];
  /** Why a saved sign-in could not be used, shown once on the login screen. */
  notice?: string;
  onLogin: (user: UserAccount) => void;
  onUpdateAdmin?: (newAdmin: UserAccount) => void;
}

/** Same designations, departments, roles and floor rules as the Android app (DesignationPolicy). */




const OWNER_EMPLOYEE_ID = '1015198';

import { NflLogo } from './NflLogo';

const Icon: React.FC<{ d: string; size?: number }> = ({ d, size = 22 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

const ICON = {
  id: 'M5.5 5h13A2.5 2.5 0 0 1 21 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-10A2.5 2.5 0 0 1 5.5 5zM9 12a2 2 0 1 0 0-.01M5.8 17c.6-1.7 1.8-2.4 3.2-2.4s2.6.7 3.2 2.4M14.5 10h4M14.5 13.5h4',
  lock: 'M7.5 10.5h9a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 10.5V8a4 4 0 0 1 8 0v2.5',
  eye: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  eyeOff: 'M2 12s3.6-6.5 10-6.5c2 0 3.7.6 5.1 1.4M22 12s-3.6 6.5-10 6.5c-2 0-3.7-.6-5.1-1.4M4 4l16 16',
  login: 'M10 17l5-5-5-5M15 12H3M13 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6',
  addUser: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M19 8v6M16 11h6',
  user: 'M12 11.5a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2zM4.5 20c.7-4 3.6-6 7.5-6s6.8 2 7.5 6',
  badge: 'M3 8h18v11H3zM9 8V5h6v3M3 13h18',
  back: 'M19 12H5M11 6l-6 6 6 6',
  bars: 'M6 20V11M12 20V4M18 20v-6',
  verified: 'M12 2.8l2.4 1.7 2.9-.1 1 2.7 2.3 1.8-.9 2.8.9 2.8-2.3 1.8-1 2.7-2.9-.1L12 21.2l-2.4-1.7-2.9.1-1-2.7-2.3-1.8.9-2.8-.9-2.8 2.3-1.8 1-2.7 2.9.1zM8.5 12.2l2.4 2.4 4.6-4.9',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  sync: 'M20 11a8 8 0 0 0-14-4M4 4v4h4M4 13a8 8 0 0 0 14 4M20 20v-4h-4'
};

const fieldStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, background: 'var(--nfl-field)', border: '1.5px solid var(--nfl-border)',
  borderRadius: 13, padding: '0 12px', height: 46, width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box'
};
const bareInput: React.CSSProperties = {
  flex: 1, minWidth: 0, width: '100%', maxWidth: '100%', background: 'transparent', border: 0, outline: 'none',
  color: 'var(--nfl-text)', fontSize: 14.5, height: '100%', boxSizing: 'border-box'
};

/** A field with a left icon, like the Android app. Password fields get an eye button. */
const Field: React.FC<{
  icon: string; value: string; placeholder: string; onChange: (v: string) => void;
  type?: 'text' | 'password' | 'email'; autoComplete?: string;
  id?: string; name?: string;
}> = ({ icon, value, placeholder, onChange, type = 'text', autoComplete = 'off', id, name }) => {
  const [show, setShow] = useState(false);
  const [focus, setFocus] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const isPassword = type === 'password';
  return (
    <div style={{ ...fieldStyle, borderColor: focus ? 'var(--nfl-action)' : 'var(--nfl-border)', boxShadow: focus ? '0 0 0 3px rgba(35,104,201,.14)' : 'none' }}>
      <span style={{ color: focus ? 'var(--nfl-action)' : 'var(--nfl-text-3)', display: 'grid', flexShrink: 0 }}><Icon d={icon} size={19} /></span>
      <input
        ref={inputRef}
        id={id}
        name={name}
        type={isPassword ? (show ? 'text' : 'password') : type}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={e => onChange(e.target.value)}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        style={bareInput}
      />
      {isPassword && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={show ? 'Hide password' : 'Show password'}
          onClick={() => {
            setShow(v => !v);
            setTimeout(() => inputRef.current?.focus(), 50);
          }}
          style={{ background: 'none', border: 0, color: 'var(--nfl-text-3)', cursor: 'pointer', display: 'grid', padding: 4, borderRadius: 8, flexShrink: 0 }}
        >
          <Icon d={show ? ICON.eyeOff : ICON.eye} size={19} />
        </button>
      )}
    </div>
  );
};

const primaryBtn: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 46, width: '100%', maxWidth: '100%',
  boxSizing: 'border-box', border: 0, borderRadius: 13, background: 'var(--nfl-action)', color: '#fff',
  fontSize: 14.5, fontWeight: 800, cursor: 'pointer', padding: '0 12px',
  boxShadow: '0 5px 14px rgba(7,85,245,.25)'
};
const outlineBtn: React.CSSProperties = {
  ...primaryBtn, background: 'var(--nfl-card)', color: 'var(--nfl-action-ink)', border: '1.8px solid var(--nfl-action)', boxShadow: 'none'
};

const Tile: React.FC<{ color: string; icon: string; label: string }> = ({ color, icon, label }) => (
  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, textAlign: 'center', padding: '0 3px' }}>
    <span style={{ width: 38, height: 38, borderRadius: 10, display: 'grid', placeItems: 'center', color: '#fff', background: color }}>
      <Icon d={icon} size={20} />
    </span>
    <b style={{ fontSize: 10, fontWeight: 600, color: '#E2E8F0', lineHeight: 1.2 }}>{label}</b>
  </div>
);

const Message: React.FC<{ kind: 'error' | 'info' | 'success'; text: string }> = ({ kind, text }) => (
  <div style={{
    background: kind === 'error' ? 'var(--nfl-critical-bg)' : kind === 'success' ? 'var(--nfl-success-bg)' : 'var(--nfl-warning-bg)',
    border: `1px solid ${kind === 'error' ? 'var(--nfl-critical-line)' : kind === 'success' ? 'var(--nfl-success-line)' : 'var(--nfl-warning-line)'}`,
    color: kind === 'error' ? 'var(--nfl-critical-text)' : kind === 'success' ? 'var(--nfl-success-text)' : 'var(--nfl-warning-text)',
    borderRadius: 11, padding: '9px 12px', fontSize: 12.5, lineHeight: 1.4, wordBreak: 'break-word', boxSizing: 'border-box', width: '100%'
  }}>{text}</div>
);

export const LoginView: React.FC<LoginViewProps> = ({ onLogin, notice }) => {
  const isDemoLink = isClientDemoUrl();
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER' | 'FORGOT'>('LOGIN');
  // Pre-filled with DEMO / demo1234 when opened via the Client Demo link (/demo/ or ?demo=client).
  const [usernameInput, setUsernameInput] = useState(() => (isDemoLink ? CLIENT_DEMO_ID : ''));
  const [passwordInput, setPasswordInput] = useState(() => (isDemoLink ? CLIENT_DEMO_PASS : ''));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(notice ?? null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [forgotEmail, setForgotEmail] = useState('');
  const [busy, setBusy] = useState(false);

  const [regName, setRegName] = useState('');
  const [regId, setRegId] = useState('');
  const [regDesignation, setRegDesignation] = useState('Production Supervisor');
  const [regFloor, setRegFloor] = useState<string>('SEW_2');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');

  const handleEnterClientDemo = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMessage(null);
    setInfoMessage(null);
    // The demo shows made-up figures only. It signs out of the cloud, so it can never read the factory's records.
    await signOutWebCloudSession().catch(() => {});
    setDemoSession(true);
    const demoAccount = createClientDemoAccount();
    setBusy(false);
    onLogin(demoAccount);
  };

  const signIn = async (idOrEmail: string, password: string): Promise<ErpSignInAnswer> => {
    const refuse = (refused: string, show = setErrorMessage): ErpSignInAnswer => { show(refused); return { refused }; };
    if (busy) return { refused: 'A sign-in is already running.' };
    const input = idOrEmail.trim();
    if (!input || !password.trim()) return refuse('Enter your Employee ID and password.');
    if (matchesClientDemoCredentials(input, password)) {
      await handleEnterClientDemo();
      return { user: createClientDemoAccount().name };
    }
    setBusy(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const signedIn = await signInWebEmployee(input, password);
      if (!signedIn.ok) {
        return refuse(signedIn.message);
      }
      const ownerStyle = input.includes('@');
      const employeeId = ownerStyle ? OWNER_EMPLOYEE_ID : input;
      const uid = signedIn.user.uid;
      let rec = await fetchOwnUserRecord(employeeId);
      if (rec === undefined) {
        const cause = await whyNoCloud();
        await signOutWebCloudSession();
        return refuse(cause === 'limit'
          ? `Today's free cloud limit is used up, so nobody can sign in now. Your internet and password are fine. Try again after ${limitResetText()}.`
          : 'Could not reach the server. Check the internet and try again.');
      }
      if (rec === null && ownerStyle) {
        rec = await bootstrapOwnerAdminRecord(uid, signedIn.user.email || '');
      }
      if (!rec) {
        await signOutWebCloudSession();
        return refuse(`No registration was found for Employee ID ${employeeId}. Register first, then wait for Admin approval.`);
      }
      if (rec.firebaseUid && rec.firebaseUid !== uid) {
        await signOutWebCloudSession();
        return refuse('This password belongs to an older or replaced login. Please use your new password or ask the Administrator to reset it.');
      }
      const status = String(rec.accountStatus || '');
      if (status === 'PENDING_APPROVAL') {
        await signOutWebCloudSession();
        return refuse('Your account is waiting for Admin approval. You can sign in after you are approved.', setInfoMessage);
      }
      if (status !== 'APPROVED' || rec.isActive === false) {
        await signOutWebCloudSession();
        return refuse('This account is not approved or is not active. Please contact the Administrator.');
      }
      const bound = await bindFirebaseUidToEmployee(uid, String(rec.id || employeeId), signedIn.user.email || '');
      if (!bound) {
        await signOutWebCloudSession();
        return refuse('Could not link this sign-in to your Employee ID. Please contact the Administrator.');
      }
      setPasswordInput('');
      const account = accountFromRecord(rec, employeeId);
      saveSessionCache(uid, account);
      onLogin(account);
      return { user: account.name };
    } catch (err: any) {
      return refuse(err?.message ? String(err.message) : 'Could not sign in. Check the internet connection.');
    } finally {
      setBusy(false);
    }
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void signIn(usernameInput, passwordInput);
  };
  useErpSignIn(signIn);

  const openForgotMode = () => {
    setErrorMessage(null);
    setInfoMessage(null);
    setSuccessMessage(null);
    if (usernameInput.trim().includes('@')) {
      setForgotEmail(usernameInput.trim());
    }
    setMode('FORGOT');
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setSuccessMessage(null);
    const input = forgotEmail.trim();
    if (!input.includes('@')) {
      setErrorMessage('Please enter a valid Administrator email address (e.g. name@gmail.com). Employee accounts must be reset by the Administrator.');
      return;
    }
    setBusy(true);
    const res = await sendOwnerPasswordReset(input);
    setBusy(false);
    if (res.ok) {
      setSuccessMessage(res.message);
    } else {
      setErrorMessage(res.message);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const id = regId.trim();
    const name = regName.trim();
    const pw = regPassword.trim();
    if (name.length < 2) return setErrorMessage('Please enter your full name (at least 2 characters).');
    if (!/^[A-Za-z0-9_-]{2,24}$/.test(id)) return setErrorMessage('Employee ID must contain only letters, numbers, hyphens or underscores.');
    if (id === OWNER_EMPLOYEE_ID || id.toLowerCase() === 'admin') {
      return setErrorMessage(`Employee ID ${id} is reserved for system administration and cannot be registered.`);
    }
    if (pw.length < 6) return setErrorMessage('Password must be at least 6 characters long.');
    if (pw !== regConfirm.trim()) return setErrorMessage('Password and Confirm Password do not match.');
    const d = DESIGNATIONS.find(x => x.name === regDesignation) || DESIGNATIONS[DESIGNATIONS.length - 1];
    let physical: string | 'FINISHING' = regFloor;
    let scopeName: string = regFloor;
    let scopeDisplay: string = FLOOR_CHOICES.find(f => f.key === regFloor)?.label || 'Sew 2';
    if (d.scope === 'FINISHING') { physical = 'FINISHING'; scopeName = 'FINISHING'; scopeDisplay = 'Finishing'; }
    else if (d.scope === 'ALL') { scopeName = 'ALL'; scopeDisplay = 'All Floor'; }
    setBusy(true);
    setErrorMessage(null);
    setInfoMessage(null);
    setSuccessMessage(null);
    try {
      const created = await createWebEmployeeAccount(id, pw);
      if (!created.ok) {
        setErrorMessage(created.message);
        return;
      }
      const sent = await submitWebRegistration({
        employeeId: id, name, designationName: d.name, department: d.department, role: d.role,
        physicalFloor: physical, scopeName, scopeDisplay, authVersion: created.authVersion || 1
      });
      if (!sent.ok) {
        // Roll back newly created temporary Firebase Auth user if Firestore rejected duplicate Employee ID
        if (created.isNewlyCreated) {
          await deleteCurrentAuthUser();
        }
        await signOutWebCloudSession();
        setErrorMessage(sent.message);
        return;
      }
      await signOutWebCloudSession();
      setSuccessMessage(sent.message);
      setUsernameInput(id);
      setRegName(''); setRegId(''); setRegPassword(''); setRegConfirm('');
      setMode('LOGIN');
    } finally {
      setBusy(false);
    }
  };

  const d = DESIGNATIONS.find(x => x.name === regDesignation);
  const bg = `${import.meta.env.BASE_URL}login-bg.jpg`;
  const selectStyle: React.CSSProperties = {
    ...fieldStyle, width: '100%', maxWidth: '100%', boxSizing: 'border-box',
    color: 'var(--nfl-text)', fontSize: 14.5, outline: 'none', appearance: 'auto'
  };
  React.useEffect(() => {
    if (!isDemoLink) {
      try {
        sessionStorage.removeItem('nfl_client_demo_active');
      } catch {}
    }
  }, [isDemoLink]);

  const showDemoBrand = isDemoLink;

  return (
    <div style={{ minHeight: '100dvh', width: '100%', maxWidth: '100vw', background: 'var(--nfl-login)', position: 'relative', overflowX: 'hidden', boxSizing: 'border-box' }}>
      <div style={{
        position: 'absolute', left: 0, right: 0, top: 0, height: 'clamp(140px, 28vh, 250px)',
        background: `linear-gradient(180deg, rgba(8,13,24,.2), rgba(8,13,24,.53), rgba(8,13,24,.93), var(--nfl-login)), url(${bg}) center/cover no-repeat`
      }} />
      <div style={{
        position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        padding: '18px 14px 20px', minHeight: '100dvh', width: '100%', boxSizing: 'border-box'
      }}>
        <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--nfl-card)', boxShadow: '0 6px 18px rgba(0,0,0,.45)', display: 'grid', placeItems: 'center', overflow: 'hidden', flexShrink: 0 }}>
          <NflLogo size={54} demoMode={showDemoBrand} />
        </div>
        <div style={{ fontSize: 'clamp(22px, 6.2vw, 28px)', fontWeight: 900, letterSpacing: 1, color: '#fff', margin: '10px 0 14px', lineHeight: 1 }}>
          {showDemoBrand ? 'DEMO' : 'NFL'} <span style={{ color: 'var(--nfl-login-ink)' }}>LIVE</span>
        </div>

        <div style={{
          width: '100%', maxWidth: 376, background: 'var(--nfl-card)', borderRadius: 20, padding: '18px 16px',
          boxShadow: '0 14px 38px rgba(0,0,0,.55)', color: 'var(--nfl-text)', boxSizing: 'border-box', overflow: 'hidden'
        }}>
          {mode === 'LOGIN' ? (
            <form onSubmit={handleLoginSubmit} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 11, width: '100%', boxSizing: 'border-box' }} autoComplete="off">
              {showDemoBrand && (
                <div style={{
                  background: 'linear-gradient(135deg, #14284A 0%, #1D4ED8 100%)',
                  color: '#fff',
                  borderRadius: 14,
                  padding: '12px 13px',
                  boxShadow: '0 6px 16px rgba(29,78,216,.25)',
                  border: '1px solid rgba(96,165,250,.45)',
                  boxSizing: 'border-box',
                  width: '100%'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 5, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 10.5, fontWeight: 900, letterSpacing: 0.6, textTransform: 'uppercase', background: 'var(--nfl-weak-fill)', color: '#FFFFFF', padding: '2px 7px', borderRadius: 999 }}>
                      Client Demo Edition
                    </span>
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: '#93C5FD' }}>
                      Firebase Connected
                    </span>
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 4 }}>
                    Pre-Built Client Credentials (Read-Only Entry Preview)
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12, background: 'rgba(255,255,255,.12)', padding: '6px 9px', borderRadius: 9, marginBottom: 8 }}>
                    <span>ID: <b style={{ color: '#FDE047', fontFamily: 'monospace', fontSize: 12.5 }}>{CLIENT_DEMO_ID}</b></span>
                    <span>•</span>
                    <span>Password: <b style={{ color: '#FDE047', fontFamily: 'monospace', fontSize: 12.5 }}>{CLIENT_DEMO_PASS}</b></span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={handleEnterClientDemo}
                      style={{
                        flex: 1,
                        minWidth: 130,
                        background: 'var(--nfl-good-fill)',
                        color: '#FFFFFF',
                        border: 0,
                        borderRadius: 9,
                        padding: '7px 9px',
                        fontSize: 12,
                        fontWeight: 900,
                        cursor: 'pointer'
                      }}
                    >
                      1-Click Enter Live Demo
                    </button>
                    <a
                      href={getUpworkUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        background: 'var(--nfl-good-fill)',
                        color: '#fff',
                        textDecoration: 'none',
                        borderRadius: 9,
                        padding: '7px 10px',
                        fontSize: 11.5,
                        fontWeight: 900,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4
                      }}
                    >
                      Hire on Upwork
                    </a>
                  </div>
                </div>
              )}
              <Field id="login_employee_id" name="username" icon={ICON.id} value={usernameInput} placeholder="Employee ID" autoComplete="username" onChange={v => { setUsernameInput(v); setErrorMessage(null); setSuccessMessage(null); }} />
              <Field id="login_password" name="password" icon={ICON.lock} type="password" autoComplete="current-password" value={passwordInput} placeholder="Password" onChange={v => { setPasswordInput(v); setErrorMessage(null); setSuccessMessage(null); }} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: isDemoLink ? 'space-between' : 'flex-end', gap: 8, flexWrap: 'wrap', width: '100%' }}>
                {isDemoLink && (
                  <button
                    type="button"
                    onClick={() => {
                      setUsernameInput(CLIENT_DEMO_ID);
                      setPasswordInput(CLIENT_DEMO_PASS);
                      setErrorMessage(null);
                    }}
                    style={{ background: 'none', border: 0, color: 'var(--nfl-good-fill)', fontWeight: 800, fontSize: 11.5, textAlign: 'left', cursor: 'pointer', padding: 0 }}
                  >
                    Fill Demo (DEMO / demo1234)
                  </button>
                )}
                <button type="button" onClick={openForgotMode} style={{ background: 'none', border: 0, color: 'var(--nfl-action-ink)', fontWeight: 700, fontSize: 12.5, textAlign: 'right', cursor: 'pointer', padding: '2px 0' }}>Forgot password?</button>
              </div>
              {successMessage && <Message kind="success" text={successMessage} />}
              {infoMessage && <Message kind="info" text={infoMessage} />}
              {errorMessage && <Message kind="error" text={errorMessage} />}
              <button type="submit" disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.65 : 1 }}>
                <Icon d={ICON.login} size={19} /> <span>{busy ? 'Checking...' : 'Sign In'}</span>
              </button>
              <button type="button" style={outlineBtn} onClick={() => { setMode('REGISTER'); setErrorMessage(null); setInfoMessage(null); setSuccessMessage(null); }}>
                <Icon d={ICON.addUser} size={19} /> <span>New Employee? Create Account</span>
              </button>
            </form>
          ) : mode === 'FORGOT' ? (
            <form onSubmit={handleForgotSubmit} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 11, width: '100%', boxSizing: 'border-box' }} autoComplete="off">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '-4px 0 2px' }}>
                <button type="button" aria-label="Back to Sign In" onClick={() => { setMode('LOGIN'); setErrorMessage(null); setInfoMessage(null); setSuccessMessage(null); }}
                  style={{ background: 'none', border: 0, color: 'var(--nfl-text)', cursor: 'pointer', display: 'grid', padding: 6, borderRadius: 9 }}>
                  <Icon d={ICON.back} size={20} />
                </button>
                <div>
                  <b style={{ display: 'block', fontSize: 15 }}>Reset Password</b>
                  <small style={{ color: 'var(--nfl-text-3)', fontSize: 11 }}>Employee &amp; Administrator recovery</small>
                </div>
              </div>

              <div style={{ background: 'var(--nfl-info-bg)', border: '1px solid var(--nfl-info-line)', borderRadius: 12, padding: '10px 12px', fontSize: 12, color: 'var(--nfl-info-text)', lineHeight: 1.45 }}>
                <b style={{ display: 'block', marginBottom: 4 }}>For Employees (Employee ID):</b>
                Employee accounts do not use email. Ask your Administrator to open <b>Admin → Users → Access → Reset Password</b> to set a new password for your Employee ID immediately.
              </div>

              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--nfl-text-2)', marginTop: 2 }}>
                For Administrator (Email Reset Link):
              </div>
              <Field
                id="forgot_admin_email"
                name="email"
                type="email"
                icon={ICON.user}
                value={forgotEmail}
                placeholder="Enter Administrator email address"
                autoComplete="email"
                onChange={v => { setForgotEmail(v); setErrorMessage(null); setSuccessMessage(null); }}
              />
              {successMessage && <Message kind="success" text={successMessage} />}
              {errorMessage && <Message kind="error" text={errorMessage} />}
              <button type="submit" disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.65 : 1 }}>
                {busy ? 'Sending...' : 'Send Password Reset Email'}
              </button>
              <button type="button" style={outlineBtn} onClick={() => { setMode('LOGIN'); setErrorMessage(null); setSuccessMessage(null); }}>
                Back to Sign In
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegisterSubmit} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10, width: '100%', boxSizing: 'border-box' }} autoComplete="off">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '-4px 0 2px' }}>
                <button type="button" aria-label="Back to Sign In" onClick={() => { setMode('LOGIN'); setErrorMessage(null); }}
                  style={{ background: 'none', border: 0, color: 'var(--nfl-text)', cursor: 'pointer', display: 'grid', padding: 6, borderRadius: 9 }}>
                  <Icon d={ICON.back} size={20} />
                </button>
                <div>
                  <b style={{ display: 'block', fontSize: 15 }}>Employee Registration</b>
                  <small style={{ color: 'var(--nfl-text-3)', fontSize: 11 }}>Create your official account for approval</small>
                </div>
              </div>
              <Field icon={ICON.user} value={regName} placeholder="Enter your full official name" onChange={v => { setRegName(v); setErrorMessage(null); }} />
              <Field icon={ICON.id} value={regId} placeholder="Enter official Employee ID" onChange={v => { setRegId(v); setErrorMessage(null); }} />
              <select value={regDesignation} onChange={e => setRegDesignation(e.target.value)} style={selectStyle}>
                {DESIGNATIONS.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}
              </select>
              {d && d.scope === null ? (
                <>
                  <select value={regFloor} onChange={e => setRegFloor(e.target.value as string)} style={selectStyle}>
                    {FLOOR_CHOICES.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
                  </select>
                  <div style={{ fontSize: 11, color: 'var(--nfl-text-3)', margin: '-4px 4px 0' }}>
                    Department: <b style={{ color: 'var(--nfl-text)' }}>{d.department}</b>
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 11, color: 'var(--nfl-text-3)', margin: '0 4px' }}>
                  Department: <b style={{ color: 'var(--nfl-text)' }}>{d?.department}</b> · Auto-Scope: {d?.scope === 'ALL' ? 'All Floor' : 'Finishing'}
                </div>
              )}
              <Field id="reg_password" name="new-password" icon={ICON.lock} type="password" autoComplete="new-password" value={regPassword} placeholder="At least 6 characters" onChange={v => { setRegPassword(v); setErrorMessage(null); }} />
              <Field id="reg_confirm" name="confirm-password" icon={ICON.lock} type="password" autoComplete="new-password" value={regConfirm} placeholder="Re-enter password" onChange={v => { setRegConfirm(v); setErrorMessage(null); }} />
              {errorMessage && <Message kind="error" text={errorMessage} />}
              <button type="submit" disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.65 : 1 }}>
                {busy ? 'Sending...' : 'Submit Registration for Approval'}
              </button>
              <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--nfl-text-3)' }}>You get no access until an Administrator approves you.</div>
            </form>
          )}
        </div>

        <div style={{
          width: '100%', maxWidth: 376, marginTop: 14, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
          background: 'rgba(12,37,86,.65)', border: '1px solid rgba(30,58,138,.45)', borderRadius: 15, padding: '10px 6px',
          boxSizing: 'border-box'
        }}>
          <Tile color="var(--nfl-action)" icon={ICON.bars} label="Production Monitoring" />
          <span style={{ width: 1, alignSelf: 'stretch', margin: '4px 0', background: 'rgba(56,189,248,.25)' }} />
          <Tile color="var(--nfl-action)" icon={ICON.verified} label="Quality Management" />
          <span style={{ width: 1, alignSelf: 'stretch', margin: '4px 0', background: 'rgba(56,189,248,.25)' }} />
          <Tile color="var(--nfl-action)" icon={ICON.gear} label="Operations Control" />
          <span style={{ width: 1, alignSelf: 'stretch', margin: '4px 0', background: 'rgba(56,189,248,.25)' }} />
          <Tile color="var(--nfl-action)" icon={ICON.sync} label="Real-time Data" />
        </div>

        <div style={{ marginTop: 14, fontSize: 10, letterSpacing: 1.8, color: '#94A3B8', textAlign: 'center' }}>{showDemoBrand ? 'DEMO GARMENTS LIMITED' : 'NORTHERN FASHIONS LIMITED'}</div>
        <div style={{ width: 80, height: 3, borderRadius: 2, background: 'var(--nfl-login-ink)', marginTop: 6 }} />
      </div>
    </div>
  );
};
