import { operatorProcesses } from '../data/processData';
import { ProcessChoice } from './ProcessChoice';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { OperatorList, isUnknownId, personOf, withId, asInList } from '../services/operatorList';
import { OperatorDraft, operatorDrafts, problemWithOperators, toOperators } from '../services/defectOperators';
import {
  LineMasterItem,
  ProductionEntryRecord,
  QualityEntryRecord,
  LineTargetConfig,
  QualityDefectItem,
  WeeklyQualityRecord,
  MonthlyTargetConfig,
  UserRole
} from '../types';
import { FinishingEntry } from './FinishingEntry';
import type { PhysicalFloor } from '../types';
import { EntryModuleId, ENTRY_MODULES } from '../data/entryModules';
import {
  STANDARD_HOUR_SLOTS,
  STANDARD_DEFECT_TYPES,
  getBangladeshTodayIso,
  formatHourSlot12h,
  normalizeHourSlot24h,
  qualityKindOf,
  QualityKind,
  auditResultOf,
  hourOptionsForLine,
  lineDisplayName,
  isDepartmentFloor,
  isFinishingUnit,
  aqlAcceptNumber,
  floorMatches,
  newestFirst,
  ordinalHr,
  canWriteWeeklyQualityOrBiHourlyAudit,
  isoWeeksOfYear,
  isoWeekKeyOf
} from '../data/masterData';
import { isClientDemoSession } from '../data/clientDemo';
import { BulkMonthlyTargetSetup } from './BulkMonthlyTargetSetup';

interface EntryFormsProps {
  lines: LineMasterItem[];
  currentUserName: string;
  currentUserRole?: UserRole;
  weeklyRecords?: WeeklyQualityRecord[];
  onSaveProduction: (
    entry: Omit<ProductionEntryRecord, 'id' | 'submissionId' | 'timestamp' | 'revision'>
  ) => void;
  onSaveQuality: (
    entry: Omit<QualityEntryRecord, 'id' | 'submissionId' | 'timestamp' | 'revision'>
  ) => void;
  onSaveSetup: (setup: LineTargetConfig) => void;
  onSaveWeeklyQuality?: (record: WeeklyQualityRecord) => void;
  onSaveMonthlyTarget?: (target: MonthlyTargetConfig) => void;
  onSaveMonthlyTargets?: (targets: MonthlyTargetConfig[]) => void;
  monthlyTargets?: MonthlyTargetConfig[];
  /** One module per kind of person. When set, only that module is shown. */
  module?: EntryModuleId;
  targets?: LineTargetConfig[];
  productions?: ProductionEntryRecord[];
  qualities?: QualityEntryRecord[];
  /** Lines this person may enter for (null = all) */
  allowedLines?: string[] | null;
  /** A floor-bound person can only use their own floor */
  lockedFloor?: PhysicalFloor | null;
  /** The factory's manpower list, for the names of the operators */
  staff: OperatorList;
  /** Target Setting is a page of its own */
  onOpenTargets: () => void;
  readOnlyDemo?: boolean;
  onClose: () => void;
}

