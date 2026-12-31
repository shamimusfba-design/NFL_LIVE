import React, { useState, useEffect, useMemo, useRef } from 'react';
import { CloudState, isLimitError, limitResetText } from './services/cloudWatch';
import { ManyReads } from './services/cloudShelf';
import {
  FloorId,
  PhysicalFloor,
  PeriodId,
  UserAccount,
  LineTargetConfig,
  MonthlyTargetConfig,
  WeeklyQualityRecord,
  ProductionEntryRecord,
  QualityEntryRecord,
  IncidentRecord,
  LineMasterItem,
  FloorManpowerRecord,
  AlertComment
} from './types';
import {
  ALL_FACTORY_LINES,
  DEPARTMENT_FLOORS,
  SEWING_FLOORS,
  STANDARD_USERS,
  getBangladeshTodayIso,
  floorMatches,
  lineDisplayName,
  qualityKindOf,
  hourLabelOfSlot,
  normalizeHourSlot24h,
  mergeWithSeededWeekly,
  isFinishingUnit
} from './data/masterData';
import { CalculationEngine } from './services/calculationEngine';
import {
  startLiveFirestoreListeners,
  startAlertListeners,
  pushFloorManpowerToCloud,
  pushAlertCommentToCloud,
  updateCloudUserAccess,
  setCloudUserBlocked,
  deleteCloudUser,
  updateCloudUserProfile,
  signOutWebCloudSession,
  restoreWebSession,
  setDemoSession,
  pushProductionToCloud,
  pushQualityToCloud,
  pushIncidentToCloud,
  pushSetupToCloud,
  pushWeeklyQualityToCloud,
  pushMonthlyTargetToCloud,
  findSavedHours,
  startEntryLineListeners,
  followOperatorList,
  changeOperatorList,
  EntryNeeds,
  monthlyKey,
  fetchPastDays,
  fetchIncidentsBetween,
  pushLineMasterToCloud,
  saveErpLink,
  softDeleteCloudRecord,
  canonicalProdDocId,
  canonicalQaDocId,
  purgeAllDemoAlertsFromCloud,
  purgeAllOperationalCloudRecords,
  approveCloudUserRegistration,
  rejectCloudUserRegistration,
  approveCloudDeviceOrTvRequest
} from './services/firebaseLiveSync';
import { DEMO_MODE, switchDemoMode } from './services/demoMode';
import { KEPT_VIEW } from './services/newVersion';
import { goFullScreen, leaveFullScreen, useFullView } from './services/fullView';
import { NewVersion } from './components/NewVersion';
import { demoOperators, demoRecords, demoUsers } from './data/demoData';
import { OperatorList } from './services/operatorList';
import { OperatorListPage } from './components/OperatorListPage';
import { MobileDashboard } from './components/MobileDashboard';
import { TvDesktopDashboard, shownPage } from './components/TvDesktopDashboard';
import { LineStation } from './services/lineTvStats';
import { LineTv, LineTvMode, LineTvPicker, LineTvSlide } from './components/LineTv';
import { IncidentManager } from './components/IncidentManager';
import { EntryForms } from './components/EntryForms';
import { ReportsView } from './components/ReportsView';
import { AdminView } from './components/AdminView';
import { LoginView } from './components/LoginView';
import { NflLogo } from './components/NflLogo';
import { LoadingScreen } from './components/LoadingScreen';
import { formatCommentAgo } from './components/CommentThread';
import { designationFields, formatUserDesignation, resolveCommentDesignation } from './data/designations';
import { QuickEntry } from './components/QuickEntry';
import { SettingsPage, hasDefectList } from './components/EntrySettings';
import { TargetPage, hasUnsavedTargets } from './components/TargetPage';
import { NptPage, NptTab } from './components/NptPage';
import { EndNptDialog, NptEnd, knownMechanics } from './components/NptForm';
import { NptDraft, correctionOf, fieldsOf, isRepair, machineText } from './data/nptData';
import { LineAlertPopups, MyAlerts } from './components/LineAlerts';
import { alertsFor, dutiesOf, isCentral, LineAlert, lineAlerts, TAKEN_TEXT } from './services/lineAlerts';
import { unlockAlarmOnTouch } from './services/alarmSound';
import { IN_ERP, MAIN_ENTRY, NOT_IN_ERP, erpAsksSignOut, erpSignOutDone, useErpFrame } from './services/erpFrame';
import { applySavedLines, withAddedLines } from './services/lineList';
import { ENTRY_MODULES, canUseEntryModule, EntryModuleId } from './data/entryModules';
import { accountFromRecord, saveSessionCache, readSessionCache, clearSessionCache } from './services/sessionUser';
import {
  CLIENT_DEMO_ID,
  CLIENT_DEMO_PASS,
  DEFAULT_UPWORK_URL,
  isClientDemoUser,
  generateRichClientDemoBundle,
  getUpworkUrl,
  setCustomUpworkUrl
} from './data/clientDemo';

const STORAGE_KEYS = {
  LAST_RESET_MS: 'nfl_desktop_last_operational_reset_ms',
  TARGETS: 'nfl_desktop_targets_v1',
  PRODUCTIONS: 'nfl_desktop_productions_v1',
  QUALITIES: 'nfl_desktop_qualities_v1',
  INCIDENTS: 'nfl_desktop_incidents_v1',
  WEEKLY_QUALITY: 'nfl_desktop_weekly_quality_v1',
  MONTHLY_TARGETS: 'nfl_desktop_monthly_targets_v1',
  LINE_MASTER: 'nfl_desktop_line_master_v1'
};

const NO_STAFF: OperatorList = new Map();

const PERIOD_NAME: Record<PeriodId, string> = { Today: 'today', Yesterday: 'yesterday', Week: 'the last 7 days', Month: 'this month' };

/** Firebase gives the whole factory 50,000 free reads a day. Above this many for one period the person decides. */
const ASK_ABOVE_READS = 5000;

/** What is kept for the first moments of the next opening. More days would not fit into the browser's small store. */
const recentOnly = <T extends { date: string }>(list: T[]): T[] => {
  const from = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  return list.filter(r => r.date >= from);
};

/** The line this TV belongs to and its mode, kept in the address: ?line=K1&show=quality&slide=30&at=inline */
function readLineTvAddress(): { lineId: string | null; mode: LineTvMode; slideSec: LineTvSlide; station: LineStation } {
  const q = new URLSearchParams(window.location.search);
  const mode = (q.get('show') || '').toUpperCase();
  return {
    lineId: q.get('line')?.trim().toUpperCase() || null,
    mode: mode === 'PRODUCTION' || mode === 'QUALITY' ? mode : 'BOTH',
    slideSec: q.get('slide') === 'off' ? 0 : q.get('slide') === '60' ? 60 : 30,
    station: q.get('at') === 'inline' ? 'INLINE' : q.get('at') === 'audit' ? 'AUDIT' : 'END'
  };
}

/**
 * People who are called to a line start on their alerts on a phone. That page reads only the problems,
 * so many of them can keep it open all day without using up the free cloud limit.
 */
const startsAtAlerts = (u: UserAccount) => ['SUPERVISOR', 'MECHANIC'].includes(u.role) && dutiesOf(u).length > 0;

/** Target Setting and NPT are pages of their own with their own address, so they can be reloaded, bookmarked and left with the back button. */
type OwnPage = 'targets' | 'npt' | 'npt-entry' | 'npt-report';
const readPageAddress = (): OwnPage | null => {
  const page = new URLSearchParams(window.location.search).get('page');
  return page === 'targets' || page === 'npt' || page === 'npt-entry' || page === 'npt-report' ? page : null;
};

