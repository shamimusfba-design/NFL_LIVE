import { AlertComment, UserAccount } from '../types';
import { CommentThread, formatCommentAgo } from './CommentThread';
import { lineDisplayName, nptCategoriesFor, SEWING_MACHINES } from '../data/masterData';
import { formatUserDesignation, resolveCommentDesignation } from '../data/designations';
import { NflLogo } from './NflLogo';
import React, { useState, useEffect, useMemo } from 'react';
import {
  IncidentRecord,
  IncidentCategory,
  UserRole,
  LineMasterItem
} from '../types';

interface IncidentManagerProps {
  incidents: IncidentRecord[];
  lines: LineMasterItem[];
  users?: UserAccount[];
  currentUserRole: UserRole;
  currentUserName: string;
  currentUserDesignation?: string;
  onReportIncident: (incident: Omit<IncidentRecord, 'id' | 'startTimeMillis' | 'status'>) => void;
  onMuteDeviceAlarm: (incidentId: string) => void;
  onAcknowledgeIncident: (incidentId: string, acknowledgedBy: string) => void;
  onResolveIncident: (incidentId: string, resolvedBy: string, resolutionNote: string) => void;
  comments?: AlertComment[];
  onAddComment?: (targetId: string, text: string, parentId: string | null) => void;
  /** Lines whose OQL today is above 10%. They are notifications too. */
  highOqlLines?: Array<{ lineId: string; floor: string; oqlPct: number; checked: number; date: string }>;
  /** Hourly OQL audits that FAILED today, each with its own OQL. They are notifications too. */
  auditFails?: Array<{ key: string; lineId: string; floor: string; date: string; hourLabel: string; oqlPct: number; checked: number; defective: number; auditor: string; timestamp: number }>;
  /** A floor-bound person reports only for their own floor */
  lockedFloor?: string | null;
  /** Optional initial tab when opening the modal (e.g. 'REPORT' for direct Line-Wise NPT Entry) */
  initialTab?: 'ACTIVE' | 'REPORT' | 'INBOX' | 'HISTORY';
  /** Purge all old demo/test alerts from storage and cloud */
  onPurgeDemoAlerts?: () => void;
  onClose: () => void;
}

