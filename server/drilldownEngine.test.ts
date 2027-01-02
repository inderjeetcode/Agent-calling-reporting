import assert from 'node:assert/strict';
import test from 'node:test';
import type { CallRecord } from '../shared/constants.ts';
import { buildCentralDashboardPayload } from './centralEngine.ts';
import { DEFAULT_SETTINGS } from './db.ts';
import { buildAgentDrilldownPayload } from './drilldownEngine.ts';

function makeRecord(overrides: Partial<CallRecord> & { uid: string; timestampIso: string }): CallRecord {
  return {
    importBatchId: 'BATCH-DRILL-1',
    event: 'Missed Call',
    callType: 'incoming',
    status: 'missed',
    phoneRaw: '9876543210',
    phoneNormalized: '9876543210',
    contactName: 'Patient Owner',
    country: 'India',
    state: 'Delhi',
    durationSeconds: 0,
    userDetail: 'Emergency EOK ext. 11',
    agentRaw: 'Emergency EOK',
    agentCanonical: 'Emergency EOK',
    isUnmappedAgent: false,
    department: 'Emergency',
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

test('Agent drill-down reconciles strictly with central dashboard across every metric and Overall day/hour modes', () => {
  const day1 = '2026-12-20';
  const day2 = '2026-12-21';
  const periodRecords: CallRecord[] = [
    // Customer 1 calls Emergency EOK 3 times missed, then received inbound by Muskan, then outbound callback by Arjun Singh
    makeRecord({ uid: 'D1', timestampIso: `${day1}T04:00:00.000Z`, phoneNormalized: '9400000001', phoneRaw: '9400000001', userDetail: 'Emergency EOK (missed)', status: 'missed' }),
    makeRecord({ uid: 'D2', timestampIso: `${day1}T04:02:00.000Z`, phoneNormalized: '9400000001', phoneRaw: '9400000001', userDetail: 'Emergency EOK (missed)', status: 'missed' }),
    makeRecord({ uid: 'D3', timestampIso: `${day1}T04:04:00.000Z`, phoneNormalized: '9400000001', phoneRaw: '9400000001', userDetail: 'Emergency EOK (missed)', status: 'missed' }),
    makeRecord({ uid: 'D4', timestampIso: `${day1}T04:09:00.000Z`, phoneNormalized: '9400000001', phoneRaw: '9400000001', callType: 'incoming', event: 'Received', status: 'connected', durationSeconds: 50, userDetail: 'Muskan (received)' }),
    makeRecord({ uid: 'D5', timestampIso: `${day1}T04:15:00.000Z`, phoneNormalized: '9400000001', phoneRaw: '9400000001', callType: 'outgoing', event: 'Outgoing Call', status: 'connected', durationSeconds: 60, userDetail: 'Arjun Singh' }),
    // Customer 2 missed by Emergency EOK, never connected -> Lost
    makeRecord({ uid: 'D6', timestampIso: `${day1}T05:00:00.000Z`, phoneNormalized: '9400000002', phoneRaw: '9400000002', userDetail: 'Emergency EOK (missed)', status: 'missed' }),
    // Customer 3 received directly by Emergency EOK (no missed call)
    makeRecord({ uid: 'D7', timestampIso: `${day1}T05:30:00.000Z`, phoneNormalized: '9400000003', phoneRaw: '9400000003', callType: 'incoming', event: 'Received', status: 'connected', durationSeconds: 30, userDetail: 'Emergency EOK (received)' }),
    // Unassigned #1: Agent Name Missing
    makeRecord({ uid: 'D8', importBatchId: 'BATCH-MISS', timestampIso: `${day1}T06:00:00.000Z`, phoneNormalized: '9400000004', phoneRaw: '9400000004', userDetail: '', agentRaw: '', agentCanonical: null, status: 'missed' }),
    // Unassigned #2: Unmapped Agent
    makeRecord({ uid: 'D9', importBatchId: 'BATCH-UNMAP', timestampIso: `${day1}T06:15:00.000Z`, phoneNormalized: '9400000005', phoneRaw: '9400000005', userDetail: 'Vendor Desk (missed)', agentRaw: 'Vendor Desk', agentCanonical: null, isUnmappedAgent: true, status: 'missed' }),
  ];

  // Post-period follow-up callback recovers Customer 2 (missed by Emergency EOK on day1, recovered by Alisha on day2)
  const followUpRecords: CallRecord[] = [
    makeRecord({ uid: 'D10', timestampIso: `${day2}T01:00:00.000Z`, phoneNormalized: '9400000002', phoneRaw: '9400000002', callType: 'outgoing', event: 'Outgoing Call', status: 'connected', durationSeconds: 90, userDetail: 'Alisha' }),
  ];

  const allRecords = [...periodRecords, ...followUpRecords];
  const filters = { startDate: day1, endDate: day1 };

  const central = buildCentralDashboardPayload(allRecords, [], [], DEFAULT_SETTINGS, filters, Date.parse('2026-12-25T00:00:00.000Z'));
  const eokCentral = central.agentReconciliationRows.find((r) => r.agentName === 'Emergency EOK')!;
  const unassignedCentral = central.agentReconciliationRows.find((r) => r.isUnassignedRow)!;

  // 1. Emergency EOK: all_call_events
  const eokEvents = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'all_call_events',
    agent: 'Emergency EOK',
    page: 1,
    pageSize: 25,
  });
  assert.equal(eokEvents.metricTotalCount, eokCentral.totalCallEvents); // 5 (D1, D2, D3, D6, D7)
  assert.equal(eokEvents.summary.totalCallEvents, 5);
  assert.equal(eokEvents.summary.totalUniqueCustomers, eokCentral.totalUniqueCustomers); // 3
  assert.equal(eokEvents.summary.eventWiseMissedCalls, eokCentral.eventWiseMissedCalls); // 4
  assert.equal(eokEvents.summary.actualUniqueMissedCustomers, eokCentral.actualUniqueMissedCustomers); // 2
  assert.equal(eokEvents.summary.recoveredUniqueCustomers, eokCentral.recoveredUniqueCustomers); // 2 (post-period recovered!)
  assert.equal(eokEvents.summary.lostUniqueCustomers, eokCentral.lostUniqueCustomers); // 0
  assert.equal(eokEvents.summary.receivedCalls, 1); // D7
  assert.equal(eokEvents.summary.recoveryPercentage, 100);
  assert.equal(eokEvents.reconciliation.passed, true);

  // 2. Customer-wise attribution rows preserve Missed Call Agent, Receiving Agent, Recovery Agent separately
  const eokMissedUnique = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'unique_missed_customers',
    agent: 'Emergency EOK',
  });
  assert.equal(eokMissedUnique.metricTotalCount, 2);
  const cust1 = eokMissedUnique.customers.find((c) => c.phoneNormalized === '9400000001')!;
  assert.equal(cust1.missedEventsCount, 3);
  assert.equal(cust1.missedCallAgent, 'Emergency EOK');
  assert.equal(cust1.receivingAgent, 'Muskan');
  assert.equal(cust1.recoveryAgent, 'Arjun Singh');
  assert.equal(cust1.recoveryStatus, 'Recovered');

  const cust2 = eokMissedUnique.customers.find((c) => c.phoneNormalized === '9400000002')!;
  assert.equal(cust2.missedEventsCount, 1);
  assert.equal(cust2.missedCallAgent, 'Emergency EOK');
  assert.equal(cust2.receivingAgent, null);
  assert.equal(cust2.recoveryAgent, 'Alisha');
  assert.equal(cust2.recoveredAfterPeriod, true);

  // 3. Unassigned view distinguishes Agent Name Missing vs Unmapped Agent & exposes importBatchId
  const unassigned = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'unassigned_records',
    agent: 'Unassigned',
  });
  assert.equal(unassigned.metricTotalCount, unassignedCentral.totalCallEvents); // 2
  assert.equal(unassigned.unassignedBreakdown?.missingAgentEvents, 1);
  assert.equal(unassigned.unassignedBreakdown?.unmappedAgentEvents, 1);
  const missingOnly = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'unassigned_records',
    agent: 'Unassigned',
    filterStatus: 'missing',
  });
  assert.equal(missingOnly.total, 1);
  assert.equal(missingOnly.events[0].unassignedReason, 'Agent Name Missing');
  assert.equal(missingOnly.events[0].importBatchId, 'BATCH-MISS');

  const unmappedOnly = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'unassigned_records',
    agent: 'Unassigned',
    filterStatus: 'unmapped',
  });
  assert.equal(unmappedOnly.total, 1);
  assert.equal(unmappedOnly.events[0].unassignedReason, 'Unmapped Agent');
  assert.equal(unmappedOnly.events[0].originalAgentName, 'Vendor Desk');
  assert.equal(unmappedOnly.events[0].importBatchId, 'BATCH-UNMAP');

  // 4. Overall Call Performance headings match overallTotal exactly
  const overallInc = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'overall_incoming',
    mode: 'day',
  });
  assert.equal(overallInc.metricTotalCount, central.overallTotal.totalIncomingCalls);

  const overallMissed = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'overall_missed',
    mode: 'day',
  });
  assert.equal(overallMissed.metricTotalCount, central.overallTotal.totalMissedCalls);

  const overallRecTime = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'overall_recovery_time',
    mode: 'day',
  });
  assert.equal(overallRecTime.metricTotalCount, central.overallTotal.recoveredCount);

  // 5. Server-side pagination works cleanly (pageSize=2 on 5 events -> 3 pages)
  const paged = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'all_call_events',
    agent: 'Emergency EOK',
    page: 2,
    pageSize: 2,
  });
  assert.equal(paged.total, 5);
  assert.equal(paged.totalPages, 3);
  assert.equal(paged.page, 2);
  assert.equal(paged.events.length, 2);

  // 6. Agent directory covers all 21 approved agents + Unassigned (22 rows)
  const dir = buildAgentDrilldownPayload(periodRecords, followUpRecords, [], DEFAULT_SETTINGS, filters, {
    metric: 'agent_directory',
  });
  assert.equal(dir.metricTotalCount, 22);
});
