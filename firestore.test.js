import { test, describe, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, getCountFromServer, query, where, limit } = require('firebase/firestore');


let testEnv;
const TODAY_ISO = new Date().toISOString().slice(0, 10);

async function seedIdentity(employeeId, uid, role, assignedFloor, accountStatus = 'APPROVED') {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'auth_bindings', uid), {
      employeeId,
      firebaseUid: uid,
      boundAtMillis: Date.now(),
    });
    await setDoc(doc(db, 'users', employeeId), {
      employeeId,
      name: `User ${employeeId}`,
      department: 'Production',
      role,
      assignedFloor,
      accountStatus,
      firebaseUid: uid,
      passwordHash: 'hash_abc',
      passwordSalt: 'salt_abc',
    });
  });
}

describe('NFL LIVE Firestore Security Rules (Tier 1)', () => {
  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'nfl-live-security-test',
      firestore: {
        rules: readFileSync('firestore.rules', 'utf8'),
      },
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  test('1. Unauthenticated reads and writes are rejected across all collections', async () => {
    await seedIdentity('1015198', 'uid_admin', 'ADMIN', 'All Floor', 'APPROVED');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'production_entries', 'PROD_1'), {
        lineId: 'Sew-1_L1',
        floor: 'Sew-1',
        date: TODAY_ISO,
        hourSlot: '08:00-09:00',
        outputQty: 120,
        timestampMillis: Date.now(),
      });
    });

    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(unauthedDb, 'users', '1015198')));
    await assertFails(getDocs(collection(unauthedDb, 'users')));
    await assertFails(getDoc(doc(unauthedDb, 'production_entries', 'PROD_1')));
    await assertFails(
      setDoc(doc(unauthedDb, 'production_entries', 'PROD_2'), {
        lineId: 'Sew-1_L1',
        floor: 'Sew-1',
        date: TODAY_ISO,
        hourSlot: '09:00-10:00',
        outputQty: 110,
      })
    );
    await assertFails(deleteDoc(doc(unauthedDb, 'production_entries', 'PROD_1')));
    await assertFails(getDocs(collection(unauthedDb, 'quality_entries')));
    await assertFails(getDocs(collection(unauthedDb, 'factory_alerts')));
    await assertFails(getDocs(collection(unauthedDb, 'daily_setups')));
    await assertFails(getDocs(collection(unauthedDb, 'monthly_targets')));
    await assertFails(getDocs(collection(unauthedDb, 'weekly_quality')));
  });

  test('2. Non-admin employee cannot self-approve, self-promote to ADMIN, or read other users', async () => {
    await seedIdentity('1015198', 'uid_admin', 'ADMIN', 'All Floor', 'APPROVED');

    // New user registers as PENDING_APPROVAL
    const pendingDb = testEnv.authenticatedContext('uid_emp_2001').firestore();
    // Attempting to register directly as ADMIN or APPROVED must fail
    await assertFails(
      setDoc(doc(pendingDb, 'users', '2001'), {
        employeeId: '2001',
        name: 'Rogue User',
        department: 'Sewing',
        role: 'ADMIN',
        assignedFloor: 'All Floor',
        accountStatus: 'PENDING_APPROVAL',
        firebaseUid: 'uid_emp_2001',
      })
    );
    await assertFails(
      setDoc(doc(pendingDb, 'users', '2001'), {
        employeeId: '2001',
        name: 'Rogue User',
        department: 'Sewing',
        role: 'SUPERVISOR',
        assignedFloor: 'Sew-1',
        accountStatus: 'APPROVED',
        firebaseUid: 'uid_emp_2001',
      })
    );

    // Valid PENDING_APPROVAL registration succeeds
    await assertSucceeds(
      setDoc(doc(pendingDb, 'users', '2001'), {
        employeeId: '2001',
        name: 'Valid Supervisor',
        department: 'Sewing',
        role: 'SUPERVISOR',
        assignedFloor: 'Sew-1',
        accountStatus: 'PENDING_APPROVAL',
        firebaseUid: 'uid_emp_2001',
      })
    );

    // Only after the registration can the sign-in be linked to this Employee ID, and never to somebody else's
    await assertSucceeds(
      setDoc(doc(pendingDb, 'auth_bindings', 'uid_emp_2001'), {
        employeeId: '2001',
        firebaseUid: 'uid_emp_2001',
        boundAtMillis: Date.now(),
      })
    );
    await assertFails(
      setDoc(doc(pendingDb, 'auth_bindings', 'uid_emp_2001'), {
        employeeId: '1015198',
        firebaseUid: 'uid_emp_2001',
        boundAtMillis: Date.now(),
      })
    );

    // Pending user can create their own registration_requests doc
    await assertSucceeds(
      setDoc(doc(pendingDb, 'registration_requests', 'REQ_EMP_2001'), {
        requestId: 'REQ_EMP_2001',
        employeeId: '2001',
        name: 'Valid Supervisor',
        requestedRole: 'SUPERVISOR',
        assignedFloor: 'Sew-1',
        department: 'Sewing',
        status: 'PENDING',
        requestedByUid: 'uid_emp_2001',
        createdAtMillis: Date.now(),
      })
    );

    // Pending user cannot approve their own registration request or user record
    await assertFails(
      updateDoc(doc(pendingDb, 'registration_requests', 'REQ_EMP_2001'), {
        status: 'APPROVED',
      })
    );
    await assertFails(
      updateDoc(doc(pendingDb, 'users', '2001'), {
        accountStatus: 'APPROVED',
      })
    );
    // Pending user cannot read Admin's profile or list users
    await assertFails(getDoc(doc(pendingDb, 'users', '1015198')));
    await assertFails(getDocs(collection(pendingDb, 'users')));
    // Pending user cannot read production data before approval
    await assertFails(getDocs(collection(pendingDb, 'production_entries')));
  });

  test('3. Unapproved Smart TV cannot read factory data or approve itself; approved TV can read only', async () => {
    await seedIdentity('1015198', 'uid_admin', 'ADMIN', 'All Floor', 'APPROVED');
    await seedIdentity('TV-SEW1-01', 'uid_tv_1', 'TV_VIEWER', 'Sew-1', 'PENDING_APPROVAL');

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'production_entries', 'PROD_SEW1'), {
        lineId: 'Sew-1_L1',
        floor: 'Sew-1',
        date: TODAY_ISO,
        hourSlot: '08:00-09:00',
        outputQty: 135,
        timestampMillis: Date.now(),
      });
    });

    const tvDb = testEnv.authenticatedContext('uid_tv_1').firestore();

    // Unapproved TV can submit device approval request
    await assertSucceeds(
      setDoc(doc(tvDb, 'device_approval_requests', 'REQ_TV_1'), {
        requestId: 'REQ_TV_1',
        deviceId: 'TV-SEW1-01',
        deviceName: 'Sew-1 Main Display',
        requestedFloor: 'Sew-1',
        status: 'PENDING',
        requestedByUid: 'uid_tv_1',
        createdAtMillis: Date.now(),
      })
    );

    // Unapproved TV cannot approve its own device request or read production data
    await assertFails(
      updateDoc(doc(tvDb, 'device_approval_requests', 'REQ_TV_1'), {
        status: 'APPROVED',
      })
    );
    await assertFails(getDoc(doc(tvDb, 'production_entries', 'PROD_SEW1')));

    // Admin approves the TV device
    const adminDb = testEnv.authenticatedContext('uid_admin').firestore();
    await assertSucceeds(
      updateDoc(doc(adminDb, 'device_approval_requests', 'REQ_TV_1'), {
        status: 'APPROVED',
        processedByAdminId: '1015198',
      })
    );
    await assertSucceeds(
      updateDoc(doc(adminDb, 'users', 'TV-SEW1-01'), {
        accountStatus: 'APPROVED',
      })
    );

    // Approved TV can now read production data, but still cannot write or delete it
    await assertSucceeds(getDoc(doc(tvDb, 'production_entries', 'PROD_SEW1')));
    await assertFails(
      updateDoc(doc(tvDb, 'production_entries', 'PROD_SEW1'), {
        outputQty: 999,
      })
    );
    await assertFails(deleteDoc(doc(tvDb, 'production_entries', 'PROD_SEW1')));
  });

  test('4. Supervisor is restricted to assigned floor, current operational window, and allowed collections', async () => {
    await seedIdentity('SUP_SEW1', 'uid_sup_sew1', 'SUPERVISOR', 'Sew-1', 'APPROVED');
    const supDb = testEnv.authenticatedContext('uid_sup_sew1').firestore();
    const nowMillis = Date.now();

    // Allowed: create current-day production entry on assigned floor Sew-1
    await assertSucceeds(
      setDoc(doc(supDb, 'production_entries', 'PROD_SEW1_NOW'), {
        lineId: 'Sew-1_L1',
        floor: 'Sew-1',
        date: TODAY_ISO,
        hourSlot: '08:00-09:00',
        outputQty: 140,
        timestampMillis: nowMillis,
      })
    );

    // Denied: write production entry on unassigned floor Sew-2
    await assertFails(
      setDoc(doc(supDb, 'production_entries', 'PROD_SEW2_NOW'), {
        lineId: 'Sew-2_L1',
        floor: 'Sew-2',
        date: TODAY_ISO,
        hourSlot: '08:00-09:00',
        outputQty: 140,
        timestampMillis: nowMillis,
      })
    );

    // Denied: write quality entry (Supervisor is not QUALITY/ADMIN/IE/AUDITOR)
    await assertFails(
      setDoc(doc(supDb, 'quality_entries', 'QA_SEW1_NOW'), {
        lineId: 'Sew-1_L1',
        floor: 'Sew-1',
        date: TODAY_ISO,
        hourSlot: '08:00-09:00',
        checkedGarments: 100,
        timestampMillis: nowMillis,
      })
    );

    // Denied: write monthly_targets or weekly_quality
    await assertFails(
      setDoc(doc(supDb, 'monthly_targets', 'Sew-1'), {
        floor: 'Sew-1',
        monthlyTargetPcs: 50000,
      })
    );
    await assertFails(
      setDoc(doc(supDb, 'weekly_quality', '2026-W44'), {
        weekKey: '2026-W44',
        weekStartIso: TODAY_ISO,
      })
    );

    // Denied: edit historical production record (timestamp 5 days ago)
    const fiveDaysAgoMillis = nowMillis - 5 * 86400000;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'production_entries', 'PROD_SEW1_OLD'), {
        lineId: 'Sew-1_L1',
        floor: 'Sew-1',
        date: '2026-10-15',
        hourSlot: '08:00-09:00',
        outputQty: 100,
        timestampMillis: fiveDaysAgoMillis,
      });
    });

    await assertFails(
      updateDoc(doc(supDb, 'production_entries', 'PROD_SEW1_OLD'), {
        outputQty: 250,
      })
    );

    // Denied: delete production record
    await assertFails(deleteDoc(doc(supDb, 'production_entries', 'PROD_SEW1_NOW')));
  });

  test('5. Quality inspector can write quality_entries on assigned floor only, and Admin has full governance', async () => {
    await seedIdentity('QA_SEW2', 'uid_qa_sew2', 'QUALITY', 'Sew-2', 'APPROVED');
    await seedIdentity('1015198', 'uid_admin', 'ADMIN', 'All Floor', 'APPROVED');

    const qaDb = testEnv.authenticatedContext('uid_qa_sew2').firestore();
    const adminDb = testEnv.authenticatedContext('uid_admin').firestore();
    const nowMillis = Date.now();

    // Quality inspector allowed on Sew-2 quality_entries
    await assertSucceeds(
      setDoc(doc(qaDb, 'quality_entries', 'QA_SEW2_1'), {
        lineId: 'Sew-2_L1',
        floor: 'Sew-2',
        date: TODAY_ISO,
        hourSlot: '10:00-11:00',
        checkedGarments: 120,
        defectiveGarments: 4,
        timestampMillis: nowMillis,
      })
    );

    // Quality inspector denied on Sew-1 quality_entries and denied on production_entries
    await assertFails(
      setDoc(doc(qaDb, 'quality_entries', 'QA_SEW1_1'), {
        lineId: 'Sew-1_L1',
        floor: 'Sew-1',
        date: TODAY_ISO,
        hourSlot: '10:00-11:00',
        checkedGarments: 120,
        timestampMillis: nowMillis,
      })
    );
    await assertFails(
      setDoc(doc(qaDb, 'production_entries', 'PROD_SEW2_1'), {
        lineId: 'Sew-2_L1',
        floor: 'Sew-2',
        date: TODAY_ISO,
        hourSlot: '10:00-11:00',
        outputQty: 120,
        timestampMillis: nowMillis,
      })
    );

    // Admin allowed to update monthly_targets, weekly_quality, and delete operational entries
    await assertSucceeds(
      setDoc(doc(adminDb, 'monthly_targets', 'Sew-2'), {
        floor: 'Sew-2',
        monthlyTargetPcs: 180000,
        workingDays: 26,
      })
    );
    await assertSucceeds(
      setDoc(doc(adminDb, 'weekly_quality', '2026-W44'), {
        weekKey: '2026-W44',
        weekStartIso: TODAY_ISO,
        bsOqlPercent: 1.2,
        nflAqcPercent: 1.5,
      })
    );
    await assertSucceeds(deleteDoc(doc(adminDb, 'quality_entries', 'QA_SEW2_1')));

    // Initial Admin 1015198 cannot be deleted or demoted even by Admin
    await assertFails(deleteDoc(doc(adminDb, 'users', '1015198')));
    await assertFails(
      updateDoc(doc(adminDb, 'users', '1015198'), {
        role: 'SUPERVISOR',
      })
    );
  });

  test('6. Operator list: approved people read it, only Admin and IE change it', async () => {
    await seedIdentity('1015198', 'uid_admin', 'ADMIN', 'All Floor');
    await seedIdentity('2001', 'uid_ie', 'IE', 'Sew-2');
    await seedIdentity('2002', 'uid_quality', 'QUALITY_REPORTER', 'Sew-2');
    await seedIdentity('2003', 'uid_new_ie', 'IE', 'Sew-2', 'PENDING_APPROVAL');
    const dbOf = uid => testEnv.authenticatedContext(uid).firestore();
    const list = { people: '1001\tTest Person\tNeck join', count: 1, updatedBy: 'Test', updatedAtMillis: Date.now() };
    const all = db => doc(db, 'operator_list', 'all');

    await assertSucceeds(setDoc(all(dbOf('uid_admin')), list));
    await assertSucceeds(setDoc(all(dbOf('uid_ie')), list));
    await assertSucceeds(getDoc(all(dbOf('uid_quality'))));

    await assertFails(setDoc(all(dbOf('uid_quality')), list));
    await assertFails(setDoc(all(dbOf('uid_new_ie')), list));
    await assertFails(getDoc(all(dbOf('uid_new_ie'))));
    await assertFails(getDoc(all(testEnv.unauthenticatedContext().firestore())));
    await assertFails(setDoc(all(dbOf('uid_admin')), { people: 5 }));
    await assertFails(setDoc(doc(dbOf('uid_admin'), 'operator_list', 'other'), list));
    await assertFails(deleteDoc(all(dbOf('uid_admin'))));
  });

  test('7. An approved person whose sign-in was never linked can link it alone; nobody can link to another person', async () => {
    await seedIdentity('3001', 'uid_3001', 'QUALITY_REPORTER', 'Sew 2');
    await seedIdentity('3002', 'uid_3002', 'IE', 'ALL');
    await testEnv.withSecurityRulesDisabled(async context => {
      await deleteDoc(doc(context.firestore(), 'auth_bindings', 'uid_3001'));
      // An old record that never signed in on the web
      await setDoc(doc(context.firestore(), 'users', 'qc'), { employeeId: 'qc', name: 'Old', role: 'ADMIN', assignedFloor: 'ALL', accountStatus: 'APPROVED' });
    });
    const own = testEnv.authenticatedContext('uid_3001').firestore();
    const bind = (db, uid, employeeId) => setDoc(doc(db, 'auth_bindings', uid), { uid, firebaseUid: uid, employeeId, boundAtMillis: Date.now() }, { merge: true });

    await assertSucceeds(getDoc(doc(own, 'users', '3001')));
    await assertFails(getDocs(collection(own, 'production_entries')));
    await assertFails(bind(own, 'uid_3001', '3002'));
    await assertFails(bind(own, 'uid_3001', 'qc'));
    await assertSucceeds(bind(own, 'uid_3001', '3001'));
    await assertSucceeds(getDocs(collection(own, 'production_entries')));
    await assertFails(updateDoc(doc(own, 'users', '3001'), { role: 'ADMIN' }));
    await assertFails(updateDoc(doc(own, 'users', '3001'), { firebaseUid: 'uid_other' }));
  });

  test('8. What the web app saves besides entries: line master, manpower, comments', async () => {
    await seedIdentity('1015198', 'uid_admin', 'ADMIN', 'All Floor');
    await seedIdentity('4001', 'uid_ie', 'IE', 'Sew 2');
    await seedIdentity('4002', 'uid_quality', 'QUALITY_REPORTER', 'Sew 2');
    const [admin, ie, quality] = ['uid_admin', 'uid_ie', 'uid_quality'].map(uid => testEnv.authenticatedContext(uid).firestore());
    const lines = { lines: [{ id: 'K1', floor: 'Sew 2', isActive: true, notes: '' }], updatedAt: Date.now() };
    const master = db => doc(db, 'app_settings', 'line_master');
    await assertSucceeds(setDoc(master(admin), lines, { merge: true }));
    await assertSucceeds(getDoc(master(quality)));
    await assertFails(setDoc(master(ie), lines, { merge: true }));
    await assertFails(setDoc(doc(admin, 'app_settings', 'other'), lines));
    await assertFails(getDoc(master(testEnv.unauthenticatedContext().firestore())));

    const people = { floor: 'Sew 2', date: TODAY_ISO, totalMachines: 100, machinesRunning: 90, operatorsPresent: 80, helpersPresent: 20, operatorsOnHandwork: 5 };
    await assertSucceeds(setDoc(doc(ie, 'floor_manpower', `Sew_2_${TODAY_ISO}`), people, { merge: true }));
    await assertFails(setDoc(doc(quality, 'floor_manpower', `Sew_2_${TODAY_ISO}`), people, { merge: true }));

    const comment = { id: 'c1', targetId: 'n1', authorId: '4002', text: 'On it', createdMillis: Date.now() };
    await assertSucceeds(setDoc(doc(quality, 'alert_comments', 'c1'), comment));
    await assertFails(setDoc(doc(ie, 'alert_comments', 'c2'), { ...comment, id: 'c2' }));
  });

  test('9. Correcting a saved hour, and modules the Admin gave to a person', async () => {
    const now = Date.now();
    const entry = { floor: 'Sew 1', lineId: 'A1', date: TODAY_ISO, hourSlot: '08:00 - 09:00', timestamp: now };
    const output = { ...entry, outputQty: 100 };
    const check = { ...entry, checkedGarments: 50 };
    const target = { floor: 'Sew 1', lineId: 'A1', date: TODAY_ISO, targetDailyPcs: 900 };
    const month = { floor: 'Sew 1', lineId: 'A1', monthYear: TODAY_ISO.slice(0, 7), updatedAt: now };
    const dbOf = uid => testEnv.authenticatedContext(uid).firestore();
    const save = (db, name, id, data) => setDoc(doc(db, name, id), data, { merge: true });
    await seedIdentity('5001', 'uid_reporter', 'PRODUCTION_REPORTER', 'Sew 1');
    await seedIdentity('5002', 'uid_quality', 'QUALITY_REPORTER', 'Sew 1');
    await seedIdentity('5003', 'uid_given', 'QUALITY_REPORTER', 'Sew 1');
    await seedIdentity('5004', 'uid_limited', 'PRODUCTION_REPORTER', 'Sew 1');
    await testEnv.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await updateDoc(doc(db, 'users', '5003'), { permissions: ['PRODUCTION', 'TARGET', 'MONTHLY', 'WEEKLY'] });
      await updateDoc(doc(db, 'users', '5004'), { permissions: ['PRODUCTION'], allowedLines: ['A2'] });
      await setDoc(doc(db, 'production_entries', 'old'), { ...output, timestamp: now - 3 * 86400000 });
    });

    const [reporter, quality, given, limited] = ['uid_reporter', 'uid_quality', 'uid_given', 'uid_limited'].map(dbOf);
    for (const outputQty of [100, 120]) await assertSucceeds(save(reporter, 'production_entries', 'p1', { ...output, outputQty }));
    for (const checkedGarments of [50, 60]) await assertSucceeds(save(quality, 'quality_entries', 'q1', { ...check, checkedGarments }));
    await assertFails(save(reporter, 'production_entries', 'old', output));
    await assertFails(save(reporter, 'production_entries', 'p1', { ...output, floor: 'Sew 2' }));
    await assertFails(save(quality, 'production_entries', 'p2', output));

    await assertSucceeds(save(given, 'production_entries', 'p3', output));
    await assertSucceeds(save(given, 'daily_setups', 't1', target));
    await assertSucceeds(save(given, 'monthly_targets', 'm1', month));
    await assertSucceeds(save(given, 'weekly_quality', 'w1', { weekKey: 'w1', weekStartIso: TODAY_ISO }));
    await assertFails(save(given, 'quality_entries', 'q2', check));
    await assertFails(save(quality, 'monthly_targets', 'm2', month));

    await assertFails(save(limited, 'production_entries', 'p4', output));
    await assertSucceeds(save(limited, 'production_entries', 'p5', { ...output, lineId: 'A2' }));
    await assertFails(save(limited, 'daily_setups', 't2', { ...target, lineId: 'A2' }));
  });

  test('10. The old Android app cannot read the whole database at every start, the website reads as before', async () => {
    await seedIdentity('7010', 'uid_ie10', 'IE', 'All Floor');
    const db = testEnv.authenticatedContext('uid_ie10', { email: '7010@staff.nfl-live.app' }).firestore();
    for (const name of ['production_entries', 'quality_entries', 'daily_setups', 'alert_comments']) {
      await assertFails(getDocs(query(collection(db, name), limit(2000))));
      await assertFails(getDocs(query(collection(db, name), limit(600))));
      await assertSucceeds(getDocs(query(collection(db, name), limit(200))));
      await assertSucceeds(getDocs(query(collection(db, name), where('date', '==', TODAY_ISO))));
      await assertSucceeds(getCountFromServer(query(collection(db, name), where('timestamp', '>', 1))));
    }
    await assertSucceeds(getDocs(query(collection(db, 'monthly_targets'), limit(500))));
  });

  test('11. Finishing people save for the sewing floors, not for other departments', async () => {
    await seedIdentity('7011', 'uid_fq', 'QUALITY_REPORTER', 'Finishing');
    await seedIdentity('7012', 'uid_fs', 'SUPERVISOR', 'Finishing');
    const quality = testEnv.authenticatedContext('uid_fq').firestore();
    const supervisor = testEnv.authenticatedContext('uid_fs').firestore();
    const base = { lineId: 'K1', date: TODAY_ISO, hourSlot: '08:00 - 09:00', timestamp: Date.now() };
    const check = { ...base, checkedGarments: 50, defectiveGarments: 1 };
    for (const floor of ['Sew 1', 'Sew 2', 'Sew 3']) {
      const ref = doc(quality, 'quality_entries', `q ${floor}`);
      await assertSucceeds(setDoc(ref, { ...check, floor }));
      await assertSucceeds(setDoc(ref, { ...check, floor, checkedGarments: 60 }));
      await assertSucceeds(setDoc(doc(supervisor, 'production_entries', `p ${floor}`), { ...base, floor, lineId: 'IRON-2', outputQty: 30 }));
    }
    const npt = { id: 'n', lineId: 'K1', floor: 'Sew 2', startTimeMillis: Date.now(), status: 'OPEN' };
    await assertSucceeds(setDoc(doc(quality, 'factory_alerts', 'n'), npt));
    await assertSucceeds(setDoc(doc(quality, 'factory_alerts', 'n'), { ...npt, status: 'RESOLVED' }));
    await assertFails(setDoc(doc(quality, 'quality_entries', 'q cut'), { ...check, floor: 'Cutting' }));
    await assertFails(setDoc(doc(quality, 'production_entries', 'p x'), { ...base, floor: 'Sew 2', outputQty: 30 }));
    await assertFails(setDoc(doc(quality, 'quality_entries', 'q old'), { ...check, floor: 'Sew 2', date: '2026-01-05', timestamp: Date.parse('2026-01-05') }));
  });
});