export default function App() {
  const [lineList, setLineList] = useState<LineMasterItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.LINE_MASTER) || '[]');
      if (Array.isArray(saved)) return applySavedLines(ALL_FACTORY_LINES, saved);
    } catch (e) {
      console.warn('Failed to parse line master from storage:', e);
    }
    return ALL_FACTORY_LINES;
  });
  const [users, setUsers] = useState<UserAccount[]>(STANDARD_USERS);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [restoreNotice, setRestoreNotice] = useState<string | undefined>(undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('theme');
      if (q === 'light' || q === 'dark') return q;
      const saved = localStorage.getItem('nfl_theme') || new URLSearchParams(window.location.search).get('defaultTheme');
      return saved === 'dark' ? 'dark' : 'light';
    } catch { return 'light'; }
  });
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    // "only light" / "only dark" tells every browser and TV WebView not to repaint the page in its own dark mode.
    let scheme = document.querySelector('meta[name="color-scheme"]') as HTMLMetaElement | null;
    if (!scheme) { scheme = document.createElement('meta'); scheme.name = 'color-scheme'; document.head.appendChild(scheme); }
    scheme.content = theme === 'light' ? 'only light' : 'only dark';
    try { localStorage.setItem('nfl_theme', theme); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'light' ? '#FFFFFF' : '#101A2B');
    }
  }, [theme]);

  const [lineTv, setLineTv] = useState(readLineTvAddress);
  const [showLinePicker, setShowLinePicker] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (lineTv.lineId) {
      url.searchParams.set('line', lineTv.lineId);
      url.searchParams.set('show', lineTv.mode.toLowerCase());
      url.searchParams.set('at', lineTv.station.toLowerCase());
      url.searchParams.set('slide', lineTv.slideSec ? String(lineTv.slideSec) : 'off');
    } else if (url.searchParams.has('line')) {
      url.searchParams.delete('line');
      url.searchParams.delete('show');
      url.searchParams.delete('slide');
      url.searchParams.delete('at');
    }
    if (url.href !== window.location.href) window.history.replaceState(null, '', url);
  }, [lineTv]);
  // The browser's back button leaves the line page the same way it was opened.
  useEffect(() => {
    const back = () => {
      if (readPageAddress()) leaveFullScreen(); else full.backToDashboard();
      setLineTv(readLineTvAddress());
      setOwnPage(readPageAddress());
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const [ownPage, setOwnPage] = useState(readPageAddress);
  const targetsOpen = ownPage === 'targets';
  const nptTab: NptTab | null = ownPage === 'npt' ? 'running' : ownPage === 'npt-entry' ? 'entry' : ownPage === 'npt-report' ? 'report' : null;
  const showPage = (page: OwnPage | null) => {
    if (page === ownPage) return;
    const url = new URL(window.location.href);
    if (page) url.searchParams.set('page', page);
    else url.searchParams.delete('page');
    window.history.pushState(null, '', url);
    setOwnPage(page);
    if (page) leaveFullScreen();
    window.scrollTo(0, 0);
  };
  const showTargets = (open: boolean) => showPage(open ? 'targets' : null);
  const showNpt = (tab: NptTab) => showPage(tab === 'running' ? 'npt' : `npt-${tab}`);
  const openLinePage = (lineId: string) => {
    goFullScreen();
    window.history.pushState(null, '', window.location.href);
    setLineTv(prev => ({ ...prev, lineId: lineId.toUpperCase() }));
  };

  const [activeDeviceView, setActiveDeviceView] = useState<'MOBILE' | 'TV'>(() =>
    KEPT_VIEW.view === 'TV' || KEPT_VIEW.view === 'MOBILE' ? KEPT_VIEW.view : typeof window !== 'undefined' && window.innerWidth >= 900 ? 'TV' : 'MOBILE'
  );

  // A person of one floor sees that floor and no other, on every page. Central people choose.
  const lockedFloor = currentUser?.floor && !isCentral(currentUser) ? (currentUser.floor as PhysicalFloor) : null;
  const myFloorOk = (floor: string) => !lockedFloor || floor === lockedFloor;
  const [chosenFloor, setSelectedFloor] = useState<FloorId>((KEPT_VIEW.floor as FloorId) || 'Sew 2');
  const selectedFloor = lockedFloor ?? chosenFloor;
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodId>((KEPT_VIEW.period as PeriodId) || 'Today');
  // A screen that is never switched off goes on to the new day by itself.
  const [todayIso, setTodayIso] = useState(getBangladeshTodayIso);
  // Closing or reloading would lose typed targets, also from another page of the app, so the browser asks first.
  useEffect(() => {
    if (!currentUser) return;
    const ask = (e: BeforeUnloadEvent) => { if (hasUnsavedTargets(currentUser.id, todayIso)) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [currentUser?.id, todayIso]);
  useEffect(() => {
    const timer = window.setInterval(() => setTodayIso(getBangladeshTodayIso()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const [lastResetMs, setLastResetMs] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(STORAGE_KEYS.LAST_RESET_MS) || '0');
    } catch {
      return 0;
    }
  });

  const [targets, setTargets] = useState<LineTargetConfig[]>([]);
  const lines = useMemo(() => withAddedLines(lineList, targets), [lineList, targets]);
  const myLines = useMemo(() => lines.filter(l => myFloorOk(l.floor)), [lines, lockedFloor]);
  const lineTvLine = lineTv.lineId ? myLines.find(l => l.id.toUpperCase() === lineTv.lineId) : undefined;
  const full = useFullView(activeDeviceView === 'TV' && !ownPage && !lineTvLine);
  // The address of another floor's line opens the dashboard of the person's own floor.
  useEffect(() => {
    if (lines.some(l => l.id.toUpperCase() === lineTv.lineId && !myFloorOk(l.floor))) setLineTv(prev => ({ ...prev, lineId: null }));
  }, [lines, lockedFloor, lineTv.lineId]);
  const [productions, setProductions] = useState<ProductionEntryRecord[]>([]);
  const [allQualities, setQualities] = useState<QualityEntryRecord[]>([]);
  // Every floor figure is end-line DHU plus audits. In-line checks are used only by the entry form and the line TV.
  const qualities = useMemo(() => allQualities.filter(q => qualityKindOf(q) !== 'INLINE'), [allQualities]);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [weeklyQuality, setWeeklyQuality] = useState<WeeklyQualityRecord[]>([]);
  const [monthlyTargets, setMonthlyTargets] = useState<MonthlyTargetConfig[]>([]);
  const [cloudState, setCloudState] = useState<CloudState>('connecting');
  const cloudConnected = cloudState === 'live';
  const [liveClockStr, setLiveClockStr] = useState<string>(() =>
    new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setLiveClockStr(
        new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const [showIncidentModal, setShowIncidentModal] = useState(false);
  const [showEntryModal, setShowEntryModal] = useState(false);
  // ?entry in the address opens the entry page straight away, so a phone can keep it as a shortcut.
  const [showQuickEntry, setShowQuickEntry] = useState(() => new URLSearchParams(window.location.search).has('entry'));
  const [entryModule, setEntryModule] = useState<EntryModuleId | undefined>(undefined);
  const [alertComments, setAlertComments] = useState<AlertComment[]>([]);
  const [floorTotals, setFloorTotals] = useState<FloorManpowerRecord[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('nfl_floor_totals') || '[]');
    } catch {
      return [];
    }
  });

  const [dismissedCommentId, setDismissedCommentId] = useState<string | null>(null);
  const [sidebarHidden, setSidebarHidden] = useState<boolean>(() => { try { return localStorage.getItem('nfl_sidebar_hidden') === '1'; } catch { return false; } });
  const [pageRequest, setPageRequest] = useState<{ page: 'PRODUCTION' | 'QUALITY' | 'FINISHING' | 'ALL' | 'TABLE'; n: number } | undefined>(undefined);
  const [adminStart, setAdminStart] = useState<'SETTINGS' | 'DEMO' | 'LINES' | 'USERS' | undefined>(undefined);
  const [showReportsModal, setShowReportsModal] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showRoleSelector, setShowRoleSelector] = useState(false);
  const [isAuthenticatedAdmin, setIsAuthenticatedAdmin] = useState(false);
  const [showInstallDesktopModal, setShowInstallDesktopModal] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [clientDemoToast, setClientDemoToast] = useState<string | null>(null);
  const [showShareDemoModal, setShowShareDemoModal] = useState(false);
  const [upworkUrl, setUpworkUrl] = useState<string>(() => getUpworkUrl());
  const [upworkInput, setUpworkInput] = useState<string>(() => getUpworkUrl());
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const isClientDemo = isClientDemoUser(currentUser);
  // Made-up figures only: nothing is read from the cloud, sent to it or kept on this device.
  const cloudOff = isClientDemo || DEMO_MODE;
  // Records the cloud refused. The screen must never say "Saved" about something nobody else will see.
  const [refused, setRefused] = useState<string[]>([]);
  // Entries the cloud has not answered for yet: no internet, or the daily limit. The phone keeps them and sends them later.
  const [unsent, setUnsent] = useState(0);
  const confirmSaved = (saving: Promise<boolean>, what: string, undo?: () => void) => {
    // In demo mode an entry stays on the screen only, and that is meant to be so.
    if (DEMO_MODE) return;
    let counted = false;
    const slow = window.setTimeout(() => { counted = true; setUnsent(n => n + 1); }, 2500);
    void saving.then(ok => {
      window.clearTimeout(slow);
      if (counted) setUnsent(n => n - 1);
      if (ok) return;
      undo?.();
      setRefused(prev => [what, ...prev.filter(x => x !== what)]);
    });
  };

  const showReadOnlyNotice = (actionLabel: string) => {
    setClientDemoToast(`Client Demo Mode (Read-Only): "${actionLabel}" is preview-only. Saving or modifying live database records is disabled.`);
    setTimeout(() => setClientDemoToast(null), 4000);
  };

  // From the start, so that the touch on the sign-in button already turns the alarm sound on.
  useEffect(() => unlockAlarmOnTouch(), []);

  useEffect(() => {
    const handler = (e: any) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    if (DEMO_MODE) return;
    try {
      const savedTargets = JSON.parse(localStorage.getItem(STORAGE_KEYS.TARGETS) || '[]');
      const savedProds = JSON.parse(localStorage.getItem(STORAGE_KEYS.PRODUCTIONS) || '[]');
      const savedQuals = JSON.parse(localStorage.getItem(STORAGE_KEYS.QUALITIES) || '[]');
      const savedIncs = JSON.parse(localStorage.getItem(STORAGE_KEYS.INCIDENTS) || '[]');
      const savedWeekly = JSON.parse(localStorage.getItem(STORAGE_KEYS.WEEKLY_QUALITY) || '[]');
      const savedMonthly = (JSON.parse(localStorage.getItem(STORAGE_KEYS.MONTHLY_TARGETS) || '[]') as MonthlyTargetConfig[]).map(t => ({ ...t, id: monthlyKey(t) }));

      const isRealInc = (i: IncidentRecord) =>
        !i.isDemo &&
        !i.id.startsWith('demo-') &&
        !i.id.startsWith('inc-demo-') &&
        (i.startTimeMillis || 0) > Date.now() - 48 * 3600 * 1000;
      const cleanSavedIncs = savedIncs.filter(isRealInc);
      try {
        localStorage.setItem(STORAGE_KEYS.INCIDENTS, JSON.stringify(cleanSavedIncs));
      } catch {}

      setTargets(savedTargets.filter((t: LineTargetConfig) => !t.isDemo));
      setProductions(savedProds.filter((p: ProductionEntryRecord) => !p.isDemo));
      setQualities(savedQuals.filter((q: QualityEntryRecord) => !q.isDemo));
      setIncidents(cleanSavedIncs);
      setWeeklyQuality(mergeWithSeededWeekly(savedWeekly.filter((w: WeeklyQualityRecord) => !w.isDemo)));
      setMonthlyTargets(savedMonthly);
    } catch {
      setTargets([]);
      setProductions([]);
      setQualities([]);
      setIncidents([]);
      setWeeklyQuality([]);
      setMonthlyTargets([]);
    }
  }, []);

  useEffect(() => {
    try {
      document.title = DEMO_MODE
        ? 'DEMO MODE — NFL LIVE'
        : isClientDemo
        ? 'DEMO LIVE — Production & Quality'
        : 'NFL LIVE — Production & Quality';
    } catch {}
  }, [isClientDemo]);

  useEffect(() => {
    if (cloudOff) return;
    try {
      localStorage.setItem(STORAGE_KEYS.TARGETS, JSON.stringify(targets));
    } catch {}
  }, [targets, cloudOff]);

  useEffect(() => {
    if (cloudOff) return;
    try {
      localStorage.setItem(STORAGE_KEYS.PRODUCTIONS, JSON.stringify(recentOnly(productions)));
    } catch {}
  }, [productions, cloudOff]);

  useEffect(() => {
    if (cloudOff) return;
    try {
      localStorage.setItem(STORAGE_KEYS.QUALITIES, JSON.stringify(recentOnly(allQualities)));
    } catch {}
  }, [allQualities, cloudOff]);

  useEffect(() => {
    if (cloudOff) return;
    try {
      localStorage.setItem(STORAGE_KEYS.INCIDENTS, JSON.stringify(incidents));
    } catch {}
  }, [incidents, cloudOff]);

  useEffect(() => {
    if (cloudOff) return;
    try {
      localStorage.setItem(STORAGE_KEYS.WEEKLY_QUALITY, JSON.stringify(weeklyQuality));
    } catch {}
  }, [weeklyQuality, cloudOff]);

  useEffect(() => {
    if (cloudOff) return;
    try {
      localStorage.setItem(STORAGE_KEYS.MONTHLY_TARGETS, JSON.stringify(monthlyTargets));
    } catch {}
  }, [monthlyTargets, cloudOff]);

  useEffect(() => {
    if (cloudOff) return;
    try {
      localStorage.setItem('nfl_floor_totals', JSON.stringify(floorTotals));
    } catch {}
  }, [floorTotals, cloudOff]);

  // Comes before every effect that reads the cloud: the demo account never touches the factory's records.
  useEffect(() => { setDemoSession(isClientDemo); }, [isClientDemo]);

  // Populate rich showcase dataset whenever Client Demo Viewer signs in
  useEffect(() => {
    if (!isClientDemo) return;
    const bundle = generateRichClientDemoBundle(todayIso);
    setTargets(bundle.targets);
    setProductions(bundle.productions);
    setQualities(bundle.qualities);
    setIncidents(bundle.incidents);
    setWeeklyQuality(bundle.weeklyQuality);
    setMonthlyTargets(bundle.monthlyTargets);
    setFloorTotals(bundle.floorTotals);
    setAlertComments(bundle.comments);
    setCloudState('live');
  }, [isClientDemo, todayIso]);

  // Demo mode: every page gets made-up figures. A new day makes new ones.
  useEffect(() => {
    if (!DEMO_MODE) return;
    const demo = demoRecords(lineList, todayIso);
    setTargets(demo.setups);
    setProductions(demo.productions);
    setQualities(demo.qualities);
    setIncidents(demo.incidents);
    setWeeklyQuality(demo.weekly);
    setMonthlyTargets(demo.monthly);
    setFloorTotals(demo.floorTotals);
    setAlertComments(demo.comments);
    setUsers(demoUsers());
    setCloudState('live');
  }, [todayIso]);

  // The browser remembers the sign-in: bring the person back instead of asking again and again.
  useEffect(() => {
    if (erpAsksSignOut()) clearSessionCache();
    if (DEMO_MODE) {
      // The cloud is not asked who this is: only an Admin who was signed in on this device can have turned the mode on.
      const admin = readSessionCache()?.account;
      if (admin?.role !== 'ADMIN') { switchDemoMode(false); return; }
      setCurrentUser(admin);
      setIsAuthenticatedAdmin(true);
      setAuthChecking(false);
      return;
    }
    let cancelled = false;
    (async () => {
      if (erpAsksSignOut()) {
        await signOutWebCloudSession();
        erpSignOutDone();
      }
      const res = await restoreWebSession();
      if (cancelled) return;
      if (res.status === 'ok') {
        const u = accountFromRecord(res.rec, String(res.rec.id || ''));
        saveSessionCache(res.uid, u);
        setCurrentUser(u);
        setIsAuthenticatedAdmin(u.role === 'ADMIN');
      } else if (res.status === 'error') {
        // The network failed while checking. Keep the person in, if this very browser knew them.
        const cached = readSessionCache();
        if (cached && cached.uid === res.uid) {
          setCurrentUser(cached.account);
          setIsAuthenticatedAdmin(cached.account.role === 'ADMIN');
        }
      } else {
        clearSessionCache();
        if (res.status === 'denied') {
          setRestoreNotice(`Signed out: ${res.reason}`);
          void signOutWebCloudSession();
        }
      }
      setAuthChecking(false);
    })();
    return () => { cancelled = true; };
  }, []);

  // A line's TV reads only its own line (see LineTv), not the whole factory. Once the dashboard has been open
  // its listeners stay on, so looking at a line and coming back does not read everything again.
  const [dashboardOpened, setDashboardOpened] = useState(false);
  // Someone whose whole work is typing hours starts on the entry page on a phone. Close brings the dashboard.
  const [landed, setLanded] = useState(false);
  const [showMyAlerts, setShowMyAlerts] = useState(false);
  useEffect(() => {
    if (!currentUser) return;
    const typesHours = currentUser.role === 'PRODUCTION_REPORTER' || currentUser.role === 'QUALITY_REPORTER';
    const onPhone = !isClientDemo && !lineTv.lineId && window.matchMedia('(max-width: 767px)').matches;
    if (typesHours && onPhone) setShowQuickEntry(true);
    setShowMyAlerts(startsAtAlerts(currentUser) && onPhone);
    setLanded(true);
  }, [currentUser?.id]);
  // The NPT page needs the stoppages alone, so opening it does not read the whole factory.
  useEffect(() => { if (landed && !lineTvLine && !showQuickEntry && !showMyAlerts && !nptTab) setDashboardOpened(true); }, [landed, lineTvLine, showQuickEntry, showMyAlerts, nptTab]);

  // Until today's saved hours are known, an entry page would offer an hour that is already filled in and save over it.
  const [entriesReady, setEntriesReady] = useState(false);
  const [setupsReady, setSetupsReady] = useState(false);
  // While only the entry page is open, it follows the lines that are being typed in.
  const [entryLook, setEntryLook] = useState<{ lineIds: string[]; needs: EntryNeeds; key: string } | null>(null);
  const [readyLooks, setReadyLooks] = useState<string[]>([]);
  const entryOnly = Boolean(currentUser) && landed && showQuickEntry && !dashboardOpened && !cloudOff;
  const lookKey = `${entryLook?.key} ${todayIso}`;
  const entryLoading = !cloudOff && !entriesReady && !readyLooks.includes(lookKey);
  // Behind the dashboard the whole factory's day may still be on its way; the lines being typed in come much sooner.
  const followLook = entryOnly || (showQuickEntry && !cloudOff && !entriesReady);
  const [lookCloud, setLookCloud] = useState<CloudState>('connecting');
  /** Which of these hours somebody has saved already. They are put on the screen. 'unknown' when the cloud does not answer. */
  const checkSaved = async (hours: { productions: ProductionEntryRecord[]; qualities: QualityEntryRecord[] }): Promise<'free' | 'taken' | 'unknown'> => {
    if (cloudOff) return 'free';
    const found = await findSavedHours(hours);
    if (found === 'unknown') return 'unknown';
    const { productions, qualities } = found;
    const add = <T extends { id: string }>(list: T[]) => (prev: T[]) => [...list, ...prev.filter(p => !list.some(r => r.id === p.id))];
    if (productions.length > 0) setProductions(add(productions));
    if (qualities.length > 0) setQualities(add(qualities));
    return found.taken ? 'taken' : 'free';
  };
  useEffect(() => {
    if (!followLook || !entryLook) return;
    const { lineIds, needs } = entryLook;
    const theirs = (r: { lineId: string; date: string; isDemo?: boolean }, lineId: string) => r.lineId === lineId && r.date >= todayIso && !r.isDemo;
    const put = <T extends { lineId: string; date: string; timestamp: number; isDemo?: boolean }>(list: T[], lineId: string) => (prev: T[]) =>
      [...list.filter(r => r.timestamp > lastResetMs), ...prev.filter(r => !theirs(r, lineId))].sort((a, b) => b.timestamp - a.timestamp);
    return startEntryLineListeners(lineIds, needs, {
      production: (list, lineId) => setProductions(put(list, lineId)),
      quality: (list, lineId) => setQualities(put(list, lineId)),
      incidents: list => takeIncidents(list),
      ready: () => setReadyLooks(prev => (prev.includes(lookKey) ? prev : [...prev, lookKey]))
    }, state => { setLookCloud(state); if (entryOnly) setCloudState(state); });
  }, [followLook, entryOnly, lookKey, lastResetMs]);

  // The operators' names, while a page is open that asks for an operator's ID.
  const [staff, setStaff] = useState<OperatorList | null>(null);
  const [staffTrouble, setStaffTrouble] = useState<string | null>(null);
  const [showOperatorList, setShowOperatorList] = useState(false);
  const checksQuality = (['DHU', 'AUDIT'] as const).some(m => canUseEntryModule(m, currentUser?.role, currentUser?.permissions));
  const entersNpt = canUseEntryModule('NPT', currentUser?.role, currentUser?.permissions);
  const [ending, setEnding] = useState<{ id: string; at: number } | null>(null);
  const staffWanted = Boolean(currentUser) && (showOperatorList || Boolean(ending) || nptTab === 'entry' || (checksQuality && showEntryModal) || ((checksQuality || entersNpt) && showQuickEntry));
  useEffect(() => {
    if (!currentUser) setStaff(null);
    if (!staffWanted) return;
    if (cloudOff) { setStaff(prev => prev || demoOperators()); return; }
    setStaffTrouble(null);
    return followOperatorList(setStaff, setStaffTrouble);
  }, [staffWanted, cloudOff, currentUser?.id]);
  const handleChangeStaff = async (change: (list: OperatorList) => OperatorList): Promise<string | null> => {
    if (isClientDemo) return 'This is a demo, so the list cannot be changed.';
    if (!DEMO_MODE) return changeOperatorList(change, currentUser?.name || '');
    setStaff(prev => change(prev || new Map()));
    return null;
  };

  const takeComments = (remote: AlertComment[]) => setAlertComments(prev => {
    const map = new Map(prev.map(c => [c.id, c]));
    remote.forEach(c => map.set(c.id, c));
    return Array.from(map.values());
  });

  // Without the dashboard, a phone follows only the problems of the day.
  const [problemsToday, setProblemsToday] = useState<QualityEntryRecord[] | null>(null);
  const [alertCloud, setAlertCloud] = useState<CloudState>('connecting');
  const alertsOnly = Boolean(currentUser) && landed && !dashboardOpened && !cloudOff && !lineTvLine
    && (showMyAlerts || (Boolean(nptTab) && !showQuickEntry) || (showQuickEntry && dutiesOf(currentUser!).length > 0));
  useEffect(() => {
    if (!alertsOnly) return;
    return startAlertListeners({
      incidents: list => takeIncidents(list),
      problems: list => setProblemsToday(list.filter(q => q.timestamp > lastResetMs)),
      comments: takeComments
    }, setAlertCloud);
  }, [alertsOnly, currentUser?.id, lastResetMs, todayIso]);

  const takeIncidents = (remoteIncs: IncidentRecord[]) => {
    const cutoff = Date.now() - 48 * 3600 * 1000;
    const validRemote = remoteIncs.filter(
      r =>
        !r.isDemo &&
        !r.id.startsWith('demo-') &&
        !r.id.startsWith('inc-demo-') &&
        (r.startTimeMillis || 0) > cutoff &&
        r.startTimeMillis > lastResetMs
    );
    setIncidents(prev => {
      const map = new Map<string, IncidentRecord>();
      prev
        .filter(
          i =>
            !i.isDemo &&
            !i.id.startsWith('demo-') &&
            !i.id.startsWith('inc-demo-') &&
            (i.startTimeMillis || 0) > cutoff
        )
        .forEach(i => map.set(i.id, i));
      validRemote.forEach(r => {
        const existing = map.get(r.id);
        map.set(r.id, {
          ...r,
          isMutedOnCurrentDevice: existing?.isMutedOnCurrentDevice ?? false
        });
      });
      const result = Array.from(map.values()).sort((a, b) => b.startTimeMillis - a.startTimeMillis);
      try {
        localStorage.setItem(STORAGE_KEYS.INCIDENTS, JSON.stringify(result));
      } catch {}
      return result;
    });
  };

  // Connect real-time Firestore listeners (shared with Android Mobile & TV apps). Only after a person has signed in.
  useEffect(() => {
    if (!currentUser || cloudOff || !(dashboardOpened || entryOnly)) return;
    const waiting = new Set(['production', 'quality']);
    const unsubscribe = startLiveFirestoreListeners({
      admin: currentUser.role === 'ADMIN',
      basicsOnly: !dashboardOpened,
      onProductionRemoved: ids => setProductions(prev => prev.filter(p => !ids.includes(p.id))),
      onQualityRemoved: ids => setQualities(prev => prev.filter(q => !ids.includes(q.id))),
      onEntriesSynced: what => {
        if (what === 'setups') return setSetupsReady(true);
        waiting.delete(what);
        if (waiting.size === 0) setEntriesReady(true);
      },
      onCloudState: dashboardOpened ? setCloudState : undefined,
      onProductionUpdated: remoteProds => {
        const validRemote = remoteProds.filter(r => r.timestamp > lastResetMs);
        setProductions(prev => {
          const map = new Map<string, ProductionEntryRecord>();
          prev.forEach(p => map.set(p.id, p));
          validRemote.forEach(r => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => b.timestamp - a.timestamp);
        });
      },
      onQualityUpdated: remoteQuals => {
        const validRemote = remoteQuals.filter(r => r.timestamp > lastResetMs);
        setQualities(prev => {
          const map = new Map<string, QualityEntryRecord>();
          prev.forEach(q => map.set(q.id, q));
          validRemote.forEach(r => map.set(r.id, r));
          return Array.from(map.values()).sort((a, b) => b.timestamp - a.timestamp);
        });
      },
      onIncidentsUpdated: takeIncidents,
      onSetupsUpdated: remoteSetups => {
        if (remoteSetups.length === 0) return;
        setTargets(prev => {
          const map = new Map<string, LineTargetConfig>();
          prev.forEach(t => map.set(`${t.lineId}_${t.date}`, t));
          remoteSetups.forEach(r => map.set(`${r.lineId}_${r.date}`, r));
          return Array.from(map.values());
        });
      },
      onWeeklyQualityUpdate: remoteWeekly => {
        setWeeklyQuality(prev => {
          return mergeWithSeededWeekly([...prev, ...remoteWeekly]);
        });
      },
      onMonthlyTargetsUpdate: remoteMonthly => {
        if (remoteMonthly.length === 0) return;
        setMonthlyTargets(prev => {
          const map = new Map<string, MonthlyTargetConfig>();
          prev.forEach(m => map.set(m.id, m));
          remoteMonthly.forEach(r => map.set(r.id, r));
          return Array.from(map.values());
        });
      },
      onFloorManpowerUpdated: remote => setFloorTotals(prev => {
        const key = (f: FloorManpowerRecord) => `${f.floor}_${f.date}`;
        const map = new Map(prev.map(f => [key(f), f]));
        remote.forEach(f => map.set(key(f), f));
        return Array.from(map.values());
      }),
      onAlertCommentsUpdated: takeComments,
      onLineMasterUpdated: (cloudLines: LineMasterItem[]) => {
        if (!cloudLines || !Array.isArray(cloudLines)) return;
        setLineList(prev => {
          const next = applySavedLines(prev, cloudLines);
          try {
            localStorage.setItem(STORAGE_KEYS.LINE_MASTER, JSON.stringify(next));
          } catch {}
          return next;
        });
      },
      onUsersUpdated: remoteUsers => {
        if (remoteUsers.length === 0) return;
        setUsers(prev => {
          const map = new Map<string, UserAccount>();
          prev.forEach(u => map.set(u.id.toLowerCase(), u));
          remoteUsers.forEach(r => map.set(r.id.toLowerCase(), r));
          return Array.from(map.values());
        });
      }
    });
    return () => unsubscribe();
  }, [lastResetMs, currentUser?.id, currentUser?.role, cloudOff, dashboardOpened, entryOnly && !dashboardOpened, todayIso]);

  // Past days are read only when somebody looks at them, once per device.
  const [pastState, setPastState] = useState<{ status: 'ready' | 'reading' | 'limit' | 'failed' } | { status: 'ask'; reads: number }>({ status: 'ready' });
  const [allowMany, setAllowMany] = useState('');
  const [pastTry, setPastTry] = useState(0);
  const pastWanted = selectedPeriod === 'Today' ? '' : `${selectedPeriod} ${todayIso}`;
  useEffect(() => {
    if (!pastWanted || !currentUser || cloudOff || !dashboardOpened) {
      setPastState({ status: 'ready' });
      return;
    }
    const days: string[] = [];
    for (let i = 1; i <= 31; i++) {
      const day = new Date(Date.parse(`${todayIso}T00:00:00Z`) - i * 86400000).toISOString().slice(0, 10);
      if (CalculationEngine.isDateInPeriod(day, todayIso, selectedPeriod)) days.push(day);
    }
    let gone = false;
    setPastState({ status: 'reading' });
    fetchPastDays(days, allowMany === pastWanted ? Infinity : ASK_ABOVE_READS)
      .then(past => {
        if (gone) return;
        const afterReset = <T extends { timestamp: number }>(list: T[]) => list.filter(r => r.timestamp > lastResetMs);
        const asked = new Set(days);
        setProductions(prev => [...prev.filter(r => r.isDemo || !asked.has(r.date)), ...afterReset(past.productions)].sort((a, b) => b.timestamp - a.timestamp));
        setQualities(prev => [...prev.filter(r => r.isDemo || !asked.has(r.date)), ...afterReset(past.qualities)].sort((a, b) => b.timestamp - a.timestamp));
        setTargets(prev => {
          const map = new Map(prev.map(t => [`${t.lineId}_${t.date}`, t]));
          past.setups.forEach(t => map.set(`${t.lineId}_${t.date}`, t));
          return Array.from(map.values());
        });
        setPastState({ status: 'ready' });
      })
      .catch(error => {
        if (gone) return;
        console.warn('Past days:', error);
        setPastState(error instanceof ManyReads ? { status: 'ask', reads: error.reads } : { status: isLimitError(error) ? 'limit' : 'failed' });
      });
    return () => { gone = true; };
  }, [pastWanted, allowMany, pastTry, currentUser?.id, cloudOff, dashboardOpened]);

  // The stoppages of those days, beside the last two days that are always here. Only the dashboard's own figures use them.
  const [pastNpt, setPastNpt] = useState<{ key: string; list: IncidentRecord[] }>({ key: '', list: [] });
  useEffect(() => {
    if (!pastWanted || !currentUser || cloudOff || !dashboardOpened || pastNpt.key === pastWanted) return;
    const past = Array.from({ length: 31 }, (_, i) => new Date(Date.parse(`${todayIso}T00:00:00Z`) - (i + 1) * 86400000).toISOString().slice(0, 10))
      .filter(day => CalculationEngine.isDateInPeriod(day, todayIso, selectedPeriod));
    if (past.length === 0) return;
    let gone = false;
    fetchIncidentsBetween(past[past.length - 1], past[0])
      .then(list => { if (!gone) setPastNpt({ key: pastWanted, list: list.filter(i => i.startTimeMillis > lastResetMs) }); })
      .catch(error => console.warn('NPT of past days:', error));
    return () => { gone = true; };
  }, [pastWanted, pastTry, currentUser?.id, cloudOff, dashboardOpened]);
  const periodIncidents = useMemo(() => {
    if (!pastWanted || pastNpt.key !== pastWanted) return incidents;
    const here = new Set(incidents.map(i => i.id));
    return [...incidents, ...pastNpt.list.filter(i => !here.has(i.id))];
  }, [incidents, pastNpt, pastWanted]);

  // Open stoppages, failed audits and hours with a high DHU. Who is told, and when, is decided in services/lineAlerts.
  const alerts = useMemo(
    () => lineAlerts({
      incidents,
      qualities: (dashboardOpened ? allQualities : problemsToday || []).filter(q => isClientDemo || !q.isDemo),
      comments: alertComments,
      todayIso
    }),
    [incidents, allQualities, problemsToday, dashboardOpened, alertComments, todayIso, isClientDemo]
  );
  const floorAlerts = alerts.filter(a => myFloorOk(a.floor));
  const mutedAlerts = useMemo(() => incidents.filter(i => i.isMutedOnCurrentDevice).map(i => i.id), [incidents]);

  // Cutting, Print and Embroidery count different pieces from sewing, so they are never added into sewing totals.
  // "Factory" therefore shows all sewing in its charts plus a separate department strip.
  const sewingView: FloorId = selectedFloor === 'Factory' ? 'All Sewing' : selectedFloor;

  const targetedConfigs = useMemo(() => {
    // A closed line still counts in the days it worked, otherwise the floor's totals would lose its output.
    const worked = new Set([...productions, ...qualities].filter(r => CalculationEngine.isDateInPeriod(r.date, todayIso, selectedPeriod)).map(r => r.lineId));
    const counted = lines.map(l => (l.closedOn && l.isActive === false && worked.has(l.id) ? { ...l, isActive: true } : l));
    const all = CalculationEngine.getTargetedLines(counted, targets, sewingView, todayIso, !isClientDemo);
    if (isClientDemo) return all;
    // Include any line that has a morning target OR any production, DHU, or OQL audit record in the selected period
    // so OQL by Line, DHU by Line, and KPIs always display reported lines even before morning target setup is entered.
    const active = new Set<string>();
    targets
      .filter(t => !t.isDemo && (t.hourlyTargetPcs > 0 || t.dailyTargetPcs > 0) && CalculationEngine.isDateInPeriod(t.date, todayIso, selectedPeriod))
      .forEach(t => active.add(t.lineId));
    productions
      .filter(p => !p.isDemo && CalculationEngine.isDateInPeriod(p.date, todayIso, selectedPeriod))
      .forEach(p => active.add(p.lineId));
    qualities
      .filter(q => !q.isDemo && q.checkedGarments > 0 && CalculationEngine.isDateInPeriod(q.date, todayIso, selectedPeriod))
      .forEach(q => active.add(q.lineId));
    return all.filter(c => active.has(c.lineId));
  }, [lines, targets, productions, qualities, sewingView, todayIso, isClientDemo, selectedPeriod]);

  const lineSummaries = useMemo(() => {
    return CalculationEngine.computeLineSummaries(
      targetedConfigs,
      productions,
      qualities,
      incidents,
      todayIso,
      selectedPeriod,
      monthlyTargets,
      targets
    );
  }, [targetedConfigs, productions, qualities, incidents, todayIso, selectedPeriod, monthlyTargets, targets]);

  const floorKpis = useMemo(() => {
    return CalculationEngine.computeFloorKpis(
      lineSummaries,
      periodIncidents,
      monthlyTargets,
      sewingView,
      floorTotals,
      todayIso,
      selectedPeriod
    );
  }, [lineSummaries, periodIncidents, monthlyTargets, sewingView, floorTotals, todayIso, selectedPeriod]);

  const floorBenchmarks = useMemo(() => {
    const scopes: Array<{ id: FloorId; label: string }> = [
      { id: 'Sew 1', label: 'Sew 1' },
      { id: 'Sew 2', label: 'Sew 2' },
      { id: 'Sew 3', label: 'Sew 3' },
      { id: 'All Sewing', label: 'All Sewing' }
    ];
    return scopes.map(sc => {
      const cfgs = CalculationEngine.getTargetedLines(lines, targets, sc.id, todayIso, !isClientDemo);
      const sums = CalculationEngine.computeLineSummaries(
        cfgs,
        productions,
        qualities,
        incidents,
        todayIso,
        selectedPeriod,
        monthlyTargets,
        targets
      );
      const k = CalculationEngine.computeFloorKpis(sums, incidents, monthlyTargets, sc.id, floorTotals, todayIso, selectedPeriod);
      return {
        floor: sc.label,
        todayEff: k.todayEfficiencyPct,
        monthEff: k.monthlyEfficiencyPct ?? 0
      };
    });
  }, [lines, targets, productions, qualities, incidents, monthlyTargets, todayIso, selectedPeriod, isClientDemo, floorTotals]);

  const hourlySeries = useMemo(() => {
    return CalculationEngine.computeHourlySeries(
      lineSummaries,
      productions,
      qualities,
      sewingView,
      todayIso,
      selectedPeriod
    );
  }, [lineSummaries, productions, qualities, sewingView, todayIso, selectedPeriod]);

  const finishing = useMemo(
    () => CalculationEngine.computeFinishing(lines, targets, productions, qualities, sewingView, todayIso, selectedPeriod, isClientDemo),
    [lines, targets, productions, qualities, sewingView, todayIso, selectedPeriod, isClientDemo]
  );

  const departmentSummaries = useMemo(() => {
    return (['Cutting', 'Print', 'Embroidery'] as FloorId[]).map(dep => {
      const cfgs = CalculationEngine.getTargetedLines(lines, targets, dep, todayIso, !isClientDemo).filter(
        c =>
          isClientDemo ||
          targets.some(t => !t.isDemo && t.lineId === c.lineId && (t.hourlyTargetPcs > 0 || t.dailyTargetPcs > 0) && CalculationEngine.isDateInPeriod(t.date, todayIso, selectedPeriod)) ||
          productions.some(p => !p.isDemo && p.lineId === c.lineId && CalculationEngine.isDateInPeriod(p.date, todayIso, selectedPeriod)) ||
          qualities.some(q => !q.isDemo && q.lineId === c.lineId && q.checkedGarments > 0 && CalculationEngine.isDateInPeriod(q.date, todayIso, selectedPeriod))
      );
      const sums = CalculationEngine.computeLineSummaries(cfgs, productions, qualities, incidents, todayIso, selectedPeriod, monthlyTargets, targets);
      const target = sums.reduce((a, x) => a + (x.target || 0), 0);
      const output = sums.reduce((a, x) => a + (x.output || 0), 0);
      const checked = sums.reduce((a, x) => a + (x.checkedGarments || 0), 0);
      const defective = sums.reduce((a, x) => a + (x.defectiveGarments || 0), 0);
      return {
        floor: dep as string,
        units: sums.length,
        target,
        output,
        achievementPct: target > 0 ? (output / target) * 100 : null,
        checked,
        passed: Math.max(0, checked - defective)
      };
    });
  }, [lines, targets, productions, qualities, incidents, todayIso, selectedPeriod, isClientDemo]);

  const topDefects = useMemo(() => {
    return CalculationEngine.computeTopDefects(qualities, sewingView, todayIso, selectedPeriod);
  }, [qualities, sewingView, todayIso, selectedPeriod]);

  const highestDhuLines = useMemo(() => {
    return CalculationEngine.computeHighestDhuLines(lineSummaries);
  }, [lineSummaries]);

  const openIncidents = useMemo(() => {
    return incidents.filter(
      i => i.status !== 'RESOLVED' && floorMatches(i.floor, selectedFloor)
    );
  }, [incidents, selectedFloor]);

  /** Changes one stoppage here and in the cloud. A refused change is taken back. */
  const changeIncident = (id: string, change: Partial<IncidentRecord>, what: string) => {
    const old = incidents.find(i => i.id === id);
    if (!old) return;
    const next = { ...old, ...change };
    const show = (inc: IncidentRecord) => setIncidents(prev => prev.map(i => (i.id === id ? inc : i)));
    show(next);
    confirmSaved(pushIncidentToCloud(next, Object.keys(change) as Array<keyof IncidentRecord>), `${what}, line ${lineDisplayName(old.lineId)}`, () => show(old));
  };

  /** With minutes the stoppage is already over: it is saved as finished now, so it raises no alarm. */
  const handleSaveNpt = (floor: string, lineId: string, draft: NptDraft) => {
    if (isClientDemo) {
      showReadOnlyNotice('Report NPT Incident');
      return;
    }
    const now = Date.now();
    const start = now - (draft.minutes || 0) * 60000;
    const by = currentUser?.name || '';
    const inc: IncidentRecord = {
      ...fieldsOf(draft),
      // Two people can save in the same moment.
      id: `inc-${now}-${Math.random().toString(36).slice(2, 6)}`,
      floor: floor as PhysicalFloor,
      lineId,
      reportedBy: by,
      isDemo: false,
      startTimeMillis: start,
      status: 'OPEN',
      isMutedOnCurrentDevice: false,
      ...(draft.minutes
        ? {
          endTimeMillis: now, status: 'RESOLVED' as const, resolvedBy: by, resolutionNote: 'Entered after it was over',
          repairStartMillis: draft.waited === null ? null : start + draft.waited * 60000
        }
        : {})
    };
    setIncidents(prev => [inc, ...prev]);
    confirmSaved(pushIncidentToCloud(inc), `NPT, line ${lineDisplayName(inc.lineId)}`, () => setIncidents(prev => prev.filter(i => i.id !== inc.id)));
  };

  const handleMuteAlarm = (id: string) => {
    setIncidents(prev =>
      prev.map(i => (i.id === id ? { ...i, isMutedOnCurrentDevice: true } : i))
    );
  };

  const handleCorrectNpt = (id: string, before: NptDraft, draft: NptDraft) => {
    if (isClientDemo) {
      showReadOnlyNotice('Correct NPT');
      return;
    }
    const saved = incidents.find(i => i.id === id);
    const change = saved && correctionOf(saved, before, draft);
    if (change && Object.keys(change).length > 0) changeIncident(id, change, 'Correction of NPT');
  };

  const isMechanic = currentUser?.role === 'MECHANIC';
  const handleAcknowledgeIncident = (id: string, ackBy: string) => {
    if (isClientDemo) {
      showReadOnlyNotice('Acknowledge NPT Incident');
      return;
    }
    changeIncident(id, { status: 'ACKNOWLEDGED', acknowledgedBy: ackBy, acknowledgedTimeMillis: Date.now() }, 'I am on it');
  };

  /** The mechanic is at the machine: the waiting time ends here and the repair time begins. Their own account says who came. */
  const handleArrived = (id: string) => {
    if (isClientDemo) {
      showReadOnlyNotice('Mechanic arrived');
      return;
    }
    const inc = incidents.find(i => i.id === id);
    if (!inc || !currentUser || inc.status === 'RESOLVED' || inc.repairStartMillis) return;
    const now = Date.now();
    changeIncident(id, {
      mechanicId: currentUser.username || currentUser.id, mechanicName: currentUser.name, repairStartMillis: now,
      ...(inc.status === 'OPEN' ? { status: 'ACKNOWLEDGED' as const, acknowledgedBy: currentUser.name, acknowledgedTimeMillis: now } : {})
    }, 'Arrival of the mechanic');
  };

  /** "I am on it": stops the alarm for everybody. An audit or DHU alert has no record of its own, so a comment says it. */
  const handleTakeAlert = (alert: LineAlert) => {
    if (!currentUser) return;
    if (alert.kind === 'NPT') handleAcknowledgeIncident(alert.key, currentUser.name);
    else handleAddComment(alert.key, TAKEN_TEXT, null);
  };

  /** The line runs again. The clock stops at this moment, whatever time the questions take. */
  const handleEndNpt = (id: string) => {
    if (isClientDemo) {
      showReadOnlyNotice('Resolve NPT Incident');
      return;
    }
    setEnding({ id, at: Date.now() });
  };
  const endingIncident = ending && incidents.find(i => i.id === ending.id && i.status !== 'RESOLVED');
  const finishNpt = (end: NptEnd) => {
    if (!ending || !endingIncident) return;
    const by = currentUser?.name || '';
    changeIncident(ending.id, {
      status: 'RESOLVED', resolvedBy: by, endTimeMillis: ending.at, resolutionNote: end.solution || 'Line running again', reportedCause: end.reason,
      ...(isRepair(endingIncident.category)
        ? { machineType: end.machineType, machineNo: end.machineNo, machineRef: machineText(end.machineType, end.machineNo), mechanicId: end.mechanic.id, mechanicName: end.mechanic.name }
        : {})
    }, 'End of NPT');
    setEnding(null);
  };
  const mechanics = useMemo(() => {
    const list = knownMechanics(staff || NO_STAFF, incidents);
    // The Admin's phone also knows the accounts.
    users.filter(u => u.role === 'MECHANIC' && u.isActive !== false && !list.some(m => m.id === (u.username || u.id))).forEach(u => list.push({ id: u.username || u.id, name: u.name }));
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [staff, incidents, users]);

  const handlePurgeDemoAlerts = async () => {
    setIncidents([]);
    if (DEMO_MODE) return;
    try {
      localStorage.setItem(STORAGE_KEYS.INCIDENTS, '[]');
      localStorage.removeItem('nfl_seen_incidents');
      localStorage.setItem(STORAGE_KEYS.LAST_RESET_MS, String(Date.now()));
    } catch {}
    setLastResetMs(Date.now());
    await purgeAllDemoAlertsFromCloud();
  };

  const handleSwitchDemoMode = (on: boolean): string | null => {
    if (on && unsent > 0) return 'Some entries on this device are still being sent. Try again when the internet is back.';
    return switchDemoMode(on) ? null : 'This browser does not let the app remember the choice, so demo mode cannot be changed here.';
  };

  const handleFactoryResetAll = async (): Promise<number> => {
    if (isClientDemo) {
      showReadOnlyNotice('Factory Reset');
      return -1;
    }
    // Destructive: Admin only, and the person must type RESET. Deletes production data for every device.
    if (DEMO_MODE || currentUser?.role !== 'ADMIN') return -1;
    if ((window.prompt('This deletes ALL production, quality, incident and setup records from the cloud for every phone and TV.\nType RESET to continue.') || '').trim() !== 'RESET') return -1;
    const resetTime = Date.now();
    setLastResetMs(resetTime);
    setTargets([]);
    setProductions([]);
    setQualities([]);
    setIncidents([]);
    setWeeklyQuality([]);
    try {
      localStorage.setItem(STORAGE_KEYS.LAST_RESET_MS, String(resetTime));
      localStorage.setItem(STORAGE_KEYS.TARGETS, '[]');
      localStorage.setItem(STORAGE_KEYS.PRODUCTIONS, '[]');
      localStorage.setItem(STORAGE_KEYS.QUALITIES, '[]');
      localStorage.setItem(STORAGE_KEYS.INCIDENTS, '[]');
      localStorage.setItem(STORAGE_KEYS.WEEKLY_QUALITY, '[]');
    } catch {}
    return await purgeAllOperationalCloudRecords();
  };

  const handleSaveProduction = (
    entry: Omit<ProductionEntryRecord, 'id' | 'submissionId' | 'timestamp' | 'revision'>
  ) => {
    if (isClientDemo) {
      showReadOnlyNotice('Save Production Entry');
      return;
    }
    const normSlot = normalizeHourSlot24h(entry.hourSlot);
    const prevExisting = productions.find(
      p => p.lineId === entry.lineId && p.date === entry.date && normalizeHourSlot24h(p.hourSlot) === normSlot
    );
    const newRecord: ProductionEntryRecord = {
      ...entry,
      hourSlot: normSlot,
      id: prevExisting?.id || `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      submissionId: `sub-p-${Date.now()}`,
      timestamp: Date.now(),
      revision: (prevExisting?.revision ?? 0) + 1
    };
    setProductions(prev => [
      newRecord,
      ...prev.filter(
        p => !(p.lineId === newRecord.lineId && p.date === newRecord.date && normalizeHourSlot24h(p.hourSlot) === normSlot)
      )
    ]);
    confirmSaved(pushProductionToCloud(newRecord), `Production, line ${lineDisplayName(newRecord.lineId)}, ${hourLabelOfSlot(newRecord.lineId, normSlot)}`, () =>
      setProductions(prev => [...(prevExisting ? [prevExisting] : []), ...prev.filter(p => p.submissionId !== newRecord.submissionId)]));
  };

  const handleSaveQuality = (
    entry: Omit<QualityEntryRecord, 'id' | 'submissionId' | 'timestamp' | 'revision'>
  ) => {
    if (isClientDemo) {
      showReadOnlyNotice('Save Quality Entry');
      return;
    }
    const normSlot = normalizeHourSlot24h(entry.hourSlot);
    const kind = qualityKindOf({ hourSlot: normSlot, entryType: entry.entryType });
    const prevExisting = allQualities.find(
      q =>
        q.lineId === entry.lineId &&
        q.date === entry.date &&
        normalizeHourSlot24h(q.hourSlot) === normSlot &&
        qualityKindOf(q) === kind
    );
    const newRecord: QualityEntryRecord = {
      ...entry,
      hourSlot: normSlot,
      id: prevExisting?.id || `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      submissionId: `sub-q-${Date.now()}`,
      timestamp: Date.now(),
      revision: (prevExisting?.revision ?? 0) + 1
    };
    setQualities(prev => [
      newRecord,
      ...prev.filter(
        q => !(
          q.lineId === newRecord.lineId &&
          q.date === newRecord.date &&
          normalizeHourSlot24h(q.hourSlot) === normSlot &&
          qualityKindOf(q) === kind
        )
      )
    ]);
    confirmSaved(pushQualityToCloud(newRecord), `${kind === 'AUDIT' ? 'Audit' : 'Quality'}, line ${lineDisplayName(newRecord.lineId)}, ${hourLabelOfSlot(newRecord.lineId, normSlot)}`, () =>
      setQualities(prev => [...(prevExisting ? [prevExisting] : []), ...prev.filter(q => q.submissionId !== newRecord.submissionId)]));
  };

  const handleSaveWeeklyQuality = (record: WeeklyQualityRecord) => {
    if (isClientDemo) {
      showReadOnlyNotice('Save Weekly Quality');
      return;
    }
    setWeeklyQuality(prev => {
      const filtered = prev.filter(w => w.weekKey !== record.weekKey);
      return [...filtered, record].sort((a, b) => a.weekKey.localeCompare(b.weekKey));
    });
    confirmSaved(pushWeeklyQualityToCloud(record), `Weekly OQL, ${record.weekKey}`);
  };

  const handleSaveMonthlyTarget = (entered: MonthlyTargetConfig) => {
    const target = { ...entered, id: monthlyKey(entered) };
    if (isClientDemo) {
      showReadOnlyNotice('Save Monthly Target');
      return;
    }
    setMonthlyTargets(prev => {
      const filtered = prev.filter(m => m.id !== target.id);
      return [...filtered, target];
    });
    confirmSaved(pushMonthlyTargetToCloud(target, monthlyTargets), `Monthly data, ${target.lineId || target.floor}`);
  };

  const handleSaveMonthlyTargets = (entered: MonthlyTargetConfig[]) => {
    const targetsToSave = entered.map(t => ({ ...t, id: monthlyKey(t) }));
    if (isClientDemo) {
      showReadOnlyNotice('Save Monthly Targets');
      return;
    }
    const saveIds = new Set(targetsToSave.map(t => t.id));
    setMonthlyTargets(prev => {
      const remaining = prev.filter(m => !saveIds.has(m.id));
      return [...remaining, ...targetsToSave];
    });
    targetsToSave.forEach(target => {
      confirmSaved(pushMonthlyTargetToCloud(target, monthlyTargets), `Monthly data, ${target.lineId || target.floor}`);
    });
  };

  const handleDeleteProduction = (id: string, reason: string) => {
    if (isClientDemo) {
      showReadOnlyNotice('Delete Production Record');
      return;
    }
    const rec = productions.find(p => p.id === id);
    setProductions(prev => prev.filter(p => p.id !== id));
    if (rec && currentUser) {
      softDeleteCloudRecord(
        'production_entries',
        canonicalProdDocId(rec),
        currentUser.name,
        reason
      );
    }
  };

  const handleDeleteQuality = (id: string, reason: string) => {
    if (isClientDemo) {
      showReadOnlyNotice('Delete Quality Record');
      return;
    }
    const rec = qualities.find(q => q.id === id);
    setQualities(prev => prev.filter(q => q.id !== id));
    if (rec && currentUser) {
      softDeleteCloudRecord('quality_entries', canonicalQaDocId(rec), currentUser.name, reason);
    }
  };

  const handleSaveAccess = async (u: UserAccount, permissions: string[] | null, allowedLines: string[] | null, alertLines: string[] | null) => {
    if (isClientDemo) {
      showReadOnlyNotice('Update User Access');
      return false;
    }
    const ok = DEMO_MODE || await updateCloudUserAccess(u.id, { permissions, allowedLines, alertLines }, currentUser?.name || '');
    if (ok) setUsers(prev => prev.map(x => (x.id === u.id ? { ...x, permissions, allowedLines, alertLines } : x)));
    return ok;
  };
  const handleBlockUser = async (u: UserAccount, blocked: boolean) => {
    if (isClientDemo) {
      showReadOnlyNotice('Block/Unblock User');
      return false;
    }
    const ok = DEMO_MODE || await setCloudUserBlocked(u.id, blocked, currentUser?.name || '');
    if (ok) setUsers(prev => prev.map(x => (x.id === u.id ? { ...x, accountStatus: blocked ? 'SUSPENDED' : 'APPROVED', isActive: !blocked } : x)));
    return ok;
  };
  const handleSaveProfile = async (u: UserAccount, designation: string, floorKey: string) => {
    if (isClientDemo) {
      showReadOnlyNotice('Update User Profile');
      return false;
    }
    const f = designationFields(designation, floorKey);
    const ok = DEMO_MODE || await updateCloudUserProfile(u.id, f, currentUser?.name || '');
    if (ok) setUsers(prev => prev.map(x => (x.id === u.id ? { ...x, designation: f.designation, department: f.department, role: f.role, floor: accountFromRecord(f, u.id).floor } : x)));
    return ok;
  };
  const handleDeleteUser = async (u: UserAccount) => {
    if (isClientDemo) {
      showReadOnlyNotice('Delete User');
      return false;
    }
    const ok = DEMO_MODE || await deleteCloudUser(u.id, u.firebaseUid);
    if (ok) setUsers(prev => prev.filter(x => x.id !== u.id));
    return ok;
  };

  const handleAddComment = (targetId: string, text: string, parentId: string | null) => {
    if (!currentUser) return;
    if (isClientDemo) {
      showReadOnlyNotice('Post Notification Comment');
      return;
    }
    const desig = formatUserDesignation(currentUser);
    const c: AlertComment = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      targetId,
      parentId,
      authorId: currentUser.id,
      authorName: currentUser.name,
      authorRole: desig,
      authorDesignation: desig,
      text: text.slice(0, 1000),
      createdMillis: Date.now()
    };
    setAlertComments(prev => [c, ...prev]);
    confirmSaved(pushAlertCommentToCloud(c), `Comment "${c.text.slice(0, 40)}"`, () => setAlertComments(prev => prev.filter(x => x.id !== c.id)));
  };

  const handleSaveFloorManpower = (record: FloorManpowerRecord) => {
    if (isClientDemo) {
      showReadOnlyNotice('Save Floor Manpower');
      return;
    }
    setFloorTotals(prev => [record, ...prev.filter(r => !(r.floor === record.floor && r.date === record.date))]);
    confirmSaved(pushFloorManpowerToCloud(record), `Floor manpower, ${record.floor}`);
  };

  const handleSaveSetup = (setup: LineTargetConfig) => {
    if (isClientDemo) {
      showReadOnlyNotice('Save Line Target Setup');
      return;
    }
    setTargets(prev => {
      const filtered = prev.filter(t => !(t.lineId === setup.lineId && t.date === setup.date));
      return [setup, ...filtered];
    });
    confirmSaved(pushSetupToCloud(setup), `Target, line ${lineDisplayName(setup.lineId)}`);
  };

  const handleToggleLineActive = (lineId: string) => {
    if (isClientDemo) {
      showReadOnlyNotice('Toggle Line Master Status');
      return;
    }
    const line = lines.find(l => l.id === lineId);
    if (!line) return;
    const changed: LineMasterItem = { ...line, isActive: !line.isActive, closedOn: getBangladeshTodayIso() };
    setLineList(prev => {
      const next = applySavedLines(prev, [changed]);
      if (DEMO_MODE) return next;
      try {
        localStorage.setItem(STORAGE_KEYS.LINE_MASTER, JSON.stringify(next));
      } catch (e) {
        console.warn('Failed to save lines to storage:', e);
      }
      void pushLineMasterToCloud(next);
      return next;
    });
  };

  const handleTriggerInstallDesktop = async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      setDeferredInstallPrompt(null);
    } else {
      setShowInstallDesktopModal(true);
    }
  };

  const liveStats = {
    targetsCount: targets.filter(t => !t.isDemo).length,
    productionsCount: productions.filter(p => !p.isDemo).length,
    qualitiesCount: qualities.filter(q => !q.isDemo).length,
    incidentsCount: incidents.filter(i => !i.isDemo).length
  };

  const closeMenu = () => {
    setMenuOpen(false);
    if (!IN_ERP) return;
    // The ERP's menu stays in reach while one of these is open, so the next page must take its place, not hide behind it.
    setShowQuickEntry(false);
    setShowEntryModal(false);
    setEntryModule(undefined);
    setShowIncidentModal(false);
    setShowMyAlerts(false);
    setShowOperatorList(false);
    setShowReportsModal(false);
    setShowAdminModal(false);
    setShowSettings(false);
    setAdminStart(undefined);
    setShowLinePicker(false);
  };
  const toggleMenu = () => {
    if (window.matchMedia('(min-width: 768px)').matches) {
      setSidebarHidden(v => {
        const next = !v;
        try { localStorage.setItem('nfl_sidebar_hidden', next ? '1' : '0'); } catch {}
        return next;
      });
    } else {
      setMenuOpen(v => !v);
    }
  };
  const myIncidents = useMemo(() => incidents.filter(i => myFloorOk(i.floor)), [incidents, lockedFloor]);
  const myProductions = useMemo(() => productions.filter(p => myFloorOk(p.floor)), [productions, lockedFloor]);
  const myQualities = useMemo(() => qualities.filter(q => myFloorOk(q.floor)), [qualities, lockedFloor]);
  // The buyer's weekly result is one figure for the whole factory, so it is for central people.
  const myWeekly = useMemo(() => (lockedFloor ? [] : weeklyQuality), [weeklyQuality, lockedFloor]);
  const notificationCount = floorAlerts.length;
  const boardIncidents = useMemo(() => periodIncidents.filter(i => myFloorOk(i.floor)), [periodIncidents, lockedFloor]);
  const runningNpt = myIncidents.filter(i => i.status !== 'RESOLVED').length;

  const latestBannerComment = useMemo(() => {
    if (alertComments.length === 0) return null;
    const validTargets = new Set<string>([
      ...myIncidents.map(i => i.id),
      ...floorAlerts.map(a => a.key)
    ]);
    const sorted = [...alertComments]
      .filter(c => (validTargets.size === 0 && !lockedFloor) || validTargets.has(c.targetId))
      .sort((a, b) => b.createdMillis - a.createdMillis);
    return sorted.length > 0 ? sorted[0] : null;
  }, [alertComments, myIncidents, alerts, lockedFloor]);

  const describeCommentTarget = (targetId: string): string => {
    if (targetId.startsWith('oql|')) {
      const parts = targetId.split('|');
      return `${lineDisplayName(parts[1] || '')} · High OQL`;
    }
    if (targetId.startsWith('auditfail|')) {
      const parts = targetId.split('|');
      return `${lineDisplayName(parts[1] || '')} · OQL Audit Fail`;
    }
    if (targetId.startsWith('dhu|')) return `${lineDisplayName(targetId.split('|')[1] || '')} · High DHU`;
    const inc = incidents.find(i => i.id === targetId);
    if (inc) {
      return `${lineDisplayName(inc.lineId)} (${inc.floor})`;
    }
    return 'Notification';
  };

  useErpFrame({
    ready: !authChecking,
    userName: currentUser?.name,
    leaveFullPage: () => setLineTv(prev => ({ ...prev, lineId: null })),
    onTheme: setTheme,
    onFeed: link => { if (currentUser?.role === 'ADMIN') void saveErpLink(link, lineList); }
  });

  if (authChecking) {
    return <LoadingScreen />;
  }

  if (!currentUser) {
    return (
      <LoginView
        notice={restoreNotice}
        users={users}
        onLogin={u => {
          setCurrentUser(u);
          setIsAuthenticatedAdmin(u.role === 'ADMIN');
          full.enter();
        }}
        onUpdateAdmin={newAdmin => {
          setUsers(prev => [newAdmin, ...prev.filter(u => u.username !== newAdmin.username)]);
        }}
      />
    );
  }

  const onNpt = nptTab !== null;
  const onTargets = targetsOpen && canUseEntryModule('TARGET', currentUser.role, currentUser.permissions);
  const linePicker = showLinePicker && (
    <LineTvPicker
      lines={myLines}
      onPick={lineId => { setLineTv(prev => ({ ...prev, lineId })); setShowLinePicker(false); }}
      onClose={() => setShowLinePicker(false)}
    />
  );

  // The client demo sign-in and made-up entries live on the open page only, so that page is not loaded again by itself.
  const newVersion = !cloudOff && (
    <NewVersion
      busy={nptTab === 'entry' || Boolean(ending) || showQuickEntry || showOperatorList || showMyAlerts || showEntryModal || showIncidentModal || showReportsModal || showAdminModal || showSettings || showRoleSelector || showLinePicker || refused.length > 0}
      unsaved={() => hasUnsavedTargets(currentUser.id, todayIso)}
      raised={onTargets}
      keep={() => ({ floor: chosenFloor, period: selectedPeriod, view: activeDeviceView, page: shownPage(), full: full.wanted ? 'yes' : 'no' })}
    />
  );

  if (lineTvLine) {
    return (
      <>
        {newVersion}
        <LineTv
          key={lineTvLine.id}
          line={lineTvLine}
          mode={lineTv.mode}
          slideSec={lineTv.slideSec}
          onViewChange={(mode, slideSec) => setLineTv(prev => ({ ...prev, mode, slideSec }))}
          station={lineTv.station}
          onStationChange={station => setLineTv(prev => ({ ...prev, station }))}
          onToggleTheme={() => setTheme(prev => (prev === 'light' ? 'dark' : 'light'))}
          onChangeLine={() => setShowLinePicker(true)}
          onStep={by => {
            const floor = lines.filter(l => l.floor === lineTvLine.floor && l.isActive !== false && !isFinishingUnit(l.id));
            const next = floor[(floor.indexOf(lineTvLine) + by + floor.length) % floor.length];
            if (next) setLineTv(prev => ({ ...prev, lineId: next.id.toUpperCase() }));
          }}
          onClose={() => { full.backToDashboard(); setLineTv(prev => ({ ...prev, lineId: null })); }}
          sample={DEMO_MODE}
          saved={cloudOff ? undefined : { setups: targets, productions, qualities: allQualities, incidents }}
          demoData={cloudOff ? { setups: targets, productions, qualities: allQualities, incidents } : undefined}
        />
        {linePicker}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--wb-bg)] text-slate-900 font-sans flex">
      {newVersion}
      {linePicker}
      {/* ---------- Side menu: slides in on a phone, stays open on a computer ---------- */}
      {menuOpen && <div className="fixed inset-0 z-30 bg-black/60 md:hidden" onClick={() => setMenuOpen(false)} />}
      <aside
        className={`fixed md:sticky top-0 z-40 h-screen w-64 shrink-0 flex-col border-r border-[var(--shell-line)] bg-[var(--shell-side)] text-[var(--shell-side-txt)] transition-transform duration-200 ${
          IN_ERP || full.on ? 'hidden' : menuOpen ? 'flex translate-x-0' : `hidden -translate-x-full ${sidebarHidden ? '' : 'md:flex md:translate-x-0'}`
        }`}
      >
        <div className="flex items-center gap-3 px-4 py-4">
          <div className="grid h-10 w-10 place-items-center overflow-hidden rounded-[10px] bg-white shadow">
            <NflLogo size={34} demoMode={isClientDemo} />
          </div>
          <div className="leading-tight">
            <div className="text-[15px] font-extrabold">{isClientDemo ? 'DEMO LIVE' : 'NFL LIVE'}</div>
            <div className="text-[11px] text-slate-400">Production &amp; Quality</div>
          </div>
        </div>

        <nav data-main-menu className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          <div className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Dashboard</div>
          <button
            data-nav="ALL"
            onClick={() => { closeMenu(); showTargets(false); full.enter(); setActiveDeviceView('TV'); setPageRequest({ page: 'ALL', n: Date.now() }); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" /></svg>
            <span className="flex-1">Overview (All)</span>
          </button>
          <button
            data-nav="PRODUCTION"
            onClick={() => { closeMenu(); showTargets(false); full.enter(); setActiveDeviceView('TV'); setPageRequest({ page: 'PRODUCTION', n: Date.now() }); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21V9l6 4V9l6 4V5h3v16z" /></svg>
            <span className="flex-1">Production</span>
          </button>
          <button
            data-nav="QUALITY"
            onClick={() => { closeMenu(); showTargets(false); full.enter(); setActiveDeviceView('TV'); setPageRequest({ page: 'QUALITY', n: Date.now() }); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12l5 5L20 6" /></svg>
            <span className="flex-1">Quality</span>
          </button>
          <button
            data-nav="TABLE"
            onClick={() => { closeMenu(); showTargets(false); full.enter(); setActiveDeviceView('TV'); setPageRequest({ page: 'TABLE', n: Date.now() }); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18v14H3zM3 10h18M3 15h18M9 5v14" /></svg>
            <span className="flex-1">Line table</span>
          </button>
          <button
            onClick={() => { closeMenu(); setShowLinePicker(true); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18v12H3zM8 21h8M12 17v4" /></svg>
            <span className="flex-1">Line TV</span>
          </button>
          <button
            data-nav="MOBILE"
            onClick={() => { closeMenu(); showTargets(false); setActiveDeviceView('MOBILE'); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2" /></svg>
            <span className="flex-1">Compact view</span>
          </button>
          <div className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Data entry</div>
          <button
            {...MAIN_ENTRY}
            onClick={() => { closeMenu(); setShowQuickEntry(true); }}
            className="flex w-full items-center gap-3 rounded-lg bg-nfl-action px-3 py-2.5 text-left text-[13px] font-bold text-white hover:bg-nfl-action-hover"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" /></svg>
            <span className="flex-1">Quick entry</span>
          </button>
          {ENTRY_MODULES.filter(m => canUseEntryModule(m.id, currentUser?.role, currentUser?.permissions)).map(m => (
            <button
              key={m.id}
              onClick={() => { closeMenu(); if (m.id === 'TARGET') return showTargets(true); if (m.id === 'NPT') return showNpt('entry'); setEntryModule(m.id); setShowEntryModal(true); }}
              aria-current={(m.id === 'TARGET' && onTargets) || (m.id === 'NPT' && nptTab === 'entry') ? 'page' : undefined}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold ${(m.id === 'TARGET' && onTargets) || (m.id === 'NPT' && nptTab === 'entry') ? 'bg-[var(--nfl-nav)] text-white' : 'text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]'}`}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={m.icon} /></svg>
              <span className="flex-1">{isClientDemo ? m.label.replace(/NFL/g, 'DEMO') : m.label}</span>
            </button>
          ))}
          {(currentUser?.role === 'ADMIN' || currentUser?.role === 'IE') && (
            <button
              onClick={() => { closeMenu(); setShowOperatorList(true); }}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5h18v14H3zM8.5 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5.5 16c.4-1.6 1.6-2.3 3-2.3s2.6.7 3 2.3M14.5 10H18M14.5 14H18" /></svg>
              <span className="flex-1">Operator list (ID, name)</span>
            </button>
          )}
          <div className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Work</div>
          {!isClientDemo && dutiesOf(currentUser).length > 0 && (
            <button
              onClick={() => { closeMenu(); setShowMyAlerts(true); }}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" /></svg>
              <span className="flex-1">My alerts</span>
            </button>
          )}
          {([['running', 'NPT running now', 'M12 8v5l3 2M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM9 2h6'], ['report', 'NPT report', 'M4 20V10M10 20V4M16 20v-7M21 20H3']] as Array<[NptTab, string, string]>).map(([tab, name, icon]) => (
            <button
              key={tab}
              onClick={() => { closeMenu(); showNpt(tab); }}
              aria-current={nptTab === tab ? 'page' : undefined}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold ${nptTab === tab ? 'bg-[var(--nfl-nav)] text-white' : 'text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]'}`}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
              <span className="flex-1">{name}</span>
              {tab === 'running' && runningNpt > 0 && <span className="rounded-full bg-nfl-bad-fill px-2 py-0.5 text-[10px] font-bold text-white">{runningNpt}</span>}
            </button>
          ))}
          <button
            onClick={() => { closeMenu(); setShowIncidentModal(true) }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l10 18H2L12 3zM12 10v5M12 18v.01" /></svg>
            <span className="flex-1">Notifications (NPT, audit, DHU)</span>{notificationCount > 0 && (
              <span className="rounded-full bg-nfl-bad-fill px-2 py-0.5 text-[10px] font-bold text-white">{notificationCount}</span>
            )}
          </button>
      
          <button
            onClick={() => { closeMenu(); setShowReportsModal(true) }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M7 3h7l5 5v13H7V3zM14 3v5h5M10 13h6M10 17h6" /></svg>
            <span className="flex-1">Reports &amp; Excel export</span>
          </button>
      {currentUser?.role === 'ADMIN' && (
        <>
          <div className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">Admin</div>
          <button
            onClick={() => { closeMenu(); setAdminStart('SETTINGS'); setShowAdminModal(true); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6" /></svg>
            <span className="flex-1">Settings</span>
          </button>
          <button
            onClick={() => { closeMenu(); setAdminStart('USERS'); setShowAdminModal(true); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M19 8v6M16 11h6" /></svg>
            <span className="flex-1">Users & approvals</span>
          </button>
          <button
            onClick={() => { closeMenu(); setAdminStart('LINES'); setShowAdminModal(true); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
            <span className="flex-1">Line master</span>
          </button>
          <button
            onClick={() => { closeMenu(); setAdminStart('DEMO'); setShowAdminModal(true); }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
            <span className="flex-1">Data clean & reset</span>
          </button>
        </>
      )}
          <div className="px-3 pb-1 pt-3 text-[10px] font-bold uppercase tracking-widest text-slate-400">More</div>
          {currentUser.role !== 'ADMIN' && hasDefectList(currentUser) && (
            <button
              onClick={() => { closeMenu(); setShowSettings(true); }}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6" /></svg>
              <span className="flex-1">Settings</span>
            </button>
          )}
      
          <button
            {...NOT_IN_ERP}
            onClick={() => { closeMenu(); handleTriggerInstallDesktop() }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)] hover:text-[var(--nfl-text)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>
            <span className="flex-1">Install desktop app</span>
          </button>
        </nav>

        <div className="border-t border-[var(--shell-line)] p-3">
          <button
            onClick={() => { if (isAuthenticatedAdmin && !isClientDemo) { setShowRoleSelector(true); setMenuOpen(false); } }}
            title={isAuthenticatedAdmin && !isClientDemo ? 'Admin role preview' : `Signed in as ${currentUser.name}`}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-[var(--shell-hover)]"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-nfl-action text-[13px] font-extrabold text-white">
              {currentUser.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[13px] font-bold">{currentUser.name}</span>
              <span className="block text-[11px] text-slate-400">{formatUserDesignation(currentUser)}</span>
            </span>
          </button>
          <button
            onClick={() => {
              const signedOut = signOutWebCloudSession();
              clearSessionCache();
              if (DEMO_MODE) { void signedOut.then(() => switchDemoMode(false)); return; }
              setCurrentUser(null);
              setIsAuthenticatedAdmin(false);
              setShowRoleSelector(false);
              setMenuOpen(false);
            }}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--shell-line)] py-2 text-[12px] font-bold text-[var(--shell-side-txt)] hover:bg-[var(--shell-hover)]"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4H5v16h4M16 8l4 4-4 4M20 12H9" /></svg>
            Logout
          </button>
        </div>
      </aside>

      {/* The made-up figures come in at once, and the browser would scroll the page along with them. */}
      <div className={`flex min-w-0 flex-1 flex-col ${onTargets ? 'md:h-[100dvh]' : ''}`} style={DEMO_MODE ? { overflowAnchor: 'none' } : undefined}>
        {/* ---------- Slim top bar ---------- */}
        <div className="sticky top-0 z-20">
        <header className={`${IN_ERP || full.on ? 'hidden' : 'flex'} items-center gap-2 border-b border-[var(--shell-top-line)] bg-[var(--shell-top)] px-3 py-2 text-[var(--shell-top-txt)] backdrop-blur`}>
          <button
            onClick={toggleMenu}
            aria-label="Open menu"
            title="Show or hide the menu"
            className="grid h-9 w-9 place-items-center rounded-lg border border-[var(--shell-top-line)] bg-[var(--shell-top-btn)]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap text-[15px] font-extrabold md:text-[16px]">
            <span className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-md bg-white shadow-sm">
              <NflLogo size={22} demoMode={isClientDemo} />
            </span>
            <span className="max-[400px]:hidden md:hidden">{isClientDemo ? 'DEMO LIVE' : 'NFL LIVE'}</span>
            <span className="hidden md:inline">{isClientDemo ? 'DEMO LIVE' : 'NFL LIVE'} Production &amp; Quality</span>
          </div>
          <button onClick={() => setShowQuickEntry(true)} className="flex h-9 items-center gap-1.5 rounded-lg bg-nfl-action px-3 text-[12px] font-bold text-white hover:bg-nfl-action-hover">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" /></svg>
            Entry
          </button>
          {/* Two clear choices; the one in use is filled. */}
          <div
            role="group"
            aria-label="Day or Night mode"
            className="flex items-center rounded-full border border-[var(--shell-top-line)] bg-[var(--shell-top-btn)] p-0.5 text-[11px] font-bold"
          >
            <button
              onClick={() => setTheme('light')}
              aria-pressed={theme === 'light'}
              title="Day mode"
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${theme === 'light' ? 'bg-nfl-action text-white shadow' : 'opacity-70 hover:opacity-100'}`}
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
              <span className="hidden sm:inline">Day</span>
            </button>
            <button
              onClick={() => setTheme('dark')}
              aria-pressed={theme === 'dark'}
              title="Night mode"
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${theme === 'dark' ? 'bg-nfl-action text-white shadow' : 'opacity-70 hover:opacity-100'}`}
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
              <span className="hidden sm:inline">Night</span>
            </button>
          </div>
          {notificationCount > 0 && (
            <button
              onClick={() => setShowIncidentModal(true)}
              title="Open stoppages, failed audits and hours with a DHU above 10% today"
              className="rounded-lg bg-nfl-bad-fill px-2.5 py-1 text-[11px] font-black text-white"
            >
              {notificationCount}<span className="hidden sm:inline"> alerts</span>
            </button>
          )}
          <span
            title={`Live Bangladesh Time (AM/PM) · Cloud: ${cloudConnected ? 'Synced' : 'Local'}`}
            className="whitespace-nowrap rounded-full border border-[var(--shell-top-line)] bg-[var(--shell-top-btn)] px-2.5 py-1 text-[11px] font-black text-[var(--shell-top-txt)] hidden sm:flex items-center gap-1.5 shadow-sm"
          >
            <span
              className="inline-block h-2 w-2 rounded-full animate-pulse shrink-0"
              style={{ backgroundColor: cloudConnected ? 'var(--wb-green)' : 'var(--wb-amber)' }}
            />
            <span className="tabular-nums">{liveClockStr}</span>
          </span>
        </header>

        {DEMO_MODE && (
          <div role="status" className="flex items-center justify-between gap-3 bg-nfl-weak-fill px-4 py-2 text-xs sm:text-sm font-bold text-white">
            <span><b className="font-black">DEMO MODE</b> All figures are made up. Nothing is sent to the server, and nobody else sees this.</span>
            <button type="button" onClick={() => handleSwitchDemoMode(false)} className="min-h-[44px] shrink-0 rounded-lg bg-slate-950 px-4 text-sm text-white">Turn off</button>
          </div>
        )}
        </div>

        {!isClientDemo && (cloudState === 'limit' || cloudState === 'offline') && (
          <div role="status" className="border-b border-amber-400 bg-amber-100 px-4 py-2 text-sm font-bold text-amber-950">
            {cloudState === 'limit'
              ? `Today's free cloud limit is used up. Your internet is fine. Numbers may be old or missing until ${limitResetText()}.`
              : 'No answer from the cloud. Numbers may be old until the connection is back.'}
          </div>
        )}

        {!isClientDemo && pastState.status !== 'ready' && (
          <div role="status" className="flex flex-wrap items-center gap-3 border-b border-sky-300 bg-sky-100 px-4 py-2 text-sm font-bold text-sky-950">
            <span>
              {pastState.status === 'reading' ? `Reading the days of ${PERIOD_NAME[selectedPeriod]}. The numbers are not complete yet.`
                : pastState.status === 'ask' ? `${PERIOD_NAME[selectedPeriod].replace(/^./, c => c.toUpperCase())} has ${pastState.reads.toLocaleString('en-US')} records that are not on this device yet. Reading them uses ${Math.round(pastState.reads / 500)}% of the factory's free cloud limit for today. Until then the numbers are not complete.`
                : pastState.status === 'limit' ? `The days of ${PERIOD_NAME[selectedPeriod]} could not be read: today's free cloud limit is used up. Try again after ${limitResetText()}.`
                : `The days of ${PERIOD_NAME[selectedPeriod]} could not be read. Check the internet and try again.`}
            </span>
            {pastState.status !== 'reading' && (
              <button type="button" className="min-h-[40px] rounded-lg bg-sky-800 px-4 text-white" onClick={() => (pastState.status === 'ask' ? setAllowMany(pastWanted) : setPastTry(n => n + 1))}>
                {pastState.status === 'ask' ? 'Read them now' : 'Try again'}
              </button>
            )}
          </div>
        )}

        {/* ---------- Client Demo / Buyer Showcase Banner + Upwork CTA ---------- */}
        {isClientDemo && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/40 bg-nfl-bar px-3 py-2 text-xs text-white shadow-lg">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-nfl-weak-fill px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white shadow">
                Live Client Demo (Read-Only Entry)
              </span>
              <span className="font-bold text-emerald-200 hidden xl:inline">
                Full Garment ERP, TV Wallboard, Quality (DHU/OQL) &amp; NPT System · Firebase Connected
              </span>
              <div className="flex flex-wrap items-center gap-1 ml-1">
                <button
                  type="button"
                  onClick={() => { showTargets(false); setActiveDeviceView('TV'); setPageRequest({ page: 'ALL', n: Date.now() }); }}
                  className="rounded bg-[#ffffff26] hover:bg-[#ffffff40] px-2 py-1 text-[11px] font-extrabold text-white transition"
                >
                  TV Wallboard
                </button>
                <button
                  type="button"
                  onClick={() => { showTargets(false); setActiveDeviceView('MOBILE'); }}
                  className="rounded bg-[#ffffff26] hover:bg-[#ffffff40] px-2 py-1 text-[11px] font-extrabold text-white transition"
                >
                  Mobile View
                </button>
                <button
                  type="button"
                  onClick={() => { setEntryModule(undefined); setShowEntryModal(true); }}
                  className="rounded bg-nfl-weak-fill hover:opacity-90 px-2.5 py-1 text-[11px] font-black text-white transition shadow"
                >
                  View All 7 Entry Forms (Read-Only)
                </button>
                <button
                  type="button"
                  onClick={() => setShowIncidentModal(true)}
                  className="rounded bg-[#ffffff26] hover:bg-[#ffffff40] px-2 py-1 text-[11px] font-extrabold text-white transition"
                >
                  NPT &amp; Comments
                </button>
                <button
                  type="button"
                  onClick={() => setShowReportsModal(true)}
                  className="rounded bg-[#ffffff26] hover:bg-[#ffffff40] px-2 py-1 text-[11px] font-extrabold text-white transition"
                >
                  Excel Reports
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowShareDemoModal(true)}
                className="rounded-lg border border-blue-400/50 bg-blue-900/70 hover:bg-blue-800 px-2.5 py-1 text-[11px] font-extrabold text-blue-100 transition"
              >
                Demo &amp; Upwork Link
              </button>
              <a
                href={upworkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-nfl-good-fill hover:bg-emerald-700 px-3 py-1 text-[11px] font-black text-white shadow-md transition"
              >
                <span>Hire / Order on Upwork</span>
              </a>
            </div>
          </div>
        )}

        {clientDemoToast && (
          <div className="flex items-center justify-between gap-2 bg-nfl-weak-fill px-4 py-2 text-xs font-black text-white shadow">
            <span>{clientDemoToast}</span>
            <button type="button" onClick={() => setClientDemoToast(null)} className="font-black px-2">✕</button>
          </div>
        )}

        {/* ---------- Top Notification Comment Strip (shows Name, Designation, and What They Said) ---------- */}
        {!full.on && latestBannerComment && latestBannerComment.id !== dismissedCommentId && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wb-line)] bg-[var(--wb-panel)] px-3 py-2 text-xs text-[var(--wb-txt)]">
            <button
              type="button"
              onClick={() => setShowIncidentModal(true)}
              className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left hover:opacity-95"
            >
              <span className="rounded bg-nfl-action px-1.5 py-0.5 text-[11px] font-bold text-white">
                New comment
              </span>
              <b className="font-black">{latestBannerComment.authorName}</b>
              <span className="rounded border border-[var(--wb-line)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--wb-muted)]">
                {resolveCommentDesignation(latestBannerComment, users)}
              </span>
              <span className="rounded bg-[var(--wb-bg)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--wb-muted)]">
                {describeCommentTarget(latestBannerComment.targetId)}
              </span>
              <span className="min-w-[160px] flex-1 basis-full whitespace-normal font-bold sm:basis-0 sm:truncate">
                “{latestBannerComment.text}”
              </span>
              <span className="text-[10px] text-[var(--wb-muted)]">
                {formatCommentAgo(latestBannerComment.createdMillis)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDismissedCommentId(latestBannerComment.id)}
              title="Dismiss comment banner"
              className="rounded px-2 py-0.5 text-xs font-bold text-[var(--wb-muted)] hover:bg-[var(--wb-bg)]"
            >
              ✕
            </button>
          </div>
        )}

      {/* Main View Area */}
      <main className={onTargets ? 'min-h-0 flex-1 md:overflow-auto' : 'flex-1'}>
        {onTargets ? (
          <TargetPage
            key={todayIso}
            onlyFloor={lockedFloor}
            startFloor={([...SEWING_FLOORS, ...DEPARTMENT_FLOORS] as PhysicalFloor[]).find(f => f === selectedFloor)}
            lines={lines}
            targets={targets}
            productions={productions}
            floorTotals={floorTotals}
            date={todayIso}
            userId={currentUser.id}
            userName={currentUser.name}
            loading={!cloudOff && !setupsReady && cloudState !== 'limit' && cloudState !== 'offline'}
            readOnly={isClientDemo}
            onSaveSetup={handleSaveSetup}
            onSaveFloorManpower={handleSaveFloorManpower}
          />
        ) : onNpt ? (
          <NptPage
            tab={nptTab}
            onTab={showNpt}
            lines={myLines}
            incidents={myIncidents}
            setups={targets}
            lockedFloor={lockedFloor}
            startFloor={selectedFloor}
            today={todayIso}
            canEnter={entersNpt}
            isMechanic={isMechanic}
            mechanics={mechanics}
            staff={staff || NO_STAFF}
            local={cloudOff}
            trouble={cloudOff || dashboardOpened ? null : alertCloud === 'limit' ? `Today's free cloud limit is used up. New NPT does not come until ${limitResetText()}.` : alertCloud === 'offline' ? 'No answer from the cloud. New NPT does not come until the connection is back.' : null}
            onSave={handleSaveNpt}
            onCorrect={handleCorrectNpt}
            onTake={id => handleAcknowledgeIncident(id, currentUser.name)}
            onArrived={handleArrived}
            onEnd={handleEndNpt}
          />
        ) : activeDeviceView === 'MOBILE' ? (
          <div className="max-w-lg mx-auto min-h-screen bg-[var(--wb-bg)] shadow-xl relative border-x border-[var(--wb-line)]">
            <MobileDashboard
              live={cloudConnected}
              pageRequest={pageRequest}
              selectedFloor={selectedFloor}
              lockedFloor={lockedFloor}
              onSelectFloor={setSelectedFloor}
              selectedPeriod={selectedPeriod}
              onSelectPeriod={setSelectedPeriod}
              kpis={floorKpis}
              floorBenchmarks={floorBenchmarks}
              lineSummaries={lineSummaries}
              hourlySeries={hourlySeries}
            departmentSummaries={departmentSummaries}
            finishing={finishing}
              weeklyQuality={myWeekly}
              productions={myProductions}
              qualities={myQualities}
              topDefects={topDefects}
              highestDhuLines={highestDhuLines}
              openIncidents={openIncidents}
              allIncidents={boardIncidents}
              onOpenIncidentPanel={() => setShowIncidentModal(true)}
              onOpenLine={openLinePage}
              onNavigateToReports={() => setShowReportsModal(true)}
            />
          </div>
        ) : (
          <TvDesktopDashboard
            live={cloudConnected}
            full={full.on ? { onLeave: full.leave, onEntry: () => { full.leave(); setShowQuickEntry(true); }, alerts: notificationCount, clock: liveClockStr } : undefined}
            onFull={IN_ERP || isClientDemo ? undefined : full.enter}
            theme={theme}
            onToggleTheme={IN_ERP ? undefined : () => setTheme(prev => prev === 'light' ? 'dark' : 'light')}
            pageRequest={pageRequest}
            selectedFloor={selectedFloor}
            lockedFloor={lockedFloor}
            onSelectFloor={setSelectedFloor}
            selectedPeriod={selectedPeriod}
            onSelectPeriod={setSelectedPeriod}
            kpis={floorKpis}
            floorBenchmarks={floorBenchmarks}
            lineSummaries={lineSummaries}
            hourlySeries={hourlySeries}
            departmentSummaries={departmentSummaries}
            finishing={finishing}
            weeklyQuality={myWeekly}
            productions={myProductions}
            qualities={myQualities}
            topDefects={topDefects}
            highestDhuLines={highestDhuLines}
            openIncidents={openIncidents}
            allIncidents={boardIncidents}
            onOpenIncidentPanel={() => setShowIncidentModal(true)}
            onOpenLine={openLinePage}
          />
        )}
      </main>

      {/* MODAL 1: ROLE SWITCHER (ADMIN ONLY) */}
      {showRoleSelector && isAuthenticatedAdmin && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="text-sm font-black text-slate-900">
                Select Authorized Role &amp; User
              </h3>
              <button
                onClick={() => setShowRoleSelector(false)}
                className="text-slate-400 hover:text-slate-700 font-bold"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Permissions (including Admin &amp; Auditor access for Hourly OQL Audit and Weekly BS OQL / {isClientDemo ? 'DEMO' : 'NFL'} AQC) are enforced based on your active role:
            </p>
            <div className="max-h-80 overflow-y-auto space-y-1.5">
              {users.map(u => (
                <div
                  key={u.id}
                  onClick={() => {
                    setCurrentUser(u);
                    setShowRoleSelector(false);
                  }}
                  className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition ${
                    currentUser.id === u.id
                      ? 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-500'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div>
                    <div className="text-xs font-black text-slate-900">{u.name}</div>
                    <div className="text-[10px] text-slate-500">
                      ID: <b>{u.username}</b> • Designation: <b className="text-blue-800">{formatUserDesignation(u)}</b> • Floor: {u.floor || 'All'}
                    </div>
                  </div>
                  {currentUser.id === u.id && (
                    <span className="text-blue-600 font-bold text-xs">✓ Active</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: INCIDENT MANAGER & STOPWATCH */}
      {showIncidentModal && (
        <IncidentManager
          incidents={myIncidents}
          users={users}
          currentUserRole={currentUser.role}
          currentUserName={currentUser.name}
          currentUserDesignation={currentUser.designation}
          onOpenNpt={() => { setShowIncidentModal(false); showNpt('running'); }}
          onMuteDeviceAlarm={handleMuteAlarm}
          onAcknowledgeIncident={handleAcknowledgeIncident}
          onResolveIncident={handleEndNpt}
          comments={alertComments}
          lockedFloor={lockedFloor}
          onAddComment={handleAddComment}
          problems={floorAlerts.filter(a => a.kind !== 'NPT')}
          myAlertKeys={alertsFor(alerts, currentUser, Date.now()).map(a => a.key)}
          onTake={handleTakeAlert}
          onPurgeDemoAlerts={handlePurgeDemoAlerts}
          onClose={() => setShowIncidentModal(false)}
        />
      )}

      {/* These pages cover the whole screen, and with it the bar that says that the figures are made up. */}
      {DEMO_MODE && (showQuickEntry || showMyAlerts) && (
        <div className="pointer-events-none fixed inset-0 z-[80] flex items-start justify-center border-4 border-amber-400">
          <span className="rounded-b-lg bg-nfl-weak-fill px-3 pb-0.5 text-xs font-black text-white">DEMO MODE</span>
        </div>
      )}

      {refused.length > 0 && !showQuickEntry && (
        <div role="alert" className="fixed inset-x-2 top-2 z-[90] mx-auto flex max-w-xl items-start gap-3 rounded-xl bg-red-700 p-4 text-white shadow-2xl">
          <div className="min-w-0 flex-1 text-sm font-bold">
            <p className="text-base font-black">Not saved</p>
            <p className="mt-0.5">{refused.slice(0, 4).join('; ')}{refused.length > 4 ? ` and ${refused.length - 4} more` : ''}</p>
            <p className="mt-1 font-semibold">The server refused it. You may not have permission for this line or for changing a saved entry. Ask an Admin or IE to enter it.</p>
          </div>
          <button type="button" onClick={() => setRefused([])} className="min-h-[44px] shrink-0 rounded-lg bg-white px-4 text-sm font-black text-red-800">Close</button>
        </div>
      )}

      {showQuickEntry && (
        <QuickEntry
          refused={refused}
          onRefusedSeen={() => setRefused([])}
          unsent={unsent}
          loading={entryLoading}
          trouble={lookCloud === 'limit' ? `Today's free cloud limit is used up until ${limitResetText()}. Your internet is fine.` : lookCloud === 'offline' ? 'The cloud does not answer.' : null}
          onCheckSaved={checkSaved}
          onLook={setEntryLook}
          user={currentUser}
          lines={lines}
          lockedFloor={lockedFloor}
          targets={targets}
          productions={productions}
          qualities={allQualities}
          incidents={incidents}
          onSaveProduction={handleSaveProduction}
          onSaveQuality={handleSaveQuality}
          onSaveSetup={handleSaveSetup}
          onSaveNpt={handleSaveNpt}
          onCorrectNpt={handleCorrectNpt}
          onResolveNpt={handleEndNpt}
          mechanics={mechanics}
          onOpenTarget={() => { setShowQuickEntry(false); showTargets(true); }}
          staff={staff || NO_STAFF}
          readOnlyDemo={isClientDemo}
          onClose={() => { setShowQuickEntry(false); if (!dashboardOpened && startsAtAlerts(currentUser)) setShowMyAlerts(true); }}
        />
      )}

      {showOperatorList && (
        <OperatorListPage list={staff} trouble={staffTrouble} onChange={handleChangeStaff} onClose={() => setShowOperatorList(false)} />
      )}

      {showMyAlerts && !showQuickEntry && (
        <MyAlerts
          user={currentUser}
          alerts={alerts}
          comments={alertComments}
          onComment={handleAddComment}
          loading={!dashboardOpened && problemsToday === null}
          problem={(state => (state === 'limit'
            ? `Today's free cloud limit is used up. New alerts do not come until ${limitResetText()}.`
            : state === 'offline' ? 'No answer from the cloud. New alerts do not come until the connection is back.' : null))(dashboardOpened ? cloudState : alertCloud)}
          onTake={handleTakeAlert}
          muted={mutedAlerts}
          onArrived={a => handleArrived(a.key)}
          onRunningAgain={a => handleEndNpt(a.key)}
          onQuickEntry={() => setShowQuickEntry(true)}
          onDashboard={() => setShowMyAlerts(false)}
        />
      )}
      {!isClientDemo && (
        <LineAlertPopups user={currentUser} alerts={alerts} incidents={incidents} comments={alertComments} onComment={handleAddComment} onCommentRead={setDismissedCommentId} muted={mutedAlerts} listOpen={showMyAlerts && !showQuickEntry} onTake={handleTakeAlert}
          onOpenList={showQuickEntry ? undefined : () => setShowMyAlerts(true)} />
      )}

      {ending && endingIncident && (
        <EndNptDialog
          key={ending.id}
          incident={endingIncident}
          endedAt={ending.at}
          me={isMechanic ? { id: currentUser.username || currentUser.id, name: currentUser.name } : null}
          mechanics={mechanics}
          staff={staff || NO_STAFF}
          onEnd={finishNpt}
          onCancel={() => setEnding(null)}
        />
      )}

      {/* MODAL 3: DATA ENTRY FORMS */}
      {showEntryModal && (
        <EntryForms
          lines={lines}
          currentUserName={currentUser.name}
          currentUserRole={currentUser.role}
          weeklyRecords={weeklyQuality}
          onSaveProduction={handleSaveProduction}
          onSaveQuality={handleSaveQuality}
          onSaveSetup={handleSaveSetup}
          onSaveWeeklyQuality={handleSaveWeeklyQuality}
          onSaveMonthlyTarget={handleSaveMonthlyTarget}
          onSaveMonthlyTargets={handleSaveMonthlyTargets}
          monthlyTargets={monthlyTargets}
          module={entryModule}
          targets={targets}
          productions={productions}
          qualities={allQualities}
          allowedLines={currentUser.allowedLines ?? null}
          lockedFloor={lockedFloor}
          staff={staff || NO_STAFF}
          onOpenTargets={() => { setShowEntryModal(false); setEntryModule(undefined); showTargets(true); }}
          readOnlyDemo={isClientDemo}
          onClose={() => { setShowEntryModal(false); setEntryModule(undefined); }}
        />
      )}

      {/* MODAL 4: REPORTS & CSV EXPORT */}
      {showReportsModal && (
        <ReportsView
          lines={myLines}
          exportRecords={{ productions, qualities: allQualities, setups: targets, incidents, floorManpower: floorTotals, weekly: myWeekly, monthly: monthlyTargets }}
          selectedPeriod={selectedPeriod}
          onSelectPeriod={setSelectedPeriod}
          selectedFloor={selectedFloor}
          lockedFloor={lockedFloor}
          kpis={floorKpis}
          lineSummaries={lineSummaries}
          productions={myProductions}
          qualities={myQualities}
          weeklyQuality={myWeekly}
          incidents={myIncidents}
          topDefects={topDefects}
          currentUserRole={currentUser.role}
          currentUserName={currentUser.name}
          onDeleteProduction={handleDeleteProduction}
          onDeleteQuality={handleDeleteQuality}
          onClose={() => setShowReportsModal(false)}
        />
      )}

      {showSettings && <SettingsPage userId={currentUser.id} onClose={() => setShowSettings(false)} />}

      {/* MODAL 5: ADMIN, CLEAR DEMO DATA & FACTORY RESET */}
      {showAdminModal && (
        <AdminView
          userId={currentUser.id}
          initialTab={adminStart}
          onSaveAccess={handleSaveAccess}
          onBlockUser={handleBlockUser}
          onDeleteUser={handleDeleteUser}
          onSaveProfile={handleSaveProfile}
          lines={lines}
          users={users}
          liveStats={liveStats}
          demoMode={DEMO_MODE}
          onSwitchDemoMode={isClientDemo ? undefined : handleSwitchDemoMode}
          onFactoryResetAll={handleFactoryResetAll}
          onToggleLineActive={handleToggleLineActive}
          onApproveRegistration={async userId => {
            if (isClientDemo) { showReadOnlyNotice('Approve Registration'); return; }
            if (DEMO_MODE) { setUsers(prev => prev.map(u => (u.id === userId ? { ...u, accountStatus: 'APPROVED', isActive: true } : u))); return; }
            await approveCloudUserRegistration(userId, currentUser.name);
          }}
          onRejectRegistration={async userId => {
            if (isClientDemo) { showReadOnlyNotice('Reject Registration'); return; }
            if (DEMO_MODE) { setUsers(prev => prev.map(u => (u.id === userId ? { ...u, accountStatus: 'REJECTED' } : u))); return; }
            await rejectCloudUserRegistration(userId, 'Rejected by Administrator');
          }}
          onApproveDeviceOrTv={async (userId, deviceId, deviceName) => {
            if (isClientDemo) { showReadOnlyNotice('Approve Device / TV'); return; }
            await approveCloudDeviceOrTvRequest(userId, deviceId, deviceName, currentUser.name);
          }}
          onClose={() => { setShowAdminModal(false); setAdminStart(undefined); }}
        />
      )}

      {/* MODAL 7: CLIENT DEMO LINK & UPWORK URL MANAGER (ONLY IN CLIENT DEMO SESSION) */}
      {isClientDemo && showShareDemoModal && (
        <div className="fixed inset-0 bg-slate-950/75 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl border border-slate-200 text-slate-900">
            <div className="flex justify-between items-center border-b pb-2.5">
              <div>
                <h3 className="text-base font-black text-nfl-heading">
                  Client Demo Link &amp; Upwork Showcase Settings
                </h3>
                <p className="text-xs text-slate-500">
                  Share this read-only interactive demo with buyers on Upwork or social media
                </p>
              </div>
              <button
                onClick={() => setShowShareDemoModal(false)}
                className="text-slate-400 hover:text-slate-700 font-bold text-lg"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-xl bg-nfl-nav text-white space-y-2 border border-slate-700">
                <div className="text-[11px] font-black uppercase tracking-wider text-amber-400">
                  Pre-Built Client Demo Login Credentials
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-[#ffffff1a] rounded-lg p-2">
                    <span className="text-slate-300 block text-[10px]">Employee / Demo ID</span>
                    <b className="font-mono text-sm text-amber-300">{CLIENT_DEMO_ID}</b>
                  </div>
                  <div className="bg-[#ffffff1a] rounded-lg p-2">
                    <span className="text-slate-300 block text-[10px]">Password</span>
                    <b className="font-mono text-sm text-amber-300">{CLIENT_DEMO_PASS}</b>
                  </div>
                </div>
                <div className="text-[11px] text-emerald-300 font-semibold">
                  ✓ Clients can view all Dashboards, Floors, Reports &amp; all 7 Data Entry Forms, but cannot modify or delete live data.
                </div>
              </div>

              <div>
                <label className="block text-xs font-black text-slate-800 mb-1">
                  Your Upwork Profile / Project URL
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={upworkInput}
                    onChange={e => setUpworkInput(e.target.value)}
                    placeholder="https://www.upwork.com/freelancers/..."
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = upworkInput.trim() || DEFAULT_UPWORK_URL;
                      setCustomUpworkUrl(clean);
                      setUpworkUrl(clean);
                      setCopyFeedback('✓ Upwork URL saved!');
                      setTimeout(() => setCopyFeedback(null), 2500);
                    }}
                    className="rounded-lg bg-nfl-good-fill hover:bg-emerald-700 px-3.5 py-2 text-xs font-black text-white"
                  >
                    Save URL
                  </button>
                </div>
              </div>

              {(() => {
                const baseOrigin = typeof window !== 'undefined'
                  ? `${window.location.origin}${window.location.pathname.replace(/\/demo\/?.*$/, '').replace(/\/$/, '')}`
                  : 'https://shamimusfba-design.github.io/NFL_LIVE';
                const customParam =
                  upworkUrl &&
                  upworkUrl !== DEFAULT_UPWORK_URL &&
                  upworkUrl !== 'https://www.upwork.com/'
                    ? `&upwork=${encodeURIComponent(upworkUrl)}`
                    : '';
                const demoQueryLink = `${baseOrigin}/?demo=client${customParam}`;
                return (
                  <div className="space-y-2 pt-1">
                    <div>
                      <label className="block text-[11px] font-black text-slate-700 mb-1">
                        Official Client Demo Link (Built-in Upwork Profile & DEMO Branding):
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          readOnly
                          value={demoQueryLink}
                          className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] font-bold text-slate-800"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(demoQueryLink);
                            setCopyFeedback('✓ Copied Client Demo Link!');
                            setTimeout(() => setCopyFeedback(null), 2500);
                          }}
                          className="rounded-lg bg-nfl-action hover:bg-nfl-action-hover px-3 py-1.5 text-xs font-black text-white"
                        >
                          Copy Link
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {copyFeedback && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-black text-emerald-800 text-center">
                  {copyFeedback}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-1">
              <button
                onClick={() => setShowShareDemoModal(false)}
                className="bg-nfl-nav hover:bg-nfl-action text-white font-bold text-xs px-4 py-2 rounded-lg"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: FREE DESKTOP PWA INSTALLATION GUIDE */}
      {showInstallDesktopModal && (
        <div className="fixed inset-0 bg-slate-950/70 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="text-base font-black text-slate-900">
                Install Free {isClientDemo ? 'DEMO' : 'NFL'} LIVE Desktop App (Windows / Mac)
              </h3>
              <button
                onClick={() => setShowInstallDesktopModal(false)}
                className="text-slate-400 hover:text-slate-700 font-bold"
              >
                ✕
              </button>
            </div>
            <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900">
                <b>100% Free Desktop Options Included:</b>
                <ul className="list-disc pl-5 mt-1 space-y-1">
                  <li>
                    <b>Option A (Standalone PWA Folder):</b> Open <code className="font-mono">desktop-pwa/index.html</code> or deploy <code className="font-mono">web-dashboard-and-mobile/</code>.
                  </li>
                  <li>
                    <b>Option B (Install as Native Desktop App Icon):</b> In Chrome or Edge, click the <b>Install App icon (⊕)</b> on the right side of the address bar to pin <b>{isClientDemo ? 'DEMO' : 'NFL'} LIVE Desktop</b> to your Windows Taskbar and Desktop.
                  </li>
                </ul>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setShowInstallDesktopModal(false)}
                className="bg-nfl-action hover:bg-nfl-action-hover text-white font-bold text-xs px-4 py-2 rounded-lg"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
