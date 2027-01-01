import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APPROVED_AGENTS,
  type AgentMapping,
  type AppSettings,
  type CallRecord,
} from '../shared/constants.ts';
import {
  buildAllMissedCallCases,
  buildDashboardPayload,
  buildDrilldownPayload,
  classifyAgeingCategory,
  classifyExclusiveBucket,
  computeMedian,
  filterRecords,
  formatHourRangeLabel,
  isConnectedEvent,
  isMissedCallEvent,
  normalizePhone,
  parseUserDetail,
  parseUserDetailLegs,
  resolveCanonicalAgent,
} from './recoveryEngine.ts';

const baseSettings: AppSettings = {
  slaThresholdMinutes: 15,
  observationWindowHours: 24,
  minSampleForRanking: 1,
  defaultDateRange: 'last30',
  timezone: 'Asia/Kolkata',
  retentionDays: 365,
  departments: ['OPD', 'Emergency', 'General'],
  scoreWeights: {
    recoveryRate: 40,
    slaCompliance: 30,
    fastRecovery: 20,
    lowLostRate: 10,
  },
  updatedAt: '2026-06-15T00:00:00.000Z',
};

function makeRecord(overrides: Partial<CallRecord> & { uid: string; timestampIso: string }): CallRecord {
  const phoneNormalized = normalizePhone(overrides.phoneRaw ?? overrides.phoneNormalized ?? '9876543210');
  const userDetail = overrides.userDetail ?? overrides.agentRaw ?? 'Alisha';
  const agentRaw = overrides.agentRaw ?? userDetail;
  const resolved = resolveCanonicalAgent(userDetail, []);
  const parsed = parseUserDetail(userDetail);
  return {
    importBatchId: 'batch-1',
    event: 'Incoming Call',
    callType: 'Incoming',
    status: 'Missed',
    phoneRaw: '+91 98765-43210',
    phoneNormalized,
    contactName: 'Test Caller',
    country: 'India',
    state: 'Delhi',
    durationSeconds: 0,
    billableSeconds: 0,
    pulseCount: 0,
    userDetail,
    agentRaw,
    agentCanonical: overrides.agentCanonical !== undefined ? overrides.agentCanonical : resolved.canonical,
    agentExtension: overrides.agentExtension !== undefined ? overrides.agentExtension : parsed.extension,
    isUnmappedAgent: overrides.isUnmappedAgent !== undefined ? overrides.isUnmappedAgent : resolved.isUnmapped,
    department: 'OPD',
    logSource: 'MyOperator',
    note: '',
    sourceKind: 'call_record',
    leadOwnerRaw: agentRaw,
    connectedDateIso: null,
    connectedStatusRaw: '',
    connectedByRaw: '',
    createdAt: overrides.timestampIso,
    ...overrides,
  };
}

test('normalizePhone strips +91, 0, 0091, spaces and hyphens', () => {
  assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
  assert.equal(normalizePhone('09876543210'), '9876543210');
  assert.equal(normalizePhone('00919876543210'), '9876543210');
  assert.equal(normalizePhone('91 98765 43210'), '9876543210');
  assert.equal(normalizePhone('9876543210'), '9876543210');
  assert.equal(normalizePhone(''), '');
});

test('parseUserDetail extracts agent name and extension from MyOperator formats', () => {
  assert.deepEqual(parseUserDetail('Himanshi Saini ext. 30'), {
    agentName: 'Himanshi Saini',
    extension: '30',
  });
  assert.deepEqual(parseUserDetail('Harsh Sharma ext. 15 (missed)'), {
    agentName: 'Harsh Sharma',
    extension: '15',
  });
  assert.deepEqual(parseUserDetail('Alisha (Ext-209)'), {
    agentName: 'Alisha',
    extension: '209',
  });
  assert.deepEqual(parseUserDetail('Inderjeet - 104'), {
    agentName: 'Inderjeet',
    extension: '104',
  });
  assert.deepEqual(parseUserDetail('Ext-209 Overflow'), {
    agentName: 'Ext-209 Overflow',
    extension: '209',
  });
});

