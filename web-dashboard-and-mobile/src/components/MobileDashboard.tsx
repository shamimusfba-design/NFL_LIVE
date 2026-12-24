import React from 'react';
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
import { HourlyWallboardBucket } from '../services/calculationEngine';
import { TvDesktopDashboard } from './TvDesktopDashboard';

interface MobileDashboardProps {
  live: boolean;
  selectedFloor: FloorId;
  onSelectFloor: (floor: FloorId) => void;
  lockedFloor?: FloorId | null;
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
  isDemoMode: boolean;
  onToggleDemo: () => void;
  openIncidents: IncidentRecord[];
  allIncidents?: IncidentRecord[];
  onOpenIncidentPanel: () => void;
  onNavigateToReports: () => void;
  onOpenLine: (lineId: string) => void;
  pageRequest?: { page: 'PRODUCTION' | 'QUALITY' | 'FINISHING' | 'ALL' | 'TABLE'; n: number };
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  finishing?: import('../services/calculationEngine').FinishingFloorSummary[];
  departmentSummaries?: Array<{ floor: string; units: number; target: number; output: number; achievementPct: number | null; checked: number; passed: number }>;
}

export const MobileDashboard: React.FC<MobileDashboardProps> = props => {
  return (
    <div className="pb-16 bg-[var(--wb-bg)]">
      <TvDesktopDashboard {...props} compact />
    </div>
  );
};