export const IncidentManager: React.FC<IncidentManagerProps> = ({
  incidents,
  lines,
  users = [],
  currentUserRole,
  currentUserName,
  currentUserDesignation,
  onReportIncident,
  onMuteDeviceAlarm,
  onAcknowledgeIncident,
  onResolveIncident,
  comments = [],
  onAddComment,
  highOqlLines = [],
  auditFails = [],
  lockedFloor = null,
  initialTab = 'ACTIVE',
  onPurgeDemoAlerts,
  onClose
}) => {
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'REPORT' | 'INBOX' | 'HISTORY'>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Form State
  const initialIncFloor = lockedFloor || 'Sew 2';
  const [formFloor, setFormFloor] = useState<string>(initialIncFloor);
  const [formLine, setFormLine] = useState<string>(() => {
    const first = lines.find(l => l.floor === initialIncFloor && l.isActive && !/^(IRON|PACK)-/.test(l.id));
    return first?.id || lines.find(l => l.floor === initialIncFloor)?.id || 'K1';
  });
  const [formCategory, setFormCategory] = useState<IncidentCategory>('MACHINE_BREAKDOWN');
  const [formMachineCategory, setFormMachineCategory] = useState('');
  const [formMachineCustom, setFormMachineCustom] = useState('');
  const [formMachineNo, setFormMachineNo] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formCause, setFormCause] = useState('');
  const [formImpact, setFormImpact] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'FULL_LINE'>('HIGH');
  const [formAffectedManpower, setFormAffectedManpower] = useState(6);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  // Resolution modal state
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');

  // Live seconds ticker to force re-render of elapsed duration every second
  const [, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const myDisplayDesignation = useMemo(
    () =>
      formatUserDesignation({
        designation: currentUserDesignation,
        role: currentUserRole,
        floor: lockedFloor
      }),
    [currentUserDesignation, currentUserRole, lockedFloor]
  );

  const latestCommentFor = (targetId: string): AlertComment | null => {
    const list = comments
      .filter(c => c.targetId === targetId)
      .sort((a, b) => b.createdMillis - a.createdMillis);
    return list.length > 0 ? list[0] : null;
  };

  const describeTarget = (targetId: string): string => {
    if (targetId.startsWith('oql|')) {
      const parts = targetId.split('|');
      return `${lineDisplayName(parts[1] || '')} · High OQL Alert`;
    }
    if (targetId.startsWith('auditfail|')) {
      const parts = targetId.split('|');
      return `${lineDisplayName(parts[1] || '')} · OQL Audit Fail`;
    }
    const inc = incidents.find(i => i.id === targetId);
    if (inc) {
      return `${lineDisplayName(inc.lineId)} (${inc.floor}) · ${inc.category.replace(/_/g, ' ')}`;
    }
    return 'Notification';
  };

  const recentComments = useMemo(() => {
    const validTargets = new Set<string>([
      ...incidents.map(i => i.id),
      ...highOqlLines.map(h => `oql|${h.lineId}|${h.date}`),
      ...auditFails.map(a => a.key)
    ]);
    return [...comments]
      .filter(c => validTargets.size === 0 || validTargets.has(c.targetId))
      .sort((a, b) => b.createdMillis - a.createdMillis)
      .slice(0, 5);
  }, [comments, incidents, highOqlLines, auditFails]);

  const renderTopCommentBanner = (targetId: string) => {
    const latest = latestCommentFor(targetId);
    if (!latest) return null;
    const desig = resolveCommentDesignation(latest, users);
    return (
      <div className="mb-3 rounded-xl border border-blue-300 bg-gradient-to-r from-blue-50 to-indigo-50/70 px-3.5 py-2.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[11px] font-black uppercase tracking-wide text-blue-800">💬 Latest Comment:</span>
          <b className="text-slate-900 font-black">{latest.authorName}</b>
          <span className="rounded-md bg-[#002D62] px-2 py-0.5 text-[10px] font-extrabold text-white">
            {desig}
          </span>
          <span className="ml-auto text-[11px] font-semibold text-slate-500">
            {formatCommentAgo(latest.createdMillis)}
          </span>
        </div>
        <div className="mt-1 whitespace-pre-wrap text-sm font-bold text-slate-900">
          “{latest.text}”
        </div>
      </div>
    );
  };

  const formatElapsed = (startTimeMillis: number, endTimeMillis?: number | null) => {
    const end = endTimeMillis ?? Date.now();
    const diffSec = Math.max(0, Math.floor((end - startTimeMillis) / 1000));
    const hours = Math.floor(diffSec / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    const secs = diffSec % 60;
    if (hours > 0) {
      return `${hours}h ${mins}m ${secs}s`;
    }
    return `${mins}m ${secs}s`;
  };

  const getTargetRoleForCategory = (cat: IncidentCategory): string => {
    switch (cat) {
      case 'MACHINE_BREAKDOWN':
        return 'Mechanic / Maintenance';
      case 'QUALITY_PROBLEM':
        return 'Quality Manager / Officer';
      case 'LINE_BALANCING':
        return 'IE (Industrial Engineering)';
      case 'INPUT_MATERIAL':
        return 'Input / Material Team';
      case 'LOW_PRODUCTION':
        return 'Production Manager / Officer';
      case 'OTHER':
        return 'Floor Supervisor';
      default:
        return 'Section Supervisor';
    }
  };

  const isRoleTargeted = (cat: IncidentCategory): boolean => {
    if (currentUserRole === 'ADMIN' || currentUserRole === 'MANAGEMENT_VIEW' || currentUserRole === 'IE') return true;
    if (cat === 'MACHINE_BREAKDOWN' && currentUserRole === 'MECHANIC') return true;
    if (cat === 'QUALITY_PROBLEM' && (currentUserRole === 'QUALITY_MANAGER' || currentUserRole === 'QUALITY_REPORTER')) return true;
    if (cat === 'INPUT_MATERIAL' && currentUserRole === 'INPUT_MATERIAL') return true;
    if (cat === 'LOW_PRODUCTION' && (currentUserRole === 'PRODUCTION_MANAGER' || currentUserRole === 'PRODUCTION_REPORTER')) return true;
    if (currentUserRole === 'SUPERVISOR') return true;
    return false;
  };

  const openIncidents = incidents.filter(i => i.status !== 'RESOLVED');
  const roleInboxIncidents = openIncidents.filter(i => isRoleTargeted(i.category));
  const resolvedIncidents = incidents.filter(i => i.status === 'RESOLVED');

  const floorAvailableLines = useMemo(
    () => lines.filter(l => l.floor === formFloor && l.isActive && !/^(IRON|PACK)-/.test(l.id)),
    [lines, formFloor]
  );
  const safeFormLine = floorAvailableLines.some(l => l.id === formLine)
    ? formLine
    : (floorAvailableLines[0]?.id || formLine);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formDescription.trim()) return;

    const resolvedMachineRef =
      formMachineCategory === 'Other (Specify)'
        ? formMachineCustom.trim()
        : formMachineCategory
        ? formMachineNo.trim()
          ? `${formMachineCategory} (${formMachineNo.trim()})`
          : formMachineCategory
        : '';

    onReportIncident({
      floor: formFloor as any,
      lineId: safeFormLine,
      category: formCategory,
      machineRef: resolvedMachineRef,
      description: formDescription,
      reportedCause: formCause,
      impactLevel: formImpact,
      affectedManpower: Number(formAffectedManpower),
      reportedBy: currentUserName,
      isDemo: false
    });

    setFormMachineCategory('');
    setFormMachineCustom('');
    setFormMachineNo('');
    setFormDescription('');
    setFormCause('');
    setSubmitSuccess(true);
    setTimeout(() => {
      setSubmitSuccess(false);
      setActiveTab('ACTIVE');
    }, 1200);
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 backdrop-blur-sm overflow-hidden">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl h-[92vh] max-h-[820px] flex flex-col overflow-hidden border border-slate-200">
        {/* Header - Fixed height with shrink-0 */}
        <div className="bg-[#002D62] text-white px-4 sm:px-6 py-3.5 flex items-center justify-between shrink-0 shadow-sm z-20">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-white shadow">
              <NflLogo size={28} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black tracking-wide">
                Live Incident Response & Problem Routing
              </h2>
              <div className="text-[11px] sm:text-xs text-blue-200">
                Authoritative Timers • Role-based Alerting • Mute / Acknowledge / Resolve
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="text-white/80 hover:text-white bg-blue-900/60 hover:bg-blue-800 p-1.5 rounded-lg text-lg font-bold transition w-8 h-8 flex items-center justify-center"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Tab Navigation - Fixed height with shrink-0 and clean pill/tab structure */}
        <div className="flex items-center border-b border-slate-200 bg-slate-100 px-3 sm:px-5 pt-2.5 gap-1.5 sm:gap-2 text-xs font-bold overflow-x-auto shrink-0 shadow-inner z-10">
          <button
            onClick={() => setActiveTab('ACTIVE')}
            className={`px-3 sm:px-4 py-2.5 rounded-t-lg font-bold text-xs flex items-center gap-1.5 transition shrink-0 border-b-2 ${
              activeTab === 'ACTIVE'
                ? 'bg-white border-[#002D62] text-[#002D62] font-black shadow-sm'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <span>Active Incidents</span>
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
              openIncidents.length > 0 ? 'bg-red-500 text-white' : 'bg-slate-300 text-slate-700'
            }`}>
              {openIncidents.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('REPORT')}
            className={`px-3 sm:px-4 py-2.5 rounded-t-lg font-bold text-xs flex items-center gap-1.5 transition shrink-0 border-b-2 ${
              activeTab === 'REPORT'
                ? 'bg-white border-[#002D62] text-[#002D62] font-black shadow-sm'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <span>➕ Line-Wise NPT Entry</span>
          </button>

          <button
            onClick={() => setActiveTab('INBOX')}
            className={`px-3 sm:px-4 py-2.5 rounded-t-lg font-bold text-xs flex items-center gap-1.5 transition shrink-0 border-b-2 ${
              activeTab === 'INBOX'
                ? 'bg-white border-[#002D62] text-[#002D62] font-black shadow-sm'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <span>My Inbox ({myDisplayDesignation})</span>
            {roleInboxIncidents.length > 0 && (
              <span className="bg-amber-500 text-white text-[10px] px-2 py-0.5 rounded-full font-black">
                {roleInboxIncidents.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('HISTORY')}
            className={`px-3 sm:px-4 py-2.5 rounded-t-lg font-bold text-xs flex items-center gap-1.5 transition shrink-0 border-b-2 ${
              activeTab === 'HISTORY'
                ? 'bg-white border-[#002D62] text-[#002D62] font-black shadow-sm'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
            }`}
          >
            <span>Resolved History ({resolvedIncidents.length})</span>
          </button>
        </div>

        {/* Content Body - Scrollable with min-h-0 and generous bottom padding so buttons are never hidden */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 pb-24 space-y-4 bg-[#F8FAFC] min-h-0">
          {/* TOP BANNER: Recent Comments across Notifications */}
          {activeTab !== 'REPORT' && recentComments.length > 0 && (
            <div className="rounded-xl border border-blue-300 bg-blue-50/90 p-3 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-black uppercase tracking-wide text-[#002D62]">
                  💬 Latest Notification Comments ({recentComments.length})
                </div>
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {recentComments.map(c => {
                  const desig = resolveCommentDesignation(c, users);
                  return (
                    <div
                      key={c.id}
                      className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs shadow-sm"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <b className="font-black text-slate-900">{c.authorName}</b>
                        <span className="rounded bg-[#002D62] px-2 py-0.5 text-[10px] font-extrabold text-white">
                          {desig}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                          {describeTarget(c.targetId)}
                        </span>
                        <span className="ml-auto text-[10px] text-slate-400">
                          {formatCommentAgo(c.createdMillis)}
                        </span>
                      </div>
                      <div className="mt-1 whitespace-pre-wrap text-sm font-bold text-slate-800">
                        {c.text}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 1: ACTIVE INCIDENTS */}
          {activeTab === 'ACTIVE' && (
            <div className="space-y-3">
              {auditFails.length > 0 && (
                <div className="space-y-2 rounded-xl border border-red-300 bg-red-50 p-3">
                  <div className="text-sm font-black text-red-800">OQL audit FAIL today: {auditFails.length} audit(s)</div>
                  {auditFails.map(a => (
                    <div key={a.key} className="rounded-lg border border-red-200 bg-white p-2.5">
                      {renderTopCommentBanner(a.key)}
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[#0A2558] px-2 py-0.5 text-xs font-black text-white">{lineDisplayName(a.lineId)}</span>
                        <span className="text-xs text-slate-500">{a.floor} · {a.hourLabel}</span>
                        <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-black text-white">FAIL</span>
                        <span className="ml-auto text-sm font-black text-red-700">OQL {a.oqlPct.toFixed(1)}%</span>
                        <span className="text-[11px] text-slate-500">{a.defective} of {a.checked} pcs defective</span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        Audited by {a.auditor || 'Auditor'} · {new Date(a.timestamp).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' })}
                      </div>
                      <CommentThread
                        targetId={a.key}
                        comments={comments}
                        users={users}
                        onAdd={(t, x, p) => onAddComment?.(t, x, p)}
                      />
                    </div>
                  ))}
                </div>
              )}
              {highOqlLines.length > 0 && (
                <div className="space-y-2 rounded-xl border border-red-300 bg-red-50 p-3">
                  <div className="text-sm font-black text-red-800">High OQL today (above 10%): {highOqlLines.length} line(s)</div>
                  {highOqlLines.map(h => {
                    const oqlTargetId = `oql|${h.lineId}|${h.date}`;
                    return (
                      <div key={h.lineId} className="rounded-lg border border-red-200 bg-white p-2.5">
                        {renderTopCommentBanner(oqlTargetId)}
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-[#0A2558] px-2 py-0.5 text-xs font-black text-white">{lineDisplayName(h.lineId)}</span>
                          <span className="text-xs text-slate-500">{h.floor}</span>
                          <span className="ml-auto text-sm font-black text-red-700">OQL {h.oqlPct.toFixed(1)}%</span>
                          <span className="text-[11px] text-slate-500">{h.checked} pcs checked</span>
                        </div>
                        <CommentThread
                          targetId={oqlTargetId}
                          comments={comments}
                          users={users}
                          onAdd={(t, x, p) => onAddComment?.(t, x, p)}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
              {openIncidents.length === 0 ? (
                <div className="text-center py-12 text-slate-500">
                  <span className="text-4xl">✅</span>
                  <div className="font-bold text-sm mt-2 text-slate-700">No active incidents</div>
                  <div className="text-xs">All sewing lines operating without reported downtime.</div>
                </div>
              ) : (
                openIncidents.map(inc => {
                  const isAck = inc.status === 'ACKNOWLEDGED';
                  const targetedRole = getTargetRoleForCategory(inc.category);

                  return (
                    <div
                      key={inc.id}
                      className={`bg-white rounded-xl border p-4 shadow-sm transition ${
                        isAck ? 'border-amber-300 bg-amber-50/20' : 'border-red-400 bg-red-50/30 ring-1 ring-red-300'
                      }`}
                    >
                      {renderTopCommentBanner(inc.id)}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span className="text-2xl mt-0.5">
                            {inc.category === 'MACHINE_BREAKDOWN'
                              ? '🔧'
                              : inc.category === 'QUALITY_PROBLEM'
                              ? '🔍'
                              : inc.category === 'LOW_PRODUCTION'
                              ? '📉'
                              : '⚠️'}
                          </span>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-black text-sm text-slate-900">
                                {lineDisplayName(inc.lineId)} ({inc.floor})
                              </span>
                              <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-800">
                                {inc.category.replace('_', ' ')}
                              </span>
                              {inc.machineRef && (
                                <span className="text-xs font-mono bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded font-bold">
                                  {inc.machineRef}
                                </span>
                              )}
                              <span
                                className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                                  isAck ? 'bg-amber-100 text-amber-800' : 'bg-red-500 text-white animate-pulse'
                                }`}
                              >
                                {inc.status}
                              </span>
                            </div>
                            <p className="text-xs text-slate-800 font-semibold mt-1.5">
                              {inc.description}
                            </p>
                            {inc.reportedCause && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                <span className="font-bold">Reported Cause:</span> {inc.reportedCause}
                              </p>
                            )}
                            <div className="flex items-center gap-4 text-[10px] text-slate-500 mt-2 font-medium">
                              <span>Reported by: <b className="text-slate-700">{inc.reportedBy}</b></span>
                              <span>Targeted: <b className="text-blue-700">{targetedRole}</b></span>
                              <span>Impact: <b className="text-red-700">{inc.impactLevel} ({inc.affectedManpower} ops)</b></span>
                            </div>
                          </div>
                        </div>

                        {/* Live Elapsed Stopwatch Badge */}
                        <div className="text-right flex flex-col items-end gap-1.5">
                          <div className="bg-slate-900 text-white font-mono text-xs font-black px-2.5 py-1 rounded-lg shadow-inner flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-red-400 animate-ping"></span>
                            <span>{formatElapsed(inc.startTimeMillis)}</span>
                          </div>
                          <span className="text-[10px] text-slate-400 font-semibold">Elapsed Downtime</span>
                        </div>
                      </div>

                      {/* 3 Separate Action Buttons: Mute, Acknowledge, Resolve */}
                      <div className="flex items-center justify-end gap-2 mt-3 pt-3 border-t border-slate-100">
                        {/* 1. MUTE (silences alarm on this device only) */}
                        <button
                          onClick={() => onMuteDeviceAlarm(inc.id)}
                          className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition flex items-center gap-1 ${
                            inc.isMutedOnCurrentDevice
                              ? 'bg-slate-100 text-slate-400 border-slate-200'
                              : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                          }`}
                          title="Silences alarm on this device only. Does not close incident or stop timer."
                        >
                          <span>{inc.isMutedOnCurrentDevice ? '🔇 Muted' : '🔔 Mute Alarm'}</span>
                        </button>

                        {/* 2. ACKNOWLEDGE (records that responsible officer accepted) */}
                        {!isAck ? (
                          <button
                            onClick={() => onAcknowledgeIncident(inc.id, currentUserName)}
                            className="bg-amber-500 hover:bg-amber-600 text-slate-900 font-black text-xs px-3.5 py-1.5 rounded-lg shadow-sm transition"
                          >
                            ✓ Acknowledge
                          </button>
                        ) : (
                          <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-2 py-1 rounded-md">
                            Acknowledged by {inc.acknowledgedBy}
                          </span>
                        )}

                        {/* 3. RESOLVE / STOP (prompts note and stops authoritative timer) */}
                        <button
                          onClick={() => {
                            setResolvingId(inc.id);
                            setResolutionNote('');
                          }}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-4 py-1.5 rounded-lg shadow-sm transition"
                        >
                          ⏹ Resolve & Stop Timer
                        </button>
                      </div>
                      <CommentThread
                        targetId={inc.id}
                        comments={comments}
                        users={users}
                        onAdd={(t, x, p) => onAddComment?.(t, x, p)}
                      />
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: REPORT PROBLEM FORM */}
          {activeTab === 'REPORT' && (
            <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 shadow-sm">
              <h3 className="text-sm font-black text-slate-900 border-b border-slate-100 pb-2">
                Line-Wise NPT &amp; Problem Entry (IE · Supervisor · Operations)
              </h3>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Floor</label>
                  <select
                    value={formFloor}
                    disabled={!!lockedFloor}
                    onChange={e => {
                      const f = e.target.value;
                      setFormFloor(f);
                      setFormCategory(nptCategoriesFor(f)[0].id as IncidentCategory);
                      const first = lines.find(l => l.floor === f && !/^(IRON|PACK)-/.test(l.id));
                      if (first) setFormLine(first.id);
                    }}
                    className="w-full text-xs font-bold border border-slate-300 rounded-lg p-2 bg-white"
                  >
                    {['Sew 1', 'Sew 2', 'Sew 3', 'Cutting', 'Print', 'Embroidery'].map(f => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Line Affected</label>
                  <select
                    value={safeFormLine}
                    onChange={e => setFormLine(e.target.value)}
                    className="w-full text-xs font-bold border border-slate-300 rounded-lg p-2 bg-white"
                  >
                    {floorAvailableLines.map(l => (
                      <option key={l.id} value={l.id}>
                        {lineDisplayName(l.id)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Problem Category</label>
                  <select
                    value={formCategory}
                    onChange={e => setFormCategory(e.target.value as any)}
                    className="w-full text-xs font-bold border border-slate-300 rounded-lg p-2 bg-white"
                  >
                    {nptCategoriesFor(formFloor).map(c => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Machine Category (Sewing Machine)
                  </label>
                  <select
                    value={formMachineCategory}
                    onChange={e => {
                      setFormMachineCategory(e.target.value);
                      if (e.target.value !== 'Other (Specify)') setFormMachineCustom('');
                    }}
                    className="w-full text-xs font-bold border border-slate-300 rounded-lg p-2 bg-white"
                  >
                    <option value="">-- Select Sewing Machine (if applicable) --</option>
                    {SEWING_MACHINES.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                  {formMachineCategory === 'Other (Specify)' && (
                    <input
                      type="text"
                      value={formMachineCustom}
                      onChange={e => setFormMachineCustom(e.target.value)}
                      placeholder="Enter machine name / ID..."
                      className="w-full mt-1.5 text-xs border border-slate-300 rounded-lg p-2"
                    />
                  )}
                  {formMachineCategory && formMachineCategory !== 'Other (Specify)' && (
                    <input
                      type="text"
                      value={formMachineNo}
                      onChange={e => setFormMachineNo(e.target.value)}
                      placeholder="Machine No. / Asset ID (Optional, e.g. #04)"
                      className="w-full mt-1.5 text-xs border border-slate-300 rounded-lg p-2"
                    />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Problem Description *
                </label>
                <textarea
                  required
                  rows={2}
                  value={formDescription}
                  onChange={e => setFormDescription(e.target.value)}
                  placeholder="Describe the stoppage or fault clearly..."
                  className="w-full text-xs border border-slate-300 rounded-lg p-2"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Reported Reason / Cause (Optional)
                </label>
                <input
                  type="text"
                  value={formCause}
                  onChange={e => setFormCause(e.target.value)}
                  placeholder="e.g. Belt broken, tension error, waiting for bundles"
                  className="w-full text-xs border border-slate-300 rounded-lg p-2"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Impact Level</label>
                  <select
                    value={formImpact}
                    onChange={e => setFormImpact(e.target.value as any)}
                    className="w-full text-xs font-bold border border-slate-300 rounded-lg p-2 bg-white"
                  >
                    <option value="LOW">Low (Single machine/operator)</option>
                    <option value="MEDIUM">Medium (Section of line affected)</option>
                    <option value="HIGH">High (Bottle-neck operation)</option>
                    <option value="FULL_LINE">Full Line Complete Stoppage</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Affected Manpower Count
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={formAffectedManpower}
                    onChange={e => setFormAffectedManpower(Number(e.target.value))}
                    className="w-full text-xs border border-slate-300 rounded-lg p-2 font-bold"
                  />
                </div>
              </div>

              {submitSuccess && (
                <div className="p-3 bg-green-50 text-green-800 text-xs font-bold rounded-lg border border-green-200">
                  ✓ Incident reported and routed to responsible team with active stopwatch!
                </div>
              )}

              {/* Sticky Action Footer - guaranteed visible without cutoff */}
              <div className="pt-4 pb-2 flex justify-end sticky bottom-0 bg-white/95 backdrop-blur-sm -mx-5 px-5 -mb-5 py-3.5 border-t border-slate-200 rounded-b-xl shadow-md z-20">
                <button
                  type="submit"
                  className="bg-[#002D62] hover:bg-blue-900 text-white font-black text-xs px-6 py-3 rounded-xl shadow-lg transition active:scale-95 flex items-center gap-2"
                >
                  <span>🚀</span>
                  <span>Submit & Start Alert Timer</span>
                </button>
              </div>
            </form>
          )}

          {/* TAB 3: ROLE INBOX */}
          {activeTab === 'INBOX' && (
            <div className="space-y-3">
              <div className="bg-blue-50 border border-blue-200 p-3 rounded-xl text-xs text-blue-900 flex items-center justify-between">
                <div>
                  <b>{myDisplayDesignation} Priority Inbox:</b> Incidents specifically routed to your responsibility group.
                </div>
              </div>
              {roleInboxIncidents.length === 0 ? (
                <div className="text-center py-12 text-slate-500">
                  <span className="text-4xl">📬</span>
                  <div className="font-bold text-sm mt-2 text-slate-700">Inbox is Clear</div>
                  <div className="text-xs">No pending incidents waiting for your role action.</div>
                </div>
              ) : (
                roleInboxIncidents.map(inc => {
                  const isAck = inc.status === 'ACKNOWLEDGED';
                  const targetedRole = getTargetRoleForCategory(inc.category);

                  return (
                    <div
                      key={inc.id}
                      className={`bg-white rounded-xl border p-4 shadow-sm transition space-y-3 ${
                        isAck ? 'border-amber-300 bg-amber-50/20' : 'border-red-400 bg-red-50/30 ring-1 ring-red-300'
                      }`}
                    >
                      {renderTopCommentBanner(inc.id)}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span className="text-2xl mt-0.5">
                            {inc.category === 'MACHINE_BREAKDOWN'
                              ? '🔧'
                              : inc.category === 'QUALITY_PROBLEM'
                              ? '🔍'
                              : inc.category === 'LOW_PRODUCTION'
                              ? '📉'
                              : '⚠️'}
                          </span>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-black text-sm text-slate-900">
                                {lineDisplayName(inc.lineId)} ({inc.floor})
                              </span>
                              <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-800">
                                {inc.category.replace('_', ' ')}
                              </span>
                              {inc.machineRef && (
                                <span className="text-xs font-mono bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded font-bold">
                                  {inc.machineRef}
                                </span>
                              )}
                              <span
                                className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                                  isAck ? 'bg-amber-100 text-amber-800' : 'bg-red-500 text-white animate-pulse'
                                }`}
                              >
                                {inc.status}
                              </span>
                            </div>
                            <p className="text-xs text-slate-800 font-semibold mt-1.5">
                              {inc.description}
                            </p>
                            {inc.reportedCause && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                <span className="font-bold">Reported Cause:</span> {inc.reportedCause}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500 mt-2 font-medium">
                              <span>Reported by: <b className="text-slate-700">{inc.reportedBy}</b></span>
                              <span>Targeted: <b className="text-blue-700">{targetedRole}</b></span>
                              <span>Impact: <b className="text-red-700">{inc.impactLevel} ({inc.affectedManpower} ops)</b></span>
                            </div>
                          </div>
                        </div>

                        {/* Live Elapsed Stopwatch Badge */}
                        <div className="text-right flex flex-col items-end gap-1.5 shrink-0">
                          <div className="bg-slate-900 text-white font-mono text-xs font-black px-2.5 py-1 rounded-lg shadow-inner flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-red-400 animate-ping"></span>
                            <span>{formatElapsed(inc.startTimeMillis)}</span>
                          </div>
                          <span className="text-[10px] text-slate-400 font-semibold">Elapsed Downtime</span>
                        </div>
                      </div>

                      {/* Action Buttons: Mute, Acknowledge, Resolve */}
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                        {/* 1. MUTE */}
                        <button
                          onClick={() => onMuteDeviceAlarm(inc.id)}
                          className={`text-xs font-bold px-3 py-1.5 rounded-lg border transition flex items-center gap-1 ${
                            inc.isMutedOnCurrentDevice
                              ? 'bg-slate-100 text-slate-400 border-slate-200'
                              : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                          }`}
                          title="Silences alarm on this device only."
                        >
                          <span>{inc.isMutedOnCurrentDevice ? '🔇 Muted' : '🔔 Mute Alarm'}</span>
                        </button>

                        {/* 2. ACKNOWLEDGE */}
                        {!isAck ? (
                          <button
                            onClick={() => onAcknowledgeIncident(inc.id, currentUserName)}
                            className="bg-amber-500 hover:bg-amber-600 text-slate-900 font-black text-xs px-3.5 py-1.5 rounded-lg shadow-sm transition"
                          >
                            ✓ Acknowledge
                          </button>
                        ) : (
                          <span className="text-[11px] font-bold text-amber-800 bg-amber-100 px-2 py-1 rounded-md">
                            Acknowledged by {inc.acknowledgedBy}
                          </span>
                        )}

                        {/* 3. RESOLVE */}
                        <button
                          onClick={() => {
                            setResolvingId(inc.id);
                            setResolutionNote('');
                          }}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs px-4 py-1.5 rounded-lg shadow-sm transition"
                        >
                          ⏹ Resolve & Stop Timer
                        </button>
                      </div>

                      <CommentThread
                        targetId={inc.id}
                        comments={comments}
                        users={users}
                        onAdd={(t, x, p) => onAddComment?.(t, x, p)}
                      />
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 4: RESOLVED HISTORY */}
          {activeTab === 'HISTORY' && (
            <div className="space-y-2">
              {resolvedIncidents.length === 0 ? (
                <div className="text-center py-8 text-slate-500 text-xs">
                  No incidents resolved yet today.
                </div>
              ) : (
                resolvedIncidents.map(inc => (
                  <div key={inc.id} className="bg-white border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                    {renderTopCommentBanner(inc.id)}
                    <div className="flex justify-between font-bold text-slate-800">
                      <span>{lineDisplayName(inc.lineId)} ({inc.category})</span>
                      <span className="text-green-700">✓ Total Duration: {formatElapsed(inc.startTimeMillis, inc.endTimeMillis)}</span>
                    </div>
                    <div className="text-slate-600">{inc.description}</div>
                    <div className="text-[11px] text-slate-500 font-medium">
                      <b>Resolution note:</b> {inc.resolutionNote || 'Resolved and restored to normal production'} (Resolved by: {inc.resolvedBy})
                    </div>
                    <CommentThread
                      targetId={inc.id}
                      comments={comments}
                      users={users}
                      onAdd={(t, x, p) => onAddComment?.(t, x, p)}
                    />
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* RESOLUTION MODAL */}
      {resolvingId && (
        <div className="fixed inset-0 bg-slate-950/80 z-60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl p-5 max-w-md w-full space-y-4 shadow-2xl border border-slate-300">
            <h3 className="text-sm font-black text-slate-900">
              Close Incident & Record Resolution Note
            </h3>
            <p className="text-xs text-slate-600">
              This will record the authoritative resolution timestamp, stop the live problem timer, and update indicators.
            </p>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Resolution Note *
              </label>
              <textarea
                required
                rows={3}
                value={resolutionNote}
                onChange={e => setResolutionNote(e.target.value)}
                placeholder="e.g. Belt replaced, needle bar readjusted, test run 5 pieces passed."
                className="w-full text-xs border border-slate-300 rounded-lg p-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setResolvingId(null)}
                className="text-xs font-bold px-3 py-1.5 rounded-lg border text-slate-600"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  onResolveIncident(resolvingId, currentUserName, resolutionNote);
                  setResolvingId(null);
                }}
                className="text-xs font-black px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow"
              >
                Confirm Resolution & Stop Timer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
