import assert from 'node:assert/strict';
import test from 'node:test';
import type { CallRecord } from '../shared/constants.ts';
import { buildCentralDashboardPayload } from './centralEngine.ts';
import { DEFAULT_SETTINGS } from './db.ts';
import { buildFrtAcdDrilldownPayload, computeFrtAcdData } from './frtAcdEngine.ts';
import { filterRecords } from './recoveryEngine.ts';

function makeRecord(overrides: Partial<CallRecord> & { uid: string; timestampIso: string }): CallRecord {
  return {
    importBatchId: 'BATCH-FRT-ACD',
    event: 'Call',
    callType: 'Incoming',
    status: 'Connected',
    phoneRaw: '9876543210',
    phoneNormalized: '9876543210',
    contactName: 'Pet Parent',
    country: 'India',
    state: 'Delhi',
    durationSeconds: 0,
    userDetail: 'Harsh Sharma ext. 15 (received)',
    agentRaw: 'Harsh Sharma',
    agentCanonical: 'Harsh Sharma',
    isUnmappedAgent: false,
    department: 'OPD',
    logSource: 'MyOperator',
    note: '',
    sourceKind: 'call_record',
    leadOwnerRaw: '',
    connectedDateIso: null,
    connectedStatusRaw: '',
    connectedByRaw: '',
    createdAt: overrides.timestampIso,
    ...overrides,
  };
}

