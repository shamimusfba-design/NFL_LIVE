import React, { useState, useEffect, useMemo } from 'react';
import {
  FloorId,
  PeriodId,
  FloorKpis,
  LinePerformanceSummary,
  IncidentRecord,
  WeeklyQualityRecord,
  ProductionEntryRecord,
  QualityEntryRecord
} from '../types';
import { CalculationEngine, HourlyWallboardBucket, FinishingFloorSummary, dhakaDate } from '../services/calculationEngine';
import { dayOfPeriod, hoursByLine } from '../services/enteredHours';
import { BoardData, add, minutesOf, unitName } from '../services/floorFigures';
import { auditResultOf, floorMatches, getBangladeshTodayIso, hourNoOfSlot, hourOptionsForLine, isAuditEntry, isDepartmentFloor, nptName, unitWord } from '../data/masterData';
import { isClientDemoSession } from '../data/clientDemo';
import { FullBar } from './FullBar';
import { PhoneFilters } from './PhoneFilters';
import { KEPT_VIEW } from '../services/newVersion';
import { SlideControl, useSlides } from './SlideControl';
import { FloorOverview } from './FloorOverview';
import { DepartmentPage, FinishingPage, ProductionPage, QualityPage } from './FloorPages';
import { LineTablePage, UnitHours } from './LineTablePage';

/** Button and title text for every view */
const FLOOR_LABEL: Record<FloorId, string> = {
  'Sew 1': 'Sew 1', 'Sew 2': 'Sew 2', 'Sew 3': 'Sew 3',
  'All Sewing': 'Sewing', 'Cutting': 'Cutting', 'Print': 'Print', 'Embroidery': 'Embroidery', 'Print & Embroidery': 'Print & Embroidery', 'Factory': 'Factory'
};
/** Buttons in order: the three sewing floors, all sewing, the departments, then the whole factory */
const FLOOR_BUTTONS: FloorId[] = ['Sew 1', 'Sew 2', 'Sew 3', 'All Sewing', 'Cutting', 'Print & Embroidery', 'Factory'];

export type WbPageId = 'PRODUCTION' | 'QUALITY' | 'FINISHING' | 'ALL' | 'TABLE';

// Colours come from CSS variables (see index.html) so one definition serves the Night and the Day theme.
const WB_THEME = {
  BG: 'var(--wb-bg)',
  PANEL: 'var(--wb-panel)',
  LINE: 'var(--wb-line)',
  TXT: 'var(--wb-txt)',
  MUTED: 'var(--wb-muted)',
  RED: 'var(--wb-red)',
  AMBER: 'var(--wb-amber)',
  GREEN: 'var(--wb-green)',
  BLUE: 'var(--wb-blue)',
  GREY: 'var(--wb-grey)',
  DIM: 'var(--wb-dim)'
};

/** How the lines are doing */
const state = (name: 'good' | 'weak' | 'bad' | 'none') => ({ backgroundColor: `var(--nfl-${name}-fill)`, color: `var(--nfl-${name}-on)` });
const STATUS = { GREEN: state('good'), AMBER: state('weak'), RED: state('bad'), GREY: state('none') };

interface TvDesktopDashboardProps {
  /** The cloud is answering, so the numbers are up to date */
  live: boolean;
  selectedFloor: FloorId;
  onSelectFloor: (floor: FloorId) => void;
  /** The one floor this person sees, or null for central people */
  lockedFloor?: FloorId | null;
  /** Shown in the narrow phone view, whatever the size of the screen */
  compact?: boolean;
  selectedPeriod: PeriodId;
  onSelectPeriod: (p: PeriodId) => void;
  kpis: FloorKpis;
  floorBenchmarks?: Array<{ floor: string; todayEff: number; monthEff: number }>;
  lineSummaries: LinePerformanceSummary[];
  hourlySeries: HourlyWallboardBucket[];
  weeklyQuality: WeeklyQualityRecord[];
  productions: ProductionEntryRecord[];
  qualities: QualityEntryRecord[];
  topDefects: Array<{ defect: string; count: number; dhu: number }>;
  highestDhuLines: Array<{ line: string; dhu: number }>;
  openIncidents: IncidentRecord[];
  allIncidents?: IncidentRecord[];
  onOpenIncidentPanel: () => void;
  /** Iron, Packing and Quality of each sewing floor in the view */
  finishing?: FinishingFloorSummary[];
  /** Cutting / Print / Embroidery totals, shown as a strip on the Factory view */
  departmentSummaries?: Array<{ floor: string; units: number; target: number; output: number; achievementPct: number | null; checked: number; passed: number }>;
  /** The side menu can ask for a page. n changes on every request so the same page can be asked twice. */
  pageRequest?: { page: WbPageId; n: number };
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  /** The dashboard covers the whole screen: one slim bar takes the place of the menu, the top bar and the filter rows. */
  full?: { onLeave: () => void; onEntry: () => void; alerts: number; clock: string };
  /** Goes to the whole screen. Left out where that is not offered. */
  onFull?: () => void;
  /** Opens a sewing line's own full-screen page */
  onOpenLine: (lineId: string) => void;
}

