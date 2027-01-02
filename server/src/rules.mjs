/**
 * Who may read and write what: firestore.rules of this repository in JavaScript, in the same order and with the same names.
 * A change in one of the two belongs in the other as well; test/rules.test.mjs runs the tests of firestore.rules against this file.
 * As in Firestore, anything that goes wrong while a rule is worked out counts as "no".
 */
import { isDeepStrictEqual } from 'node:util';

const OWNER = 'S1dFrhehIqfF3alKUP8h3ARe6aX2';
const FIRST_ADMIN = '1015198';
const DAY = 86400_000;

const FLOORS = ['Sew-1', 'Sew-2', 'Sew-3', 'Sew-4', 'Sew 1', 'Sew 2', 'Sew 3', 'Sew 4', 'SEW_1', 'SEW_2', 'SEW_3', 'SEW_4', 'Finishing', 'FINISHING', 'Cutting', 'Print', 'Embroidery'];
const ALL_FLOORS = ['All Floor', 'All', 'ALL'];
const ROLES = ['ADMIN', 'IE', 'AUDITOR', 'SUPERVISOR', 'QUALITY', 'PACKING', 'MANAGEMENT', 'TV_VIEWER', 'PRODUCTION_REPORTER', 'QUALITY_REPORTER', 'PRODUCTION_MANAGER', 'QUALITY_MANAGER', 'MECHANIC', 'INPUT_MATERIAL', 'MANAGEMENT_VIEW'];
const PLANNERS = ['IE', 'AUDITOR', 'PRODUCTION_MANAGER', 'QUALITY_MANAGER'];
const SAME = [1, 2, 3, 4].map(n => [`Sew-${n}`, `Sew ${n}`, `SEW_${n}`]).concat([['Finishing', 'FINISHING']]);

/** data.get(name, otherwise) of the rules: only a missing field gives the second value, an empty one (null) does not. */
const get = (data, name, otherwise = '') => {
  if (!data) throw new Error('no record');
  return Object.hasOwn(data, name) ? data[name] : otherwise;
};
const yes = ask => { try { return ask() === true; } catch { return false; } };
const isText = v => typeof v === 'string' && v.length > 0 && v.length <= 500;
const atLeast0 = v => typeof v === 'number' && v >= 0;
const isFloor = f => FLOORS.includes(f);
const isScope = f => ALL_FLOORS.includes(f) || FLOORS.includes(f);
const isSameFloor = (a, b) => a === b || SAME.some(s => s.includes(a) && s.includes(b));
const isFinishingOnSewingFloor = (floor, target) => ['Finishing', 'FINISHING'].includes(floor) && ['Sew 1', 'Sew 2', 'Sew 3', 'Sew 4'].includes(target);
const assignedFloor = d => get(d, 'assignedFloor') !== '' ? get(d, 'assignedFloor') : get(d, 'authorizedFloorScope') !== '' ? get(d, 'authorizedFloorScope') : get(d, 'floor');
const hasNoPlaintextPassword = d => get(d, 'password') === '';
const size = v => { if (typeof v !== 'string') throw new Error('not a text'); return v.length; };