export const EntryForms: React.FC<EntryFormsProps> = ({
  lines,
  currentUserName,
  currentUserRole = 'ADMIN',
  weeklyRecords = [],
  onSaveProduction,
  onSaveQuality,
  onSaveSetup,
  onSaveWeeklyQuality,
  onSaveMonthlyTarget,
  onSaveMonthlyTargets,
  monthlyTargets = [],
  module,
  targets = [],
  productions = [],
  qualities = [],
  allowedLines = null,
  lockedFloor = null,
  staff,
  onOpenTargets,
  readOnlyDemo = false,
  onClose
}) => {
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  const triggerDemoReadOnlyNotice = (featureLabel: string) => {
    setDemoNotice(`Client Demo Mode (Read-Only): "${featureLabel}" form previewed! Saving or modifying live Firebase database records is disabled in Client Demo View.`);
    setTimeout(() => setDemoNotice(null), 4500);
  };
  const [activeTab, setActiveTab] = useState<
    'PRODUCTION' | 'QUALITY' | 'WEEKLY_OQL' | 'MONTHLY' | 'FINISHING'
  >(
    module === 'FINISHING' ? 'FINISHING'
      : module === 'DHU' || module === 'AUDIT' ? 'QUALITY'
      : module === 'MONTHLY' ? 'MONTHLY'
      : module === 'WEEKLY' ? 'WEEKLY_OQL'
      : 'PRODUCTION'
  );

  // Shared state
  const [formDate, setFormDate] = useState(getBangladeshTodayIso());
  const [formFloor, setFormFloor] = useState<PhysicalFloor>(lockedFloor || 'Sew 2');
  const [formLine, setFormLine] = useState('K1');
  // The hour is chosen by number (1st hr, 2nd hr...). The stored slot of each line is worked out from it.
  const [formHourNo, setFormHourNo] = useState(1);
  // The item / style of a line comes from today's Target Setting. Nothing is chosen from a made-up list.
  const processes = useMemo(() => operatorProcesses([...[...staff.values()].map(p => p.process), ...qualities.flatMap(q => (q.defectiveOperators || []).map(o => o.process))]), [staff, qualities]);
  const latestOperators = () => qualities.filter(q => q.lineId === formLine).sort((a, b) => b.timestamp - a.timestamp).flatMap(q => q.defectiveOperators || []);
  const styleOf = (lineId: string): string =>
    targets.find(t => t.lineId === lineId && t.date === formDate && (readOnlyDemo || !t.isDemo))?.styleNumber || '';

  // Production State (Single + Batch All-Lines Matrix)
  const [prodEntryMode, setProdEntryMode] = useState<'SINGLE' | 'BATCH'>('SINGLE');
  const [prodQty, setProdQty] = useState('');
  const [prodIsZero, setProdIsZero] = useState(false);
  const [prodRemarks, setProdRemarks] = useState('');
  const [batchQtys, setBatchQtys] = useState<Record<string, string>>({});
  const [prodSuccess, setProdSuccess] = useState<string | null>(null);

  // Quality State (Hourly DHU vs Hourly OQL Audit)
  const [qaMode, setQaMode] = useState<'HOURLY_DHU' | 'BI_HOURLY_AUDIT'>(module === 'AUDIT' ? 'BI_HOURLY_AUDIT' : 'HOURLY_DHU');
  const [qaStation, setQaStation] = useState<'INLINE' | 'END'>('END');
  const [biPairNo, setBiPairNo] = useState(1);
  const [checkedGarments, setCheckedGarments] = useState('');
  const [lotSize, setLotSize] = useState('');
  const [defectiveGarments, setDefectiveGarments] = useState('');
  // The auditor failed the audit although the defective pieces are within AQL 1.5 (a critical defect)
  const [auditFailedByHand, setAuditFailedByHand] = useState(false);
  const [qcPass, setQcPass] = useState('');
  const [defectCounts, setDefectCounts] = useState<Record<string, number>>({});
  const [sewSent, setSewSent] = useState('');
  const [sewRecv, setSewRecv] = useState('');
  const [spotSent, setSpotSent] = useState('');
  const [spotRecv, setSpotRecv] = useState('');
  const [qaRemarks, setQaRemarks] = useState('');
  const [badOperators, setBadOperators] = useState<OperatorDraft[]>([]);
  const [customDefects, setCustomDefects] = useState<string[]>([]);
  const [customDefectInput, setCustomDefectInput] = useState('');
  const [qaSuccess, setQaSuccess] = useState<string | null>(null);
  const [qaError, setQaError] = useState<string | null>(null);

  // Weekly BS OQL & NFL AQC State (Admin & Auditor Only)
  const todayWeekKey = isoWeekKeyOf(getBangladeshTodayIso());
  const [weekYear, setWeekYear] = useState<number>(Number(todayWeekKey.slice(0, 4)));
  const yearWeeks = useMemo(() => isoWeeksOfYear(weekYear), [weekYear]);
  const [selectedWeekKey, setSelectedWeekKey] = useState(todayWeekKey);
  const selectedWeek = yearWeeks.find(w => w.weekKey === selectedWeekKey) || yearWeeks[0];
  const selectedWeekStartIso = selectedWeek?.weekStartIso || getBangladeshTodayIso();
  const [bsOqlInput, setBsOqlInput] = useState('');
  const [nflAqcInput, setNflAqcInput] = useState('');
  const [bsPassRateInput, setBsPassRateInput] = useState('');
  const [nflPassRateInput, setNflPassRateInput] = useState('');
  const [weeklyMsg, setWeeklyMsg] = useState<string | null>(null);

  // Auto-populate weekly inputs on week or records change
  useEffect(() => {
    if (activeTab !== 'WEEKLY_OQL') return;
    const existing = weeklyRecords.find(r => r.weekKey === selectedWeekKey);
    setBsOqlInput(existing && existing.bsOqlPct !== null && existing.bsOqlPct !== undefined ? String(existing.bsOqlPct) : '');
    setNflAqcInput(existing && existing.nflAqcPct !== null && existing.nflAqcPct !== undefined ? String(existing.nflAqcPct) : '');
    setBsPassRateInput(existing && existing.bsPassRatePct !== null && existing.bsPassRatePct !== undefined ? String(existing.bsPassRatePct) : '');
    setNflPassRateInput(existing && existing.nflAqcPassRatePct !== null && existing.nflAqcPassRatePct !== undefined ? String(existing.nflAqcPassRatePct) : '');
  }, [selectedWeekKey, weeklyRecords, activeTab]);

  // Supervisor Setup State
  const [setupDailyTarget, setSetupDailyTarget] = useState('500');
  const [setupSmv, setSetupSmv] = useState('14.5');
  const [setupOps, setSetupOps] = useState('20');
  const [setupHelpers, setSetupHelpers] = useState('2');
  const [setupTargetEff, setSetupTargetEff] = useState('75');
  const [setupShiftHours, setSetupShiftHours] = useState('8');
  const [setupIncludeHelpers, setSetupIncludeHelpers] = useState(false);
  const [setupSuccess, setSetupSuccess] = useState(false);

  // Monthly Target State
  const [monthYear, setMonthYear] = useState(getBangladeshTodayIso().slice(0, 7));
  const [moScope, setMoScope] = useState<'FLOOR' | 'LINE'>('FLOOR');
  const [moEffTarget, setMoEffTarget] = useState('75');
  const [moAchieveTarget, setMoAchieveTarget] = useState('95');
  const [moDhuLimit, setMoDhuLimit] = useState('2.0');
  const [moOqlCommitment, setMoOqlCommitment] = useState('4.5');
  const [moBsQaOql, setMoBsQaOql] = useState('2.4');
  const [moFriPass, setMoFriPass] = useState('98.5');
  const [moActualEff, setMoActualEff] = useState('');
  const [moActualAchieve, setMoActualAchieve] = useState('');
  const [moActualOql, setMoActualOql] = useState('');
  const [moActualDhu, setMoActualDhu] = useState('');
  const [moSuccess, setMoSuccess] = useState(false);


  // Auto-populate monthly target inputs when scope, floor, line, or month changes
  useEffect(() => {
    if (activeTab !== 'MONTHLY') return;
    const isLine = moScope === 'LINE';
    const cleanLine = formLine.replace(/^Line\s*/i, '').trim();
    // The chosen month, or else the targets of the month before it
    const existing = newestFirst(monthlyTargets).find(m =>
      m.monthYear <= monthYear && floorMatches(m.floor, formFloor) &&
      (isLine
        ? (m.lineId === formLine || m.lineId === cleanLine || m.lineId === 'Line ' + cleanLine)
        : (!m.lineId || m.lineId === ''))
    );
    if (existing) {
      setMoEffTarget(String(existing.targetEfficiencyPct || 75));
      setMoAchieveTarget(String(existing.targetAchievePct || 95));
      setMoDhuLimit(String(existing.targetDhuPct || 2.0));
      setMoOqlCommitment(String(existing.targetOqlPct || 4.5));
      setMoBsQaOql(String(existing.bsQaOqlPct || 2.4));
      setMoFriPass(String(existing.friPassRatePct || 98.5));
      const actual = existing.monthYear === monthYear;
      setMoActualEff(actual && existing.actualEfficiencyPct !== undefined ? String(existing.actualEfficiencyPct) : '');
      setMoActualAchieve(actual && existing.actualAchievePct !== undefined ? String(existing.actualAchievePct) : '');
      setMoActualOql(actual && existing.actualOqlPct !== undefined ? String(existing.actualOqlPct) : '');
      setMoActualDhu(actual && existing.actualDhuPct !== undefined ? String(existing.actualDhuPct) : '');
    }
  }, [activeTab, moScope, formFloor, formLine, monthYear, monthlyTargets]);

  const canWriteAuditOrWeekly = canWriteWeeklyQualityOrBiHourlyAudit(currentUserRole);
  const floorLines = lines.filter(l => floorMatches(l.floor, formFloor) && l.isActive !== false && !isFinishingUnit(l.id));
  const withTarget = floorLines.filter(l => targets.some(t => t.lineId === l.id && t.date === formDate && !t.isDemo && (t.hourlyTargetPcs > 0 || t.dailyTargetPcs > 0)));
  // Lines without a target that day are not running. If no target was set at all yet, every line is shown.
  const allowedSet = Array.isArray(allowedLines) && allowedLines.length > 0 ? new Set(allowedLines) : null;
  const availableLines = (withTarget.length > 0 ? withTarget : floorLines).filter(l => (!allowedSet || allowedSet.has(l.id)) && l.isActive !== false);

  // Automatically keep formLine pointed to an active valid line
  useEffect(() => {
    if (availableLines.length > 0 && !availableLines.some(l => l.id === formLine)) {
      setFormLine(availableLines[0].id);
    }
  }, [availableLines, formLine]);
  // Departments: Cutting has no quality check; Print and Embroidery record checked and QC pass only.
  const deptFloor = isDepartmentFloor(formFloor);
  const noQcFloor = formFloor === 'Cutting';

  // Hours of the selected line, and the largest hour list on this floor (for the batch form).
  const lineHourOpts = hourOptionsForLine(formLine);
  const hourNoSafe = Math.min(formHourNo, lineHourOpts.length);
  const formHourSlot = lineHourOpts[hourNoSafe - 1]?.key ?? lineHourOpts[0].key;
  const hourLabel = `${ordinalHr(hourNoSafe)} hr`;
  const batchHourCount = Math.max(1, ...availableLines.map(l => hourOptionsForLine(l.id).length));
  // The OQL audit is done every hour, so it uses the same hour list as the line (1st hr, 2nd hr...).
  const biOpts = lineHourOpts;
  const biNoSafe = Math.min(biPairNo, biOpts.length);
  const biHourlySlot = biOpts[biNoSafe - 1]?.key ?? biOpts[0].key;
  const biLabel = biOpts[biNoSafe - 1]?.label ?? biOpts[0].label;

  // Lookup helpers for already-saved hourly records so any specific hour can be reloaded and corrected.
  const findSavedProd = (lineId: string, slotKey: string): ProductionEntryRecord | undefined => {
    const normSlot = normalizeHourSlot24h(slotKey);
    return productions.find(
      p =>
        p.lineId === lineId &&
        p.date === formDate &&
        (readOnlyDemo || !p.isDemo) &&
        normalizeHourSlot24h(p.hourSlot) === normSlot
    );
  };

  const findSavedQa = (
    lineId: string,
    slotKey: string,
    kind: QualityKind
  ): QualityEntryRecord | undefined => {
    const normSlot = normalizeHourSlot24h(slotKey);
    return qualities.find(
      q =>
        q.lineId === lineId &&
        q.date === formDate &&
        (readOnlyDemo || !q.isDemo) &&
        normalizeHourSlot24h(q.hourSlot) === normSlot &&
        qualityKindOf(q) === kind
    );
  };

  const existingProd =
    activeTab === 'PRODUCTION' && prodEntryMode === 'SINGLE'
      ? findSavedProd(formLine, formHourSlot)
      : undefined;

  // Print and Embroidery have a single check, stored like an end-line one.
  const qaKind: QualityKind = qaMode === 'BI_HOURLY_AUDIT' ? 'AUDIT' : deptFloor ? 'END' : qaStation;
  const activeQaSlot = qaMode === 'BI_HOURLY_AUDIT' ? biHourlySlot : formHourSlot;
  const existingQa =
    activeTab === 'QUALITY'
      ? findSavedQa(formLine, activeQaSlot, qaKind)
      : undefined;

  // All saved hours for the selected line & date (for quick-edit chips/table below the forms)
  const savedProdHours = useMemo(() => {
    return lineHourOpts
      .map(opt => {
        const rec = findSavedProd(formLine, opt.key);
        return rec ? { opt, rec } : null;
      })
      .filter((x): x is { opt: (typeof lineHourOpts)[number]; rec: ProductionEntryRecord } => x !== null);
  }, [productions, formLine, formDate, lineHourOpts, readOnlyDemo]);

  const savedQaHours = useMemo(() => {
    const opts = qaMode === 'BI_HOURLY_AUDIT' ? biOpts : lineHourOpts;
    return opts
      .map(opt => {
        const rec = findSavedQa(formLine, opt.key, qaKind);
        return rec ? { opt, rec } : null;
      })
      .filter((x): x is { opt: (typeof opts)[number]; rec: QualityEntryRecord } => x !== null);
  }, [qualities, formLine, formDate, qaMode, qaKind, biOpts, lineHourOpts, readOnlyDemo]);

  // Guard refs so live Firestore refreshes never overwrite text the user is actively typing
  const loadedProdKeyRef = useRef<string>('');
  const loadedQaKeyRef = useRef<string>('');

  // Auto-load saved hourly production (Single & Batch) when date / line / floor / hour / mode changes
  useEffect(() => {
    if (activeTab !== 'PRODUCTION') return;
    if (prodEntryMode === 'SINGLE') {
      const key = `SINGLE|${formDate}|${formLine}|${formHourSlot}|${existingProd ? existingProd.id : 'NONE'}`;
      if (loadedProdKeyRef.current === key) return;
      loadedProdKeyRef.current = key;
      if (existingProd) {
        setProdQty(String(existingProd.outputQty ?? 0));
        setProdIsZero(Boolean(existingProd.isConfirmedZero) && (existingProd.outputQty ?? 0) === 0);
        setProdRemarks(existingProd.remarks || '');
      } else {
        setProdQty('');
        setProdIsZero(false);
        setProdRemarks('');
      }
    } else {
      const batchSavedSig = availableLines
        .map(l => {
          const opt = hourOptionsForLine(l.id)[formHourNo - 1];
          const hit = opt ? findSavedProd(l.id, opt.key) : undefined;
          return hit ? hit.id : '';
        })
        .join(',');
      const key = `BATCH|${formDate}|${formFloor}|${formHourNo}|${batchSavedSig}`;
      if (loadedProdKeyRef.current === key) return;
      loadedProdKeyRef.current = key;
      const prefilled: Record<string, string> = {};
      availableLines.forEach(l => {
        const opt = hourOptionsForLine(l.id)[formHourNo - 1];
        const hit = opt ? findSavedProd(l.id, opt.key) : undefined;
        if (hit) prefilled[l.id] = String(hit.outputQty ?? 0);
      });
      setBatchQtys(prefilled);
    }
  }, [activeTab, prodEntryMode, formDate, formFloor, formLine, formHourNo, formHourSlot, existingProd, availableLines, productions]);

  // Auto-load saved hourly DHU / OQL Audit record when date / line / hour / qaMode changes
  useEffect(() => {
    if (activeTab !== 'QUALITY') return;
    const key = `${formDate}|${formLine}|${activeQaSlot}|${qaKind}|${deptFloor ? 'D' : 'S'}|${existingQa ? existingQa.id : 'NONE'}`;
    if (loadedQaKeyRef.current === key) return;
    loadedQaKeyRef.current = key;
    setQaError(null);
    if (existingQa) {
      setCheckedGarments(String(existingQa.checkedGarments || ''));
      setLotSize(String(existingQa.lotSize || ''));
      setDefectiveGarments(String(existingQa.defectiveGarments ?? 0));
      setQcPass(String(Math.max(0, (existingQa.checkedGarments || 0) - (existingQa.defectiveGarments || 0))));
      const nextCounts: Record<string, number> = {};
      const extraDefectNames: string[] = [];
      (existingQa.defects || []).forEach(d => {
        if (d.count > 0 && d.defectType) {
          nextCounts[d.defectType] = d.count;
          if (!STANDARD_DEFECT_TYPES.some(std => std.toLowerCase() === d.defectType.toLowerCase())) {
            extraDefectNames.push(d.defectType);
          }
        }
      });
      setDefectCounts(nextCounts);
      if (extraDefectNames.length > 0) {
        setCustomDefects(prev => {
          const merged = [...prev];
          extraDefectNames.forEach(name => {
            if (!merged.some(existing => existing.toLowerCase() === name.toLowerCase())) {
              merged.push(name);
            }
          });
          return merged;
        });
      }
      setSewSent(existingQa.defectSent ? String(existingQa.defectSent) : '');
      setSewRecv(existingQa.defectReceived ? String(existingQa.defectReceived) : '');
      setSpotSent(existingQa.spotSent ? String(existingQa.spotSent) : '');
      setSpotRecv(existingQa.spotReceived ? String(existingQa.spotReceived) : '');
      setQaRemarks(existingQa.remarks || '');
      setBadOperators(operatorDrafts(existingQa.defectiveOperators, existingQa.defects.filter(d => d.count > 0).map(d => d.defectType)));
      if (qaMode === 'BI_HOURLY_AUDIT') {
        setAuditFailedByHand(existingQa.auditResult === 'FAIL' && auditResultOf(existingQa.checkedGarments, existingQa.defectiveGarments) === 'PASS');
      }
    } else {
      setCheckedGarments('');
      setLotSize('');
      setDefectiveGarments('');
      setQcPass('');
      setDefectCounts({});
      setSewSent('');
      setSewRecv('');
      setSpotSent('');
      setSpotRecv('');
      setQaRemarks('');
      setBadOperators([]);
      setAuditFailedByHand(false);
    }
  }, [activeTab, formDate, formLine, activeQaSlot, qaMode, qaKind, deptFloor, existingQa]);

  // Calculated Quality preview
  const numChecked = Number(checkedGarments) || 0;
  const numDefective = Number(defectiveGarments) || 0;
  const totalDefects = Object.values(defectCounts).reduce((s, c) => s + c, 0);
  const liveOql = numChecked > 0 ? ((numDefective / numChecked) * 100).toFixed(2) : '0.00';
  const liveDhu = numChecked > 0 ? ((totalDefects / numChecked) * 100).toFixed(2) : '0.00';
  // Audit result: AQL 1.5 decides. The auditor can still fail an audit that is within it, never pass one that is over.
  const auditAccept = aqlAcceptNumber(numChecked);
  const overAql = numDefective > auditAccept;
  const effectiveAuditStatus: 'PASS' | 'FAIL' = overAql || auditFailedByHand ? 'FAIL' : 'PASS';

  const handleDefectChange = (defect: string, delta: number) => {
    const current = defectCounts[defect] || 0;
    const next = Math.max(0, current + delta);
    setDefectCounts(prev => ({ ...prev, [defect]: next }));
  };

  const handleProductionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyDemo) {
      triggerDemoReadOnlyNotice('Hourly Production Entry');
      return;
    }
    if (prodEntryMode === 'BATCH') {
      let savedCount = 0;
      let updatedCount = 0;
      let skipped = 0;
      availableLines.forEach(line => {
        const raw = batchQtys[line.id];
        if (raw !== undefined && raw.trim() !== '') {
          const opt = hourOptionsForLine(line.id)[formHourNo - 1];
          if (!opt) { skipped++; return; } // this line does not work that many hours
          const wasSaved = Boolean(findSavedProd(line.id, opt.key));
          const q = Math.max(0, Number(raw) || 0);
          onSaveProduction({
            lineId: line.id,
            floor: formFloor,
            date: formDate,
            hourSlot: opt.key,
            styleNumber: styleOf(line.id),
            outputQty: q,
            isConfirmedZero: q === 0,
            remarks: prodRemarks,
            reportedBy: currentUserName,
            isDemo: false
          });
          savedCount++;
          if (wasSaved) updatedCount++;
        }
      });
      setProdSuccess(
        `✓ Batch saved ${savedCount} line(s)${updatedCount > 0 ? ` (${updatedCount} updated)` : ''} for the ${ordinalHr(formHourNo)} hr!${skipped ? ` (${skipped} line(s) skipped: they do not work that many hours)` : ''}`
      );
      setTimeout(() => setProdSuccess(null), 3500);
      return;
    }

    const wasUpdate = Boolean(existingProd);
    const qty = prodIsZero ? 0 : Number(prodQty);
    onSaveProduction({
      lineId: formLine,
      floor: formFloor,
      date: formDate,
      hourSlot: formHourSlot,
      styleNumber: styleOf(formLine),
      outputQty: qty,
      isConfirmedZero: prodIsZero,
      remarks: prodRemarks,
      reportedBy: currentUserName,
      isDemo: false
    });

    setProdSuccess(
      wasUpdate
        ? `✓ Updated (Corrected) Line ${formLine} output to ${qty} pcs for the ${hourLabel}!`
        : `✓ Saved Line ${formLine} output (${qty} pcs) for the ${hourLabel}!`
    );
    setTimeout(() => setProdSuccess(null), 3000);
  };

  const handleQualitySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setQaError(null);
    if (readOnlyDemo) {
      triggerDemoReadOnlyNotice(qaMode === 'BI_HOURLY_AUDIT' ? 'Hourly OQL Audit' : 'Hourly Quality DHU');
      return;
    }

    if (qaMode === 'BI_HOURLY_AUDIT' && !canWriteAuditOrWeekly) {
      setQaError(
        'Access Denied: Only Admin, Auditor, Quality Controller, and IE roles can submit Hourly OQL Audit data.'
      );
      return;
    }

    if (noQcFloor) {
      setQaError('Cutting has no quality check. Choose Print or Embroidery, or a sewing floor.');
      return;
    }
    if (numChecked <= 0) {
      setQaError('Checked garments must be greater than 0.');
      return;
    }
    const wasUpdate = Boolean(existingQa);
    if (deptFloor) {
      const pass = Number(qcPass);
      if (qcPass.trim() === '' || !(pass >= 0) || pass > numChecked) {
        setQaError('QC Pass must be between 0 and the checked pieces.');
        return;
      }
      const notPassed = numChecked - pass;
      onSaveQuality({
        lineId: formLine,
        floor: formFloor,
        date: formDate,
        hourSlot: formHourSlot,
        styleNumber: styleOf(formLine),
        checkedGarments: numChecked,
        defectiveGarments: notPassed,
        defects: [],
        totalDefects: notPassed,
        defectSent: 0,
        defectReceived: 0,
        spotSent: 0,
        spotReceived: 0,
        isConfirmedZero: notPassed === 0,
        remarks: qaRemarks,
        reportedBy: currentUserName,
        isDemo: false
      });
      setQaSuccess(
        `${wasUpdate ? '✓ Updated (Corrected)' : '✓ Saved'} ${lineDisplayName(formLine)}: ${pass} passed of ${numChecked} checked (${hourLabel}).`
      );
      setTimeout(() => setQaSuccess(null), 3000);
      return;
    }
    if (numDefective < 0 || numDefective > numChecked) {
      setQaError('Defective garments cannot exceed checked garments.');
      return;
    }

    const numLot = Number(lotSize) || 0;
    if (qaMode === 'BI_HOURLY_AUDIT') {
      // An audit from before this box existed can be corrected without it.
      if (numLot <= 0 && (!existingQa || existingQa.lotSize)) {
        setQaError('Enter the lot size: how many pieces the lot has.');
        return;
      }
      if (numLot > 0 && numLot < numChecked) {
        setQaError('The lot cannot be smaller than the sample.');
        return;
      }
    }

    const defectsList: QualityDefectItem[] = Object.entries(defectCounts)
      .filter(([, count]) => count > 0)
      .map(([defectType, count]) => ({ defectType, count }));

    const operatorProblem = problemWithOperators(asInList(badOperators, staff), defectCounts);
    if (operatorProblem) {
      setQaError(operatorProblem);
      return;
    }

    const activeSlot = qaMode === 'BI_HOURLY_AUDIT' ? biHourlySlot : formHourSlot;

    onSaveQuality({
      lineId: formLine,
      floor: formFloor,
      date: formDate,
      hourSlot: activeSlot,
      styleNumber: styleOf(formLine),
      checkedGarments: numChecked,
      defectiveGarments: numDefective,
      defects: defectsList,
      totalDefects,
      defectiveOperators: toOperators(asInList(badOperators, staff), defectCounts),
      defectSent: qaKind !== 'END' ? 0 : Number(sewSent) || 0,
      defectReceived: qaKind !== 'END' ? 0 : Number(sewRecv) || 0,
      spotSent: qaKind !== 'END' ? 0 : Number(spotSent) || 0,
      spotReceived: qaKind !== 'END' ? 0 : Number(spotRecv) || 0,
      isConfirmedZero: numDefective === 0,
      remarks: qaRemarks,
      reportedBy: currentUserName,
      entryType: qaKind === 'END' ? 'DHU' : qaKind,
      ...(qaMode === 'BI_HOURLY_AUDIT' && numChecked > 0 ? { auditResult: effectiveAuditStatus, ...(numLot > 0 ? { lotSize: numLot } : {}) } : {}),
      isDemo: false
    });

    setQaSuccess(
      `${wasUpdate ? '✓ Updated (Corrected)' : '✓ Saved'} ${
        qaKind === 'AUDIT' ? 'Hourly OQL Audit' : qaKind === 'INLINE' ? 'in-line DHU' : 'end-line DHU'
      } for Line ${formLine} (${qaMode === 'BI_HOURLY_AUDIT' ? biLabel : hourLabel})!`
    );
    setTimeout(() => setQaSuccess(null), 3000);
  };

  const aqcBrand = readOnlyDemo || isClientDemoSession() ? 'DEMO' : 'NFL';

  const handleWeeklySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyDemo) {
      triggerDemoReadOnlyNotice(`Weekly BS OQL / ${aqcBrand} AQC`);
      return;
    }
    if (!canWriteAuditOrWeekly) {
      setWeeklyMsg(
        `Access Denied: Only Admin, Auditor, and IE roles can save Weekly BS OQL / ${aqcBrand} AQC.`
      );
      return;
    }
    const bs = bsOqlInput.trim() !== '' ? Number(bsOqlInput) : null;
    const aqc = nflAqcInput.trim() !== '' ? Number(nflAqcInput) : null;
    const bsPass = bsPassRateInput.trim() !== '' ? Number(bsPassRateInput) : null;
    const aqcPass = nflPassRateInput.trim() !== '' ? Number(nflPassRateInput) : null;
    if (!selectedWeekKey || (bs === null && aqc === null && bsPass === null && aqcPass === null)) {
      setWeeklyMsg(`Please enter at least one OQL (%) or Pass Rate (%) value for ${selectedWeekKey}.`);
      return;
    }
    onSaveWeeklyQuality?.({
      weekKey: selectedWeekKey,
      weekStartIso: selectedWeekStartIso,
      bsOqlPct: bs,
      nflAqcPct: aqc,
      bsPassRatePct: bsPass,
      nflAqcPassRatePct: aqcPass,
      lastUpdatedBy: currentUserName,
      lastUpdatedMillis: Date.now(),
      isDemo: false
    });
    setWeeklyMsg(`✓ Saved Weekly BS OQL & Pass Rate for ${selectedWeekKey}!`);
    setTimeout(() => setWeeklyMsg(null), 3000);
  };

  const handleSetupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyDemo) {
      triggerDemoReadOnlyNotice('Target Setting');
      return;
    }
    const daily = Number(setupDailyTarget);
    const hrs = Math.max(1, Number(setupShiftHours) || 8);
    onSaveSetup({
      lineId: formLine,
      floor: formFloor,
      date: formDate,
      dailyTargetPcs: daily,
      hourlyTargetPcs: Math.round(daily / hrs),
      targetEfficiencyPct: Number(setupTargetEff) || 75,
      buyer: `Nike / ${aqcBrand}`,
      styleNumber: styleOf(formLine),
      smv: Number(setupSmv),
      operatorsCount: Number(setupOps),
      machinesCount: Number(setupOps),
      helpersCount: Number(setupHelpers),
      includeHelpersInEfficiency: setupIncludeHelpers,
      workingHoursSoFar: hrs,
      totalShiftHours: hrs,
      isDemo: false
    });

    setSetupSuccess(true);
    setTimeout(() => setSetupSuccess(false), 2000);
  };

    const handleMonthlySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyDemo) {
      triggerDemoReadOnlyNotice(moScope === 'LINE' ? `Monthly Target (Line ${formLine})` : 'Monthly Floor Targets');
      return;
    }
    const targetLineId = moScope === 'LINE' ? formLine : '';
    const cleanLine = targetLineId.replace(/^Line\s*/i, '').trim();
    const docId = targetLineId ? `${formFloor}__${cleanLine}__${monthYear}` : `${formFloor}__${monthYear}`;
    onSaveMonthlyTarget?.({
      id: docId,
      floor: formFloor,
      lineId: targetLineId,
      monthYear,
      targetEfficiencyPct: Number(moEffTarget) || 75,
      targetAchievePct: Number(moAchieveTarget) || 95,
      targetDhuPct: Number(moDhuLimit) || 2.0,
      targetOqlPct: Number(moOqlCommitment) || 4.5,
      bsQaOqlPct: Number(moBsQaOql) || 2.4,
      friPassRatePct: Number(moFriPass) || 98.5,
      actualEfficiencyPct: moActualEff.trim() !== '' ? Number(moActualEff) : undefined,
      actualAchievePct: moActualAchieve.trim() !== '' ? Number(moActualAchieve) : undefined,
      actualOqlPct: moActualOql.trim() !== '' ? Number(moActualOql) : undefined,
      actualDhuPct: moActualDhu.trim() !== '' ? Number(moActualDhu) : undefined
    });
    setMoSuccess(true);
    setTimeout(() => setMoSuccess(false), 2500);
  };

  const autoCalcTarget = () => {
    const smv = Number(setupSmv) || 0;
    const ops = Number(setupOps) || 0;
    const hlp = setupIncludeHelpers ? Number(setupHelpers) || 0 : 0;
    const eff = (Number(setupTargetEff) || 75) / 100;
    const hrs = Number(setupShiftHours) || 8;
    if (smv > 0 && ops + hlp > 0) {
      const daily = Math.round((((ops + hlp) * hrs * 60) / smv) * eff);
      setSetupDailyTarget(String(daily));
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/75 z-50 flex items-center justify-center p-3 md:p-6 backdrop-blur-sm">
      <div className={`bg-white rounded-2xl shadow-2xl w-full ${activeTab === 'MONTHLY' ? 'max-w-5xl max-h-[92vh]' : 'max-w-3xl max-h-[92vh]'} flex flex-col overflow-hidden border border-slate-200 transition-all`}>
        <div className="bg-nfl-bar text-white px-5 py-3.5 flex items-center justify-between">
          <div>
            <h2 className="text-base font-black tracking-wide">
              {module ? ENTRY_MODULES.find(m => m.id === module)?.label.replace(/NFL/g, aqcBrand) : 'Factory Floor Data Entry (12-Hour AM/PM Format)'}
            </h2>
            <div className="text-xs text-blue-200">
              Logged in as: <span className="font-bold text-white">{currentUserName}</span> ({currentUserRole})
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-white/80 hover:text-white bg-blue-900/60 hover:bg-blue-800 p-1.5 rounded-lg text-lg font-bold"
          >
            ✕
          </button>
        </div>

        {readOnlyDemo && (
          <div className="bg-amber-50 border-b border-amber-300 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
            <div className="font-bold">
              <span className="font-black">CLIENT DEMO VIEW (READ-ONLY ENTRY PREVIEW):</span> You can explore all 7 entry forms, switch floors/lines, and test live calculators — saving to the database is disabled.
            </div>
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-black uppercase text-amber-950">
              Read-Only Mode
            </span>
          </div>
        )}

        {demoNotice && (
          <div className="bg-blue-900 text-amber-200 px-5 py-2.5 text-xs font-black border-b border-blue-700 flex items-center justify-between">
            <span>{demoNotice}</span>
            <button type="button" onClick={() => setDemoNotice(null)} className="text-white ml-2">✕</button>
          </div>
        )}

        {/* Module Tab Switcher (shown when no single module was forced, or in Client Demo so buyers can switch freely) */}
        {(!module || readOnlyDemo) && (
        <div className="flex flex-wrap border-b border-slate-200 bg-slate-50 px-4 pt-2 gap-1.5 text-xs font-bold">
          <button
            onClick={() => setActiveTab('PRODUCTION')}
            className={`pb-2.5 px-3 border-b-2 transition ${
              activeTab === 'PRODUCTION'
                ? 'border-nfl-mark text-nfl-heading font-black'
                : 'border-transparent text-slate-500'
            }`}
          >
            Production (12h AM/PM)
          </button>
          <button
            onClick={onOpenTargets}
            className="pb-2.5 px-3 border-b-2 border-transparent text-slate-500 transition"
          >
            Target Setting
          </button>
          <button
            onClick={() => setActiveTab('FINISHING')}
            className={`pb-2.5 px-3 border-b-2 transition ${
              activeTab === 'FINISHING'
                ? 'border-nfl-mark text-nfl-heading font-black'
                : 'border-transparent text-slate-500'
            }`}
          >
            Iron &amp; Packing
          </button>
          <button
            onClick={() => setActiveTab('QUALITY')}
            className={`pb-2.5 px-3 border-b-2 transition ${
              activeTab === 'QUALITY'
                ? 'border-nfl-mark text-nfl-heading font-black'
                : 'border-transparent text-slate-500'
            }`}
          >
            Quality &amp; Hourly OQL Audit
          </button>
          <button
            onClick={() => setActiveTab('WEEKLY_OQL')}
            className={`pb-2.5 px-3 border-b-2 transition ${
              activeTab === 'WEEKLY_OQL'
                ? 'border-nfl-mark text-nfl-heading font-black'
                : 'border-transparent text-slate-500'
            }`}
          >
            Weekly BS OQL / {aqcBrand} AQC
          </button>
          <button
            onClick={() => setActiveTab('MONTHLY')}
            className={`pb-2.5 px-3 border-b-2 transition ${
              activeTab === 'MONTHLY'
                ? 'border-nfl-mark text-nfl-heading font-black'
                : 'border-transparent text-slate-500'
            }`}
          >
            Monthly Data
          </button>
        </div>

        )}

        <div className="flex-1 overflow-y-auto p-5 bg-nfl-bg space-y-4">
          {/* Shared Date / Floor / Line / Style bar (hidden on Weekly & Monthly tabs) */}
          {activeTab !== 'WEEKLY_OQL' && activeTab !== 'FINISHING' && activeTab !== 'MONTHLY' && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-white p-3 rounded-xl border border-slate-200">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Date</label>
                <input
                  type="date"
                  value={formDate}
                  onChange={e => setFormDate(e.target.value)}
                  className="w-full text-xs font-bold border border-slate-300 rounded-lg p-2 bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Floor</label>
                <select
                  value={formFloor}
                  disabled={!!lockedFloor}
                  onChange={e => {
                    const newFloor = e.target.value as PhysicalFloor;
                    setFormFloor(newFloor);
                    const firstLine = lines.find(l => floorMatches(l.floor, newFloor) && l.isActive !== false && !isFinishingUnit(l.id))?.id || '';
                    if (firstLine) setFormLine(firstLine);
                  }}
                  className="w-full text-xs font-bold border border-slate-300 rounded-lg p-2 bg-white"
                >
                  <option value="Sew 1">Sew 1</option>
                  <option value="Sew 2">Sew 2</option>
                  <option value="Sew 3">Sew 3</option>
                  <option value="Cutting">Cutting</option>
                  <option value="Print">Print</option>
                  <option value="Embroidery">Embroidery</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Line ID</label>
                <select
                  value={formLine}
                  onChange={e => setFormLine(e.target.value)}
                  disabled={activeTab === 'PRODUCTION' && prodEntryMode === 'BATCH'}
                  className="w-full text-xs font-bold border border-slate-300 rounded-lg p-2 bg-white"
                >
                  {availableLines.map(l => (
                    <option key={l.id} value={l.id}>
                      {deptFloor ? lineDisplayName(l.id) : `Line ${l.id}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Item / Style (from Target Setting)</label>
                <div className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs font-bold text-slate-700">
                  {styleOf(formLine) || 'not set today'}
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 1: PRODUCTION FORM (SINGLE + BATCH MATRIX) ==================== */}
          {activeTab === 'PRODUCTION' && (
            <form
              onSubmit={handleProductionSubmit}
              className="space-y-4 bg-white p-5 rounded-xl border border-slate-200"
            >
              <div className="flex items-center justify-between flex-wrap gap-2 border-b pb-3">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setProdEntryMode('SINGLE')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black transition ${
                      prodEntryMode === 'SINGLE'
                        ? 'bg-nfl-nav text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    Single Line Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => setProdEntryMode('BATCH')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black transition ${
                      prodEntryMode === 'BATCH'
                        ? 'bg-nfl-nav text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    All Lines Batch Matrix ({availableLines.length} Lines)
                  </button>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-600 mr-2">
                    Hour:
                  </label>
                  <select
                    value={prodEntryMode === 'BATCH' ? Math.min(formHourNo, batchHourCount) : hourNoSafe}
                    onChange={e => setFormHourNo(Number(e.target.value))}
                    className="text-xs font-black border border-blue-400 rounded-lg p-2 bg-blue-50 text-nfl-heading"
                  >
                    {Array.from({ length: prodEntryMode === 'BATCH' ? batchHourCount : lineHourOpts.length }, (_, i) => i + 1).map(n => {
                      if (prodEntryMode === 'BATCH') {
                        const savedCount = availableLines.filter(l => {
                          const opt = hourOptionsForLine(l.id)[n - 1];
                          return opt ? Boolean(findSavedProd(l.id, opt.key)) : false;
                        }).length;
                        return (
                          <option key={n} value={n}>
                            {ordinalHr(n)} hr{savedCount > 0 ? ` ✓ (${savedCount} lines)` : ''}
                          </option>
                        );
                      }
                      const opt = lineHourOpts[n - 1];
                      const saved = opt ? findSavedProd(formLine, opt.key) : undefined;
                      return (
                        <option key={n} value={n}>
                          {ordinalHr(n)} hr{saved ? ` ✓ (${saved.outputQty} pcs)` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              {prodEntryMode === 'SINGLE' && existingProd && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-950 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Editing saved entry for <b>{deptFloor ? lineDisplayName(formLine) : `Line ${formLine}`}</b> · <b>{hourLabel}</b> (Saved: <b>{existingProd.outputQty} pcs</b>) — change value below and tap Update to save correction.
                  </span>
                </div>
              )}

              {prodEntryMode === 'SINGLE' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Output Quantity (Pcs) for {deptFloor ? lineDisplayName(formLine) : `Line ${formLine}`}
                    </label>
                    <input
                      type="number"
                      min={0}
                      disabled={prodIsZero}
                      value={prodIsZero ? '0' : prodQty}
                      onChange={e => setProdQty(e.target.value)}
                      className="w-full text-sm font-black border border-slate-300 rounded-lg p-2 text-slate-900"
                    />
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        id="zeroCheck"
                        checked={prodIsZero}
                        onChange={e => setProdIsZero(e.target.checked)}
                      />
                      <label htmlFor="zeroCheck" className="cursor-pointer font-semibold">
                        Confirmed zero (no output produced in this hour)
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Remarks</label>
                    <input
                      type="text"
                      value={prodRemarks}
                      onChange={e => setProdRemarks(e.target.value)}
                      placeholder="Optional production remarks"
                      className="w-full text-xs border border-slate-300 rounded-lg p-2"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <div className="text-xs font-bold text-slate-600 mb-2">
                    Enter or correct hourly output (pcs) for any lines on <b>{formFloor}</b> during{' '}
                    <b>{ordinalHr(formHourNo)} hr</b> (already saved lines are pre-filled):
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5 max-h-60 overflow-y-auto p-1">
                    {availableLines.map(l => {
                      const opt = hourOptionsForLine(l.id)[formHourNo - 1];
                      const savedLine = opt ? findSavedProd(l.id, opt.key) : undefined;
                      return (
                        <div
                          key={l.id}
                          className={`p-2 rounded-lg border flex flex-col gap-1 ${
                            savedLine
                              ? 'border-amber-300 bg-amber-50/70'
                              : 'border-slate-200 bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-black text-nfl-heading">{deptFloor ? lineDisplayName(l.id) : `Line ${l.id}`}</span>
                            {savedLine && (
                              <span className="rounded bg-amber-200 px-1 py-0.5 text-[9px] font-black text-amber-950">
                                Saved
                              </span>
                            )}
                          </div>
                          <input
                            type="number"
                            min={0}
                            placeholder="Pcs"
                            value={batchQtys[l.id] || ''}
                            onChange={e =>
                              setBatchQtys(prev => ({ ...prev, [l.id]: e.target.value }))
                            }
                            className="w-full text-xs font-black border border-slate-300 rounded p-1.5 bg-white"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {prodSuccess && (
                <div className="p-2.5 bg-green-50 text-green-800 text-xs font-bold rounded-lg border border-green-200">
                  {prodSuccess}
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  className={`${
                    prodEntryMode === 'SINGLE' && existingProd
                      ? 'bg-nfl-weak-fill hover:opacity-90'
                      : 'bg-nfl-action hover:bg-nfl-action-hover'
                  } text-white font-black text-xs px-6 py-2.5 rounded-xl shadow transition`}
                >
                  {prodEntryMode === 'BATCH'
                    ? 'Save / Update Batch Production Matrix'
                    : existingProd
                    ? 'Update Production Record (Correction)'
                    : 'Save Production Record'}
                </button>
              </div>

              {prodEntryMode === 'SINGLE' && savedProdHours.length > 0 && (
                <div className="border-t border-slate-200 pt-3">
                  <div className="text-[11px] font-black text-slate-700 mb-2">
                    Saved Hours for {deptFloor ? lineDisplayName(formLine) : `Line ${formLine}`} ({formDate}) — Tap any hour to Edit / Correct:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {savedProdHours.map(({ opt, rec }) => {
                      const isSelected = opt.no === hourNoSafe;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            loadedProdKeyRef.current = '';
                            setFormHourNo(opt.no);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-black border transition flex items-center gap-1.5 ${
                            isSelected
                              ? 'bg-nfl-weak-fill text-white border-nfl-weak-fill shadow-sm'
                              : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-amber-50 hover:border-amber-400'
                          }`}
                        >
                          <span>{ordinalHr(opt.no)} hr:</span>
                          <span>{rec.outputQty} pcs</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </form>
          )}

          {/* ==================== TAB 2: QUALITY & BI-HOURLY AUDIT ==================== */}
          {activeTab === 'QUALITY' && (
            <form
              onSubmit={handleQualitySubmit}
              className="space-y-4 bg-white p-5 rounded-xl border border-slate-200"
            >
              {/* Mode Sub-Tabs (hidden when Hourly DHU or Hourly OQL was chosen from the menu) */}
              <div className={`flex flex-wrap gap-2 border-b pb-3 ${module === 'DHU' || module === 'AUDIT' ? 'hidden' : ''}`}>
                <button
                  type="button"
                  onClick={() => setQaMode('HOURLY_DHU')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black transition ${
                    qaMode === 'HOURLY_DHU'
                      ? 'bg-nfl-nav text-white shadow'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Hourly DHU &amp; Rectification (1-Hr Slots)
                </button>
                <button
                  type="button"
                  onClick={() => setQaMode('BI_HOURLY_AUDIT')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black transition ${
                    qaMode === 'BI_HOURLY_AUDIT'
                      ? 'bg-emerald-700 text-white shadow'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Hourly OQL Audit (Auditor &amp; Quality Controller)
                </button>
              </div>

              {qaMode === 'BI_HOURLY_AUDIT' && !canWriteAuditOrWeekly && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold">
                  Hourly OQL Audit entry is restricted strictly to <b>Admin</b>, <b>Auditor</b>, and <b>Quality Controller</b> roles.
                </div>
              )}

              {qaMode === 'HOURLY_DHU' && !deptFloor && (
                <div role="group" aria-label="Where the check was done" className="grid grid-cols-2 gap-2">
                  {([['INLINE', 'In line'], ['END', 'End line']] as const).map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={qaStation === id} onClick={() => setQaStation(id)}
                      className={`rounded-xl py-3 text-sm font-black ${qaStation === id ? 'bg-nfl-nav text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                      {label} DHU
                    </button>
                  ))}
                </div>
              )}

              {existingQa && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-950">
                  Editing saved <b>{qaMode === 'BI_HOURLY_AUDIT' ? 'Hourly OQL Audit' : deptFloor ? 'QC Pass' : qaKind === 'INLINE' ? 'In-line DHU' : 'End-line DHU'}</b> for <b>{deptFloor ? lineDisplayName(formLine) : `Line ${formLine}`}</b> · <b>{qaMode === 'BI_HOURLY_AUDIT' ? biLabel : hourLabel}</b> — modify any number or defect count and tap Update to save correction.
                </div>
              )}

              <div className={`grid grid-cols-1 gap-4 ${qaMode === 'BI_HOURLY_AUDIT' ? 'md:grid-cols-4' : 'md:grid-cols-3'}`}>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {qaMode === 'BI_HOURLY_AUDIT'
                      ? 'Audit Hour'
                      : 'Inspection Hour'}
                  </label>
                  {qaMode === 'BI_HOURLY_AUDIT' ? (
                    <select
                      value={biNoSafe}
                      onChange={e => setBiPairNo(Number(e.target.value))}
                      className="w-full text-xs font-black border border-emerald-400 rounded-lg p-2 bg-emerald-50 text-emerald-950"
                    >
                      {biOpts.map(o => {
                        const saved = findSavedQa(formLine, o.key, 'AUDIT');
                        const savedRes = saved
                          ? auditResultOf(saved.checkedGarments, saved.defectiveGarments, saved.auditResult) || 'PASS'
                          : null;
                        const savedOql =
                          saved && saved.checkedGarments > 0
                            ? ((saved.defectiveGarments / saved.checkedGarments) * 100).toFixed(1)
                            : null;
                        return (
                          <option key={o.no} value={o.no}>
                            {o.label}{saved ? ` ✓ (${savedRes} · ${savedOql}%)` : ''}
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <select
                      value={hourNoSafe}
                      onChange={e => setFormHourNo(Number(e.target.value))}
                      className="w-full text-xs font-black border border-blue-400 rounded-lg p-2 bg-blue-50 text-nfl-heading"
                    >
                      {lineHourOpts.map(o => {
                        const saved = findSavedQa(formLine, o.key, qaKind);
                        const suffix = saved
                          ? deptFloor
                            ? ` ✓ (${Math.max(0, saved.checkedGarments - saved.defectiveGarments)}/${saved.checkedGarments})`
                            : ` ✓ (DHU ${saved.checkedGarments > 0 ? ((saved.totalDefects / saved.checkedGarments) * 100).toFixed(1) : '0.0'}%)`
                          : '';
                        return (
                          <option key={o.no} value={o.no}>
                            {o.label}{suffix}
                          </option>
                        );
                      })}
                    </select>
                  )}
                </div>

                {qaMode === 'BI_HOURLY_AUDIT' && (
                  <div>
                    <label htmlFor="ef-lot" className="block text-xs font-bold text-slate-700 mb-1">Lot Size</label>
                    <input
                      id="ef-lot"
                      type="number"
                      min={1}
                      value={lotSize}
                      onChange={e => setLotSize(e.target.value)}
                      className="w-full text-sm font-black border border-slate-300 rounded-lg p-2"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Checked Pcs
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={checkedGarments}
                    onChange={e => setCheckedGarments(e.target.value)}
                    className="w-full text-sm font-black border border-slate-300 rounded-lg p-2"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {deptFloor ? 'QC Pass Pcs' : 'Defective Pcs'}
                  </label>
                  {deptFloor ? (
                    <input
                      type="number"
                      min={0}
                      value={qcPass}
                      onChange={e => setQcPass(e.target.value)}
                      className="w-full text-sm font-black border border-slate-300 rounded-lg p-2"
                    />
                  ) : (
                    <input
                      type="number"
                      min={0}
                      value={defectiveGarments}
                      onChange={e => setDefectiveGarments(e.target.value)}
                      className="w-full text-sm font-black border border-slate-300 rounded-lg p-2"
                    />
                  )}
                </div>
              </div>

                            {/* Hourly OQL Audit Result Selector & Pass/Fail Option */}
              {qaMode === 'BI_HOURLY_AUDIT' && (
                <div className="bg-slate-50 border-2 border-slate-200 rounded-xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-slate-800 uppercase tracking-wide">
                      Audit Result Option (Pass / Fail)
                    </span>
                    <span
                      className={`text-xs font-black px-2.5 py-0.5 rounded-full ${
                        effectiveAuditStatus === 'PASS'
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          : 'bg-red-100 text-red-800 border border-red-300'
                      }`}
                    >
                      Status: {effectiveAuditStatus}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={overAql}
                      onClick={() => setAuditFailedByHand(false)}
                      className={`disabled:cursor-not-allowed disabled:opacity-50 flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-black border-2 transition-all shadow-sm ${
                        effectiveAuditStatus === 'PASS'
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-emerald-200 ring-2 ring-emerald-400'
                          : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                      }`}
                    >
                      <span className="text-lg leading-none font-black">✓</span>
                      <span>AUDIT PASS</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAuditFailedByHand(true)}
                      className={`flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-black border-2 transition-all shadow-sm ${
                        effectiveAuditStatus === 'FAIL'
                          ? 'bg-red-600 text-white border-red-700 shadow-red-200 ring-2 ring-red-400'
                          : 'bg-white text-red-700 border-red-200 hover:bg-red-50'
                      }`}
                    >
                      <span className="text-lg leading-none font-black">✕</span>
                      <span>AUDIT FAIL</span>
                    </button>
                  </div>

                  <div className="text-[11px] font-bold text-center text-slate-600">
                    {numChecked > 0
                      ? `AQL 1.5, sample ${numChecked}: passes with up to ${auditAccept} defective, fails from ${auditAccept + 1}.`
                      : 'Pass or fail follows AQL 1.5. A sample of 32 passes with up to 1 defective.'}
                    {!overAql && ' Choose AUDIT FAIL yourself for a critical defect.'}
                  </div>
                </div>
              )}

              {/* Live Metric Banner (sewing) */}
              {!deptFloor && (
              <div className="grid grid-cols-2 gap-3 bg-blue-50 p-3 rounded-lg border border-blue-200 text-center">
                <div>
                  <div className="text-[10px] text-blue-700 font-bold">Computed OQL %</div>
                  <div className="text-xl font-black text-nfl-heading">{liveOql}%</div>
                </div>
                <div>
                  <div className="text-[10px] text-blue-700 font-bold">Computed DHU %</div>
                  <div className="text-xl font-black text-amber-700">{liveDhu}%</div>
                </div>
              </div>

              )}

              {/* Print / Embroidery: what passed */}
              {deptFloor && !noQcFloor && (
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-center">
                  <div>
                    <div className="text-[10px] font-bold text-emerald-700">QC Pass rate</div>
                    <div className="text-xl font-black text-emerald-800">{numChecked > 0 && qcPass !== '' ? `${((Math.min(Number(qcPass) || 0, numChecked) / numChecked) * 100).toFixed(1)}%` : '—'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-red-700">Not passed</div>
                    <div className="text-xl font-black text-red-700">{numChecked > 0 && qcPass !== '' ? Math.max(0, numChecked - (Number(qcPass) || 0)) : '—'}</div>
                  </div>
                </div>
              )}

              {!deptFloor && (
                <>
              {/* Defect Breakdown Counter List */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-2">
                  Defect Breakdown (Total Defects: {totalDefects})
                </label>
                <div className="space-y-1.5">
                  {[...STANDARD_DEFECT_TYPES, ...customDefects].map(defect => {
                    const count = defectCounts[defect] || 0;
                    return (
                      <div key={defect} className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <span className="pr-2 text-sm font-semibold text-slate-800">{defect}</span>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => handleDefectChange(defect, -1)} className="h-8 w-8 rounded-lg bg-slate-200 text-base font-black text-slate-700 hover:bg-slate-300">-</button>
                          <span className="w-8 text-center text-base font-black text-slate-900">{count}</span>
                          <button type="button" onClick={() => handleDefectChange(defect, 1)} className="h-8 w-8 rounded-lg bg-blue-600 text-base font-black text-white hover:bg-blue-700">+</button>
                        </div>
                      </div>
                    );
                  })}
                  <div className="flex items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2">
                    <input
                      type="text"
                      value={customDefectInput}
                      onChange={e => setCustomDefectInput(e.target.value)}
                      placeholder="Other defect (custom name)"
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 p-2 text-sm text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const name = customDefectInput.trim();
                        if (!name) return;
                        const exists = [...STANDARD_DEFECT_TYPES, ...customDefects].some(d => d.toLowerCase() === name.toLowerCase());
                        if (!exists) setCustomDefects(prev => [...prev, name]);
                        setCustomDefectInput('');
                      }}
                      className="rounded-lg bg-nfl-nav px-3 py-2 text-xs font-black text-white hover:bg-nfl-action"
                    >
                      Add new
                    </button>
                  </div>
                </div>
              </div>

              {/* Operators whose pieces were defective this hour: the line TV ranks them */}
              {!deptFloor && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs font-black text-slate-800">Defective operators, optional ({qaMode === 'BI_HOURLY_AUDIT' ? biLabel : hourLabel})</div>
                  {badOperators.map((o, i) => {
                    const change = (patch: Partial<typeof o>) => setBadOperators(prev => prev.map((x, k) => (k === i ? { ...x, ...patch } : x)));
                    const field = 'w-full rounded border border-slate-300 bg-white p-2 text-sm font-black';
                    const withIds = staff.size > 0 || Boolean(o.employeeId);
                    const known = personOf(staff, o.employeeId);
                    return (
                      <div key={i} className={`grid grid-cols-[1fr_5rem_auto] items-end gap-2 ${withIds ? 'sm:grid-cols-[7rem_1.2fr_1.2fr_5rem_auto]' : 'sm:grid-cols-[1.2fr_1.2fr_1.2fr_5rem_auto]'}`}>
                        <label className={`col-span-3 ${withIds ? 'sm:col-span-5' : 'sm:col-span-1'}`}><span className="mb-0.5 block text-[11px] font-bold text-slate-600">Defect</span>
                          <select value={o.defectType || ''} onChange={e => change({ defectType: e.target.value })} className={field}>
                            <option value="">Choose the defect</option>
                            {Object.keys(defectCounts).filter(d => defectCounts[d] > 0 || d === o.defectType).map(d => <option key={d} value={d}>{d}</option>)}
                          </select></label>
                        {withIds && <label className="col-span-3 sm:col-span-1"><span className="mb-0.5 block text-[11px] font-bold text-slate-600">Operator ID</span>
                          <input type="text" autoComplete="off" maxLength={30} value={o.employeeId} onChange={e => change(withId(o, e.target.value, staff, latestOperators()))} className={field} /></label>}
                        <label className="col-span-3 sm:col-span-1"><span className="mb-0.5 block text-[11px] font-bold text-slate-600">{!known && !o.name && isUnknownId(staff, o.employeeId) ? 'Not in the list. Name:' : 'Operator name'}</span>
                          {known ? <output className={`${field} block break-words !border-emerald-700 !bg-emerald-50 !text-emerald-900`}>{known.name}</output>
                            : <input type="text" value={o.name} onChange={e => change({ name: e.target.value })} className={field} />}</label>
                        <label><span className="mb-0.5 block text-[11px] font-bold text-slate-600">Process</span>
                          <ProcessChoice name="Process" empty="Choose" value={o.process} onChange={v => change({ process: v })} own={processes} className={field} /></label>
                        <label><span className="mb-0.5 block text-[11px] font-bold text-slate-600">Defects</span>
                          <input type="number" min={1} value={o.defects} onChange={e => change({ defects: e.target.value })} className={field} /></label>
                        <button type="button" aria-label="Remove operator" onClick={() => setBadOperators(prev => prev.filter((_, k) => k !== i))} className="rounded bg-slate-200 px-3 py-2 text-sm font-black text-slate-700 hover:bg-slate-300">✕</button>
                      </div>
                    );
                  })}
                  <button type="button" onClick={() => setBadOperators(prev => [...prev, { defectType: '', employeeId: '', name: '', process: '', defects: '' }])} className="rounded-lg bg-nfl-nav px-3 py-2 text-xs font-black text-white hover:bg-nfl-action">
                    Add operator
                  </button>
                </div>
              )}

              {/* Rectification of the chosen hour: sent, received back, balance */}
              {qaKind === 'END' && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-bold text-slate-500">
                    Rectification for the hour chosen above ({hourLabel}). Choose another hour to enter that hour.
                  </div>
                  {[
                    { title: 'Sewing defects', sent: sewSent, setSent: setSewSent, recv: sewRecv, setRecv: setSewRecv },
                    { title: 'Spot defects', sent: spotSent, setSent: setSpotSent, recv: spotRecv, setRecv: setSpotRecv }
                  ].map(g => {
                    const balance = (Number(g.sent) || 0) - (Number(g.recv) || 0);
                    return (
                      <div key={g.title}>
                        <div className="mb-1 text-xs font-black text-slate-800">{g.title}</div>
                        <div className="grid grid-cols-3 gap-2">
                          <label>
                            <span className="mb-0.5 block text-[11px] font-bold text-slate-600">Sent (pcs)</span>
                            <input type="number" min={0} value={g.sent} onChange={e => g.setSent(e.target.value)} className="w-full rounded border border-slate-300 bg-white p-2 text-sm font-black" />
                          </label>
                          <label>
                            <span className="mb-0.5 block text-[11px] font-bold text-slate-600">Received (pcs)</span>
                            <input type="number" min={0} value={g.recv} onChange={e => g.setRecv(e.target.value)} className="w-full rounded border border-slate-300 bg-white p-2 text-sm font-black" />
                          </label>
                          <div>
                            <span className="mb-0.5 block text-[11px] font-bold text-slate-600">Balance</span>
                            <div className={`w-full rounded border p-2 text-sm font-black ${balance < 0 ? 'border-red-300 bg-red-50 text-red-700' : 'border-slate-200 bg-white text-slate-900'}`}>{balance}</div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

                </>
              )}

              {qaError && (
                <div className="p-2.5 bg-red-50 text-red-800 text-xs font-bold rounded-lg border border-red-200">
                  {qaError}
                </div>
              )}

              {qaSuccess && (
                <div className="p-2.5 bg-green-50 text-green-800 text-xs font-bold rounded-lg border border-green-200">
                  {qaSuccess}
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={(qaMode === 'BI_HOURLY_AUDIT' && !canWriteAuditOrWeekly) || noQcFloor}
                  className={`${
                    existingQa
                      ? 'bg-nfl-weak-fill hover:opacity-90'
                      : 'bg-nfl-action hover:bg-nfl-action-hover'
                  } disabled:bg-slate-400 text-white font-black text-xs px-6 py-2.5 rounded-xl shadow transition`}
                >
                  {existingQa
                    ? deptFloor
                      ? 'Update Checked & QC Pass (Correction)'
                      : qaMode === 'BI_HOURLY_AUDIT'
                      ? 'Update Hourly OQL Audit (Correction)'
                      : `Update ${qaKind === 'INLINE' ? 'in-line' : 'end-line'} DHU (Correction)`
                    : deptFloor
                    ? 'Save Checked & QC Pass'
                    : qaMode === 'BI_HOURLY_AUDIT'
                    ? 'Save Hourly OQL Audit'
                    : `Save ${qaKind === 'INLINE' ? 'in-line' : 'end-line'} DHU`}
                </button>
              </div>

              {savedQaHours.length > 0 && (
                <div className="border-t border-slate-200 pt-3">
                  <div className="text-[11px] font-black text-slate-700 mb-2">
                    Saved {qaMode === 'BI_HOURLY_AUDIT' ? 'OQL Audit' : deptFloor ? 'QC Pass' : qaKind === 'INLINE' ? 'In-line DHU' : 'End-line DHU'} Hours for {deptFloor ? lineDisplayName(formLine) : `Line ${formLine}`} ({formDate}) — Tap Edit to Correct:
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-100 text-slate-700 font-black">
                        <tr className="border-b border-slate-200 text-left">
                          <th className="p-2">Hour</th>
                          <th className="p-2 text-right">Checked</th>
                          <th className="p-2 text-right">{deptFloor ? 'QC Pass' : 'Defective'}</th>
                          <th className="p-2 text-right">{deptFloor ? 'Pass %' : qaMode === 'BI_HOURLY_AUDIT' ? 'OQL %' : 'DHU %'}</th>
                          {qaMode === 'BI_HOURLY_AUDIT' && !deptFloor && <th className="p-2 text-center">Result</th>}
                          <th className="p-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {savedQaHours.map(({ opt, rec }) => {
                          const isSelected = qaMode === 'BI_HOURLY_AUDIT' ? opt.no === biNoSafe : opt.no === hourNoSafe;
                          const oqlVal = rec.checkedGarments > 0 ? (rec.defectiveGarments / rec.checkedGarments) * 100 : 0;
                          const dhuVal = rec.checkedGarments > 0 ? (rec.totalDefects / rec.checkedGarments) * 100 : 0;
                          const passCount = Math.max(0, rec.checkedGarments - rec.defectiveGarments);
                          const passPct = rec.checkedGarments > 0 ? (passCount / rec.checkedGarments) * 100 : 0;
                          const res = auditResultOf(rec.checkedGarments, rec.defectiveGarments, rec.auditResult) || 'PASS';
                          return (
                            <tr key={opt.key} className={isSelected ? 'bg-amber-50' : 'hover:bg-slate-50'}>
                              <td className="p-2 font-black text-nfl-heading">{ordinalHr(opt.no)} hr</td>
                              <td className="p-2 text-right font-bold">{rec.checkedGarments}</td>
                              <td className="p-2 text-right font-bold">{deptFloor ? passCount : rec.defectiveGarments}</td>
                              <td className="p-2 text-right font-black">
                                {deptFloor ? `${passPct.toFixed(1)}%` : qaMode === 'BI_HOURLY_AUDIT' ? `${oqlVal.toFixed(2)}%` : `${dhuVal.toFixed(2)}%`}
                              </td>
                              {qaMode === 'BI_HOURLY_AUDIT' && !deptFloor && (
                                <td className="p-2 text-center">
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black ${
                                      res === 'PASS'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-red-100 text-red-800'
                                    }`}
                                  >
                                    {res}
                                  </span>
                                </td>
                              )}
                              <td className="p-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    loadedQaKeyRef.current = '';
                                    if (qaMode === 'BI_HOURLY_AUDIT') {
                                      setBiPairNo(opt.no);
                                    } else {
                                      setFormHourNo(opt.no);
                                    }
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition ${
                                    isSelected
                                      ? 'bg-nfl-weak-fill text-white'
                                      : 'bg-blue-50 text-nfl-heading border border-blue-200 hover:bg-amber-100'
                                  }`}
                                >
                                  {isSelected ? 'Editing' : 'Edit'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </form>
          )}

          {/* ==================== TAB 3: WEEKLY BS OQL & PASS RATE % ==================== */}
          {activeTab === 'WEEKLY_OQL' && (
            <form
              onSubmit={handleWeeklySubmit}
              className="space-y-4 bg-white p-5 rounded-xl border border-slate-200"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3">
                <div>
                  <h3 className="text-sm font-black text-nfl-heading flex items-center gap-2">
                    <span>Weekly Quality Entry: OQL % &amp; Pass Rate %</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold uppercase tracking-wider">
                      Week 32 to 52
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enter BSBD QA/QC and {aqcBrand} AQC weekly figures. Saved data dynamically updates both TV Wallboard graphs.
                  </p>
                </div>
                <div className="text-right text-[11px] font-bold text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200">
                  Target: OQL ≤ 4.5% · Pass Rate = 100%
                </div>
              </div>

              {!canWriteAuditOrWeekly && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold">
                  Access Denied: Only Admin and Auditor roles can save Weekly Quality figures (View-only mode active).
                </div>
              )}

              {/* Week & Date Selectors */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <label className="block text-xs font-black text-slate-700 mb-1.5">
                  Select Calendar Year &amp; ISO Week
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">Year</label>
                    <select
                      value={weekYear}
                      onChange={e => {
                        const y = Number(e.target.value);
                        setWeekYear(y);
                        const first = isoWeeksOfYear(y)[0];
                        if (first) setSelectedWeekKey(first.weekKey);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm font-black text-slate-900"
                    >
                      {[2025, 2026, 2027, 2028].map(y => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">Week Number &amp; Date Range</label>
                    <select
                      value={selectedWeekKey}
                      onChange={e => setSelectedWeekKey(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm font-black text-slate-900"
                    >
                      {yearWeeks.map(w => (
                        <option key={w.weekKey} value={w.weekKey}>
                          Week {w.weekNo} ({w.weekStartIso.slice(5)} to {w.weekEndIso.slice(5)}){weeklyRecords.some(r => r.weekKey === w.weekKey) ? ' ✓' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">Monday ISO</label>
                    <div className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs font-black text-slate-700">
                      {selectedWeekStartIso}
                    </div>
                  </div>
                </div>
                <div className="mt-2 text-[11px] text-slate-500">
                  {yearWeeks.length} weeks in {weekYear}. Weeks marked with (✓) already have records saved.
                </div>
              </div>

              {/* Data Inputs: 2 Sections side-by-side (OQL % and Pass Rate %) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. Graph 1: OQL % */}
                <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/40">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-xs font-black text-nfl-heading flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" />
                      1. Weekly OQL % (Graph 1)
                    </h4>
                    <span className="text-[10px] text-blue-700 font-bold">Commitment: 4.5%</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        BSBD QA / QC OQL (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={100}
                        value={bsOqlInput}
                        onChange={e => setBsOqlInput(e.target.value)}
                        placeholder="e.g. 5.75"
                        className="w-full text-sm font-black border border-blue-300 rounded-lg p-2 bg-white focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        {aqcBrand} AQC OQL (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={100}
                        value={nflAqcInput}
                        onChange={e => setNflAqcInput(e.target.value)}
                        placeholder="e.g. 6.36"
                        className="w-full text-sm font-black border border-orange-300 rounded-lg p-2 bg-white focus:ring-2 focus:ring-orange-500"
                      />
                    </div>
                  </div>
                </div>

                {/* 2. Graph 2: Pass Rate % */}
                <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-xs font-black text-emerald-900 flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
                      2. Weekly Pass Rate % (Graph 2)
                    </h4>
                    <span className="text-[10px] text-emerald-700 font-bold">Target: 100%</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        BSBD QA / QC Pass (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={100}
                        value={bsPassRateInput}
                        onChange={e => setBsPassRateInput(e.target.value)}
                        placeholder="e.g. 98.6"
                        className="w-full text-sm font-black border border-emerald-300 rounded-lg p-2 bg-white focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        {aqcBrand} AQC Pass (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={100}
                        value={nflPassRateInput}
                        onChange={e => setNflPassRateInput(e.target.value)}
                        placeholder="e.g. 96.2"
                        className="w-full text-sm font-black border border-blue-300 rounded-lg p-2 bg-white focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {weeklyMsg && (
                <div className="p-3 bg-blue-50 text-blue-900 text-xs font-bold rounded-lg border border-blue-200 flex items-center gap-2">
                  <span>ℹ️</span> {weeklyMsg}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={!canWriteAuditOrWeekly}
                  className="bg-nfl-action disabled:bg-slate-400 hover:bg-nfl-action-hover text-white font-black text-xs px-6 py-2.5 rounded-xl shadow transition"
                >
                  Save Weekly Quality (OQL &amp; Pass Rate)
                </button>
              </div>

              {/* Saved Weekly History Table */}
              <div className="border-t pt-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-black text-slate-800">
                    Saved Weekly Quality History ({weeklyRecords.length} weeks recorded)
                  </div>
                  <span className="text-[11px] text-slate-500">Auto-synced with TV Wallboard &amp; Cloud</span>
                </div>
                <div className="overflow-x-auto max-h-56 rounded-lg border border-slate-200">
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-100 z-10">
                      <tr className="text-slate-700 font-black text-left border-b border-slate-200">
                        <th className="p-2">Week</th>
                        <th className="p-2">Week Start</th>
                        <th className="p-2 text-right bg-blue-50 text-blue-900">BS OQL %</th>
                        <th className="p-2 text-right bg-orange-50 text-orange-900">{aqcBrand} AQC OQL %</th>
                        <th className="p-2 text-right bg-blue-50/60 text-blue-900">BS Pass %</th>
                        <th className="p-2 text-right bg-blue-50 text-blue-900">{aqcBrand} Pass %</th>
                        <th className="p-2">Updated By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {[...weeklyRecords]
                        .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
                        .map(r => (
                          <tr key={r.weekKey} className="hover:bg-slate-50 transition-colors">
                            <td className="p-2 font-black text-nfl-heading">{r.weekKey}</td>
                            <td className="p-2 font-mono text-[11px]">{r.weekStartIso}</td>
                            <td className="p-2 text-right font-black text-blue-700">
                              {r.bsOqlPct !== null && r.bsOqlPct !== undefined ? `${r.bsOqlPct.toFixed(2)}%` : '—'}
                            </td>
                            <td className="p-2 text-right font-black text-orange-700">
                              {r.nflAqcPct !== null && r.nflAqcPct !== undefined ? `${r.nflAqcPct.toFixed(2)}%` : '—'}
                            </td>
                            <td className="p-2 text-right font-black text-emerald-700">
                              {r.bsPassRatePct !== null && r.bsPassRatePct !== undefined ? `${r.bsPassRatePct.toFixed(1)}%` : '—'}
                            </td>
                            <td className="p-2 text-right font-black text-blue-700">
                              {r.nflAqcPassRatePct !== null && r.nflAqcPassRatePct !== undefined ? `${r.nflAqcPassRatePct.toFixed(1)}%` : '—'}
                            </td>
                            <td className="p-2 text-slate-500 text-[11px]">{r.lastUpdatedBy}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </form>
          )}

          {/* ==================== TAB 4: MORNING LINE SETUP ==================== */}
          {activeTab === 'FINISHING' && (
            <FinishingEntry
              onlyFloor={lockedFloor}
              date={formDate}
              userName={currentUserName}
              targets={targets}
              productions={productions}
              onSaveProduction={entry => {
                if (readOnlyDemo) {
                  triggerDemoReadOnlyNotice('Iron & Packing Output');
                  return;
                }
                onSaveProduction(entry);
              }}
            />
          )}

          {activeTab === 'MONTHLY' && (
            <BulkMonthlyTargetSetup
              lines={lines}
              formFloor={formFloor}
              monthYear={monthYear}
              monthlyTargets={monthlyTargets}
              onSaveMonthlyTargets={onSaveMonthlyTargets}
              onSaveMonthlyTarget={onSaveMonthlyTarget}
              readOnlyDemo={readOnlyDemo}
            />
          )}
        </div>
      </div>
    </div>
  );
};
