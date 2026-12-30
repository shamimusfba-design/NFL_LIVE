import { machineLabel } from '../data/nptData';
import React, { useMemo, useState } from 'react';
import {
  FloorId,
  LineMasterItem,
  PeriodId,
  LinePerformanceSummary,
  IncidentRecord,
  FloorKpis,
  ProductionEntryRecord,
  QualityEntryRecord,
  WeeklyQualityRecord,
  UserRole
} from '../types';
import {
  STANDARD_DEFECT_TYPES,
  floorMatches,
  hourLabelOfSlot,
  isAuditEntry,
  lineDisplayName
} from '../data/masterData';
import { isClientDemoSession } from '../data/clientDemo';
import { DEMO_MODE } from '../services/demoMode';
import { WeeklyBsOqlChart } from './WeeklyBsOqlChart';
import { CompanyReports } from './CompanyReports';
import { ExportPanel } from './ExportPanel';
import { LineReport } from './LineReport';
import { ExportRecords } from '../services/exportData';
import { downloadFile } from '../services/excelFile';

interface ReportsViewProps {
  lines: LineMasterItem[];
  /** Everything the app holds, for the Excel export */
  exportRecords: ExportRecords;
  selectedPeriod: PeriodId;
  onSelectPeriod: (p: PeriodId) => void;
  selectedFloor: FloorId;
  /** The one floor this person sees, or null for central people. The weekly figures are the whole factory's, so they are left out. */
  lockedFloor?: FloorId | null;
  kpis: FloorKpis;
  lineSummaries: LinePerformanceSummary[];
  productions?: ProductionEntryRecord[];
  qualities?: QualityEntryRecord[];
  weeklyQuality?: WeeklyQualityRecord[];
  incidents: IncidentRecord[];
  topDefects: Array<{ defect: string; count: number; dhu: number }>;
  currentUserRole?: UserRole;
  /** Offered as "Prepared by" in the company's reports */
  currentUserName?: string;
  canEditQuality?: (q: QualityEntryRecord) => boolean;
  onEditQuality?: (q: QualityEntryRecord) => void;
  onDeleteProduction?: (id: string, reason: string) => void;
  onDeleteQuality?: (id: string, reason: string) => void;
  onClose: () => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  lines,
  exportRecords,
  selectedPeriod,
  onSelectPeriod,
  selectedFloor,
  lockedFloor = null,
  kpis,
  lineSummaries,
  productions = [],
  qualities = [],
  weeklyQuality = [],
  incidents,
  currentUserRole = 'ADMIN',
  currentUserName = '',
  canEditQuality,
  onEditQuality,
  onDeleteProduction,
  onDeleteQuality,
  onClose
}) => {
  const [reportSection, setReportSection] = useState<
    'PRODUCTION' | 'QUALITY' | 'HOURLY_LOG' | 'WEEKLY_OQL' | 'INCIDENTS'
  >('PRODUCTION');
  const [weeklyMetric, setWeeklyMetric] = useState<'PASS_RATE' | 'OQL' | 'BOTH'>('BOTH');

  const isAdmin = currentUserRole === 'ADMIN';
  const showLogActionCol = isAdmin || Boolean(onEditQuality);

  // Filter quality records to the active floor view
  const floorQualities = useMemo(
    () => qualities.filter(q => floorMatches(q.floor, selectedFloor)),
    [qualities, selectedFloor]
  );

  // Full 23-category defect breakdown (Northern Fashions End Line Inspection Format) + any custom defects
  const fullDefectCategoryRows = useMemo(() => {
    const countsByNorm = new Map<string, { label: string; count: number }>();
    STANDARD_DEFECT_TYPES.forEach(name => {
      countsByNorm.set(name.toLowerCase(), { label: name, count: 0 });
    });
    let totalChecked = 0;
    let totalDefectSum = 0;
    floorQualities.forEach(q => {
      totalChecked += q.checkedGarments || 0;
      (q.defects || []).forEach(d => {
        const rawName = String(d.defectType || '').trim();
        const cnt = Number(d.count || 0);
        if (!rawName || cnt <= 0) return;
        const key = rawName.toLowerCase();
        const existing = countsByNorm.get(key);
        if (existing) {
          existing.count += cnt;
        } else {
          countsByNorm.set(key, { label: rawName, count: cnt });
        }
        totalDefectSum += cnt;
      });
    });
    const rows = Array.from(countsByNorm.values()).map(item => ({
      defect: item.label,
      count: item.count,
      sharePct: totalDefectSum > 0 ? Number(((item.count / totalDefectSum) * 100).toFixed(1)) : 0,
      dhuPct: totalChecked > 0 ? Number(((item.count / totalChecked) * 100).toFixed(2)) : 0
    }));
    return { rows, totalChecked, totalDefectSum };
  }, [floorQualities]);

  // Latest weekly quality benchmark
  const latestWeeklyRecord = weeklyQuality.length > 0 ? weeklyQuality[weeklyQuality.length - 1] : null;

  const sanitizeCsvField = (val: any): string => {
    const str = String(val ?? '');
    if (typeof val === 'number') return str;
    if (str.startsWith('=') || str.startsWith('+') || str.startsWith('-') || str.startsWith('@')) {
      return `"'${str.replace(/"/g, '""')}"`;
    }
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const downloadCsv = () => {
    let headers: string[] = [];
    let rows: any[][] = [];

    if (reportSection === 'PRODUCTION') {
      headers = [
        'Floor',
        'Line',
        'Style',
        'SMV',
        'Hourly Target',
        'Day Target Pcs',
        'Output Pcs',
        'Gap Pcs',
        'Achievement Pct',
        'Efficiency Pct',
        'Status'
      ];
      rows = lineSummaries.map(l => [
        l.floor,
        l.lineId,
        l.styleNumber,
        l.smv,
        l.hourlyTarget,
        l.target,
        l.output ?? 'Not reported',
        l.gap,
        l.achievementPct !== null ? `${l.achievementPct}%` : 'N/A',
        l.efficiencyPct !== null ? `${l.efficiencyPct}%` : 'N/A',
        l.reportingStatus
      ]);
    } else if (reportSection === 'QUALITY') {
      headers = [
        'Floor',
        'Line',
        'Style',
        'Checked Pcs',
        'Defective Pcs',
        'Total Defects',
        'Today OQL Pct',
        'DHU Pct',
        'Sew Sent',
        'Sew Recv',
        'Sew Bal',
        'Spot Sent',
        'Spot Recv',
        'Spot Bal',
        ...STANDARD_DEFECT_TYPES
      ];
      rows = lineSummaries.map(l => {
        const lineDefectMap = new Map<string, number>();
        floorQualities
          .filter(q => q.lineId === l.lineId)
          .forEach(q => {
            (q.defects || []).forEach(d => {
              const k = String(d.defectType || '').trim().toLowerCase();
              if (k) lineDefectMap.set(k, (lineDefectMap.get(k) || 0) + (Number(d.count) || 0));
            });
          });
        return [
          l.floor,
          l.lineId,
          l.styleNumber,
          l.checkedGarments,
          l.defectiveGarments,
          l.totalDefects,
          l.todayOqlPct !== null ? `${l.todayOqlPct}%` : 'N/A',
          l.dhu !== null ? `${l.dhu}%` : 'N/A',
          l.sewSent,
          l.sewRecv,
          l.sewBal,
          l.spotSent,
          l.spotRecv,
          l.spotBal,
          ...STANDARD_DEFECT_TYPES.map(cat => lineDefectMap.get(cat.toLowerCase()) || 0)
        ];
      });
    } else if (reportSection === 'HOURLY_LOG') {
      headers = [
        'Record Type',
        'Floor',
        'Line',
        'Date',
        'Hour',
        'Output / Checked Pcs',
        'Defective Pcs',
        'Total Defects',
        'Reported By'
      ];
      rows = [
        ...productions.map(p => [
          '1-Hr Production',
          p.floor,
          lineDisplayName(p.lineId),
          p.date,
          hourLabelOfSlot(p.lineId, p.hourSlot),
          p.outputQty,
          '',
          '',
          p.reportedBy
        ]),
        ...qualities.map(q => [
          isAuditEntry(q) ? 'Hourly OQL Audit' : '1-Hr Quality DHU',
          q.floor,
          lineDisplayName(q.lineId),
          q.date,
          hourLabelOfSlot(q.lineId, q.hourSlot),
          q.checkedGarments,
          q.defectiveGarments,
          q.totalDefects,
          q.reportedBy
        ])
      ];
    } else if (reportSection === 'WEEKLY_OQL') {
      const brand = isClientDemoSession() ? 'DEMO' : 'NFL';
      headers = ['ISO Week', 'Week Start Date', 'BS OQL (%)', `${brand} AQC (%)`, 'BS Pass Rate (%)', `${brand} AQC Pass Rate (%)`, 'Updated By'];
      rows = weeklyQuality.map(w => [
        w.weekKey,
        w.weekStartIso,
        w.bsOqlPct ?? '',
        w.nflAqcPct ?? '',
        w.bsPassRatePct ?? '',
        w.nflAqcPassRatePct ?? '',
        w.lastUpdatedBy
      ]);
    } else {
      headers = [
        'Floor',
        'Line',
        'Category',
        'Machine Ref',
        'Description',
        'Reported Cause',
        'Impact',
        'Affected Manpower',
        'Status',
        'Reported By',
        'Duration Mins'
      ];
      rows = incidents.map(i => {
        const durationMins = Math.round(
          ((i.endTimeMillis ?? Date.now()) - i.startTimeMillis) / 60000
        );
        return [
          i.floor,
          i.lineId,
          i.category,
          machineLabel(i),
          i.description,
          i.reportedCause ?? '',
          i.impactLevel,
          i.affectedManpower,
          i.status,
          i.reportedBy,
          durationMins
        ];
      });
    }

    const csv = [headers, ...rows].map(r => r.map(sanitizeCsvField).join(',')).join('\n');
    const brand = isClientDemoSession() || DEMO_MODE ? 'DEMO' : 'NFL';
    // The mark at the start makes Excel read Bangla and other letters correctly.
    downloadFile(`${brand}_${reportSection}_${selectedFloor}_${selectedPeriod}.csv`.replace(/\s+/g, '-'), `\ufeff${csv}`, 'text/csv;charset=utf-8');
  };

  return (
    <div className="fixed inset-0 bg-slate-900/75 z-50 flex items-center justify-center p-3 md:p-6 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
        <div className="bg-nfl-bar text-white px-5 py-3.5 flex items-center justify-between">
          <div>
            <h2 className="text-base font-black tracking-wide">
              Production, Quality, OQL Audit &amp; History Ledger
            </h2>
            <div className="text-xs text-blue-200">
              Hour numbers (1st hr, 2nd hr…) • CSV / Excel Export • Edit &amp; Record Correction
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-white/80 hover:text-white bg-blue-900/60 hover:bg-blue-800 p-1.5 rounded-lg text-lg font-bold"
          >
            ✕
          </button>
        </div>

        {/* Filters Toolbar */}
        <div className="bg-slate-50 border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-bold">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 uppercase">Period:</span>
            {(['Today', 'Yesterday', 'Week', 'Month'] as const).map(p => (
              <button
                key={p}
                onClick={() => onSelectPeriod(p)}
                className={`px-2.5 py-1 rounded-lg transition ${
                  selectedPeriod === p
                    ? 'bg-nfl-action text-white shadow-sm'
                    : 'bg-white text-slate-700 border'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'PRODUCTION', label: 'Line Production' },
                { id: 'QUALITY', label: 'Quality & Alter' },
                { id: 'HOURLY_LOG', label: 'Hourly Log & Audit' },
                { id: 'WEEKLY_OQL', label: 'Weekly BS OQL / AQC' },
                { id: 'INCIDENTS', label: 'NPT Stoppages' }
              ] as const
            ).filter(mod => !lockedFloor || mod.id !== 'WEEKLY_OQL').map(mod => (
              <button
                key={mod.id}
                onClick={() => setReportSection(mod.id)}
                className={`px-2.5 py-1 rounded-lg transition ${
                  reportSection === mod.id
                    ? 'bg-nfl-nav text-white shadow-sm'
                    : 'bg-white text-slate-700 border'
                }`}
              >
                {mod.label}
              </button>
            ))}
          </div>

          <button
            onClick={downloadCsv}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-black px-4 py-1.5 rounded-lg shadow-sm flex items-center gap-1.5 transition"
          >
            <span>This table (CSV)</span>
          </button>
        </div>

        {/* Report Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-nfl-bg">
          <CompanyReports lines={lines} lockedFloor={lockedFloor} loaded={exportRecords} userName={currentUserName} demo={isClientDemoSession() || DEMO_MODE} />

          <LineReport lines={lines} loaded={exportRecords} userName={currentUserName} demo={isClientDemoSession() || DEMO_MODE} />

          <ExportPanel lines={lines} floor={selectedFloor} lockedFloor={lockedFloor} loaded={exportRecords} demo={isClientDemoSession() || DEMO_MODE} />

          {/* Executive Summary Card */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm grid grid-cols-2 sm:grid-cols-6 gap-3 text-center">
            <div>
              <div className="text-[10px] text-slate-500 font-bold uppercase">Weighted Efficiency</div>
              <div className="text-2xl font-black text-nfl-heading">{kpis.todayEfficiencyPct}%</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 font-bold uppercase">Output / Target</div>
              <div className="text-lg font-black text-slate-800">
                {kpis.todayOutputPcs} / {kpis.todayTargetPcs}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 font-bold uppercase">Endline DHU %</div>
              <div className="text-2xl font-black text-amber-600">{kpis.todayDhuPct}%</div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 font-bold uppercase">Today OQL %</div>
              <div className="text-2xl font-black text-sky-600">{kpis.todayOqlPct === null ? '—' : `${kpis.todayOqlPct}%`}</div>
            </div>
            {!lockedFloor && <div>
              <div className="text-[10px] text-slate-500 font-bold uppercase">Pass Rate (Week)</div>
              <div className="text-2xl font-black text-emerald-600">
                {latestWeeklyRecord?.bsPassRatePct != null ? `${latestWeeklyRecord.bsPassRatePct.toFixed(1)}%` : '—'}
              </div>
              <div className="text-[10px] text-slate-400 font-semibold">Tgt: 100%</div>
            </div>}
            <div>
              <div className="text-[10px] text-slate-500 font-bold uppercase">Defects Pending</div>
              <div className="text-2xl font-black text-red-600">{kpis.defectsPending} pcs</div>
            </div>
          </div>

          {/* Weekly Quality Visual Trend (Production Pass Rate % & OQL %) */}
          {reportSection === 'WEEKLY_OQL' && (
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-sm font-black text-nfl-heading flex items-center gap-2">
                    <span>Weekly Quality Trend (from Week 32)</span>
                  </h3>
                </div>

                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0">
                  <button
                    type="button"
                    onClick={() => setWeeklyMetric('PASS_RATE')}
                    className={`px-3 py-1 text-xs font-black rounded-lg transition ${
                      weeklyMetric === 'PASS_RATE'
                        ? 'bg-nfl-nav text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    Pass Rate %
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeeklyMetric('OQL')}
                    className={`px-3 py-1 text-xs font-black rounded-lg transition ${
                      weeklyMetric === 'OQL'
                        ? 'bg-nfl-nav text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    OQL %
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeeklyMetric('BOTH')}
                    className={`px-3 py-1 text-xs font-black rounded-lg transition ${
                      weeklyMetric === 'BOTH'
                        ? 'bg-nfl-nav text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    ⊞ Both Graphs
                  </button>
                </div>
              </div>

              {weeklyMetric === 'BOTH' ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="p-2 rounded-xl border border-slate-200 bg-slate-50/50">
                    <WeeklyBsOqlChart records={weeklyQuality} commitment={4.5} compact={true} metric="OQL" />
                  </div>
                  <div className="p-2 rounded-xl border border-slate-200 bg-slate-50/50">
                    <WeeklyBsOqlChart records={weeklyQuality} commitment={4.5} compact={true} metric="PASS_RATE" />
                  </div>
                </div>
              ) : (
                <WeeklyBsOqlChart records={weeklyQuality} commitment={4.5} metric={weeklyMetric} />
              )}
            </div>
          )}

          {/* Table display */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 text-slate-700 font-extrabold border-b">
                  {reportSection === 'PRODUCTION' && (
                    <tr>
                      <th className="py-2.5 px-3">Line</th>
                      <th className="py-2.5 px-3">Style</th>
                      <th className="py-2.5 px-3 text-right">SMV</th>
                      <th className="py-2.5 px-3 text-right">Hourly Tgt</th>
                      <th className="py-2.5 px-3 text-right">Day Tgt</th>
                      <th className="py-2.5 px-3 text-right">Output</th>
                      <th className="py-2.5 px-3 text-right">Achievement</th>
                      <th className="py-2.5 px-3 text-right">Efficiency</th>
                    </tr>
                  )}
                  {reportSection === 'QUALITY' && (
                    <tr>
                      <th className="py-2.5 px-3">Line</th>
                      <th className="py-2.5 px-3 text-right">Checked</th>
                      <th className="py-2.5 px-3 text-right">Defective</th>
                      <th className="py-2.5 px-3 text-right">Today OQL</th>
                      <th className="py-2.5 px-3 text-right">DHU</th>
                      <th className="py-2.5 px-3 text-right">Sew Bal</th>
                      <th className="py-2.5 px-3 text-right">Spot Bal</th>
                    </tr>
                  )}
                  {reportSection === 'HOURLY_LOG' && (
                    <tr>
                      <th className="py-2.5 px-3">Line</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Hour</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Details</th>
                      <th className="py-2.5 px-3">Reported By</th>
                      {showLogActionCol && <th className="py-2.5 px-3 text-right">Action</th>}
                    </tr>
                  )}
                  {reportSection === 'WEEKLY_OQL' && (
                    <tr>
                      <th className="py-2.5 px-3">ISO Week</th>
                      <th className="py-2.5 px-3">Week Start</th>
                      <th className="py-2.5 px-3 text-right">BS OQL (%)</th>
                      <th className="py-2.5 px-3 text-right">{isClientDemoSession() ? 'DEMO' : 'NFL'} AQC (%)</th>
                      <th className="py-2.5 px-3 text-right">BS Pass Rate (%)</th>
                      <th className="py-2.5 px-3 text-right">{isClientDemoSession() ? 'DEMO' : 'NFL'} AQC Pass Rate (%)</th>
                      <th className="py-2.5 px-3">Updated By</th>
                    </tr>
                  )}
                  {reportSection === 'INCIDENTS' && (
                    <tr>
                      <th className="py-2.5 px-3">Line</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Description</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-slate-200 font-semibold">
                  {reportSection === 'PRODUCTION' &&
                    lineSummaries.map(l => (
                      <tr key={l.lineId}>
                        <td className="py-2 px-3 font-black text-nfl-heading">{l.lineId}</td>
                        <td className="py-2 px-3">{l.styleNumber}</td>
                        <td className="py-2 px-3 text-right">{l.smv.toFixed(1)}</td>
                        <td className="py-2 px-3 text-right">{l.hourlyTarget}</td>
                        <td className="py-2 px-3 text-right">{l.target}</td>
                        <td className="py-2 px-3 text-right font-black">{l.output ?? '—'}</td>
                        <td className="py-2 px-3 text-right">{l.achievementPct === null ? '—' : `${l.achievementPct}%`}</td>
                        <td className="py-2 px-3 text-right font-black">{l.efficiencyPct === null ? '—' : `${l.efficiencyPct}%`}</td>
                      </tr>
                    ))}

                  {reportSection === 'QUALITY' &&
                    lineSummaries.map(l => (
                      <tr key={l.lineId}>
                        <td className="py-2 px-3 font-black text-nfl-heading">{l.lineId}</td>
                        <td className="py-2 px-3 text-right">{l.checkedGarments}</td>
                        <td className="py-2 px-3 text-right">{l.defectiveGarments}</td>
                        <td className="py-2 px-3 text-right font-bold">{l.todayOqlPct === null ? '—' : `${l.todayOqlPct}%`}</td>
                        <td className="py-2 px-3 text-right font-bold">{l.dhu === null ? '—' : `${l.dhu}%`}</td>
                        <td className="py-2 px-3 text-right font-black text-amber-700">{l.sewBal}</td>
                        <td className="py-2 px-3 text-right font-black text-sky-700">{l.spotBal}</td>
                      </tr>
                    ))}

                  {reportSection === 'HOURLY_LOG' && (
                    <>
                      {productions.slice(0, 40).map(p => (
                        <tr key={p.id}>
                          <td className="py-2 px-3 font-black text-nfl-heading">{lineDisplayName(p.lineId)}</td>
                          <td className="py-2 px-3">{p.date}</td>
                          <td className="py-2 px-3 font-black">{hourLabelOfSlot(p.lineId, p.hourSlot)}</td>
                          <td className="py-2 px-3 text-blue-700">1-Hr Production</td>
                          <td className="py-2 px-3">Output: {p.outputQty} pcs ({p.styleNumber})</td>
                          <td className="py-2 px-3">{p.reportedBy}</td>
                          {showLogActionCol && (
                            <td className="py-2 px-3 text-right">
                              {isAdmin && (
                                <button
                                  onClick={() =>
                                    onDeleteProduction?.(p.id, 'Admin deleted from Web Ledger')
                                  }
                                  className="text-red-600 hover:underline font-bold text-[11px]"
                                >
                                  Delete
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                      {qualities.slice(0, 80).map(q => {
                        const editable = Boolean(onEditQuality && (!canEditQuality || canEditQuality(q)));
                        return (
                          <tr key={q.id}>
                            <td className="py-2 px-3 font-black text-nfl-heading">{lineDisplayName(q.lineId)}</td>
                            <td className="py-2 px-3">{q.date}</td>
                            <td className="py-2 px-3 font-black">{hourLabelOfSlot(q.lineId, q.hourSlot)}</td>
                            <td className="py-2 px-3 text-emerald-700">
                              {isAuditEntry(q)
                                ? 'Hourly OQL Audit'
                                : '1-Hr Quality DHU'}
                            </td>
                            <td className="py-2 px-3">
                              Checked: {q.checkedGarments} · Defective: {q.defectiveGarments} · Defects:{' '}
                              {q.totalDefects}
                            </td>
                            <td className="py-2 px-3">{q.reportedBy}</td>
                            {showLogActionCol && (
                              <td className="py-2 px-3 text-right">
                                <div className="inline-flex items-center gap-2">
                                  {editable && (
                                    <button
                                      type="button"
                                      onClick={() => onEditQuality?.(q)}
                                      className="rounded-md border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-black text-blue-800 hover:bg-blue-100"
                                    >
                                      Edit
                                    </button>
                                  )}
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onDeleteQuality?.(q.id, 'Admin deleted from Web Ledger')
                                      }
                                      className="text-red-600 hover:underline font-bold text-[11px]"
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </>
                  )}

                  {reportSection === 'WEEKLY_OQL' &&
                    weeklyQuality.map(w => (
                      <tr key={w.weekKey}>
                        <td className="py-2 px-3 font-black text-nfl-heading">{w.weekKey}</td>
                        <td className="py-2 px-3">{w.weekStartIso}</td>
                        <td className="py-2 px-3 text-right font-black text-blue-700">
                          {w.bsOqlPct !== null ? `${w.bsOqlPct.toFixed(2)}%` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-black text-orange-700">
                          {w.nflAqcPct !== null ? `${w.nflAqcPct.toFixed(2)}%` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-black text-emerald-700">
                          {w.bsPassRatePct !== null && w.bsPassRatePct !== undefined ? `${w.bsPassRatePct.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-black text-blue-700">
                          {w.nflAqcPassRatePct !== null && w.nflAqcPassRatePct !== undefined ? `${w.nflAqcPassRatePct.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2 px-3">{w.lastUpdatedBy}</td>
                      </tr>
                    ))}

                  {reportSection === 'INCIDENTS' &&
                    incidents.map(inc => (
                      <tr key={inc.id}>
                        <td className="py-2 px-3 font-black text-nfl-heading">{inc.lineId}</td>
                        <td className="py-2 px-3">{inc.category}</td>
                        <td className="py-2 px-3">{inc.description}</td>
                        <td className="py-2 px-3 font-black">{inc.status}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Full End Line Defect Category Breakdown (All 23 Standard Categories) inside Quality Report */}
          {reportSection === 'QUALITY' && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-4 py-2.5 border-b border-slate-200">
                <div>
                  <div className="text-xs font-black text-nfl-heading">
                    End Line Defect Category Report ({selectedFloor}) — All {STANDARD_DEFECT_TYPES.length} Standard Categories
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Total Checked: <b>{fullDefectCategoryRows.totalChecked}</b> · Total Category Defects: <b>{fullDefectCategoryRows.totalDefectSum}</b>
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 font-extrabold border-b">
                    <tr>
                      <th className="py-2 px-3 w-10">#</th>
                      <th className="py-2 px-3">Defect Category</th>
                      <th className="py-2 px-3 text-right">Defect Qty</th>
                      <th className="py-2 px-3 text-right">Share %</th>
                      <th className="py-2 px-3 text-right">DHU %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-semibold">
                    {fullDefectCategoryRows.rows.map((row, idx) => (
                      <tr key={row.defect} className={row.count > 0 ? 'bg-amber-50/50' : ''}>
                        <td className="py-1.5 px-3 text-slate-400 font-mono">{idx + 1}</td>
                        <td className={`py-1.5 px-3 ${row.count > 0 ? 'font-black text-slate-900' : 'text-slate-600'}`}>
                          {row.defect}
                        </td>
                        <td className={`py-1.5 px-3 text-right ${row.count > 0 ? 'font-black text-red-700' : 'text-slate-400'}`}>
                          {row.count}
                        </td>
                        <td className="py-1.5 px-3 text-right text-slate-600">{row.sharePct}%</td>
                        <td className="py-1.5 px-3 text-right text-slate-700">{row.dhuPct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