test('FRT: exact calculation ignores missed/unsuccessful callbacks/voicemail and excludes unanswered from average', () => {
  const baseDate = '2026-12-20';
  const records: CallRecord[] = [
    // Customer 1: Missed at 04:30 UTC (10:00 IST), unsuccessful callback at 04:32 UTC, voicemail at 04:33 UTC,
    // second missed at 04:34 UTC, FIRST qualifying outbound connected callback at 04:35 UTC => FRT = 5 min (300s)
    makeRecord({
      uid: 'F1',
      timestampIso: `${baseDate}T04:30:00.000Z`,
      phoneNormalized: '9000000001',
      phoneRaw: '9000000001',
      callType: 'Incoming',
      status: 'Missed',
      durationSeconds: 25,
      userDetail: 'Himanshi Saini ext. 30 (missed)',
      agentRaw: 'Himanshi Saini',
      agentCanonical: 'Himanshi Saini',
    }),
    makeRecord({
      uid: 'F2',
      timestampIso: `${baseDate}T04:32:00.000Z`,
      phoneNormalized: '9000000001',
      phoneRaw: '9000000001',
      callType: 'Outgoing',
      status: 'Missed',
      durationSeconds: 18,
      userDetail: 'Alisha (missed)',
      agentRaw: 'Alisha',
      agentCanonical: 'Alisha',
    }),
    makeRecord({
      uid: 'F3',
      timestampIso: `${baseDate}T04:33:00.000Z`,
      phoneNormalized: '9000000001',
      phoneRaw: '9000000001',
      callType: 'Incoming',
      status: 'Voicemail',
      durationSeconds: 47,
      userDetail: 'Alisha (missed)',
      agentRaw: 'Alisha',
      agentCanonical: 'Alisha',
    }),
    makeRecord({
      uid: 'F4',
      timestampIso: `${baseDate}T04:34:00.000Z`,
      phoneNormalized: '9000000001',
      phoneRaw: '9000000001',
      callType: 'Incoming',
      status: 'Missed',
      durationSeconds: 10,
      userDetail: 'Alisha (missed)',
      agentRaw: 'Alisha',
      agentCanonical: 'Alisha',
    }),
    makeRecord({
      uid: 'F5',
      timestampIso: `${baseDate}T04:35:00.000Z`,
      phoneNormalized: '9000000001',
      phoneRaw: '9000000001',
      callType: 'Outgoing',
      status: 'Connected',
      durationSeconds: 180,
      userDetail: 'Harsh Sharma ext. 15 (connected)',
      agentRaw: 'Harsh Sharma',
      agentCanonical: 'Harsh Sharma',
    }),
    // Customer 2: Missed at 05:00 UTC, first qualifying INBOUND received at 05:10 UTC => FRT = 10 min (600s)
    makeRecord({
      uid: 'F6',
      timestampIso: `${baseDate}T05:00:00.000Z`,
      phoneNormalized: '9000000002',
      phoneRaw: '9000000002',
      callType: 'Incoming',
      status: 'Missed',
      durationSeconds: 15,
      userDetail: 'Payal Saini (missed)',
      agentRaw: 'Payal Saini',
      agentCanonical: 'Payal Saini',
    }),
    makeRecord({
      uid: 'F7',
      timestampIso: `${baseDate}T05:10:00.000Z`,
      phoneNormalized: '9000000002',
      phoneRaw: '9000000002',
      callType: 'Incoming',
      status: 'Connected',
      durationSeconds: 300,
      userDetail: 'Alisha (received)',
      agentRaw: 'Alisha',
      agentCanonical: 'Alisha',
    }),
    // Customer 3: Missed at 06:00 UTC, never answered => MUST be excluded from average and counted separately
    makeRecord({
      uid: 'F8',
      timestampIso: `${baseDate}T06:00:00.000Z`,
      phoneNormalized: '9000000003',
      phoneRaw: '9000000003',
      callType: 'Incoming',
      status: 'Missed',
      durationSeconds: 20,
      userDetail: 'Muskan (missed)',
      agentRaw: 'Muskan',
      agentCanonical: 'Muskan',
    }),
  ];

  const { payload, frtRows } = computeFrtAcdData(records, records, []);
  const s = payload.summary;

  assert.equal(s.totalEnquiries, 3);
  assert.equal(s.eligibleRespondedEnquiries, 2);
  assert.equal(s.inboundRespondedEnquiries, 1);
  assert.equal(s.callbackRespondedEnquiries, 1);
  assert.equal(s.unansweredEnquiries, 1);
  // (300 + 600) / 2 = 450s (7m 30s)
  assert.equal(s.totalFrtSeconds, 900);
  assert.equal(s.avgFrtSeconds, 450);
  assert.equal(s.avgFrtMinutes, 7.5);
  assert.equal(s.frtAvailable, true);
  assert.equal(payload.reconciliationAllPassed, true);

  // Verify original enquiry agent preserved and firstResponseAgent attributed cleanly
  const cust1 = frtRows.find((r) => r.phoneNormalized === '9000000001')!;
  assert.equal(cust1.enquiryReceivedAgent, 'Himanshi Saini');
  assert.equal(cust1.firstResponseAgent, 'Harsh Sharma');
  assert.equal(cust1.frtSeconds, 300);
  assert.equal(cust1.responseChannel, 'outbound_callback');
  assert.equal(cust1.missedEventsCount, 2);

  const cust3 = frtRows.find((r) => r.phoneNormalized === '9000000003')!;
  assert.equal(cust3.responseStatus, 'Unanswered');
  assert.equal(cust3.firstResponseAgent, null);
  assert.equal(cust3.frtSeconds, null);
});

test('FRT: finds qualifying response occurring after the selected date period', () => {
  const periodRecords: CallRecord[] = [
    makeRecord({
      uid: 'P1',
      timestampIso: '2026-12-20T18:00:00.000Z', // 23:30 IST on Dec 20
      phoneNormalized: '9111111111',
      phoneRaw: '9111111111',
      callType: 'Incoming',
      status: 'Missed',
      durationSeconds: 12,
      userDetail: 'Alisha (missed)',
      agentRaw: 'Alisha',
      agentCanonical: 'Alisha',
    }),
  ];
  const allRecords: CallRecord[] = [
    ...periodRecords,
    makeRecord({
      uid: 'P2',
      timestampIso: '2026-12-20T18:45:00.000Z', // 00:15 IST on Dec 21
      phoneNormalized: '9111111111',
      phoneRaw: '9111111111',
      callType: 'Outgoing',
      status: 'Connected',
      durationSeconds: 120,
      userDetail: 'Inderjeet (connected)',
      agentRaw: 'Inderjeet',
      agentCanonical: 'Inderjeet',
    }),
  ];

  const { payload } = computeFrtAcdData(periodRecords, allRecords, []);
  assert.equal(payload.summary.eligibleRespondedEnquiries, 1);
  assert.equal(payload.summary.unansweredEnquiries, 0);
  assert.equal(payload.summary.avgFrtSeconds, 2700); // 45 minutes
});