test('resolveCanonicalAgent matches approved roster, aliases, and isolates non-roster names', () => {
  assert.equal(APPROVED_AGENTS.length, 21);

  assert.deepEqual(resolveCanonicalAgent('  himanshi saini ext. 30  ', []), {
    canonical: 'Himanshi Saini',
    isUnmapped: false,
  });

  const mappings: AgentMapping[] = [
    { rawName: 'Front Desk Temp', canonicalAgent: 'Damini Kumari', createdAt: '2026-06-01T00:00:00Z' },
  ];
  assert.deepEqual(resolveCanonicalAgent('front desk temp', mappings), {
    canonical: 'Damini Kumari',
    isUnmapped: false,
  });

  assert.deepEqual(resolveCanonicalAgent('Ext-209 Overflow', mappings), {
    canonical: null,
    isUnmapped: true,
  });
});

test('isMissedCallEvent and isConnectedEvent classify statuses accurately', () => {
  const missed = makeRecord({ uid: 'm1', timestampIso: '2026-06-10T05:00:00Z', status: 'Missed' });
  const noAnsOut = makeRecord({
    uid: 'o1',
    timestampIso: '2026-06-10T05:05:00Z',
    callType: 'Outgoing',
    event: 'Outgoing Call',
    status: 'No Answer',
    durationSeconds: 0,
  });
  const connectedOut = makeRecord({
    uid: 'o2',
    timestampIso: '2026-06-10T05:07:00Z',
    callType: 'Outgoing',
    event: 'Outgoing Call',
    status: 'Connected',
    durationSeconds: 45,
  });

  assert.equal(isMissedCallEvent(missed), true);
  assert.equal(isMissedCallEvent(noAnsOut), false);
  assert.equal(isConnectedEvent(noAnsOut), false);
  assert.equal(isConnectedEvent(connectedOut), true);
});

test('dual counting: multi-agent missed events vs 1 unique incoming-received recovery', () => {
  const records = [
    makeRecord({
      uid: 'e1',
      timestampIso: '2026-06-10T04:00:00Z',
      phoneRaw: '9876500001',
      userDetail: 'Himanshi Saini ext. 30',
      status: 'Missed',
    }),
    makeRecord({
      uid: 'e2',
      timestampIso: '2026-06-10T04:02:00Z',
      phoneRaw: '9876500001',
      userDetail: 'Harsh Sharma ext. 15',
      status: 'Missed',
    }),
    makeRecord({
      uid: 'e3',
      timestampIso: '2026-06-10T04:04:00Z',
      phoneRaw: '9876500001',
      userDetail: 'Himanshi Saini ext. 30',
      status: 'Missed',
    }),
    makeRecord({
      uid: 'e4',
      timestampIso: '2026-06-10T04:07:00Z',
      phoneRaw: '9876500001',
      userDetail: 'Himanshi Saini ext. 30',
      callType: 'Incoming',
      event: 'Incoming Call',
      status: 'Received',
      durationSeconds: 95,
    }),
  ];

  const payload = buildDashboardPayload(
    records,
    [],
    [],
    [],
    baseSettings,
    { startDate: '2026-06-10', endDate: '2026-06-10' },
    Date.parse('2026-06-10T08:00:00Z')
  );

  const himanshi = payload.agentPerformance.find((a) => a.agentName === 'Himanshi Saini')!;
  const harsh = payload.agentPerformance.find((a) => a.agentName === 'Harsh Sharma')!;

  // Event-level call activity (exact per-event counts)
  assert.equal(himanshi.extension, '30');
  assert.equal(himanshi.incomingMissedEvents, 2);
  assert.equal(himanshi.incomingReceivedEvents, 1);
  assert.equal(himanshi.outgoingConnectedEvents, 0);
  assert.equal(harsh.extension, '15');
  assert.equal(harsh.incomingMissedEvents, 1);
  assert.equal(harsh.incomingReceivedEvents, 0);

  // Customer-level unique recovery (3 missed + 1 received = 1 unique recovered case)
  assert.equal(payload.dataQuality.eventReconciliation.totalMissedEvents, 3);
  assert.equal(payload.dataQuality.eventReconciliation.sumAgentMissedEvents, 3);
  assert.equal(payload.dataQuality.eventReconciliation.passed, true);

  assert.equal(payload.dataQuality.recoveryReconciliation.uniqueMissedCases, 1);
  assert.equal(payload.dataQuality.recoveryReconciliation.uniqueRecoveredCases, 1);
  assert.equal(payload.dataQuality.recoveryReconciliation.uniqueLostCases, 0);
  assert.equal(payload.dataQuality.recoveryReconciliation.pendingVerificationCases, 0);
  assert.equal(payload.dataQuality.recoveryReconciliation.passed, true);

  // Incoming received call must NOT be mislabeled as outgoing callback
  const { cases } = buildAllMissedCallCases(records, baseSettings, [], Date.parse('2026-06-10T08:00:00Z'));
  assert.equal(cases.length, 1);
  assert.equal(cases[0].repeatMissedCalls, 2);
  assert.equal(cases[0].recoverySource, 'incoming_received');
  assert.equal(cases[0].connectedBy, 'Himanshi Saini');
  assert.equal(cases[0].exclusiveBucket, 'Above 5–10 min');
});

