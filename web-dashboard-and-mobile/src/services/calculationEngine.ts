import {
  FloorId,
  PeriodId,
  LineMasterItem,
  LineTargetConfig,
  MonthlyTargetConfig,
  ProductionEntryRecord,
  QualityEntryRecord,
  IncidentRecord,
  LinePerformanceSummary,
  FloorKpis,
  FloorManpowerRecord
} from '../types';
import { dayActuals, jobsOf, plannedJobAt } from './lineJobs';
import {
  STANDARD_HOUR_SLOTS,
  floorMatches,
  isFinishingUnit,
  hourNoOfSlot,
  hourOptionsForLine,
  ordinalHr,
  formatSlotShortLabel12h,
  normalizeHourSlot24h,
  isAuditEntry,
  auditResultOf
} from '../data/masterData';

/** One sewing floor's Iron, Packing and Quality totals (hourly and for the period). */
export interface FinishingFloorSummary {
  floor: 'Sew 1' | 'Sew 2' | 'Sew 3';
  iron: { hourlyTarget: number; target: number; output: number; buckets: HourlyWallboardBucket[] };
  packing: { hourlyTarget: number; target: number; output: number; buckets: HourlyWallboardBucket[] };
  quality: { checked: number; passed: number; buckets: HourlyWallboardBucket[] };
}

export interface HourlyWallboardBucket {
  slot24: string;
  label12h: string; // e.g. "8 AM", "12 PM", "2 PM"
  target: number;
  output: number;
  checked: number;
  defective: number;
  defects: number;
  dhuPct: number | null;
  oqlPct: number | null;
}

export class CalculationEngine {
  public static isDateInPeriod(dateStr: string, todayIso: string, period: PeriodId): boolean {
    if (!dateStr) return false;
    if (period === 'Today') return dateStr === todayIso;
    const d = new Date(`${dateStr}T00:00:00Z`);
    const t = new Date(`${todayIso}T00:00:00Z`);
    const diffDays = Math.round((t.getTime() - d.getTime()) / 86400000);
    if (period === 'Yesterday') return diffDays === 1;
    if (period === 'Week') return diffDays >= 0 && diffDays <= 6;
    if (period === 'Month') return dateStr.slice(0, 7) === todayIso.slice(0, 7);
    return true;
  }

  public static getTargetedLines(
    allLines: LineMasterItem[],
    targets: LineTargetConfig[],
    floor: FloorId,
    date: string,
    onlyConfiguredOrReported = false
  ): LineTargetConfig[] {
    return allLines
      .filter(line => line.isActive !== false && floorMatches(line.floor, floor) && !isFinishingUnit(line.id))
      .map(line => {
        const target =
          targets.find(t => t.lineId === line.id && t.date === date) ||
          targets.find(t => t.lineId === line.id);

        const daily = target?.dailyTargetPcs || 0;
        return {
          lineId: line.id,
          floor: line.floor,
          date: date,
          dailyTargetPcs: daily,
          hourlyTargetPcs: target?.hourlyTargetPcs || (daily > 0 ? Math.round(daily / 8) : 0),
          targetEfficiencyPct: target?.targetEfficiencyPct ?? 75,
          buyer: target?.buyer || 'NFL Global',
          styleNumber: target?.styleNumber || 'Standard Item',
          smv: target?.smv || 0,
          operatorsCount: target?.operatorsCount || 0,
          machinesCount: target?.machinesCount || 0,
          helpersCount: target?.helpersCount || 0,
          finishingStaffCount: target?.finishingStaffCount || 0,
          includeHelpersInEfficiency: true,
          workingHoursSoFar: target?.workingHoursSoFar || 8,
          totalShiftHours: target?.totalShiftHours || 8,
          jobs: target?.jobs
        };
      })
      .filter(cfg => !onlyConfiguredOrReported || cfg.dailyTargetPcs > 0 || true);
  }

