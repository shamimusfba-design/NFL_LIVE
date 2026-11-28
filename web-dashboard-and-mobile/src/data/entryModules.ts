import { UserRole } from '../types';
import { canWriteWeeklyQualityOrBiHourlyAudit } from './masterData';

/** One data-entry module per kind of person, like the Android app. */
export type EntryModuleId = 'PRODUCTION' | 'TARGET' | 'FINISHING' | 'DHU' | 'AUDIT' | 'MONTHLY' | 'WEEKLY' | 'NPT';

export const ENTRY_MODULES: Array<{ id: EntryModuleId; label: string; who: string; icon: string }> = [
  { id: 'PRODUCTION', label: 'Hourly Production', who: 'IE · Reporter · Supervisor', icon: 'M3 21V9l6 4V9l6 4V5h3v16z' },
  { id: 'TARGET', label: 'Target Setting', who: 'IE · Reporter', icon: 'M6 4h12v17H6zM9 4V2h6v2M9 11h6M9 15h6' },
  { id: 'FINISHING', label: 'Iron & Packing Output', who: 'IE · Iron · Packing supervisor', icon: 'M4 17h16l-2-7H9l-2 4H4zM9 10V6h6' },
  { id: 'DHU', label: 'Hourly DHU (Quality)', who: 'IE · Quality · QI · QC', icon: 'M4 12l5 5L20 6' },
  { id: 'AUDIT', label: 'Hourly OQL (Audit)', who: 'IE · Auditor · Audit QI · Audit Controller · QS (Audit)', icon: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5' },
  { id: 'MONTHLY', label: 'Monthly Data', who: 'IE', icon: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4' },
  { id: 'WEEKLY', label: 'Weekly BS OQL / NFL AQC', who: 'IE · Audit · Admin', icon: 'M3 17l6-6 4 4 8-9M15 6h6v6' },
  { id: 'NPT', label: 'Line-Wise NPT Entry', who: 'IE · Supervisor · Operations', icon: 'M12 9v4l2.5 1.5M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM9 2h6M12 2v3' }
];

export function canUseEntryModule(id: EntryModuleId, role?: UserRole | null, permissions?: string[] | null): boolean {
  if (!role) return false;
  if (role === 'ADMIN') return true;
  // When the Admin has chosen this person's modules, only those count (and Audit department roles with DHU also get AUDIT).
  if (Array.isArray(permissions)) {
    if (permissions.includes(id)) return true;
    if (id === 'AUDIT' && permissions.includes('DHU') && role === 'AUDITOR') {
      return true;
    }
    return false;
  }
  switch (id) {
    case 'PRODUCTION':
      return ['IE', 'SUPERVISOR', 'PRODUCTION_REPORTER', 'PRODUCTION_MANAGER'].includes(role);
    case 'TARGET':
      return ['IE', 'PRODUCTION_REPORTER'].includes(role);
    case 'FINISHING':
      return ['IE', 'SUPERVISOR', 'PRODUCTION_REPORTER', 'PRODUCTION_MANAGER'].includes(role);
    case 'DHU':
      return ['IE', 'QUALITY_REPORTER', 'QUALITY_MANAGER', 'AUDITOR'].includes(role);
    case 'AUDIT':
    case 'WEEKLY':
      return canWriteWeeklyQualityOrBiHourlyAudit(role);
    case 'MONTHLY':
      return role === 'IE';
    case 'NPT':
      return ['IE', 'SUPERVISOR', 'PRODUCTION_REPORTER', 'PRODUCTION_MANAGER', 'QUALITY_REPORTER', 'QUALITY_MANAGER', 'AUDITOR', 'MECHANIC'].includes(role);
    default:
      return false;
  }
}