test('cross-agent recovery credits actual connecting agent and standalone received call is NOT a recovery', () => {
  const records = [
    // Missed by Himanshi, connected by Harsh -> recovery credited to Harsh
    makeRecord({
      uid: 'm1',
      timestampIso: '2026-06-10T04:00:00Z',
      phoneRaw: '9811100001',
      userDetail: 'Himanshi Saini ext. 30',
      status: 'Missed',
    }),
    makeRecord({
      uid: 'c1',
      timestampIso: '2026-06-10T04:08:00Z',
      phoneRaw: '9811100001',
      userDetail: 'Harsh Sharma ext. 15',
      callType: 'Outgoing',
      event: 'Callback',
      status: 'Connected',
      durationSeconds: 120,
    }),
    // Standalone incoming received call from different customer with NO prior missed call
    makeRecord({
      uid: 'r-only',
      timestampIso: '2026-06-10T04:20:00Z',
      phoneRaw: '9811199999',
      userDetail: 'Alisha',
      callType: 'Incoming',
      event: 'Incoming Call',
      status: 'Received',
      durationSeconds: 60,
    }),
  ];

  const payload = buildDashboardPayload(
    records,
    [],
    [],
    [],
    baseSettings,
    { startDate: '2026-06-10', endDate: '2026-06-10' },
    Date.parse('2026-06-10T08:00:00Z')
  );

  const himanshi = payload.agentPerformance.find((a) => a.agentName === 'Himanshi Saini')!;
  const harsh = payload.agentPerformance.find((a) => a.agentName === 'Harsh Sharma')!;
  const alisha = payload.agentPerformance.find((a) => a.agentName === 'Alisha')!;

  assert.equal(himanshi.totalMissedCalls, 1);
  assert.equal(himanshi.uniqueCasesRecovered, 0);
  assert.equal(himanshi.assignedCasesRecovered, 1);

  assert.equal(harsh.totalMissedCalls, 0);
  assert.equal(harsh.uniqueCasesRecovered, 1);
  assert.equal(harsh.outgoingConnectedEvents, 1);

  assert.equal(alisha.incomingReceivedEvents, 1);
  assert.equal(alisha.uniqueCasesRecovered, 0);

  assert.equal(payload.dataQuality.eventReconciliation.passed, true);
  assert.equal(payload.dataQuality.recoveryReconciliation.passed, true);
});

