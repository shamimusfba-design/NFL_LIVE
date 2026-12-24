import { UserAccount, UserRole, FloorId } from '../types';
import { formatUserDesignation } from '../data/designations';

const KNOWN_ROLES: UserRole[] = [
  'ADMIN', 'PRODUCTION_REPORTER', 'QUALITY_REPORTER', 'AUDITOR', 'SUPERVISOR', 'PRODUCTION_MANAGER',
  'QUALITY_MANAGER', 'MECHANIC', 'IE', 'INPUT_MATERIAL', 'MANAGEMENT_VIEW'
];

function toFloorId(raw: string): FloorId {
  const v = raw.toLowerCase();
  if (v.includes('cut')) return 'Cutting';
  if (v.includes('print')) return 'Print';
  if (v.includes('emb')) return 'Embroidery';
  if (v.includes('1')) return 'Sew 1' as FloorId;
  if (v.includes('2')) return 'Sew 2' as FloorId;
  if (v.includes('3')) return 'Sew 3' as FloorId;
  return 'Factory';
}

/** Turns an approved cloud user record into the account the web app works with. */
export function accountFromRecord(rec: Record<string, any>, fallbackId: string): UserAccount {
  const id = String(rec.id || fallbackId);
  let role = (KNOWN_ROLES as string[]).includes(String(rec.role))
    ? (String(rec.role) as UserRole)
    : ('MANAGEMENT_VIEW' as UserRole); // unknown role: view only
  const rawFloor = String(rec.authorizedFloorScope || rec.floor || 'ALL');
  const floor = toFloorId(rawFloor);
  const department = rec.department ? String(rec.department) : undefined;
  const rawDesig = rec.designation || rec.requestedDesignation ? String(rec.designation || rec.requestedDesignation) : undefined;
  const designation = formatUserDesignation({
    designation: rawDesig,
    role,
    department,
    floor: rawFloor
  });
  if (role !== 'ADMIN' && role !== 'QUALITY_MANAGER') {
    const isAuditDesignation =
      /audit/i.test(designation) ||
      /audit/i.test(rawDesig || '') ||
      (department && /^audit$/i.test(department.trim()));
    if (isAuditDesignation) {
      role = 'AUDITOR';
    } else if (role === 'AUDITOR') {
      // Non-audit Quality designations (e.g. Quality Officer, Quality Controller in Quality dept) map to QUALITY_REPORTER
      role = 'QUALITY_REPORTER';
    }
  }
  return {
    id,
    name: String(rec.name || fallbackId),
    username: id.toLowerCase(),
    role,
    floor,
    designation,
    department,
    permissions: Array.isArray(rec.permissions) ? rec.permissions.map(String) : null,
    allowedLines: Array.isArray(rec.allowedLines) ? rec.allowedLines.map(String) : null,
    alertLines: Array.isArray(rec.alertLines) ? rec.alertLines.map(String) : null
  };
}

const CACHE_KEY = 'nfl_session_cache_v1';

/** What was last known about the signed-in person, kept only to survive a slow or failed network at start-up. */
export function saveSessionCache(uid: string, account: UserAccount): void {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ uid, account })); } catch {}
}

export function readSessionCache(): { uid: string; account: UserAccount } | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return v && v.uid && v.account && v.account.id ? v : null;
  } catch { return null; }
}

export function clearSessionCache(): void {
  try { localStorage.removeItem(CACHE_KEY); } catch {}
}