  public static computeLineSummaries(
    targetedConfigs: LineTargetConfig[],
    productions: ProductionEntryRecord[],
    qualities: QualityEntryRecord[],
    incidents: IncidentRecord[],
    todayIso?: string,
    period: PeriodId = 'Today',
    monthlyTargets: MonthlyTargetConfig[] = []
  ): LinePerformanceSummary[] {
    return targetedConfigs.map(config => {
      const refDate = todayIso || config.date;
      const lineProds = productions.filter(
        p => p.lineId === config.lineId && (!refDate || this.isDateInPeriod(p.date, refDate, period))
      );
      const lineQas = qualities.filter(
        q => q.lineId === config.lineId && (!refDate || this.isDateInPeriod(q.date, refDate, period))
      );

      const hasReportedProd = lineProds.length > 0;
      const totalOutput = hasReportedProd
        ? lineProds.reduce((sum, p) => sum + p.outputQty, 0)
        : null;

      const isConfirmedZero = lineProds.some(p => p.isConfirmedZero || p.outputQty === 0);

      // Distinct hours of production entered so far for this line
      const reportedHoursCount = new Set(lineProds.map(p => p.hourSlot)).size;

      const hourlyTarget =
        config.hourlyTargetPcs > 0
          ? config.hourlyTargetPcs
          : config.totalShiftHours > 0
          ? Math.round(config.dailyTargetPcs / config.totalShiftHours)
          : config.dailyTargetPcs > 0
          ? Math.round(config.dailyTargetPcs / 8)
          : 0;

      // A line with several jobs today is measured hour by hour against the job sewn in that hour.
      const dayJobs = period === 'Today' ? jobsOf(config) : [];
      const actual = dayJobs.length > 1 ? dayActuals(dayJobs, config.lineId, lineProds) : null;

      // Target is dynamic: evaluated strictly for the number of hours of production entered so far
      const currentTarget =
        hasReportedProd && reportedHoursCount > 0
          ? Math.min(
              config.dailyTargetPcs > 0 ? config.dailyTargetPcs : Infinity,
              actual ? actual.targetDue : hourlyTarget * reportedHoursCount
            )
          : (hasReportedProd ? hourlyTarget : 0);

      const targetDue = currentTarget;

      const gap = totalOutput !== null ? totalOutput - currentTarget : 0;

      const achievementPct =
        totalOutput !== null && currentTarget > 0
          ? Number(((totalOutput / currentTarget) * 100).toFixed(1))
          : (totalOutput !== null && currentTarget === 0 ? 100 : null);

      const earnedMinutes = actual ? actual.earned : totalOutput !== null ? totalOutput * (config.smv || 0) : 0;
      const effectiveHours = reportedHoursCount > 0 ? reportedHoursCount : 1;
      const totalManpower =
        config.operatorsCount + config.helpersCount + (config.finishingStaffCount ?? 0);
      const availableMinutes = actual ? actual.available : totalManpower * effectiveHours * 60;

      const efficiencyPct =
        totalOutput !== null && availableMinutes > 0 && config.smv > 0
          ? Number(((earnedMinutes / availableMinutes) * 100).toFixed(1))
          : null;

      const checkedGarments = lineQas.reduce((s, q) => s + q.checkedGarments, 0);
      const defectiveGarments = lineQas.reduce((s, q) => s + q.defectiveGarments, 0);
      const totalDefects = lineQas.reduce((s, q) => s + q.totalDefects, 0);

      const sewSent = lineQas.reduce((s, q) => s + (q.defectSent || 0), 0);
      const sewRecv = lineQas.reduce((s, q) => s + (q.defectReceived || 0), 0);
      const sewBal = Math.max(0, sewSent - sewRecv);

      const spotSent = lineQas.reduce((s, q) => s + (q.spotSent || 0), 0);
      const spotRecv = lineQas.reduce((s, q) => s + (q.spotReceived || 0), 0);
      const spotBal = Math.max(0, spotSent - spotRecv);

      const todayOqlPct =
        checkedGarments > 0
          ? Number(((defectiveGarments / checkedGarments) * 100).toFixed(2))
          : null;

      const dhu =
        checkedGarments > 0
          ? Number(((totalDefects / checkedGarments) * 100).toFixed(2))
          : null;

      const openIncidents = incidents.filter(
        i => i.lineId === config.lineId && i.status !== 'RESOLVED'
      ).length;

      const cleanLineId = config.lineId.replace(/^Line\s*/i, '').trim();
      const lineMonthly = monthlyTargets.find(
        m => (m.lineId === config.lineId || m.lineId === cleanLineId || m.lineId === 'Line ' + cleanLineId) && floorMatches(m.floor, config.floor)
      );

      const monthlyEfficiencyPct = lineMonthly?.actualEfficiencyPct ??
        (lineMonthly?.targetEfficiencyPct ?? (efficiencyPct !== null ? Math.max(0, Number((efficiencyPct - 1.5).toFixed(1))) : 0));

      const monthlyAchievePct = lineMonthly?.actualAchievePct ??
        (lineMonthly?.targetAchievePct ?? (achievementPct !== null ? achievementPct : null));

      const monthlyOqlPct = lineMonthly?.actualOqlPct ??
        (lineMonthly?.targetOqlPct ?? (todayOqlPct !== null ? todayOqlPct : 0));

      const monthlyDhuPct = lineMonthly?.actualDhuPct ??
        (lineMonthly?.targetDhuPct ?? (dhu !== null ? dhu : 0));

      const auditPassCount = lineQas.filter(q => isAuditEntry(q) && auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult) === 'PASS').length;
      const auditFailCount = lineQas.filter(q => isAuditEntry(q) && auditResultOf(q.checkedGarments, q.defectiveGarments, q.auditResult) === 'FAIL').length;

      let reportingStatus: 'Complete' | 'Not reported' | 'In Progress' = 'Not reported';
      if (hasReportedProd) {
        reportingStatus =
          totalOutput !== null && currentTarget > 0 && totalOutput >= currentTarget * 0.8 ? 'Complete' : 'In Progress';
      }

      return {
        lineId: config.lineId,
        floor: config.floor,
        styleNumber: config.styleNumber,
        smv: config.smv,
        hourlyTarget,
        ...(actual ? { hourTargets: Array.from({ length: 15 }, (_, i) => plannedJobAt(dayJobs, i + 1).hourly) } : {}),
        target: currentTarget,
        dailyTarget: config.dailyTargetPcs,
        hoursReported: reportedHoursCount,
        targetDue,
        output: totalOutput,
        isConfirmedZero,
        gap,
        achievementPct,
        efficiencyPct,
        targetEfficiencyPct: config.targetEfficiencyPct ?? 75,
        todayOqlPct,
        monthlyOqlPct,
        monthlyEfficiencyPct,
        monthlyAchievePct: monthlyAchievePct ?? undefined,
        monthlyDhuPct: monthlyDhuPct ?? undefined,
        auditPassCount,
        auditFailCount,
        dhu,
        checkedGarments,
        defectiveGarments,
        totalDefects,
        sewSent,
        sewRecv,
        sewBal,
        spotSent,
        spotRecv,
        spotBal,
        operators: config.operatorsCount,
        machines: config.machinesCount,
        helpers: config.helpersCount,
        finishing: config.finishingStaffCount ?? 0,
        reportingStatus,
        openIncidentsCount: openIncidents,
        lastUpdate: lineProds.length > 0 ? 'Live Synced' : 'Not reported'
      };
    });
  }

  public static computeFloorKpis(
    summaries: LinePerformanceSummary[],
    incidents: IncidentRecord[],
    monthlyTargets: MonthlyTargetConfig[] = [],
    floor: FloorId = 'Sew 2',
    floorTotals: FloorManpowerRecord[] = [],
    dateStr: string = ''
  ): FloorKpis {
    const totalFloorLinesCount = summaries.length;
    const activeTargetLines = summaries.filter(s => s.target > 0 || s.output !== null || s.checkedGarments > 0);
    const targetedCount = activeTargetLines.length;
    const reportedSummaries = summaries.filter(s => s.output !== null);
    const reportedCount = reportedSummaries.length;

    const todayTargetPcs = summaries.reduce((s, i) => s + i.target, 0);
    const todayTargetDuePcs = summaries.reduce((s, i) => s + i.targetDue, 0);
    const todayOutputPcs = reportedSummaries.reduce((s, i) => s + (i.output ?? 0), 0);

    const matchingTotals = floorTotals.filter(f => {
      if (dateStr && f.date !== dateStr) return false;
      return floorMatches(f.floor, floor);
    });

    let operatorsCount = summaries.reduce((s, i) => s + i.operators, 0);
    let machinesCount = summaries.reduce((s, i) => s + i.machines, 0);
    let helpersCount = summaries.reduce((s, i) => s + i.helpers, 0);

    if (matchingTotals.length > 0) {
      const sumPresent = matchingTotals.reduce((s, f) => s + (f.operatorsPresent || 0), 0);
      const sumRunning = matchingTotals.reduce((s, f) => s + (f.machinesRunning || 0), 0);
      const sumHelpers = matchingTotals.reduce((s, f) => s + (f.helpersPresent || 0), 0);
      if (sumPresent > 0 || sumRunning > 0) {
        operatorsCount = sumPresent;
        machinesCount = sumRunning;
        helpersCount = sumHelpers;
      }
    }

    const achievementPct =
      todayTargetPcs > 0 ? Number(((todayOutputPcs / todayTargetPcs) * 100).toFixed(1)) : 0;

    const effSum = reportedSummaries.reduce(
      (s, i) => s + (i.efficiencyPct ? i.efficiencyPct * Math.max(1, i.operators) : 0),
      0
    );
    const activeOps = reportedSummaries.reduce(
      (s, i) => s + (i.efficiencyPct ? Math.max(1, i.operators) : 0),
      0
    );
    const todayEfficiencyPct = activeOps > 0 ? Number((effSum / activeOps).toFixed(1)) : 0;

    const floorMonthly = monthlyTargets.find(
      m => !m.lineId && floorMatches(m.floor, floor)
    );
    // Today's target efficiency = weighted average of each line's target %:
    // total target minutes (hourly target x SMV) / total available minutes (manpower x 60), for lines set up today.
    // Only when no line is set up does it fall back to the floor's monthly figure.
    let targetMinutes = 0;
    let availableMinutes = 0;
    summaries.forEach(i => {
      const manpower = (i.operators || 0) + (i.helpers || 0) + (i.finishing || 0);
      if (i.hourlyTarget > 0 && i.smv > 0 && manpower > 0) {
        targetMinutes += i.hourlyTarget * i.smv;
        availableMinutes += manpower * 60;
      }
    });
    const targetEfficiencyPct = availableMinutes > 0
      ? Number(((targetMinutes / availableMinutes) * 100).toFixed(1))
      : floorMonthly?.targetEfficiencyPct || 75;
    // Factory standard: DHU target below 4%, OQL target below 4.5%.
    const dhuLimitPct = 4.0;
    const oqlCommitmentPct = 4.5;
    const bsQaOqlPct = floorMonthly?.bsQaOqlPct ?? 2.4;
    const friPassRatePct = floorMonthly?.friPassRatePct ?? (reportedCount > 0 ? 98.5 : 0);

    const monthlyEfficiencyPct = floorMonthly?.actualEfficiencyPct ??
      (floorMonthly?.targetEfficiencyPct ?? (todayEfficiencyPct > 0 ? Number(Math.max(0, todayEfficiencyPct - 1.2).toFixed(1)) : targetEfficiencyPct));
    const monthlyEfficiencyDelta = todayEfficiencyPct > 0 ? Number((todayEfficiencyPct - monthlyEfficiencyPct).toFixed(1)) : 0;

    const checkedGarments = summaries.reduce((s, i) => s + i.checkedGarments, 0);
    const defectiveGarments = summaries.reduce((s, i) => s + i.defectiveGarments, 0);
    const totalDefects = summaries.reduce((s, i) => s + i.totalDefects, 0);

    const todayOqlPct =
      checkedGarments > 0 ? Number(((defectiveGarments / checkedGarments) * 100).toFixed(2)) : 0;
    const todayDhuPct =
      checkedGarments > 0 ? Number(((totalDefects / checkedGarments) * 100).toFixed(2)) : 0;
    const monthlyAchievePct = floorMonthly?.actualAchievePct ??
      floorMonthly?.targetAchievePct ?? (achievementPct > 0 ? achievementPct : 95.0);
    const monthlyDhuPct = floorMonthly?.actualDhuPct ??
      floorMonthly?.targetDhuPct ?? (todayDhuPct > 0 ? todayDhuPct : dhuLimitPct);
    const monthlyOqlPct = floorMonthly?.actualOqlPct ??
      floorMonthly?.targetOqlPct ?? (todayOqlPct > 0 ? todayOqlPct : oqlCommitmentPct);

    const sewSent = summaries.reduce((s, i) => s + i.sewSent, 0);
    const sewRecv = summaries.reduce((s, i) => s + i.sewRecv, 0);
    const sewPending = Math.max(0, sewSent - sewRecv);

    const spotSent = summaries.reduce((s, i) => s + i.spotSent, 0);
    const spotRecv = summaries.reduce((s, i) => s + i.spotRecv, 0);
    const spotPending = Math.max(0, spotSent - spotRecv);
    const defectsPending = sewPending + spotPending;

    const reportingCoveragePct =
      targetedCount > 0 ? Math.round((reportedCount / targetedCount) * 100) : 0;

    const floorIncidents = incidents.filter(i => floorMatches(i.floor, floor));
    const openIncidentsCount = floorIncidents.filter(i => i.status !== 'RESOLVED').length;
    const downtimeMinutes = floorIncidents.reduce((sum, i) => {
      const end = i.endTimeMillis || Date.now();
      return sum + Math.max(0, Math.round((end - i.startTimeMillis) / 60000));
    }, 0);

    return {
      todayEfficiencyPct,
      targetEfficiencyPct,
      monthlyEfficiencyPct,
      monthlyEfficiencyDelta,
      monthlyAchievePct,
      monthlyDhuPct,
      monthlyOqlPct,
      todayOutputPcs,
      todayTargetPcs,
      todayTargetDuePcs,
      achievementPct,
      operatorsCount,
      machinesCount,
      helpersCount,
      todayDhuPct,
      dhuLimitPct,
      todayOqlPct,
      oqlCommitmentPct,
      bsQaOqlPct,
      friPassRatePct,
      checkedGarments,
      defectiveGarments,
      totalDefects,
      defectsPending,
      sewSent,
      sewRecv,
      sewPending,
      spotSent,
      spotRecv,
      spotPending,
      reportingCoveragePct,
      reportedLinesCount: reportedCount,
      targetedLinesCount: targetedCount,
      totalFloorLinesCount,
      openIncidentsCount,
      downtimeMinutes
    };
  }

  public static computeHourlySeries(
    summaries: LinePerformanceSummary[],
    productions: ProductionEntryRecord[],
    qualities: QualityEntryRecord[],
    floor: FloorId,
    todayIso: string,
    period: PeriodId = 'Today'
  ): HourlyWallboardBucket[] {
    const activeLines = summaries.filter(s => s.target > 0 || s.output !== null);
    const hourlyTargetTotal = activeLines.reduce((s, l) => s + l.hourlyTarget, 0);

    const floorProds = productions.filter(
      p => floorMatches(p.floor, floor) && this.isDateInPeriod(p.date, todayIso, period)
    );
    const floorDhuQas = qualities.filter(
      q => !isAuditEntry(q) && floorMatches(q.floor, floor) && this.isDateInPeriod(q.date, todayIso, period)
    );
    const floorAuditQas = qualities.filter(
      q => isAuditEntry(q) && floorMatches(q.floor, floor) && this.isDateInPeriod(q.date, todayIso, period)
    );

    // Hour numbers, not clock time: hour 1 of every line (General, Shift A, Shift B) is counted together.
    const hourNoOf = (lineId: string, slot: string): number | null => hourNoOfSlot(lineId, slot);
    const maxHourWithData = Math.max(
      0,
      ...floorProds.map(p => hourNoOf(p.lineId, p.hourSlot) ?? 0),
      ...floorDhuQas.map(q => hourNoOf(q.lineId, q.hourSlot) ?? 0),
      ...floorAuditQas.map(q => hourNoOf(q.lineId, q.hourSlot) ?? 0)
    );
    // Only display up to the hours that have actually been entered/reported so far
    const lastHour = Math.min(15, Math.max(1, maxHourWithData));

    const result = [];
    for (let k = 1; k <= lastHour; k++) {
      const slotProds = floorProds.filter(p => hourNoOf(p.lineId, p.hourSlot) === k);
      const slotDhuQas = floorDhuQas.filter(q => hourNoOf(q.lineId, q.hourSlot) === k);
      const slotAuditQas = floorAuditQas.filter(q => hourNoOf(q.lineId, q.hourSlot) === k);
      // The target of an hour is the sum of the hourly targets of the lines that work that hour.
      const target = activeLines
        .filter(l => hourOptionsForLine(l.lineId).length >= k)
        .reduce((s, l) => s + (l.hourTargets?.[k - 1] ?? l.hourlyTarget), 0);

      const output = slotProds.reduce((s, p) => s + p.outputQty, 0);
      const dhuChecked = slotDhuQas.reduce((s, q) => s + q.checkedGarments, 0);
      const dhuDefective = slotDhuQas.reduce((s, q) => s + q.defectiveGarments, 0);
      const dhuDefects = slotDhuQas.reduce((s, q) => s + q.totalDefects, 0);

      const auditChecked = slotAuditQas.reduce((s, q) => s + q.checkedGarments, 0);
      const auditDefective = slotAuditQas.reduce((s, q) => s + q.defectiveGarments, 0);
      const auditDefects = slotAuditQas.reduce((s, q) => s + q.totalDefects, 0);

      const checked = dhuChecked > 0 ? dhuChecked : auditChecked;
      const defective = dhuChecked > 0 ? dhuDefective : auditDefective;
      const defects = dhuChecked > 0 ? dhuDefects : auditDefects;

      const dhuPct =
        dhuChecked > 0
          ? Number(((dhuDefects / dhuChecked) * 100).toFixed(2))
          : auditChecked > 0
          ? Number(((auditDefects / auditChecked) * 100).toFixed(2))
          : null;
      const oqlPct =
        auditChecked > 0
          ? Number(((auditDefective / auditChecked) * 100).toFixed(2))
          : dhuChecked > 0
          ? Number(((dhuDefective / dhuChecked) * 100).toFixed(2))
          : null;

      result.push({
        slot24: String(k),
        label12h: `${ordinalHr(k)} hr`,
        target,
        output,
        checked,
        defective,
        defects,
        dhuPct,
        oqlPct
      });
    }
    return result;
  }

  /**
   * Iron, Packing and Quality for each sewing floor in the view.
   *  - Iron / Packing: the hourly target set for IRON-n / PACK-n and the hourly output typed for them.
   *  - Quality: the line-wise hourly quality entries of that floor added up; QC pass = checked - defective.
   */
  public static computeFinishing(
    lines: LineMasterItem[],
    targets: LineTargetConfig[],
    productions: ProductionEntryRecord[],
    qualities: QualityEntryRecord[],
    view: FloorId,
    todayIso: string,
    period: PeriodId,
    includeDemo: boolean
  ): FinishingFloorSummary[] {
    const floors = (['Sew 1', 'Sew 2', 'Sew 3'] as const).filter(f => floorMatches(f, view));
    const inPeriod = (date: string) => this.isDateInPeriod(date, todayIso, period);
    const ok = (isDemo?: boolean) => includeDemo || !isDemo;

    const unitPart = (unitId: string) => {
      const tg = targets
        .filter(t => t.lineId === unitId && ok(t.isDemo) && inPeriod(t.date) && (t.hourlyTargetPcs > 0 || t.dailyTargetPcs > 0))
        .sort((a, b) => (a.date < b.date ? 1 : -1));
      const hourlyTarget = tg.length ? tg[0].hourlyTargetPcs : 0;
      const prods = productions.filter(p => p.lineId === unitId && ok(p.isDemo) && inPeriod(p.date));
      const output = prods.reduce((a, p) => a + (p.outputQty || 0), 0);
      const reportedHours = new Set(prods.map(p => p.hourSlot)).size;
      const target = reportedHours > 0 ? hourlyTarget * reportedHours : (hourlyTarget > 0 ? hourlyTarget : 0);
      const maxHour = Math.max(1, ...prods.map(p => hourNoOfSlot(unitId, p.hourSlot) ?? 0));
      const buckets: HourlyWallboardBucket[] = [];
      for (let k = 1; k <= Math.min(15, maxHour); k++) {
        const out = prods.filter(p => hourNoOfSlot(unitId, p.hourSlot) === k).reduce((a, p) => a + (p.outputQty || 0), 0);
        buckets.push({ slot24: String(k), label12h: `${ordinalHr(k)} hr`, target: hourlyTarget, output: out, checked: 0, defective: 0, defects: 0, dhuPct: null, oqlPct: null });
      }
      return { hourlyTarget, target, output, buckets };
    };

    return floors.map(floor => {
      const n = floor.replace(/\D/g, '');
      const floorLineIds = new Set(lines.filter(l => l.floor === floor && !isFinishingUnit(l.id)).map(l => l.id));
      const qs = qualities.filter(q => !isAuditEntry(q) && floorLineIds.has(q.lineId) && ok(q.isDemo) && inPeriod(q.date));
      const maxHour = Math.max(1, ...qs.map(q => hourNoOfSlot(q.lineId, q.hourSlot) ?? 0));
      const qBuckets: HourlyWallboardBucket[] = [];
      for (let k = 1; k <= Math.min(15, maxHour); k++) {
        const hq = qs.filter(q => hourNoOfSlot(q.lineId, q.hourSlot) === k);
        const checked = hq.reduce((a, q) => a + (q.checkedGarments || 0), 0);
        const defective = hq.reduce((a, q) => a + (q.defectiveGarments || 0), 0);
        qBuckets.push({ slot24: String(k), label12h: `${ordinalHr(k)} hr`, target: 0, output: 0, checked, defective, defects: 0, dhuPct: null, oqlPct: null });
      }
      // only the 1-hour entries are counted, so a 2-hour audit is never added twice
      const checked = qBuckets.reduce((a, b) => a + b.checked, 0);
      const defective = qBuckets.reduce((a, b) => a + b.defective, 0);
      return {
        floor,
        iron: unitPart(`IRON-${n}`),
        packing: unitPart(`PACK-${n}`),
        quality: { checked, passed: Math.max(0, checked - defective), buckets: qBuckets }
      };
    });
  }

  public static computeTopDefects(
    qualities: QualityEntryRecord[],
    floor: FloorId = 'Factory',
    todayIso?: string,
    period: PeriodId = 'Today'
  ): Array<{ defect: string; count: number; dhu: number }> {
    const defectCounts: Record<string, number> = {};
    let totalChecked = 0;

    const filtered = qualities.filter(
      q =>
        floorMatches(q.floor, floor) &&
        (!todayIso || this.isDateInPeriod(q.date, todayIso, period))
    );

    for (const q of filtered) {
      totalChecked += q.checkedGarments;
      for (const d of q.defects) {
        if (d.count > 0) {
          defectCounts[d.defectType] = (defectCounts[d.defectType] || 0) + d.count;
        }
      }
    }

    const items = Object.entries(defectCounts).map(([defect, count]) => ({
      defect,
      count,
      dhu: totalChecked > 0 ? Number(((count / totalChecked) * 100).toFixed(2)) : 0
    }));

    items.sort((a, b) => b.count - a.count);
    return items.slice(0, 5);
  }

  public static computeHighestDhuLines(
    summaries: LinePerformanceSummary[]
  ): Array<{ line: string; dhu: number }> {
    const list = summaries
      .filter(s => s.dhu !== null && s.dhu > 0)
      .map(s => ({ line: s.lineId, dhu: s.dhu as number }));

    list.sort((a, b) => b.dhu - a.dhu);
    return list.slice(0, 5);
  }
}