/** Kept while a line's page covers the dashboard, so coming back shows the same page. */
let lastPage: WbPageId = (KEPT_VIEW.page as WbPageId) || 'ALL';
export const shownPage = (): string => lastPage;
let lastRequest = 0;

/** The pages in the order of the page switcher */
const PAGES: Array<{ id: WbPageId; label: string }> = [
  { id: 'ALL', label: 'Overview' },
  { id: 'PRODUCTION', label: 'Production' },
  { id: 'QUALITY', label: 'Quality' },
  { id: 'FINISHING', label: 'Finishing' },
  { id: 'TABLE', label: 'Table' }
];

/** The pages that follow one another by themselves. The table stays until another page is chosen. */
const SLIDES: WbPageId[] = ['ALL', 'PRODUCTION', 'QUALITY', 'FINISHING'];

export const TvDesktopDashboard: React.FC<TvDesktopDashboardProps> = ({
  live,
  pageRequest,
  selectedFloor,
  onSelectFloor,
  lockedFloor = null,
  compact = false,
  selectedPeriod,
  onSelectPeriod,
  kpis,
  lineSummaries,
  hourlySeries,
  weeklyQuality,
  productions,
  qualities,
  topDefects,
  openIncidents,
  allIncidents = [],
  onOpenIncidentPanel,
  departmentSummaries = [],
  finishing = [],
  theme = 'light',
  onToggleTheme,
  full,
  onFull,
  onOpenLine
}) => {
  const [page, setPage] = useState<WbPageId>(lastPage);
  useEffect(() => {
    lastPage = page;
    // The side menu marks the page on screen (theme.css).
    document.documentElement.dataset.page = compact ? 'MOBILE' : page;
    return () => { delete document.documentElement.dataset.page; };
  }, [page, compact]);
  // A page chosen in the side menu is shown at once.
  useEffect(() => {
    if (!pageRequest || pageRequest.n === lastRequest) return;
    lastRequest = pageRequest.n;
    setPage(pageRequest.page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageRequest?.n]);
  // Cutting, print and embroidery units have no line page: their hours open in a small window.
  const [openUnit, setOpenUnit] = useState<LinePerformanceSummary | null>(null);
  const openLine = (l: LinePerformanceSummary) => (isDepartmentFloor(l.floor) ? setOpenUnit(l) : onOpenLine(l.lineId));
  // TV fit mode: when active, dynamically fits all cards and charts into one single screen height (zero vertical scroll).
  const [tvFitWanted, setTvFit] = useState<boolean>(() => { try { return localStorage.getItem('nfl_tv_fit') === '1'; } catch { return false; } });
  const [vw, setVw] = useState<number>(() => (typeof window !== 'undefined' ? window.innerWidth : 1920));
  const [vh, setVh] = useState<number>(() => (typeof window !== 'undefined' ? window.innerHeight : 1080));
  useEffect(() => {
    const onResize = () => {
      setVw(window.innerWidth);
      setVh(window.innerHeight);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => { try { localStorage.setItem('nfl_tv_fit', tvFitWanted ? '1' : '0'); } catch {} }, [tvFitWanted]);
  // TV fit is for screens nobody holds.
  const phone = compact || vw < 640;
  const tvFit = (tvFitWanted || Boolean(full)) && !phone;

  // Constrain 2D scale by available height so height NEVER overflows the single screen on TV/laptop
  const availW = Math.max(768, vw - 16);
  const availH = Math.max(480, vh - 44);
  const scaleX = availW / 1520;
  const scaleY = availH / 840;
  // Grow with the screen: a 4K TV scales about 2.5x, a 1080p TV about 1.25x. Never below 0.7.
  const fitScale = tvFit ? Math.max(0.7, Math.min(scaleX, scaleY, 3)) : 1;

  const isDept = isDepartmentFloor(selectedFloor) || selectedFloor === 'Print & Embroidery';
  const hasQc = isDept && selectedFloor !== 'Cutting';
  const unit = unitWord(selectedFloor);
  const place = FLOOR_LABEL[selectedFloor];
  // Print or embroidery alone is opened from the Factory page and has no button of its own.
  const floorButtons = lockedFloor ? [lockedFloor] : FLOOR_BUTTONS.includes(selectedFloor) ? FLOOR_BUTTONS : [...FLOOR_BUTTONS, selectedFloor];
  const todayW = getBangladeshTodayIso();
  const inPeriod = (date: string) => CalculationEngine.isDateInPeriod(date, todayW, selectedPeriod);

  const swapsDept = !lockedFloor && (selectedFloor === 'Print' || selectedFloor === 'Embroidery');
  const slides = useSlides(phone, !openUnit && (isDept ? swapsDept : page !== 'TABLE'), isDept ? selectedFloor : page, () => {
    if (isDept) onSelectFloor(selectedFloor === 'Print' ? 'Embroidery' : 'Print');
    else setPage(cur => SLIDES[(SLIDES.indexOf(cur) + 1) % SLIDES.length]);
  });

  const activeLines = useMemo(
    () => lineSummaries.filter(l => l.target > 0 || l.output !== null || l.checkedGarments > 0 || l.auditChecked > 0),
    [lineSummaries]
  );

  // Status counts for Today status strip
  const onTargetCount = activeLines.filter(l => (l.achievementPct ?? -1) >= 95).length;
  const slightBehindCount = activeLines.filter(
    l => l.achievementPct !== null && l.achievementPct >= 80 && l.achievementPct < 95
  ).length;
  const farBehindCount = activeLines.filter(
    l => l.output && l.achievementPct !== null && l.achievementPct < 80
  ).length;
  const noOutputCount = activeLines.filter(l => !l.output).length;
  const notRunningCount = Math.max(0, lineSummaries.length - activeLines.length);

  // Worst lines for main defect
  const mainDefectName = topDefects[0]?.defect || '';
  const mainDefectWorstLines = useMemo(() => {
    const map: Record<string, number> = {};
    qualities
      .filter(q => mainDefectName && floorMatches(q.floor, selectedFloor) && inPeriod(q.date))
      .forEach(q => {
        q.defects.forEach(d => {
          if (d.defectType.toLowerCase() === mainDefectName.toLowerCase()) {
            map[q.lineId] = (map[q.lineId] || 0) + d.count;
          }
        });
      });
    return Object.entries(map)
      .map(([line, count]) => ({ line, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [qualities, selectedFloor, mainDefectName, todayW, selectedPeriod]);

  const sortedWeekly = useMemo(() => {
    return [...weeklyQuality]
      .filter(w => w.bsOqlPct !== null || w.nflAqcPct !== null || (w.bsPassRatePct !== null && w.bsPassRatePct !== undefined) || (w.nflAqcPassRatePct !== null && w.nflAqcPassRatePct !== undefined))
      .sort((a, b) => a.weekKey.localeCompare(b.weekKey));
  }, [weeklyQuality]);

  const counts = selectedPeriod !== 'Today' ? [] : [
    { label: 'On target', count: onTargetCount, color: STATUS.GREEN.backgroundColor, text: STATUS.GREEN.color },
    { label: 'Behind', count: slightBehindCount, color: STATUS.AMBER.backgroundColor, text: STATUS.AMBER.color },
    { label: 'Critical', count: farBehindCount, color: STATUS.RED.backgroundColor, text: STATUS.RED.color },
    { label: 'No output', count: noOutputCount, color: STATUS.GREY.backgroundColor, text: STATUS.GREY.color }
  ];

  const brand = isClientDemoSession() ? 'DEMO' : 'NFL';

  const board = useMemo<BoardData>(() => {
    const audits = qualities.filter(q => isAuditEntry(q) && inPeriod(q.date));
    const results = audits.filter(q => floorMatches(q.floor, selectedFloor)).map(q => auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult));
    const passed = results.filter(r => r === 'PASS').length;
    const failed = results.filter(r => r === 'FAIL').length;
    const checks = qualities.filter(q => !isAuditEntry(q) && inPeriod(q.date));
    const checked = add(checks, q => q.checkedGarments || 0);
    return {
      place, period: selectedPeriod, kpis, lines: lineSummaries, hours: hourlySeries, finishing, topDefects, todayIso: todayW, zoom: fitScale, fits: tvFit, onOpenLine: openLine,
      audits: { done: passed + failed, passed, failed },
      weekly: lockedFloor ? null : sortedWeekly,
      incidents: allIncidents.filter(i => floorMatches(i.floor, selectedFloor) && (i.status !== 'RESOLVED' || inPeriod(dhakaDate(i.startTimeMillis)))),
      entered: hoursByLine(productions, qualities, dayOfPeriod(selectedPeriod, todayW)),
      factory: selectedFloor !== 'Factory' ? null : {
        departments: departmentSummaries.map(d => ({ name: d.floor, units: d.units, output: d.output, target: d.target, onOpen: () => onSelectFloor(d.floor as FloorId) })),
        checked, passed: Math.max(0, checked - add(checks, q => q.defectiveGarments || 0)), defects: add(checks, q => q.totalDefects || 0),
        auditChecked: add(audits, q => q.checkedGarments || 0), auditDefective: add(audits, q => q.defectiveGarments || 0)
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, selectedFloor, selectedPeriod, kpis, lineSummaries, hourlySeries, finishing, topDefects, todayW, fitScale, tvFit, sortedWeekly, lockedFloor, allIncidents, productions, qualities, departmentSummaries]);

  const unitHours = useMemo(() => {
    if (!openUnit) return [];
    const id = openUnit.lineId;
    const made = productions.filter(p => p.lineId === id && inPeriod(p.date));
    const checks = qualities.filter(q => q.lineId === id && !isAuditEntry(q) && inPeriod(q.date));
    const days = new Set(made.map(p => p.date)).size || 1;
    const last = Math.max(8, ...[...made, ...checks].map(r => hourNoOfSlot(id, r.hourSlot) ?? 0));
    return hourOptionsForLine(id).slice(0, last).map(o => {
      const out = made.filter(p => hourNoOfSlot(id, p.hourSlot) === o.no);
      const qc = checks.filter(q => hourNoOfSlot(id, q.hourSlot) === o.no);
      return {
        key: o.key, label: o.label, target: days === 1 ? openUnit.hourlyTarget : 0,
        output: out.length > 0 ? add(out, p => p.outputQty) : null,
        checked: qc.length > 0 ? add(qc, q => q.checkedGarments) : null,
        defective: qc.length > 0 ? add(qc, q => q.defectiveGarments) : null
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openUnit, productions, qualities, selectedPeriod, todayW]);

  return (
    <div
      style={{
        backgroundColor: WB_THEME.BG,
        color: WB_THEME.TXT,
        ...(fitScale !== 1 ? { zoom: fitScale } : {}),
        ...(tvFit && !full ? { height: `calc((100vh - 42px) / ${fitScale})`, maxHeight: `calc((100vh - 42px) / ${fitScale})` } : {})
      }}
      className={`tv-dashboard-root flex flex-col font-sans tabular-nums select-none ${
        tvFit
          ? `${page === 'TABLE' && !isDept ? 'overflow-y-auto' : 'overflow-hidden'} p-1.5 md:p-2 gap-1.5`
          : 'min-h-[calc(100vh-42px)] p-2.5 gap-2 overflow-y-auto'
      }`}
    >
      {phone ? (
        <PhoneFilters
          floors={floorButtons.map(id => ({ id, label: FLOOR_LABEL[id] }))}
          slides={slides}
          floor={selectedFloor}
          onFloor={onSelectFloor}
          period={selectedPeriod}
          onPeriod={onSelectPeriod}
          pages={isDept ? [] : PAGES}
          page={page}
          onPage={setPage}
          counts={counts}
          live={live}
        />
      ) : full ? (
        <FullBar
          {...full}
          floors={floorButtons.map(id => ({ id, label: FLOOR_LABEL[id] }))}
          floor={selectedFloor}
          onFloor={onSelectFloor}
          period={selectedPeriod}
          onPeriod={onSelectPeriod}
          pages={isDept ? [] : PAGES}
          page={page}
          onPage={setPage}
          counts={counts}
          live={live}
          slides={slides}
          theme={theme}
          onToggleTheme={onToggleTheme}
          onAlerts={onOpenIncidentPanel}
        />
      ) : (<>
      {/* ==================== TIER 1: MAIN NAVIGATION BAR ==================== */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 p-1.5 rounded-xl border shadow-xs"
        style={{ backgroundColor: WB_THEME.PANEL, borderColor: WB_THEME.LINE }}
      >
        {/* Left: Floor Selector */}
        <div className="flex min-w-0 max-w-full items-center gap-2 flex-wrap">
          {/* Floor Segmented Control */}
          <div
            className="nfl-scroll flex max-w-full items-center p-0.5 rounded-lg border gap-0.5 overflow-x-auto"
            style={{ backgroundColor: WB_THEME.BG, borderColor: WB_THEME.LINE }}
          >
            {floorButtons.map(fl => (
              <button
                key={fl}
                onClick={() => onSelectFloor(fl)}
                style={{
                  backgroundColor: selectedFloor === fl ? 'var(--nfl-nav)' : 'transparent',
                  color: selectedFloor === fl ? 'var(--wb-on-selected)' : WB_THEME.MUTED
                }}
                className="shrink-0 whitespace-nowrap px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-black transition text-center"
              >
                {FLOOR_LABEL[fl]}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Page Switcher + Global Controls */}
        <div className="flex min-w-0 max-w-full items-center gap-2 flex-wrap ml-auto">
          {/* Page Switcher */}
          {!isDept && (
            <div
              className="nfl-scroll flex max-w-full items-center p-0.5 rounded-lg border gap-0.5 overflow-x-auto"
              style={{ backgroundColor: WB_THEME.BG, borderColor: WB_THEME.LINE }}
            >
              {PAGES.map(item => (
                <button
                  key={item.id}
                  onClick={() => setPage(item.id)}
                  style={{
                    backgroundColor: page === item.id ? 'var(--nfl-nav)' : 'transparent',
                    color: page === item.id ? 'var(--wb-on-selected)' : WB_THEME.MUTED
                  }}
                  className="shrink-0 px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-black transition text-center whitespace-nowrap"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          {/* Utility Controls Group */}
          <div className="flex items-center gap-1.5 shrink-0">
            {onFull && (
              <button type="button" onClick={onFull} title="Show the dashboard over the whole screen"
                className="px-2.5 py-1 rounded-lg border text-[11px] font-black transition shadow-xs"
                style={{ backgroundColor: WB_THEME.BG, borderColor: WB_THEME.LINE, color: WB_THEME.TXT }}>
                Full screen
              </button>
            )}

            {/* TV Fit Toggle */}
            <button
              onClick={() => setTvFit(v => !v)}
              title="TV Fit Mode: Fits all charts & cards into a single screen height (zero scrolling)"
              className="px-2.5 py-1 rounded-lg border text-[11px] font-black transition flex items-center gap-1.5 shadow-xs"
              style={{
                backgroundColor: tvFit ? 'var(--nfl-nav)' : WB_THEME.BG,
                borderColor: tvFit ? 'var(--nfl-nav)' : WB_THEME.LINE,
                color: tvFit ? '#FFFFFF' : WB_THEME.TXT
              }}
            >
              <span>{tvFit ? 'TV Fit: ON' : 'TV Fit: OFF'}</span>
            </button>

            {/* Day / Night Toggle */}
            {onToggleTheme && (
              <button
                onClick={onToggleTheme}
                title={`Switch to ${theme === 'light' ? 'Night' : 'Day'} mode`}
                className="px-2 py-1 rounded-lg border flex items-center gap-1 text-[11px] font-black transition shadow-xs"
                style={{
                  backgroundColor: WB_THEME.BG,
                  borderColor: WB_THEME.LINE,
                  color: WB_THEME.TXT
                }}
              >
                {theme === 'light' ? (
                  <>
                    <span>Day</span>
                  </>
                ) : (
                  <>
                    <span>Night</span>
                  </>
                )}
              </button>
            )}

            <SlideControl slides={slides} />

            {/* Live Sync Badge */}
            <span
              style={live ? { backgroundColor: 'transparent', color: WB_THEME.GREEN, borderColor: WB_THEME.LINE } : { backgroundColor: 'var(--nfl-warning-bg)', color: 'var(--nfl-warning-text)', borderColor: 'var(--nfl-warning-line)' }}
              className="px-2 py-1 rounded-lg border font-black text-[11px] flex items-center gap-1 shadow-xs"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${live ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}></span>
              <span>{live ? 'Live' : 'Not live'}</span>
            </span>
          </div>
        </div>
      </div>

      {/* ==================== TIER 2: PERIOD & STATUS STRIP ==================== */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs shadow-xs"
        style={{ backgroundColor: WB_THEME.PANEL, borderColor: WB_THEME.LINE }}
      >
        {/* Left: Current Scope & Period Tabs */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 font-black text-xs" style={{ color: WB_THEME.TXT }}>
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: WB_THEME.BLUE }}></span>
            <span>{FLOOR_LABEL[selectedFloor]}</span>
            <span style={{ color: WB_THEME.MUTED }}>·</span>
            <span style={{ color: 'var(--wb-link)' }}>
              {isDept
                ? 'All figures'
                : page === 'PRODUCTION'
                ? 'Production'
                : page === 'QUALITY'
                ? 'Quality'
                : page === 'FINISHING'
                ? 'Finishing'
                : page === 'ALL'
                ? 'Overview'
                : 'Line Table'}
            </span>
          </div>

          {/* Period Tabs: Today | Yesterday | Week | Month */}
          <div
            className="flex items-center p-0.5 rounded-lg border gap-0.5 ml-1"
            style={{ backgroundColor: WB_THEME.BG, borderColor: WB_THEME.LINE }}
          >
            {(['Today', 'Yesterday', 'Week', 'Month'] as PeriodId[]).map(p => (
              <button
                key={p}
                onClick={() => onSelectPeriod(p)}
                style={{
                  backgroundColor: selectedPeriod === p ? 'var(--nfl-nav)' : 'transparent',
                  color: selectedPeriod === p ? 'var(--wb-on-selected)' : WB_THEME.MUTED
                }}
                className="px-2.5 py-0.5 rounded-md text-[11px] font-black transition text-center"
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Line Status Badges */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {selectedPeriod === 'Today' ? (
            <>
              <span
                style={STATUS.GREEN}
                className="px-2 py-0.5 rounded-md text-[11px] font-black flex items-center gap-1 shadow-xs"
              >
                <span>●</span>
                <span>{onTargetCount} On Target (≥95%)</span>
              </span>
              <span
                style={STATUS.AMBER}
                className="px-2 py-0.5 rounded-md text-[11px] font-black flex items-center gap-1 shadow-xs"
              >
                <span>●</span>
                <span>{slightBehindCount} Behind (80-95%)</span>
              </span>
              <span
                style={STATUS.RED}
                className="px-2 py-0.5 rounded-md text-[11px] font-black flex items-center gap-1 shadow-xs"
              >
                <span>●</span>
                <span>{farBehindCount} Critical (&lt;80%)</span>
              </span>
              <span
                style={STATUS.GREY}
                className="px-2 py-0.5 rounded-md text-[11px] font-black flex items-center gap-1 shadow-xs"
              >
                <span>●</span>
                <span>{noOutputCount} No Output</span>
              </span>
              {notRunningCount > 0 && (
                <span
                  style={{ backgroundColor: WB_THEME.DIM, color: WB_THEME.TXT }}
                  className="px-2 py-0.5 rounded-md text-[11px] font-black flex items-center gap-1 shadow-xs"
                >
                  <span>●</span>
                  <span>{notRunningCount} Not Running</span>
                </span>
              )}
            </>
          ) : (
            <span
              style={{ backgroundColor: WB_THEME.BG, color: WB_THEME.MUTED, borderColor: WB_THEME.LINE }}
              className="px-2 py-0.5 rounded-md border text-[11px] font-bold"
            >
              Lines are counted by status for Today only
            </span>
          )}
        </div>
      </div>

      </>)}

      {isDept
        ? <DepartmentPage key={selectedFloor} data={board} unit={unit} hasQc={hasQc} stoppages={openIncidents} onOpenStoppages={onOpenIncidentPanel} />
        : page === 'PRODUCTION' ? <ProductionPage data={board} />
        : page === 'QUALITY' ? <QualityPage data={board} mainDefect={mainDefectWorstLines} brand={brand} />
        : page === 'FINISHING' ? <FinishingPage data={board} />
        : page === 'TABLE' ? <LineTablePage data={board} />
        : <FloorOverview data={board} />}

      {openUnit && (
        <UnitHours name={unitName(openUnit.lineId, selectedFloor)} line={openUnit} hasQc={openUnit.floor !== 'Cutting'} hours={unitHours} onClose={() => setOpenUnit(null)}
          stoppages={board.incidents.filter(i => i.lineId === openUnit.lineId).map(i => ({ id: i.id, open: i.status !== 'RESOLVED', text: `${nptName(i.category)}, ${minutesOf(i)} min${i.description ? `: ${i.description}` : ''}` }))} />
      )}
    </div>
  );
};