test('non-roster agent from MyOperator User Detail is attributed in activity and TEAM TOTAL', () => {
  const approvedMissed = makeRecord({
    uid: 'a1',
    timestampIso: '2026-06-10T05:00:00Z',
    phoneRaw: '9822200001',
    userDetail: 'Inderjeet',
  });
  const customMissed = makeRecord({
    uid: 'u1',
    timestampIso: '2026-06-10T05:10:00Z',
    phoneRaw: '9822200002',
    userDetail: 'Ext-209 Overflow',
    agentCanonical: null,
    isUnmappedAgent: true,
  });

  const payload = buildDashboardPayload(
    [approvedMissed, customMissed],
    [],
    [],
    [],
    baseSettings,
    { startDate: '2026-06-10', endDate: '2026-06-10' },
    Date.parse('2026-06-10T08:00:00Z')
  );

  // 21 approved agents + 1 non-roster attributed agent
  assert.equal(payload.agentPerformance.length, 22);
  const customRow = payload.agentPerformance.find((a) => a.agentName === 'Ext-209 Overflow')!;
  assert.equal(customRow.isApprovedRoster, false);
  assert.equal(customRow.extension, '209');
  assert.equal(customRow.incomingMissedEvents, 1);
  assert.equal(customRow.totalMissedCalls, 1);

  assert.equal(payload.teamTotal.incomingMissedEvents, 2);
  assert.equal(payload.teamTotal.totalMissedCalls, 2);
  assert.equal(payload.dataQuality.eventReconciliation.passed, true);
  assert.equal(payload.dataQuality.recoveryReconciliation.passed, true);
});

test('recovered case closes episode so a later missed call from same customer opens a new case', () => {
  const records = [
    makeRecord({ uid: 'm1', timestampIso: '2026-06-10T04:00:00Z', phoneRaw: '9999900001', userDetail: 'Alisha' }),
    makeRecord({
      uid: 'c1',
      timestampIso: '2026-06-10T04:06:00Z',
      phoneRaw: '9999900001',
      userDetail: 'Alisha',
      callType: 'Outgoing',
      event: 'Callback',
      status: 'Connected',
      durationSeconds: 60,
    }),
    // Same customer calls again hours later and misses -> NEW independent case!
    makeRecord({ uid: 'm2', timestampIso: '2026-06-10T08:00:00Z', phoneRaw: '9999900001', userDetail: 'Asif' }),
  ];

  const { cases, totalMissedEvents } = buildAllMissedCallCases(
    records,
    baseSettings,
    [],
    Date.parse('2026-06-10T09:00:00Z')
  );

  assert.equal(totalMissedEvents, 2);
  assert.equal(cases.length, 2);
  assert.equal(cases.filter((c) => c.classification === 'Recovered').length, 1);
  assert.equal(cases.filter((c) => c.classification === 'Pending').length, 1);
});

test('computeMedian, classifyExclusiveBucket, classifyAgeingCategory and IST time window filtering', () => {
  assert.equal(computeMedian([]), 0);
  assert.equal(computeMedian([12, 4, 9]), 9);
  assert.equal(computeMedian([10, 2, 4, 20]), 7);

  assert.equal(classifyExclusiveBucket(5, 100, 1440), '0–5 min');
  assert.equal(classifyExclusiveBucket(7, 100, 1440), 'Above 5–10 min');
  assert.equal(classifyExclusiveBucket(61, 100, 1440), 'Above 60 min');
  assert.equal(classifyExclusiveBucket(null, 1500, 1440), 'Lost');
  assert.equal(classifyExclusiveBucket(null, 30, 1440), 'Pending');

  assert.equal(classifyAgeingCategory(3), 'Under 5 min');
  assert.equal(classifyAgeingCategory(14), '5–15 min');
  assert.equal(classifyAgeingCategory(200), '1–4 hours');
  assert.equal(classifyAgeingCategory(2000), 'Above 24 hours');

  const nightRec = makeRecord({ uid: 't1', timestampIso: '2026-06-10T18:00:00Z' }); // 23:30 IST
  const dayRec = makeRecord({ uid: 't2', timestampIso: '2026-06-10T06:00:00Z' }); // 11:30 IST
  const filtered = filterRecords([nightRec, dayRec], { startTime: '22:00', endTime: '05:00' });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].uid, 't1');
});