/** `read(col, id)` gives a record's fields or null; `uid` is the account that asks, or null. */
export function rulesFor(read, uid, now = Date.now()) {
  const signedIn = typeof uid === 'string' && uid !== '';
  const binding = () => (signedIn ? read('auth_bindings', uid) : null);
  const employeeId = () => get(binding(), 'employeeId');
  const hasUser = () => !!binding() && employeeId() !== '' && !!read('users', employeeId());
  const caller = () => { const u = read('users', employeeId()); if (!u) throw new Error('no user'); return u; };
  const isApproved = () => yes(() => hasUser() && get(caller(), 'accountStatus') === 'APPROVED');
  const role = () => get(caller(), 'role');
  const isOwner = () => signedIn && uid === OWNER;
  const isBoundAdmin = () => isApproved() && (role() === 'ADMIN' || employeeId() === FIRST_ADMIN);
  const isAdmin = () => isOwner() || yes(isBoundAdmin);
  const isPrivilegedPlanner = () => isApproved() && (role() === 'ADMIN' || PLANNERS.includes(role()) || employeeId() === FIRST_ADMIN);
  const hasFloor = target => {
    const floor = assignedFloor(caller());
    return ['ADMIN', ...PLANNERS, 'MANAGEMENT', 'MANAGEMENT_VIEW'].includes(role()) || employeeId() === FIRST_ADMIN || ALL_FLOORS.includes(floor)
      || isSameFloor(floor, target) || isFinishingOnSewingFloor(floor, target);
  };
  const isGiven = module => { const given = get(caller(), 'permissions', null); return Array.isArray(given) && given.includes(module); };

  const isRecent = t => Number.isInteger(t) && t >= now - DAY && t <= now + DAY;
  const timeOf = d => get(d, 'timestampMillis', get(d, 'timestamp', now));
  const isNotHistorical = d => isText(d) && d.length === 10 && !/^20[0-1][0-9]-.*$/.test(d) && !/^202[0-5]-.*$/.test(d);
  const mayCreateNow = after => isNotHistorical(get(after, 'date')) && isRecent(timeOf(after)) && get(after, 'isLocked', false) === false;
  const mayUpdateNow = (before, after) => get(after, 'date') === get(before, 'date') && get(after, 'lineId') === get(before, 'lineId')
    && isSameFloor(get(after, 'floor'), get(before, 'floor')) && isNotHistorical(get(before, 'date')) && get(before, 'isLocked', false) === false
    && isRecent(timeOf(before)) && isRecent(timeOf(after));

  const mayWriteEntry = (before, after, roles, modules) => {
    const u = caller();
    const approved = get(u, 'accountStatus') === 'APPROVED';
    const admin = approved && (get(u, 'role') === 'ADMIN' || employeeId() === FIRST_ADMIN);
    const planner = admin || PLANNERS.includes(get(u, 'role'));
    const floor = assignedFloor(u), target = get(after, 'floor');
    const given = get(u, 'permissions', null), lines = get(u, 'allowedLines', null);
    return isFloor(target) && isText(get(after, 'lineId')) && isText(get(after, 'date')) && (admin || (
      approved
      && (Array.isArray(given) ? given.some(m => modules.includes(m)) : roles.includes(get(u, 'role')))
      && (planner || ALL_FLOORS.includes(floor) || isSameFloor(floor, target) || isFinishingOnSewingFloor(floor, target))
      && (!Array.isArray(lines) || lines.length === 0 || lines.includes(get(after, 'lineId')))
      && (planner || (before ? mayUpdateNow(before, after) : mayCreateNow(after)))
    ));
  };

  const approvedReads = { get: isApproved, list: isApproved };
  const littleReads = { get: isApproved, list: q => (q.limit == null || q.limit <= 500) && isApproved() };
  const own = before => signedIn && get(before, 'requestedByUid') === uid;
  const mayReportStoppage = after => isApproved() && ROLES.includes(role()) && role() !== 'TV_VIEWER' && hasFloor(get(after, 'floor')) && isText(get(after, 'lineId')) && isFloor(get(after, 'floor'));
  const isCount = (d, name) => atLeast0(get(d, name, -1));
  const REQUEST = (after, id) => signedIn && get(after, 'requestId', get(after, 'id')) === id && get(after, 'requestedByUid') === uid && get(after, 'status') === 'PENDING';

  const collections = {
    auth_bindings: {
      get: id => signedIn && (uid === id || isAdmin()),
      list: isAdmin,
      write: (id, before, after) => signedIn && (yes(() => uid === id && isText(get(after, 'employeeId')) && size(get(after, 'employeeId')) <= 64
        && get(after, 'firebaseUid', get(after, 'uid')) === uid && get(read('users', get(after, 'employeeId')), 'firebaseUid') === uid) || isAdmin()),
      delete: id => isAdmin() || (signedIn && uid === id)
    },
    users: {
      get: (id, data) => signedIn && (isAdmin() || yes(() => !!binding() && employeeId() === id) || yes(() => get(data, 'firebaseUid') === uid)),
      list: isAdmin,
      create: (id, after) => signedIn && id === get(after, 'employeeId') && isText(get(after, 'employeeId')) && isText(get(after, 'name')) && ROLES.includes(get(after, 'role'))
        && isScope(assignedFloor(after)) && hasNoPlaintextPassword(after) && (
          (get(after, 'accountStatus') === 'PENDING_APPROVAL' && get(after, 'role') !== 'ADMIN' && get(after, 'isAdmin', false) === false && get(after, 'firebaseUid') === uid)
          || (isOwner() && id === FIRST_ADMIN && !read('users', FIRST_ADMIN) && get(after, 'role') === 'ADMIN' && get(after, 'accountStatus') === 'APPROVED' && get(after, 'firebaseUid') === uid)
          || isAdmin()),
      update: (id, before, after) => signedIn && get(after, 'employeeId') === get(before, 'employeeId') && hasNoPlaintextPassword(after)
        && (id !== FIRST_ADMIN || (get(after, 'role') === 'ADMIN' && get(after, 'accountStatus') === 'APPROVED'))
        && (isAdmin() || (!!binding() && employeeId() === id
          && ['', uid].includes(get(before, 'firebaseUid')) && get(after, 'firebaseUid') === uid
          && assignedFloor(after) === assignedFloor(before)
          && [['role', ''], ['accountStatus', ''], ['department', ''], ['isAdmin', false], ['permissions', null], ['allowedLines', null], ['isActive', true]]
            .every(([name, otherwise]) => isDeepStrictEqual(get(after, name, otherwise), get(before, name, otherwise))))),
      delete: id => isAdmin() && id !== FIRST_ADMIN
    },
    production_entries: {
      ...littleReads,
      write: (id, before, after) => signedIn && isText(get(after, 'hourSlot')) && atLeast0(get(after, 'outputQty', get(after, 'outputPcs', -1)))
        && mayWriteEntry(before, after, ['IE', 'AUDITOR', 'SUPERVISOR', 'PACKING', 'PRODUCTION_REPORTER', 'PRODUCTION_MANAGER'], ['PRODUCTION', 'FINISHING']),
      delete: isAdmin
    },
    quality_entries: {
      ...littleReads,
      write: (id, before, after) => signedIn && isText(get(after, 'hourSlot')) && atLeast0(get(after, 'checkedGarments', get(after, 'checkedPcs', -1)))
        && mayWriteEntry(before, after, ['IE', 'AUDITOR', 'QUALITY', 'QUALITY_REPORTER', 'QUALITY_MANAGER'], ['DHU', 'AUDIT']),
      delete: isAdmin
    },
    factory_alerts: {
      ...approvedReads,
      create: (id, after) => mayReportStoppage(after),
      update: (id, before, after) => mayReportStoppage(after) && hasFloor(get(before, 'floor')),
      delete: isAdmin
    },
    daily_setups: {
      ...littleReads,
      write: (id, before, after) => signedIn && isCount(after, 'targetDailyPcs')
        && mayWriteEntry(before, after, ['IE', 'AUDITOR', 'SUPERVISOR', 'PRODUCTION_REPORTER', 'PRODUCTION_MANAGER'], ['TARGET']),
      delete: isAdmin
    },
    monthly_targets: {
      ...approvedReads,
      write: (id, before, after) => (isPrivilegedPlanner() || (isApproved() && isGiven('MONTHLY') && hasFloor(get(after, 'floor')))) && isScope(get(after, 'floor')),
      delete: isAdmin
    },
    weekly_quality: {
      ...approvedReads,
      write: (id, before, after) => (isPrivilegedPlanner() || (isApproved() && isGiven('WEEKLY'))) && isText(get(after, 'weekKey')) && isText(get(after, 'weekStartIso')),
      delete: isAdmin
    },
    floor_manpower: {
      ...approvedReads,
      write: (id, before, after) => isApproved() && (['ADMIN', 'IE', 'SUPERVISOR', 'PRODUCTION_REPORTER', 'PRODUCTION_MANAGER'].includes(role()) || isGiven('TARGET'))
        && hasFloor(get(after, 'floor')) && isFloor(get(after, 'floor')) && isText(get(after, 'date'))
        && ['totalMachines', 'machinesRunning', 'operatorsPresent', 'helpersPresent', 'operatorsOnHandwork'].every(name => isCount(after, name))
        && after.machinesRunning <= after.totalMachines && after.operatorsOnHandwork <= after.operatorsPresent,
      delete: isAdmin
    },
    alert_comments: {
      ...littleReads,
      create: (id, after) => isApproved() && get(after, 'authorId') === employeeId() && isText(get(after, 'targetId')) && size(get(after, 'text')) > 0 && size(get(after, 'text')) <= 1000,
      delete: (id, before) => isAdmin() || (isApproved() && get(before, 'authorId') === employeeId())
    },
    operator_list: {
      get: () => isApproved() || isOwner(),
      write: (id, before, after) => id === 'all' && (isAdmin() || (isApproved() && role() === 'IE')) && typeof get(after, 'people', null) === 'string'
    },
    app_settings: {
      ...approvedReads,
      write: (id, before, after) => isAdmin() && ((id === 'demo' && typeof get(after, 'enabled', null) === 'boolean') || (id === 'line_master' && Array.isArray(get(after, 'lines', null))))
    },
    registration_requests: {
      get: (id, data) => isAdmin() || own(data),
      list: isAdmin,
      create: (id, after) => REQUEST(after, id) && get(after, 'requestedRole') !== 'ADMIN' && ROLES.includes(get(after, 'requestedRole'))
        && isText(get(after, 'employeeId')) && isText(get(after, 'name')) && isScope(get(after, 'assignedFloor')),
      update: (id, before, after) => isAdmin() && get(after, 'employeeId') === get(before, 'employeeId') && ['PENDING', 'APPROVED', 'REJECTED'].includes(get(after, 'status')),
      delete: isAdmin
    },
    device_approval_requests: {
      get: (id, data) => isAdmin() || own(data),
      list: isAdmin,
      create: (id, after) => REQUEST(after, id) && isText(get(after, 'deviceId')) && isText(get(after, 'deviceName')) && isScope(get(after, 'requestedFloor')),
      update: (id, before, after) => isAdmin() && get(after, 'deviceId') === get(before, 'deviceId') && ['PENDING', 'APPROVED', 'REJECTED', 'REVOKED'].includes(get(after, 'status')),
      delete: isAdmin
    },
    admin_notifications: {
      get: isAdmin,
      list: isAdmin,
      create: (id, after) => signedIn && get(after, 'notificationId', get(after, 'id')) === id && get(after, 'createdByUid') === uid && get(after, 'status') === 'PENDING'
        && ['EMPLOYEE_REGISTRATION', 'TV_DEVICE_APPROVAL', 'DEVICE_APPROVAL', 'DEVICE_REPLACEMENT', 'TV_APPROVAL'].includes(get(after, 'requestType'))
        && isText(get(after, 'requestId')) && isText(get(after, 'targetUserId')),
      update: isAdmin,
      delete: isAdmin
    }
  };
  // Anything not named here is closed.
  const of = col => (Object.hasOwn(collections, col) ? collections[col] : {});
  const no = () => false;

  return {
    mayGet: (col, id, data) => yes(() => (of(col).get || no)(id, data)),
    mayList: q => yes(() => (of(q.col).list || no)(q)),
    mayWrite: (w, before, after) => {
      const c = of(w.col);
      if (w.op === 'delete') return yes(() => (c.delete || no)(w.id, before));
      if (c.write) return yes(() => c.write(w.id, before, after));
      return before ? yes(() => (c.update || no)(w.id, before, after)) : yes(() => (c.create || no)(w.id, after));
    }
  };
}