test('ACD: includes only connected calls with duration > 0, excludes missed/voicemail/zero, deduplicates multi-leg rollovers', () => {
  const baseDate = '2026-12-20';
  const records: CallRecord[] = [
    // Connected 3 min (180s) — Incoming
    makeRecord({
      uid: 'A1',
      timestampIso: `${baseDate}T04:00:00.000Z`,
      phoneNormalized: '9000000011',
      phoneRaw: '9000000011',
      callType: 'Incoming',
      status: 'Connected',
      durationSeconds: 180,
      userDetail: 'Himanshi Saini ext. 30 (missed) | Harsh Sharma ext. 15 (received)',
    }),
    // Connected 5 min (300s) — Outgoing
    makeRecord({
      uid: 'A2',
      timestampIso: `${baseDate}T04:10:00.000Z`,
      phoneNormalized: '9000000012',
      phoneRaw: '9000000012',
      callType: 'Outgoing',
      status: 'Connected',
      durationSeconds: 300,
      userDetail: 'Alisha (connected)',
      agentRaw: 'Alisha',
      agentCanonical: 'Alisha',
    }),
    // Connected 7 min (420s) — Incoming
    makeRecord({
      uid: 'A3',
      timestampIso: `${baseDate}T04:20:00.000Z`,
      phoneNormalized: '9000000013',
      phoneRaw: '9000000013',
      callType: 'Incoming',
      status: 'Connected',
      durationSeconds: 420,
      userDetail: 'Alisha (received)',
      agentRaw: 'Alisha',
      agentCanonical: 'Alisha',
    }),
    // Duplicate UID of A1 (must NOT double count!)
    makeRecord({
      uid: 'A1',
      timestampIso: `${baseDate}T04:00:00.000Z`,
      phoneNormalized: '9000000011',
      phoneRaw: '9000000011',
      callType: 'Incoming',
      status: 'Connected',
      durationSeconds: 180,
      userDetail: 'Harsh Sharma ext. 15 (received)',
    }),
    // Connected with zero duration (must be excluded without inventing duration!)
    makeRecord({
      uid: 'A4',
      timestampIso: `${baseDate}T04:30:00.000Z`,
      phoneNormalized: '9000000014',
      phoneRaw: '9000000014',
      callType: 'Incoming',
      status: 'Connected',
      durationSeconds: 0,
      userDetail: 'Alisha (received)',
    }),
    // Missed call with ring duration (MUST be excluded!)
    makeRecord({
      uid: 'A5',
      timestampIso: `${baseDate}T04:40:00.000Z`,
      phoneNormalized: '9000000015',
      phoneRaw: '9000000015',
      callType: 'Incoming',
      status: 'Missed',
      durationSeconds: 765,
      userDetail: 'Alisha (missed)',
    }),
    // Voicemail (MUST be excluded!)
    makeRecord({
      uid: 'A6',
      timestampIso: `${baseDate}T04:50:00.000Z`,
      phoneNormalized: '9000000016',
      phoneRaw: '9000000016',
      callType: 'Incoming',
      status: 'Voicemail',
      durationSeconds: 47,
      userDetail: 'Alisha (missed)',
    }),
  ];

  const { payload } = computeFrtAcdData(records, records, []);
  const s = payload.summary;

  // (180 + 300 + 420) / 3 = 300s (5 minutes exact)
  assert.equal(s.totalConnectedCalls, 3);
  assert.equal(s.incomingConnectedCalls, 2);
  assert.equal(s.outgoingConnectedCalls, 1);
  assert.equal(s.totalConnectedDurationSeconds, 900);
  assert.equal(s.avgAcdSeconds, 300);
  assert.equal(s.avgAcdMinutes, 5);
  assert.equal(s.connectedCallsMissingDuration, 1);
  assert.equal(s.excludedNonConnectedCalls, 2);
  assert.equal(payload.reconciliationAllPassed, true);

  // Verify rollover credited ONLY connecting leg (Harsh Sharma), NOT missed leg (Himanshi Saini)
  const harsh = payload.agentRows.find((r) => r.agentName === 'Harsh Sharma')!;
  const himanshi = payload.agentRows.find((r) => r.agentName === 'Himanshi Saini')!;
  const alisha = payload.agentRows.find((r) => r.agentName === 'Alisha')!;
  assert.equal(harsh.connectedCalls, 1);
  assert.equal(harsh.totalConnectedDurationSeconds, 180);
  assert.equal(himanshi.connectedCalls, 0);
  assert.equal(alisha.connectedCalls, 2);
  assert.equal(alisha.totalConnectedDurationSeconds, 720);
  assert.equal(alisha.avgAcdSeconds, 360);
});