test('pipe-delimited MyOperator User Detail splits multi-leg events accurately for activity & recovery', () => {
  const raw =
    'Himanshi Saini ext. 30 (missed) | Harsh Sharma ext. 15 (missed) | Himanshi Saini ext. 30 (missed) | Himanshi Saini ext. 30 (received)';
  const legs = parseUserDetailLegs(raw);
  assert.equal(legs.length, 4);
  assert.deepEqual(
    legs.map((l) => [l.agentName, l.extension, l.legStatus]),
    [
      ['Himanshi Saini', '30', 'missed'],
      ['Harsh Sharma', '15', 'missed'],
      ['Himanshi Saini', '30', 'missed'],
      ['Himanshi Saini', '30', 'received'],
    ]
  );

  const records = [
    makeRecord({
      uid: 'pipe-1',
      timestampIso: '2026-06-10T04:10:00Z',
      phoneRaw: '8826375796',
      callType: 'Call',
      event: 'Incoming',
      status: 'Connected',
      durationSeconds: 75,
      userDetail: raw,
      agentRaw: raw,
    }),
    // Cross-agent single-row rollover: Himanshi misses, Muskan receives
    makeRecord({
      uid: 'pipe-2',
      timestampIso: '2026-06-10T04:15:00Z',
      phoneRaw: '8826545381',
      callType: 'Call',
      event: 'Incoming',
      status: 'Connected',
      durationSeconds: 50,
      userDetail: 'Himanshi Saini ext. 30 (missed) | Muskan ext. 17 (received)',
      agentRaw: 'Himanshi Saini ext. 30 (missed) | Muskan ext. 17 (received)',
    }),
    // Prior unassigned missed call followed by pipe-delimited rollover answered by Muskan -> ONE recovery case
    makeRecord({
      uid: 'unassigned-m',
      timestampIso: '2026-06-10T04:20:00Z',
      phoneRaw: '9335220591',
      callType: 'Call',
      event: 'Incoming',
      status: 'Missed',
      userDetail: '',
      agentRaw: '',
    }),
    makeRecord({
      uid: 'pipe-3',
      timestampIso: '2026-06-10T04:25:00Z',
      phoneRaw: '9335220591',
      callType: 'Call',
      event: 'Incoming',
      status: 'Connected',
      durationSeconds: 40,
      userDetail: 'Naman Kumar ext. 29 (missed) | Muskan ext. 17 (received)',
      agentRaw: 'Naman Kumar ext. 29 (missed) | Muskan ext. 17 (received)',
    }),
  ];

  const payload = buildDashboardPayload(
    records,
    [],
    [],
    [],
    baseSettings,
    { startDate: '2026-06-10', endDate: '2026-06-10' },
    Date.parse('2026-06-10T08:00:00Z')
  );

  // Zero composite pipe-delimited agent names anywhere
  assert.equal(
    payload.agentPerformance.some((a) => a.agentName.includes('|')),
    false
  );
  assert.equal(
    payload.dataQuality.unmappedAgents.some((u) => u.rawName.includes('|')),
    false
  );

  const himanshi = payload.agentPerformance.find((a) => a.agentName === 'Himanshi Saini')!;
  const harsh = payload.agentPerformance.find((a) => a.agentName === 'Harsh Sharma')!;
  const muskan = payload.agentPerformance.find((a) => a.agentName === 'Muskan')!;
  const naman = payload.agentPerformance.find((a) => a.agentName === 'Naman Kumar')!;

  // Event-level leg counts
  assert.equal(himanshi.extension, '30');
  assert.equal(himanshi.incomingMissedEvents, 3);
  assert.equal(himanshi.incomingReceivedEvents, 1);

  assert.equal(harsh.extension, '15');
  assert.equal(harsh.incomingMissedEvents, 1);
  assert.equal(harsh.incomingReceivedEvents, 0);

  assert.equal(muskan.extension, '17');
  assert.equal(muskan.incomingMissedEvents, 0);
  assert.equal(muskan.incomingReceivedEvents, 2);

  assert.equal(naman.extension, '29');
  assert.equal(naman.incomingMissedEvents, 1);
  assert.equal(naman.incomingReceivedEvents, 0);

  // Recovery credit attributed to actual receiving agent
  assert.equal(himanshi.totalMissedCalls, 2);
  assert.equal(himanshi.uniqueCasesRecovered, 1);
  assert.equal(muskan.totalMissedCalls, 0);
  assert.equal(muskan.uniqueCasesRecovered, 2);

  // Dual reconciliations: 6 missed legs (2+1+1+1+1), 9 total legs, 3 unique recovered cases
  assert.equal(payload.dataQuality.eventReconciliation.totalCallEvents, 9);
  assert.equal(payload.dataQuality.eventReconciliation.sumAgentCallEvents, 9);
  assert.equal(payload.dataQuality.eventReconciliation.totalMissedEvents, 6);
  assert.equal(payload.dataQuality.eventReconciliation.sumAgentMissedEvents, 6);
  assert.equal(payload.dataQuality.eventReconciliation.passed, true);

  assert.equal(payload.dataQuality.recoveryReconciliation.uniqueMissedCases, 3);
  assert.equal(payload.dataQuality.recoveryReconciliation.uniqueRecoveredCases, 3);
  assert.equal(payload.dataQuality.recoveryReconciliation.passed, true);

  // Agent filter matches pipe-delimited rows containing that agent
  assert.equal(filterRecords(records, { agent: 'Harsh Sharma' }).length, 1);
  assert.equal(filterRecords(records, { agent: 'Muskan' }).length, 2);
});

