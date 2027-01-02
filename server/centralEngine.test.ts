import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { CallRecord, ImportBatch } from '../shared/constants.ts';
import { buildCentralDashboardPayload } from './centralEngine.ts';
import { DEFAULT_SETTINGS, deleteImportBatchFromMemory } from './db.ts';

function makeRecord(overrides: Partial<CallRecord> & { uid: string; timestampIso: string }): CallRecord {
  return {
    importBatchId: 'BATCH-A',
    event: 'Missed Call',
    callType: 'incoming',
    status: 'missed',
    phoneRaw: '9876543210',
    phoneNormalized: '9876543210',
    contactName: 'Test Caller',
    country: 'India',
    state: 'Delhi',
    durationSeconds: 0,
    userDetail: 'Himanshi Saini ext. 30',
    agentRaw: 'Himanshi Saini',
    agentCanonical: 'Himanshi Saini',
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

test('Central engine: 10 call events / 3 missed / 1 connected reconciles strictly', () => {
  const baseDate = '2026-12-20';
  const records: CallRecord[] = [
    // Customer 1: 3 missed + 1 connected = 4 events
    makeRecord({ uid: 'E1', timestampIso: `${baseDate}T04:00:00.000Z`, phoneNormalized: '9000000001', phoneRaw: '9000000001', userDetail: 'Himanshi Saini (missed)', status: 'missed' }),
    makeRecord({ uid: 'E2', timestampIso: `${baseDate}T04:02:00.000Z`, phoneNormalized: '9000000001', phoneRaw: '9000000001', userDetail: 'Harsh Sharma (missed)', status: 'missed' }),
    makeRecord({ uid: 'E3', timestampIso: `${baseDate}T04:04:00.000Z`, phoneNormalized: '9000000001', phoneRaw: '9000000001', userDetail: 'Himanshi Saini (missed)', status: 'missed' }),
    makeRecord({ uid: 'E4', timestampIso: `${baseDate}T04:07:00.000Z`, phoneNormalized: '9000000001', phoneRaw: '9000000001', callType: 'outgoing', event: 'Outgoing Call', status: 'connected', durationSeconds: 90, userDetail: 'Alisha (received)' }),
    // 6 additional received incoming calls from other customers (no missed events)
    makeRecord({ uid: 'E5', timestampIso: `${baseDate}T05:00:00.000Z`, phoneNormalized: '9000000002', phoneRaw: '9000000002', status: 'connected', event: 'Received', durationSeconds: 30, userDetail: 'Alisha (received)' }),
    makeRecord({ uid: 'E6', timestampIso: `${baseDate}T05:05:00.000Z`, phoneNormalized: '9000000003', phoneRaw: '9000000003', status: 'connected', event: 'Received', durationSeconds: 30, userDetail: 'Alisha (received)' }),
    makeRecord({ uid: 'E7', timestampIso: `${baseDate}T05:10:00.000Z`, phoneNormalized: '9000000004', phoneRaw: '9000000004', status: 'connected', event: 'Received', durationSeconds: 30, userDetail: 'Inderjeet (received)' }),
    makeRecord({ uid: 'E8', timestampIso: `${baseDate}T05:15:00.000Z`, phoneNormalized: '9000000005', phoneRaw: '9000000005', status: 'connected', event: 'Received', durationSeconds: 30, userDetail: 'Payal Saini (received)' }),
    makeRecord({ uid: 'E9', timestampIso: `${baseDate}T05:20:00.000Z`, phoneNormalized: '9000000006', phoneRaw: '9000000006', status: 'connected', event: 'Received', durationSeconds: 30, userDetail: 'External Vendor (received)', agentCanonical: null, agentRaw: 'External Vendor', isUnmappedAgent: true }),
    makeRecord({ uid: 'E10', timestampIso: `${baseDate}T05:25:00.000Z`, phoneNormalized: '9000000007', phoneRaw: '9000000007', status: 'connected', event: 'Received', durationSeconds: 30, userDetail: '', agentCanonical: null, agentRaw: '' }),
  ];

  const payload = buildCentralDashboardPayload(
    records,
    [],
    [],
    DEFAULT_SETTINGS,
    { startDate: baseDate, endDate: baseDate },
    Date.parse('2026-12-22T00:00:00.000Z')
  );

  // Comparison checks
  const totalRow = payload.comparisonRows.find((r) => r.metric === 'Total Calls')!;
  const missedRow = payload.comparisonRows.find((r) => r.metric === 'Missed Calls')!;
  assert.equal(totalRow.eventWise, 10);
  assert.equal(totalRow.actualUnique, 7);
  assert.equal(missedRow.eventWise, 3);
  assert.equal(missedRow.actualUnique, 1);

  assert.equal(payload.recoverySummary.actualUniqueMissed, 1);
  assert.equal(payload.recoverySummary.recoveredUnique, 1);
  assert.equal(payload.recoverySummary.lostUnique, 0);

  // Single-agent unique customer attribution: Customer 1's earliest missed was Himanshi Saini (not Harsh Sharma!)
  const himanshi = payload.agentReconciliationRows.find((a) => a.agentName === 'Himanshi Saini')!;
  const harsh = payload.agentReconciliationRows.find((a) => a.agentName === 'Harsh Sharma')!;
  const alisha = payload.agentReconciliationRows.find((a) => a.agentName === 'Alisha')!;
  const unassigned = payload.agentReconciliationRows.find((a) => a.isUnassignedRow)!;

  assert.equal(himanshi.eventWiseMissedCalls, 2);
  assert.equal(himanshi.actualUniqueMissedCustomers, 1);
  assert.equal(himanshi.recoveredUniqueCustomers, 1);
  assert.equal(harsh.eventWiseMissedCalls, 1);
  assert.equal(harsh.actualUniqueMissedCustomers, 0); // Must NOT double-count unique customer!
  assert.equal(unassigned.totalCallEvents, 2); // External Vendor + blank

  // Cross-agent recovery tracking: Missed by Himanshi, recovered by Alisha in 7 min
  const alishaRec = payload.recoveryAgentRows.find((a) => a.agentName === 'Alisha')!;
  const himanshiRec = payload.recoveryAgentRows.find((a) => a.agentName === 'Himanshi Saini')!;
  assert.equal(himanshiRec.missedCustomersOwned, 1);
  assert.equal(himanshiRec.recoveredAsRecoveryAgent, 0);
  assert.equal(alishaRec.recoveredAsRecoveryAgent, 1);
  assert.equal(alishaRec.rec5, 0); // 7m is not within 5m
  assert.equal(alishaRec.rec10, 1); // 7m IS within 10m
  assert.equal(alisha.totalCallEvents, 3);

  // All 9 automated reconciliation checks + daily === hourly must pass
  assert.equal(payload.dailyTotalsMatchHourly, true);
  assert.equal(payload.reconciliationAllPassed, true);
  assert.equal(payload.reconciliationChecks.length, 9);
  assert.equal(payload.recoverySummary.inboundRecoveredCount, 0);
  assert.equal(payload.recoverySummary.outboundCallbackRecoveredCount, 1);
  assert.equal(alishaRec.customersSubsequentlyReceived, 0);
  assert.equal(alishaRec.customersRecoveredViaCallback, 1);
  assert.equal(payload.dataQualityDiagnostics.length, 9);
});

test('Central engine: post-period connected call recovers missed customer; failed callback does not', () => {
  const records: CallRecord[] = [
    // Missed on Dec 20
    makeRecord({ uid: 'P1', timestampIso: '2026-12-20T10:00:00.000Z', phoneNormalized: '9111111111', phoneRaw: '9111111111', userDetail: 'Muskan (missed)' }),
    // Unsuccessful callback later on Dec 20 (must NOT recover!)
    makeRecord({ uid: 'P2', timestampIso: '2026-12-20T10:05:00.000Z', phoneNormalized: '9111111111', phoneRaw: '9111111111', callType: 'outgoing', event: 'Outgoing Call', status: 'no answer', durationSeconds: 0, userDetail: 'Muskan' }),
    // Connected call on Dec 21 (AFTER Dec 20 reporting period end!)
    makeRecord({ uid: 'P3', timestampIso: '2026-12-21T02:00:00.000Z', phoneNormalized: '9111111111', phoneRaw: '9111111111', callType: 'outgoing', event: 'Outgoing Call', status: 'connected', durationSeconds: 45, userDetail: 'Arjun Singh' }),
    // Second missed customer with ONLY failed callback -> must remain Lost
    makeRecord({ uid: 'P4', timestampIso: '2026-12-20T11:00:00.000Z', phoneNormalized: '9222222222', phoneRaw: '9222222222', userDetail: 'Muskan (missed)' }),
    makeRecord({ uid: 'P5', timestampIso: '2026-12-20T11:10:00.000Z', phoneNormalized: '9222222222', phoneRaw: '9222222222', callType: 'outgoing', event: 'Outgoing Call', status: 'failed', durationSeconds: 0, userDetail: 'Muskan' }),
  ];

  const payload = buildCentralDashboardPayload(
    records,
    [],
    [],
    DEFAULT_SETTINGS,
    { startDate: '2026-12-20', endDate: '2026-12-20' },
    Date.parse('2026-12-25T00:00:00.000Z')
  );

  assert.equal(payload.recoverySummary.actualUniqueMissed, 2);
  assert.equal(payload.recoverySummary.recoveredUnique, 1);
  assert.equal(payload.recoverySummary.lostUnique, 1);
  assert.equal(payload.recoverySummary.postPeriodRecoveredCount, 1);
  assert.equal(payload.recoverySummary.recoveryPct, 50);
  assert.equal(payload.recoverySummary.lostPct, 50);
  assert.equal(payload.reconciliationAllPassed, true);
});

test('SHA-256 fingerprint detects identical file content & batch deletion is strictly isolated', () => {
  const buf1 = Buffer.from('UID,From,Timestamp\n1,9876543210,20/12/2026 10:00:00');
  const buf2 = Buffer.from('UID,From,Timestamp\n1,9876543210,20/12/2026 10:00:00');
  const buf3 = Buffer.from('UID,From,Timestamp\n2,9876543211,20/12/2026 10:05:00');

  const fp1 = crypto.createHash('sha256').update(buf1).digest('hex');
  const fp2 = crypto.createHash('sha256').update(buf2).digest('hex');
  const fp3 = crypto.createHash('sha256').update(buf3).digest('hex');
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);

  const batches: ImportBatch[] = [
    { id: 'BATCH-A', fileName: 'a.csv', fileType: 'call_records', format: 'csv', totalRows: 2, importedRows: 2, duplicateRows: 0, invalidRows: 0, failedRows: 0, unmappedAgents: [], columnMapping: {}, notes: '', createdAt: '2026-12-20T00:00:00.000Z' },
    { id: 'BATCH-B', fileName: 'b.csv', fileType: 'call_records', format: 'csv', totalRows: 1, importedRows: 1, duplicateRows: 0, invalidRows: 0, failedRows: 0, unmappedAgents: [], columnMapping: {}, notes: '', createdAt: '2026-12-21T00:00:00.000Z' },
  ];
  const records: CallRecord[] = [
    makeRecord({ uid: 'A1', importBatchId: 'BATCH-A', timestampIso: '2026-12-20T04:00:00.000Z' }),
    makeRecord({ uid: 'A2', importBatchId: 'BATCH-A', timestampIso: '2026-12-20T04:05:00.000Z' }),
    makeRecord({ uid: 'B1', importBatchId: 'BATCH-B', timestampIso: '2026-12-21T04:00:00.000Z' }),
  ];

  const after = deleteImportBatchFromMemory(batches, records, 'BATCH-A');
  assert.equal(after.deletedRecords, 2);
  assert.deepEqual(after.batches.map((b) => b.id), ['BATCH-B']);
  assert.deepEqual(after.records.map((r) => r.uid), ['B1']);
});

test('Separate attribution: Missed Call Agent vs inbound Receiving Agent vs outbound Recovery Agent', () => {
  const baseDate = '2026-12-22';
  const records: CallRecord[] = [
    // Customer A: Missed by Himanshi Saini, later received inbound by Muskan (04:05), then outbound callback by Arjun Singh (04:15)
    makeRecord({
      uid: 'SA1',
      timestampIso: `${baseDate}T04:00:00.000Z`,
      phoneNormalized: '9300000001',
      phoneRaw: '9300000001',
      callType: 'incoming',
      event: 'Missed Call',
      status: 'missed',
      userDetail: 'Himanshi Saini (missed)',
    }),
    makeRecord({
      uid: 'SA2',
      timestampIso: `${baseDate}T04:05:00.000Z`,
      phoneNormalized: '9300000001',
      phoneRaw: '9300000001',
      callType: 'incoming',
      event: 'Received',
      status: 'connected',
      durationSeconds: 60,
      userDetail: 'Muskan (received)',
    }),
    makeRecord({
      uid: 'SA3',
      timestampIso: `${baseDate}T04:15:00.000Z`,
      phoneNormalized: '9300000001',
      phoneRaw: '9300000001',
      callType: 'outgoing',
      event: 'Outgoing Call',
      status: 'connected',
      durationSeconds: 45,
      userDetail: 'Arjun Singh',
    }),
    // Customer B: Missed by Alisha, recovered ONLY by outbound callback from Inderjeet
    makeRecord({
      uid: 'SB1',
      timestampIso: `${baseDate}T05:00:00.000Z`,
      phoneNormalized: '9300000002',
      phoneRaw: '9300000002',
      callType: 'incoming',
      event: 'Missed Call',
      status: 'missed',
      userDetail: 'Alisha (missed)',
    }),
    makeRecord({
      uid: 'SB2',
      timestampIso: `${baseDate}T05:08:00.000Z`,
      phoneNormalized: '9300000002',
      phoneRaw: '9300000002',
      callType: 'outgoing',
      event: 'Outgoing Call',
      status: 'connected',
      durationSeconds: 120,
      userDetail: 'Inderjeet',
    }),
    // Customer C: Missed with no agent (Unassigned) and never connected -> Lost
    makeRecord({
      uid: 'SC1',
      timestampIso: `${baseDate}T06:00:00.000Z`,
      phoneNormalized: '9300000003',
      phoneRaw: '9300000003',
      callType: 'incoming',
      event: 'Missed Call',
      status: 'missed',
      userDetail: '',
      agentRaw: '',
      agentCanonical: null,
    }),
  ];

  const payload = buildCentralDashboardPayload(
    records,
    [],
    [],
    DEFAULT_SETTINGS,
    { startDate: baseDate, endDate: baseDate },
    Date.parse('2026-12-25T00:00:00.000Z')
  );

  // Customer A keeps original Missed Call Agent, separates inbound Receiving Agent and outbound Recovery Agent, and counts once
  const custA = payload.customerOutcomes.find((c) => c.phoneNormalized === '9300000001')!;
  assert.equal(custA.missedCallAgent, 'Himanshi Saini');
  assert.equal(custA.receivingAgent, 'Muskan');
  assert.equal(custA.recoveryAgent, 'Arjun Singh');
  assert.equal(custA.overallRecoveryAgent, 'Muskan');
  assert.equal(custA.recoveryChannel, 'inbound_received');
  assert.equal(custA.recoverySeconds, 300);
  assert.equal(custA.status, 'Recovered');

  // Customer B has null Receiving Agent and outbound Recovery Agent = Inderjeet
  const custB = payload.customerOutcomes.find((c) => c.phoneNormalized === '9300000002')!;
  assert.equal(custB.missedCallAgent, 'Alisha');
  assert.equal(custB.receivingAgent, null);
  assert.equal(custB.recoveryAgent, 'Inderjeet');
  assert.equal(custB.overallRecoveryAgent, 'Inderjeet');
  assert.equal(custB.recoveryChannel, 'outbound_callback');
  assert.equal(custB.recoverySeconds, 480);

  // Customer C remains Unassigned and Lost
  const custC = payload.customerOutcomes.find((c) => c.phoneNormalized === '9300000003')!;
  assert.equal(custC.missedCallAgent, 'Unassigned');
  assert.equal(custC.receivingAgent, null);
  assert.equal(custC.recoveryAgent, null);
  assert.equal(custC.recoveryChannel, null);
  assert.equal(custC.status, 'Lost');

  // Overall recovery summary must not double-count Customer A
  assert.equal(payload.recoverySummary.actualUniqueMissed, 3);
  assert.equal(payload.recoverySummary.recoveredUnique, 2);
  assert.equal(payload.recoverySummary.inboundRecoveredCount, 1);
  assert.equal(payload.recoverySummary.outboundCallbackRecoveredCount, 1);
  assert.equal(payload.recoverySummary.lostUnique, 1);

  // Agent-wise metrics separated properly
  const himanshi = payload.recoveryAgentRows.find((r) => r.agentName === 'Himanshi Saini')!;
  const muskan = payload.recoveryAgentRows.find((r) => r.agentName === 'Muskan')!;
  const arjun = payload.recoveryAgentRows.find((r) => r.agentName === 'Arjun Singh')!;
  const alisha = payload.recoveryAgentRows.find((r) => r.agentName === 'Alisha')!;
  const inderjeet = payload.recoveryAgentRows.find((r) => r.agentName === 'Inderjeet')!;
  const unassigned = payload.recoveryAgentRows.find((r) => r.isUnassignedRow)!;

  assert.equal(himanshi.missedCallsHandled, 1);
  assert.equal(himanshi.missedCustomersOwned, 1);
  assert.equal(himanshi.recoveredAsMissedOwner, 1);
  assert.equal(himanshi.lostCustomersOwned, 0);

  assert.equal(muskan.customersSubsequentlyReceived, 1);
  assert.equal(muskan.customersRecoveredViaCallback, 0);
  assert.equal(muskan.recoveredAsRecoveryAgent, 1);

  assert.equal(arjun.customersSubsequentlyReceived, 0);
  assert.equal(arjun.customersRecoveredViaCallback, 1);
  assert.equal(arjun.recoveredAsRecoveryAgent, 0); // Must NOT double-count unique customer already received by Muskan

  assert.equal(alisha.missedCallsHandled, 1);
  assert.equal(alisha.recoveredAsMissedOwner, 1);
  assert.equal(inderjeet.customersRecoveredViaCallback, 1);
  assert.equal(inderjeet.recoveredAsRecoveryAgent, 1);

  assert.equal(unassigned.missedCallsHandled, 1);
  assert.equal(unassigned.lostCustomersOwned, 1);

  // Totals & automated reconciliation checks (all 9 pass)
  assert.equal(payload.recoveryAgentTotal.missedCallsHandled, 3);
  assert.equal(payload.recoveryAgentTotal.customersSubsequentlyReceived, 1);
  assert.equal(payload.recoveryAgentTotal.customersRecoveredViaCallback, 2);
  assert.equal(payload.recoveryAgentTotal.recoveredAsRecoveryAgent, 2);
  assert.equal(payload.recoveryAgentTotal.lostCustomersOwned, 1);
  assert.equal(payload.reconciliationChecks.length, 9);
  assert.equal(payload.reconciliationAllPassed, true);
});