test('Data Not Available returned cleanly when no qualifying FRT or ACD records exist', () => {
  const { payload } = computeFrtAcdData([], [], []);
  assert.equal(payload.summary.frtAvailable, false);
  assert.equal(payload.summary.avgFrtSeconds, null);
  assert.ok(payload.summary.frtUnavailableReason && payload.summary.frtUnavailableReason.length > 0);
  assert.equal(payload.summary.acdAvailable, false);
  assert.equal(payload.summary.avgAcdSeconds, null);
  assert.ok(payload.summary.acdUnavailableReason && payload.summary.acdUnavailableReason.length > 0);
});

test('CentralDashboardPayload reconciliation, daily === hourly, and drill-down filtering match strictly', () => {
  const records: CallRecord[] = [
    makeRecord({
      uid: 'R1',
      timestampIso: '2026-12-20T05:00:00.000Z',
      phoneNormalized: '9222222221',
      phoneRaw: '9222222221',
      callType: 'Incoming',
      status: 'Missed',
      durationSeconds: 15,
      userDetail: 'Payal Saini (missed)',
      agentRaw: 'Payal Saini',
      agentCanonical: 'Payal Saini',
    }),
    makeRecord({
      uid: 'R2',
      timestampIso: '2026-12-20T05:04:00.000Z',
      phoneNormalized: '9222222221',
      phoneRaw: '9222222221',
      callType: 'Outgoing',
      status: 'Connected',
      durationSeconds: 240,
      userDetail: 'Harsh Sharma ext. 15 (connected)',
      agentRaw: 'Harsh Sharma',
      agentCanonical: 'Harsh Sharma',
    }),
    makeRecord({
      uid: 'R3',
      timestampIso: '2026-12-21T06:00:00.000Z',
      phoneNormalized: '9222222222',
      phoneRaw: '9222222222',
      callType: 'Incoming',
      status: 'Connected',
      durationSeconds: 120,
      userDetail: 'Unmapped Person (received)',
      agentRaw: 'Unmapped Person',
      agentCanonical: null,
      isUnmappedAgent: true,
    }),
  ];

  const central = buildCentralDashboardPayload(records, [], [], DEFAULT_SETTINGS, {});
  assert.equal(central.frtAcd.reconciliationAllPassed, true);
  assert.equal(central.frtAcd.dailyTotalsMatchHourly, true);
  assert.equal(central.frtAcd.summary.totalConnectedCalls, 2);
  assert.equal(central.frtAcd.summary.totalConnectedDurationSeconds, 360);
  assert.equal(central.frtAcd.summary.avgAcdSeconds, 180);

  // Drill-down for Harsh Sharma FRT matches table row count
  const dec20Only = filterRecords(records, { startDate: '2026-12-20', endDate: '2026-12-20' });
  const frtDrill = buildFrtAcdDrilldownPayload(
    dec20Only,
    records,
    [],
    { startDate: '2026-12-20', endDate: '2026-12-20' },
    { metric: 'frt', agent: 'Harsh Sharma', responseStatus: 'responded' }
  );
  assert.equal(frtDrill.total, 1);
  assert.equal(frtDrill.frtRows[0].frtSeconds, 240);
  assert.equal(frtDrill.reconciliation.passed, true);

  // Drill-down for Unassigned ACD matches Unassigned row
  const acdDrill = buildFrtAcdDrilldownPayload(
    records,
    records,
    [],
    {},
    { metric: 'acd', agent: 'Unassigned', callDirection: 'incoming' }
  );
  assert.equal(acdDrill.total, 1);
  assert.equal(acdDrill.acdRows[0].durationSeconds, 120);
  assert.equal(acdDrill.reconciliation.passed, true);
});