test('final business logic: 10 missed calls from 1 phone stay 10 missed events, 1 unique customer, true hourly counts & drilldowns', () => {
  const records: CallRecord[] = [];
  // 10 missed incoming calls from SAME phone across 10:00–10:30 IST (04:30–05:00 UTC) and 11:10 IST (05:40 UTC)
  for (let i = 0; i < 6; i++) {
    records.push(
      makeRecord({
        uid: `repeat-h10-${i}`,
        timestampIso: `2026-06-10T04:${String(30 + i * 2).padStart(2, '0')}:00Z`, // 10:00–10:10 IST
        phoneRaw: '9800011111',
        userDetail: i % 2 === 0 ? 'Himanshi Saini ext. 30' : 'Harsh Sharma ext. 15',
        status: 'Missed',
      })
    );
  }
  for (let i = 0; i < 4; i++) {
    records.push(
      makeRecord({
        uid: `repeat-h11-${i}`,
        timestampIso: `2026-06-10T05:${String(35 + i).padStart(2, '0')}:00Z`, // 11:05–11:08 IST
        phoneRaw: '9800011111',
        userDetail: 'Muskan ext. 17',
        status: 'Missed',
      })
    );
  }
  // 1 failed outgoing attempt (must stay separate from incoming missed events)
  records.push(
    makeRecord({
      uid: 'out-fail-1',
      timestampIso: '2026-06-10T05:42:00Z',
      phoneRaw: '9800011111',
      callType: 'Outgoing',
      event: 'Outgoing',
      status: 'Missed',
      userDetail: 'Muskan ext. 17',
    })
  );
  // 1 successful outgoing callback at 11:12 IST (recovery time from 10:00 IST = 72 min -> Above 60 min)
  records.push(
    makeRecord({
      uid: 'out-conn-1',
      timestampIso: '2026-06-10T05:42:30Z',
      phoneRaw: '9800011111',
      callType: 'Outgoing',
      event: 'Outgoing',
      status: 'Connected',
      durationSeconds: 120,
      userDetail: 'Naman Kumar ext. 29',
    })
  );
  // 2nd distinct customer with 1 missed call older than 24h -> Lost
  records.push(
    makeRecord({
      uid: 'lost-cust-1',
      timestampIso: '2026-06-08T04:30:00Z', // 10:00 IST on June 8
      phoneRaw: '9800022222',
      userDetail: 'Alisha',
      status: 'Missed',
    })
  );

  const nowMs = Date.parse('2026-06-10T08:00:00Z');
  const filters = { startDate: '2026-06-08', endDate: '2026-06-10' };
  const payload = buildDashboardPayload(records, [], [], [], baseSettings, filters, nowMs);

  // All 8 separate core metrics verified
  const cm = payload.coreMetrics;
  assert.equal(cm.totalIncomingMissedEvents, 11); // 10 + 1 (NEVER deduplicated, NEVER subtracted!)
  assert.equal(cm.totalOutgoingFailedAttempts, 1);
  assert.equal(cm.uniqueMissedCustomers, 2);
  assert.equal(cm.successfullyConnectedUniqueCustomers, 1);
  assert.equal(cm.lostUniqueCustomers, 1);
  assert.equal(cm.pendingVerificationCustomers, 0);
  assert.equal(cm.totalCallbackAttempts, 2);
  assert.equal(cm.totalMissedEventsBeforeRecovery, 10);
  assert.equal(cm.uniqueCustomersFormulaPassed, true);

  // Hourly missed call analysis counts EVERY missed event at its original IST hour
  assert.equal(formatHourRangeLabel(10), '10:00–11:00');
  assert.equal(formatHourRangeLabel(23), '23:00–00:00');
  assert.equal(payload.charts.hourlyTrend[10].missed, 7); // 6 from cust1 + 1 from cust2
  assert.equal(payload.charts.hourlyTrend[11].missed, 4); // 4 from cust1

  // Cumulative buckets include all 8 (Within 5m..60m + Above 60m) with associated missed events
  assert.equal(payload.cumulativeRecovery.length, 8);
  const above60 = payload.cumulativeRecovery[7];
  assert.equal(above60.label, 'Above 60 min');
  assert.equal(above60.count, 1);
  assert.equal(above60.associatedMissedEvents, 10);

  // Drilldown checks
  const missedDrill = buildDrilldownPayload(records, [], [], baseSettings, filters, 'missed_events', {}, nowMs);
  assert.equal(missedDrill.totalCount, 11);

  const hour10Drill = buildDrilldownPayload(records, [], [], baseSettings, filters, 'hourly_missed', { hour: 10 }, nowMs);
  assert.equal(hour10Drill.totalCount, 7);

  const uniqDrill = buildDrilldownPayload(records, [], [], baseSettings, filters, 'unique_customers', {}, nowMs);
  assert.equal(uniqDrill.totalCount, 2);

  const lostDrill = buildDrilldownPayload(records, [], [], baseSettings, filters, 'lost_customers', {}, nowMs);
  assert.equal(lostDrill.totalCount, 1);
  assert.equal(lostDrill.customers[0].phoneNormalized, '9800022222');

  const bucketDrill = buildDrilldownPayload(
    records,
    [],
    [],
    baseSettings,
    filters,
    'recovery_bucket',
    { above60: true, maxMinutes: null },
    nowMs
  );
  assert.equal(bucketDrill.totalCount, 1);
  assert.equal(bucketDrill.totalAssociatedMissedEvents, 10);
});


