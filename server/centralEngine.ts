import {
  APPROVED_AGENTS,
  type AgentMapping,
  type AgentReconciliationRow,
  type AppSettings,
  type CentralDashboardPayload,
  type ComparisonMetricRow,
  type CrossAgentRecoveryPair,
  type DataQualityDiagnosticItem,
  type FilterParams,
  type ImportBatch,
  type OverviewDayRow,
  type OverviewHourRow,
  type OverviewTotalRow,
  type ReconciliationCheckItem,
  type RecoveryAgentPerformanceRow,
} from '../shared/constants.ts';
import type { CallRecord } from '../shared/constants.ts';
import {
  expandRecordToLegs,
  filterRecords,
  formatHourRangeLabel,
  formatPhoneDisplay,
  isConnectedEvent,
  isMissedCallEvent,
  isOutgoingCallEvent,
  normalizePhone,
  toIstParts,
  type AttributedCallLeg,
} from './recoveryEngine.ts';
import { computeFrtAcdData } from './frtAcdEngine.ts';

const APPROVED_SET = new Set<string>(APPROVED_AGENTS);
const UNASSIGNED_LABEL = 'Unassigned';
const CUMULATIVE_MINUTES = [5, 10, 15, 20, 25, 30, 60] as const;

function canonicalSlot(leg: AttributedCallLeg): string {
  if (leg.isApprovedRoster && APPROVED_SET.has(leg.displayName)) {
    return leg.displayName;
  }
  return UNASSIGNED_LABEL;
}

function pctOrNull(num: number, denom: number): number | null {
  if (denom <= 0 || !Number.isFinite(num) || !Number.isFinite(denom)) return null;
  return Number(((num / denom) * 100).toFixed(1));
}

function avgOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Math.round(sum / values.length);
}

function formatPeriodLabel(filters: FilterParams, records: CallRecord[]): string {
  if (filters.startDate && filters.endDate) {
    if (filters.startDate === filters.endDate) return filters.startDate;
    return `${filters.startDate} to ${filters.endDate}`;
  }
  if (filters.startDate) return `From ${filters.startDate}`;
  if (filters.endDate) return `Until ${filters.endDate}`;
  if (records.length === 0) return 'All Time';
  const dates = records
    .map((r) => toIstParts(r.timestampIso).date)
    .filter(Boolean)
    .sort();
  if (dates.length === 0) return 'All Time';
  return dates[0] === dates[dates.length - 1]
    ? dates[0]
    : `${dates[0]} to ${dates[dates.length - 1]}`;
}

function isValidPhone(normalized: string): boolean {
  return normalized.length >= 7 && normalized.length <= 15 && /^\d+$/.test(normalized);
}

interface QualifyingLegEntry {
  leg: AttributedCallLeg;
  slot: string;
  tsMs: number;
  phone: string;
  dateKey: string;
  dateLabel: string;
  hourIndex: number;
  displayTime: string;
}

function buildActivePeriodEndMs(filters: FilterParams, periodRecords: CallRecord[]): number {
  if (filters.endDate) {
    const endTime = filters.endTime && /^\d{2}:\d{2}$/.test(filters.endTime) ? filters.endTime : '23:59';
    const parsed = Date.parse(`${filters.endDate}T${endTime}:59.999+05:30`);
    if (Number.isFinite(parsed)) return parsed;
  }
  let maxMs = 0;
  for (const r of periodRecords) {
    const ms = Date.parse(r.timestampIso);
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs > 0 ? maxMs : Date.now();
}

export function buildCentralDashboardPayload(
  allRecords: CallRecord[],
  importBatches: ImportBatch[],
  agentMappings: AgentMapping[],
  settings: AppSettings,
  filters: FilterParams,
  nowMs: number = Date.now(),
  overrideRecoveryWindowHours?: number
): CentralDashboardPayload {
  const recoveryWindowHours = Math.max(
    1,
    Math.min(720, overrideRecoveryWindowHours ?? settings.observationWindowHours ?? 24)
  );
  const recoveryWindowMs = recoveryWindowHours * 3600_000;

  // Date/time scoped records (preserving all agent legs for strict reconciliation)
  const dateOnlyFilters: FilterParams = {
    startDate: filters.startDate,
    endDate: filters.endDate,
    startTime: filters.startTime,
    endTime: filters.endTime,
    department: filters.department,
    phone: filters.phone,
  };
  const periodRecords = filterRecords(allRecords, dateOnlyFilters);
  const periodEndMs = buildActivePeriodEndMs(dateOnlyFilters, periodRecords);

  // Track non-roster raw agent names seen in period
  const nonRosterMap = new Map<string, number>();
  const extensionByAgent = new Map<string, string>();

  // Expand period records into attributed legs
  const periodLegs: QualifyingLegEntry[] = [];
  for (const r of periodRecords) {
    const tsMs = Date.parse(r.timestampIso);
    if (!Number.isFinite(tsMs)) continue;
    const parts = toIstParts(r.timestampIso);
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    const legs = expandRecordToLegs(r, agentMappings);

    for (const leg of legs) {
      const slot = canonicalSlot(leg);
      if (leg.extension && slot !== UNASSIGNED_LABEL && !extensionByAgent.has(slot)) {
        extensionByAgent.set(slot, leg.extension);
      }
      if (slot === UNASSIGNED_LABEL && leg.displayName && leg.displayName !== UNASSIGNED_LABEL) {
        nonRosterMap.set(leg.displayName, (nonRosterMap.get(leg.displayName) ?? 0) + 1);
      }
      periodLegs.push({
        leg,
        slot,
        tsMs,
        phone,
        dateKey: parts.date,
        dateLabel: parts.displayDate,
        hourIndex: parts.hour,
        displayTime: parts.displayTime,
      });
    }
  }

  // Sort chronologically for deterministic earliest-event attribution
  periodLegs.sort((a, b) => a.tsMs - b.tsMs || a.leg.legIndex - b.leg.legIndex);

  // Build full-dataset indexes of qualifying connected events per normalized phone,
  // strictly separated by direction:
  //   - inboundReceivedByPhone: customer called back and an agent RECEIVED the inbound call
  //   - outboundCallbackByPhone: an agent made an OUTBOUND callback and CONNECTED
  // (Searches allRecords so post-period connections also recover prior missed calls.)
  interface ConnectedEventRef {
    tsMs: number;
    iso: string;
    agentSlot: string;
    rawAgent: string;
    channel: 'inbound_received' | 'outbound_callback';
    record: CallRecord;
  }

  const inboundReceivedByPhone = new Map<string, ConnectedEventRef[]>();
  const outboundCallbackByPhone = new Map<string, ConnectedEventRef[]>();

  for (const r of allRecords) {
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    if (!phone) continue;
    const tsMs = Date.parse(r.timestampIso);
    if (!Number.isFinite(tsMs)) continue;
    const legs = expandRecordToLegs(r, agentMappings);

    const inboundLeg = legs.find(
      (l) => l.direction === 'incoming' && l.outcome === 'received'
    );
    const outboundLeg = legs.find(
      (l) => l.direction === 'outgoing' && l.outcome === 'connected'
    );

    if (inboundLeg) {
      const list = inboundReceivedByPhone.get(phone) ?? [];
      list.push({
        tsMs,
        iso: r.timestampIso,
        agentSlot: canonicalSlot(inboundLeg),
        rawAgent: inboundLeg.displayName,
        channel: 'inbound_received',
        record: r,
      });
      inboundReceivedByPhone.set(phone, list);
    }

    if (outboundLeg) {
      const list = outboundCallbackByPhone.get(phone) ?? [];
      list.push({
        tsMs,
        iso: r.timestampIso,
        agentSlot: canonicalSlot(outboundLeg),
        rawAgent: outboundLeg.displayName,
        channel: 'outbound_callback',
        record: r,
      });
      outboundCallbackByPhone.set(phone, list);
    }

    if (!legs.length && isConnectedEvent(r)) {
      const isOut = isOutgoingCallEvent(r);
      const target = isOut ? outboundCallbackByPhone : inboundReceivedByPhone;
      const list = target.get(phone) ?? [];
      list.push({
        tsMs,
        iso: r.timestampIso,
        agentSlot: UNASSIGNED_LABEL,
        rawAgent: UNASSIGNED_LABEL,
        channel: isOut ? 'outbound_callback' : 'inbound_received',
        record: r,
      });
      target.set(phone, list);
    }
  }
  for (const list of inboundReceivedByPhone.values()) {
    list.sort((a, b) => a.tsMs - b.tsMs);
  }
  for (const list of outboundCallbackByPhone.values()) {
    list.sort((a, b) => a.tsMs - b.tsMs);
  }

  // -------------------------------------------------------------------------
  // 1. EVENT-WISE COUNTS (never deduplicated, never subtracted on recovery)
  // -------------------------------------------------------------------------
  const eventWiseTotalCalls = periodLegs.length;
  const incomingLegs = periodLegs.filter((e) => e.leg.direction === 'incoming');
  const incomingMissedLegs = incomingLegs.filter((e) => e.leg.outcome === 'missed');
  const eventWiseMissedCalls = incomingMissedLegs.length;
  const eventWiseConnectedLegs = periodLegs.filter(
    (e) => e.leg.outcome === 'received' || e.leg.outcome === 'connected'
  ).length;
  const eventWiseUnsuccessfulLegs = periodLegs.filter(
    (e) => e.leg.outcome === 'missed' || e.leg.outcome === 'unsuccessful'
  ).length;

  // -------------------------------------------------------------------------
  // 2. ACTUAL UNIQUE CUSTOMER COUNTS (normalized phone numbers)
  // -------------------------------------------------------------------------
  // Total Unique Customers in period -> attributed to earliest qualifying event in period
  const uniqueCustomerEarliest = new Map<string, QualifyingLegEntry>();
  for (const entry of periodLegs) {
    if (!entry.phone) continue;
    if (!uniqueCustomerEarliest.has(entry.phone)) {
      uniqueCustomerEarliest.set(entry.phone, entry);
    }
  }
  const totalUniqueCustomers = uniqueCustomerEarliest.size;

  // Actual Unique Missed Customers in period -> attributed to earliest qualifying incoming missed event
  const uniqueMissedMap = new Map<
    string,
    {
      earliest: QualifyingLegEntry;
      missedEventsCount: number;
    }
  >();
  for (const entry of incomingMissedLegs) {
    if (!entry.phone) continue;
    const existing = uniqueMissedMap.get(entry.phone);
    if (!existing) {
      uniqueMissedMap.set(entry.phone, { earliest: entry, missedEventsCount: 1 });
    } else {
      existing.missedEventsCount++;
    }
  }
  const actualUniqueMissed = uniqueMissedMap.size;

  // Evaluate recovery for each Actual Unique Missed Customer (including post-period connected events!)
  interface CustomerOutcomeInternal {
    phoneNormalized: string;
    phoneDisplay: string;
    primaryAgent: string;
    missedCallAgent: string;
    receivingAgent: string | null;
    receivingCallIso: string | null;
    receivingCallLabel: string | null;
    recoveryAgent: string | null; // Outbound callback recovery agent
    recoveryCallIso: string | null;
    recoveryCallLabel: string | null;
    overallRecoveryAgent: string | null; // First successful connection agent (inbound or outbound)
    recoveryChannel: 'inbound_received' | 'outbound_callback' | null;
    firstMissedIso: string;
    firstMissedLabel: string;
    firstMissedMs: number;
    dateKey: string;
    hourIndex: number;
    missedEventsCount: number;
    firstConnectedIso: string | null;
    firstConnectedLabel: string | null;
    recoverySeconds: number | null;
    status: 'Recovered' | 'Lost';
    withinOpenWindow: boolean;
    recoveredAfterPeriod: boolean;
  }

  const formatIstLabel = (iso: string) => {
    const p = toIstParts(iso);
    return `${p.displayDate} · ${p.displayTime}`;
  };

  const customerOutcomes: CustomerOutcomeInternal[] = [];
  let recoveredUnique = 0;
  let inboundRecoveredCount = 0;
  let outboundCallbackRecoveredCount = 0;
  let lostUnique = 0;
  let pendingWithinWindow = 0;
  let postPeriodRecoveredCount = 0;
  const recoverySecondsList: number[] = [];

  for (const [phone, info] of uniqueMissedMap.entries()) {
    const firstMissedMs = info.earliest.tsMs;
    const phoneDisplay = formatPhoneDisplay(phone, info.earliest.leg.record.phoneRaw);
    const firstMissedLabel = `${info.earliest.dateLabel} · ${info.earliest.displayTime}`;

    // Earliest qualifying INBOUND RECEIVED call strictly after first missed call
    const firstReceiving = (inboundReceivedByPhone.get(phone) ?? []).find(
      (c) => c.tsMs > firstMissedMs
    ) ?? null;

    // Earliest qualifying OUTBOUND CONNECTED CALLBACK strictly after first missed call
    const firstCallback = (outboundCallbackByPhone.get(phone) ?? []).find(
      (c) => c.tsMs > firstMissedMs
    ) ?? null;

    // First successful connection across BOTH channels determines recovery time & unique outcome
    let firstConnection: ConnectedEventRef | null = null;
    if (firstReceiving && firstCallback) {
      firstConnection = firstReceiving.tsMs <= firstCallback.tsMs ? firstReceiving : firstCallback;
    } else {
      firstConnection = firstReceiving ?? firstCallback;
    }

    const isRecovered = Boolean(firstConnection);
    const recoverySeconds = firstConnection
      ? Math.max(0, Math.round((firstConnection.tsMs - firstMissedMs) / 1000))
      : null;
    const recoveredAfterPeriod = firstConnection ? firstConnection.tsMs > periodEndMs : false;
    const withinOpenWindow = !isRecovered && nowMs - firstMissedMs < recoveryWindowMs;

    if (isRecovered && firstConnection) {
      recoveredUnique++;
      if (firstConnection.channel === 'inbound_received') inboundRecoveredCount++;
      else outboundCallbackRecoveredCount++;
      if (recoverySeconds !== null) recoverySecondsList.push(recoverySeconds);
      if (recoveredAfterPeriod) postPeriodRecoveredCount++;
    } else {
      lostUnique++;
      if (withinOpenWindow) pendingWithinWindow++;
    }

    customerOutcomes.push({
      phoneNormalized: phone,
      phoneDisplay,
      primaryAgent: info.earliest.slot,
      missedCallAgent: info.earliest.slot, // Preserved permanently; never overwritten by receiving/recovery agent
      receivingAgent: firstReceiving ? firstReceiving.agentSlot : null,
      receivingCallIso: firstReceiving ? firstReceiving.iso : null,
      receivingCallLabel: firstReceiving ? formatIstLabel(firstReceiving.iso) : null,
      recoveryAgent: firstCallback ? firstCallback.agentSlot : null,
      recoveryCallIso: firstCallback ? firstCallback.iso : null,
      recoveryCallLabel: firstCallback ? formatIstLabel(firstCallback.iso) : null,
      overallRecoveryAgent: firstConnection ? firstConnection.agentSlot : null,
      recoveryChannel: firstConnection ? firstConnection.channel : null,
      firstMissedIso: info.earliest.leg.record.timestampIso,
      firstMissedLabel,
      firstMissedMs,
      dateKey: info.earliest.dateKey,
      hourIndex: info.earliest.hourIndex,
      missedEventsCount: info.missedEventsCount,
      firstConnectedIso: firstConnection ? firstConnection.iso : null,
      firstConnectedLabel: firstConnection ? formatIstLabel(firstConnection.iso) : null,
      recoverySeconds,
      status: isRecovered ? 'Recovered' : 'Lost',
      withinOpenWindow,
      recoveredAfterPeriod,
    });
  }

  customerOutcomes.sort((a, b) => b.firstMissedMs - a.firstMissedMs);

  // Also count unique customers with at least one connected call in period
  const uniqueConnectedInPeriod = new Set<string>();
  for (const e of periodLegs) {
    if (e.phone && (e.leg.outcome === 'received' || e.leg.outcome === 'connected')) {
      uniqueConnectedInPeriod.add(e.phone);
    }
  }

  const comparisonRows: ComparisonMetricRow[] = [
    {
      metric: 'Total Calls',
      eventWise: eventWiseTotalCalls,
      actualUnique: totalUniqueCustomers,
      note: 'All qualifying call legs vs distinct normalized phone numbers',
    },
    {
      metric: 'Missed Calls',
      eventWise: eventWiseMissedCalls,
      actualUnique: actualUniqueMissed,
      note: 'Every incoming missed event vs unique customers who missed a call',
    },
    {
      metric: 'Recovered',
      eventWise: eventWiseConnectedLegs,
      actualUnique: recoveredUnique,
      note: 'Connected/received call legs vs unique missed customers subsequently connected',
    },
    {
      metric: 'Lost',
      eventWise: eventWiseUnsuccessfulLegs,
      actualUnique: lostUnique,
      note: 'Unsuccessful call legs vs unique missed customers not yet connected',
    },
  ];

  // -------------------------------------------------------------------------
  // 3. EXACT AGENT-WISE RECONCILIATION (21 Approved Agents + Unassigned + TEAM TOTAL)
  // -------------------------------------------------------------------------
  const allSlots = [...APPROVED_AGENTS, UNASSIGNED_LABEL];
  const agentEvents = new Map<string, number>();
  const agentMissedEvents = new Map<string, number>();
  const agentUniqueCust = new Map<string, number>();
  const agentUniqueMissed = new Map<string, number>();
  const agentRecoveredUnique = new Map<string, number>();
  const agentLostUnique = new Map<string, number>();
  const agentPendingWindow = new Map<string, number>();
  const agentRecoveryTimes = new Map<string, number[]>();

  for (const s of allSlots) {
    agentEvents.set(s, 0);
    agentMissedEvents.set(s, 0);
    agentUniqueCust.set(s, 0);
    agentUniqueMissed.set(s, 0);
    agentRecoveredUnique.set(s, 0);
    agentLostUnique.set(s, 0);
    agentPendingWindow.set(s, 0);
    agentRecoveryTimes.set(s, []);
  }

  for (const e of periodLegs) {
    agentEvents.set(e.slot, (agentEvents.get(e.slot) ?? 0) + 1);
    if (e.leg.direction === 'incoming' && e.leg.outcome === 'missed') {
      agentMissedEvents.set(e.slot, (agentMissedEvents.get(e.slot) ?? 0) + 1);
    }
  }

  for (const entry of uniqueCustomerEarliest.values()) {
    agentUniqueCust.set(entry.slot, (agentUniqueCust.get(entry.slot) ?? 0) + 1);
  }

  for (const co of customerOutcomes) {
    agentUniqueMissed.set(co.primaryAgent, (agentUniqueMissed.get(co.primaryAgent) ?? 0) + 1);
    if (co.status === 'Recovered') {
      agentRecoveredUnique.set(
        co.primaryAgent,
        (agentRecoveredUnique.get(co.primaryAgent) ?? 0) + 1
      );
      if (co.recoverySeconds !== null) {
        agentRecoveryTimes.get(co.primaryAgent)?.push(co.recoverySeconds);
      }
    } else {
      agentLostUnique.set(co.primaryAgent, (agentLostUnique.get(co.primaryAgent) ?? 0) + 1);
      if (co.withinOpenWindow) {
        agentPendingWindow.set(
          co.primaryAgent,
          (agentPendingWindow.get(co.primaryAgent) ?? 0) + 1
        );
      }
    }
  }

  const agentReconciliationRows: AgentReconciliationRow[] = allSlots.map((slot) => {
    const uniqMissed = agentUniqueMissed.get(slot) ?? 0;
    const recUniq = agentRecoveredUnique.get(slot) ?? 0;
    return {
      agentName: slot,
      extension: extensionByAgent.get(slot) ?? '',
      isUnassignedRow: slot === UNASSIGNED_LABEL,
      totalCallEvents: agentEvents.get(slot) ?? 0,
      totalUniqueCustomers: agentUniqueCust.get(slot) ?? 0,
      eventWiseMissedCalls: agentMissedEvents.get(slot) ?? 0,
      actualUniqueMissedCustomers: uniqMissed,
      recoveredUniqueCustomers: recUniq,
      lostUniqueCustomers: agentLostUnique.get(slot) ?? 0,
      pendingWithinWindow: agentPendingWindow.get(slot) ?? 0,
      avgRecoverySeconds: avgOrNull(agentRecoveryTimes.get(slot) ?? []),
      recoveryRatePct: pctOrNull(recUniq, uniqMissed),
    };
  });

  const sumAgentEvents = agentReconciliationRows.reduce((s, r) => s + r.totalCallEvents, 0);
  const sumAgentUniqueCust = agentReconciliationRows.reduce(
    (s, r) => s + r.totalUniqueCustomers,
    0
  );
  const sumAgentEventMissed = agentReconciliationRows.reduce(
    (s, r) => s + r.eventWiseMissedCalls,
    0
  );
  const sumAgentUniqueMissed = agentReconciliationRows.reduce(
    (s, r) => s + r.actualUniqueMissedCustomers,
    0
  );
  const sumAgentRecovered = agentReconciliationRows.reduce(
    (s, r) => s + r.recoveredUniqueCustomers,
    0
  );
  const sumAgentLost = agentReconciliationRows.reduce((s, r) => s + r.lostUniqueCustomers, 0);

  const agentReconciliationTotal: AgentReconciliationRow = {
    agentName: 'TEAM TOTAL',
    extension: '',
    isUnassignedRow: false,
    totalCallEvents: sumAgentEvents,
    totalUniqueCustomers: sumAgentUniqueCust,
    eventWiseMissedCalls: sumAgentEventMissed,
    actualUniqueMissedCustomers: sumAgentUniqueMissed,
    recoveredUniqueCustomers: sumAgentRecovered,
    lostUniqueCustomers: sumAgentLost,
    pendingWithinWindow,
    avgRecoverySeconds: avgOrNull(recoverySecondsList),
    recoveryRatePct: pctOrNull(sumAgentRecovered, sumAgentUniqueMissed),
  };

  // -------------------------------------------------------------------------
  // 4. AGENT RECOVERY PERFORMANCE (Missed Call Agent vs Receiving Agent vs Recovery Agent)
  // -------------------------------------------------------------------------
  const recAgentMap = new Map<string, RecoveryAgentPerformanceRow>();
  const recAgentTimes = new Map<string, number[]>();
  for (const slot of allSlots) {
    recAgentMap.set(slot, {
      agentName: slot,
      extension: extensionByAgent.get(slot) ?? '',
      isUnassignedRow: slot === UNASSIGNED_LABEL,
      missedCallsHandled: agentMissedEvents.get(slot) ?? 0,
      missedCustomersOwned: 0,
      customersSubsequentlyReceived: 0,
      customersRecoveredViaCallback: 0,
      recoveredAsMissedOwner: 0,
      lostCustomersOwned: 0,
      recoveredAsRecoveryAgent: 0,
      avgRecoverySecondsAsRecoveryAgent: null,
      rec5: 0,
      rec10: 0,
      rec15: 0,
      rec20: 0,
      rec25: 0,
      rec30: 0,
      rec60: 0,
      recAbove60: 0,
    });
    recAgentTimes.set(slot, []);
  }

  const pairCounts = new Map<string, { missed: string; recovery: string; times: number[]; count: number }>();

  const cumBucketCounts = new Map<number, number>();
  for (const m of CUMULATIVE_MINUTES) cumBucketCounts.set(m, 0);
  let above60Count = 0;

  for (const co of customerOutcomes) {
    const ownerRow = recAgentMap.get(co.missedCallAgent);
    if (ownerRow) {
      ownerRow.missedCustomersOwned++;
      if (co.status === 'Recovered') ownerRow.recoveredAsMissedOwner++;
      else ownerRow.lostCustomersOwned++;
    }

    // Separate channel attribution (inbound receiving vs outbound callback)
    if (co.receivingAgent) {
      const recvRow = recAgentMap.get(co.receivingAgent);
      if (recvRow) recvRow.customersSubsequentlyReceived++;
    }
    if (co.recoveryAgent) {
      const cbRow = recAgentMap.get(co.recoveryAgent);
      if (cbRow) cbRow.customersRecoveredViaCallback++;
    }

    // First-connection unique recovery credit (strictly 1 credit per recovered unique customer)
    if (co.status === 'Recovered' && co.overallRecoveryAgent && co.recoverySeconds !== null) {
      const minutes = co.recoverySeconds / 60;
      const recRow = recAgentMap.get(co.overallRecoveryAgent);
      if (recRow) {
        recRow.recoveredAsRecoveryAgent++;
        recAgentTimes.get(co.overallRecoveryAgent)?.push(co.recoverySeconds);
        // Cumulative buckets (5, 10, 15, 20, 25, 30, 60 Min)
        if (minutes <= 5) recRow.rec5++;
        if (minutes <= 10) recRow.rec10++;
        if (minutes <= 15) recRow.rec15++;
        if (minutes <= 20) recRow.rec20++;
        if (minutes <= 25) recRow.rec25++;
        if (minutes <= 30) recRow.rec30++;
        if (minutes <= 60) recRow.rec60++;
        else recRow.recAbove60++;
      }

      for (const m of CUMULATIVE_MINUTES) {
        if (minutes <= m) cumBucketCounts.set(m, (cumBucketCounts.get(m) ?? 0) + 1);
      }
      if (minutes > 60) above60Count++;

      const pairKey = `${co.missedCallAgent}||${co.overallRecoveryAgent}`;
      const existingPair = pairCounts.get(pairKey) ?? {
        missed: co.missedCallAgent,
        recovery: co.overallRecoveryAgent,
        times: [],
        count: 0,
      };
      existingPair.count++;
      existingPair.times.push(co.recoverySeconds);
      pairCounts.set(pairKey, existingPair);
    }
  }

  const recoveryAgentRows: RecoveryAgentPerformanceRow[] = allSlots.map((slot) => {
    const row = recAgentMap.get(slot)!;
    return {
      ...row,
      avgRecoverySecondsAsRecoveryAgent: avgOrNull(recAgentTimes.get(slot) ?? []),
    };
  });

  const recoveryAgentTotal: RecoveryAgentPerformanceRow = {
    agentName: 'TEAM TOTAL',
    extension: '',
    isUnassignedRow: false,
    missedCallsHandled: recoveryAgentRows.reduce((s, r) => s + r.missedCallsHandled, 0),
    missedCustomersOwned: recoveryAgentRows.reduce((s, r) => s + r.missedCustomersOwned, 0),
    customersSubsequentlyReceived: recoveryAgentRows.reduce(
      (s, r) => s + r.customersSubsequentlyReceived,
      0
    ),
    customersRecoveredViaCallback: recoveryAgentRows.reduce(
      (s, r) => s + r.customersRecoveredViaCallback,
      0
    ),
    recoveredAsMissedOwner: recoveryAgentRows.reduce((s, r) => s + r.recoveredAsMissedOwner, 0),
    lostCustomersOwned: recoveryAgentRows.reduce((s, r) => s + r.lostCustomersOwned, 0),
    recoveredAsRecoveryAgent: recoveryAgentRows.reduce(
      (s, r) => s + r.recoveredAsRecoveryAgent,
      0
    ),
    avgRecoverySecondsAsRecoveryAgent: avgOrNull(recoverySecondsList),
    rec5: recoveryAgentRows.reduce((s, r) => s + r.rec5, 0),
    rec10: recoveryAgentRows.reduce((s, r) => s + r.rec10, 0),
    rec15: recoveryAgentRows.reduce((s, r) => s + r.rec15, 0),
    rec20: recoveryAgentRows.reduce((s, r) => s + r.rec20, 0),
    rec25: recoveryAgentRows.reduce((s, r) => s + r.rec25, 0),
    rec30: recoveryAgentRows.reduce((s, r) => s + r.rec30, 0),
    rec60: recoveryAgentRows.reduce((s, r) => s + r.rec60, 0),
    recAbove60: recoveryAgentRows.reduce((s, r) => s + r.recAbove60, 0),
  };

  const crossAgentPairs: CrossAgentRecoveryPair[] = [...pairCounts.values()]
    .map((p) => ({
      missedCallAgent: p.missed,
      recoveryAgent: p.recovery,
      count: p.count,
      avgRecoverySeconds: avgOrNull(p.times),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 40);

  // -------------------------------------------------------------------------
  // 5. DAILY & HOURLY RECONCILED PERFORMANCE (Daily totals === Hourly totals)
  // -------------------------------------------------------------------------
  const dayStats = new Map<
    string,
    { label: string; incoming: number; missed: number; recTimes: number[] }
  >();
  const hourStats = Array.from({ length: 24 }, (_, hourIndex) => ({
    hourIndex,
    hourRangeLabel: formatHourRangeLabel(hourIndex),
    incoming: 0,
    missed: 0,
    recTimes: [] as number[],
  }));

  for (const e of incomingLegs) {
    const ds = dayStats.get(e.dateKey) ?? {
      label: e.dateLabel,
      incoming: 0,
      missed: 0,
      recTimes: [],
    };
    ds.incoming++;
    if (e.leg.outcome === 'missed') ds.missed++;
    dayStats.set(e.dateKey, ds);

    hourStats[e.hourIndex].incoming++;
    if (e.leg.outcome === 'missed') hourStats[e.hourIndex].missed++;
  }

  for (const co of customerOutcomes) {
    if (co.status === 'Recovered' && co.recoverySeconds !== null) {
      const ds = dayStats.get(co.dateKey);
      if (ds) ds.recTimes.push(co.recoverySeconds);
      hourStats[co.hourIndex].recTimes.push(co.recoverySeconds);
    }
  }

  const overallDay: OverviewDayRow[] = [...dayStats.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateKey, d]) => ({
      dateKey,
      dateLabel: d.label,
      totalIncomingCalls: d.incoming,
      totalMissedCalls: d.missed,
      missedPercentage: pctOrNull(d.missed, d.incoming),
      recoveredCount: d.recTimes.length,
      avgRecoverySeconds: avgOrNull(d.recTimes),
    }));

  const overallHour: OverviewHourRow[] = hourStats.map((h) => ({
    hourIndex: h.hourIndex,
    hourRangeLabel: h.hourRangeLabel,
    totalIncomingCalls: h.incoming,
    totalMissedCalls: h.missed,
    missedPercentage: pctOrNull(h.missed, h.incoming),
    recoveredCount: h.recTimes.length,
    avgRecoverySeconds: avgOrNull(h.recTimes),
  }));

  const dailyTotalIncoming = overallDay.reduce((s, d) => s + d.totalIncomingCalls, 0);
  const dailyTotalMissed = overallDay.reduce((s, d) => s + d.totalMissedCalls, 0);
  const dailyTotalRecovered = overallDay.reduce((s, d) => s + d.recoveredCount, 0);
  const hourlyTotalIncoming = overallHour.reduce((s, h) => s + h.totalIncomingCalls, 0);
  const hourlyTotalMissed = overallHour.reduce((s, h) => s + h.totalMissedCalls, 0);
  const hourlyTotalRecovered = overallHour.reduce((s, h) => s + h.recoveredCount, 0);

  const dailyTotalsMatchHourly =
    dailyTotalIncoming === hourlyTotalIncoming &&
    dailyTotalMissed === hourlyTotalMissed &&
    dailyTotalRecovered === hourlyTotalRecovered;

  const overallTotal: OverviewTotalRow = {
    label: 'OVERALL TOTAL',
    totalIncomingCalls: dailyTotalIncoming,
    totalMissedCalls: dailyTotalMissed,
    missedPercentage: pctOrNull(dailyTotalMissed, dailyTotalIncoming),
    recoveredCount: dailyTotalRecovered,
    avgRecoverySeconds: avgOrNull(recoverySecondsList),
  };

  // -------------------------------------------------------------------------
  // 6. AUTOMATED LIVE RECONCILIATION CHECKS (9 checks — never faked!)
  // -------------------------------------------------------------------------
  const reconciliationChecks: ReconciliationCheckItem[] = [
    {
      id: 'total_call_events',
      label: 'Total Call Events = Sum(21 Agents) + Unassigned',
      expected: eventWiseTotalCalls,
      actual: sumAgentEvents,
      delta: sumAgentEvents - eventWiseTotalCalls,
      passed: sumAgentEvents === eventWiseTotalCalls,
      detail: 'Every incoming and outgoing call leg attributed to one row.',
    },
    {
      id: 'total_unique_customers',
      label: 'Total Unique Customers = Sum(21 Agents) + Unassigned',
      expected: totalUniqueCustomers,
      actual: sumAgentUniqueCust,
      delta: sumAgentUniqueCust - totalUniqueCustomers,
      passed: sumAgentUniqueCust === totalUniqueCustomers,
      detail: 'Each normalized phone number attributed to its earliest event agent.',
    },
    {
      id: 'event_wise_missed',
      label: 'Event-wise Missed = Sum(21 Agents) + Unassigned',
      expected: eventWiseMissedCalls,
      actual: sumAgentEventMissed,
      delta: sumAgentEventMissed - eventWiseMissedCalls,
      passed: sumAgentEventMissed === eventWiseMissedCalls,
      detail: 'Every incoming missed event counted without deduplication.',
    },
    {
      id: 'actual_unique_missed',
      label: 'Actual Unique Missed = Sum(21 Agents) + Unassigned',
      expected: actualUniqueMissed,
      actual: sumAgentUniqueMissed,
      delta: sumAgentUniqueMissed - actualUniqueMissed,
      passed: sumAgentUniqueMissed === actualUniqueMissed,
      detail: 'Each missed customer assigned once to their earliest missed event agent.',
    },
    {
      id: 'unique_outcome_balance',
      label: 'Recovered Unique + Lost Unique = Actual Unique Missed',
      expected: actualUniqueMissed,
      actual: recoveredUnique + lostUnique,
      delta: recoveredUnique + lostUnique - actualUniqueMissed,
      passed: recoveredUnique + lostUnique === actualUniqueMissed,
      detail: `Includes ${pendingWithinWindow} customer(s) still within the ${recoveryWindowHours}h recovery window.`,
    },
    {
      id: 'recovery_agent_credit_balance',
      label: 'Sum(Recovery Agent Credits) = Recovered Unique',
      expected: recoveredUnique,
      actual: recoveryAgentTotal.recoveredAsRecoveryAgent,
      delta: recoveryAgentTotal.recoveredAsRecoveryAgent - recoveredUnique,
      passed: recoveryAgentTotal.recoveredAsRecoveryAgent === recoveredUnique,
      detail: 'Each recovered unique customer credits exactly one Recovery Agent.',
    },
    {
      id: 'daily_vs_hourly',
      label: 'Daily Totals = Hourly Totals (Incoming, Missed & Recovered)',
      expected: dailyTotalIncoming + dailyTotalMissed + dailyTotalRecovered,
      actual: hourlyTotalIncoming + hourlyTotalMissed + hourlyTotalRecovered,
      delta:
        hourlyTotalIncoming +
        hourlyTotalMissed +
        hourlyTotalRecovered -
        (dailyTotalIncoming + dailyTotalMissed + dailyTotalRecovered),
      passed: dailyTotalsMatchHourly,
      detail: `Daily (${dailyTotalIncoming}/${dailyTotalMissed}/${dailyTotalRecovered}) vs Hourly (${hourlyTotalIncoming}/${hourlyTotalMissed}/${hourlyTotalRecovered}).`,
    },
    {
      id: 'channel_attribution_balance',
      label: 'Inbound Received First + Outbound Callback First = Recovered Unique',
      expected: recoveredUnique,
      actual: inboundRecoveredCount + outboundCallbackRecoveredCount,
      delta: inboundRecoveredCount + outboundCallbackRecoveredCount - recoveredUnique,
      passed: inboundRecoveredCount + outboundCallbackRecoveredCount === recoveredUnique,
      detail: `Inbound received first (${inboundRecoveredCount}) + Outbound callback first (${outboundCallbackRecoveredCount}).`,
    },
    {
      id: 'agent_lost_balance',
      label: 'Sum(Unique Lost per Agent) = Lost Unique',
      expected: lostUnique,
      actual: recoveryAgentTotal.lostCustomersOwned,
      delta: recoveryAgentTotal.lostCustomersOwned - lostUnique,
      passed: recoveryAgentTotal.lostCustomersOwned === lostUnique,
      detail: 'Each lost unique customer remains attributed to their original Missed Call Agent.',
    },
  ];

  // -------------------------------------------------------------------------
  // 7. DATA QUALITY DIAGNOSTICS (All 9 Required Checks)
  // -------------------------------------------------------------------------
  const missingPhoneRecords: string[] = [];
  const invalidPhoneRecords: string[] = [];
  const missingTimestampRecords: string[] = [];
  const invalidDirectionRecords: string[] = [];
  const noExplicitUidRecords: string[] = [];
  const unassignedAgentRecords: string[] = [];
  const unknownAgentRecords: string[] = [];
  const uidCounts = new Map<string, number>();
  const statusByPhoneTs = new Map<string, Set<string>>();

  for (const r of periodRecords) {
    const norm = normalizePhone(r.phoneNormalized || r.phoneRaw);
    if (!norm && !r.phoneRaw.trim()) {
      missingPhoneRecords.push(r.uid);
    } else if (!isValidPhone(norm)) {
      invalidPhoneRecords.push(`${r.uid} (${r.phoneRaw || norm})`);
    }

    const tsMs = Date.parse(r.timestampIso);
    if (!r.timestampIso || !Number.isFinite(tsMs)) {
      missingTimestampRecords.push(r.uid);
    }

    const dirRaw = `${r.callType} ${r.event}`.toLowerCase();
    const looksIncoming =
      dirRaw.includes('in') || dirRaw.includes('miss') || r.sourceKind === 'missed_call_detail';
    const looksOutgoing =
      dirRaw.includes('out') || dirRaw.includes('callback') || dirRaw.includes('dial');
    if (!looksIncoming && !looksOutgoing) {
      invalidDirectionRecords.push(`${r.uid} (${r.callType || r.event || 'blank'})`);
    }

    if (!r.uid || r.uid.startsWith('SYNTH-') || r.uid.startsWith('GEN-') || r.uid.startsWith('AUTO-')) {
      noExplicitUidRecords.push(r.uid || '(empty)');
    }

    uidCounts.set(r.uid, (uidCounts.get(r.uid) ?? 0) + 1);

    if (norm && Number.isFinite(tsMs)) {
      const key = `${norm}::${Math.floor(tsMs / 1000)}`;
      const bucket = statusByPhoneTs.get(key) ?? new Set<string>();
      const isConn = isConnectedEvent(r);
      const isMiss = isMissedCallEvent(r);
      if (isConn) bucket.add('connected');
      else if (isMiss) bucket.add('missed');
      else if (isOutgoingCallEvent(r)) bucket.add('outgoing_unsuccessful');
      statusByPhoneTs.set(key, bucket);
    }

    const legs = expandRecordToLegs(r, agentMappings);
    for (const l of legs) {
      if (!l.displayName || l.displayName === UNASSIGNED_LABEL) {
        unassignedAgentRecords.push(r.uid);
      } else if (!l.isApprovedRoster) {
        unknownAgentRecords.push(`${l.displayName} (${r.uid})`);
      }
    }
  }

  const duplicateEventIds = [...uidCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([uid, count]) => `${uid} (×${count})`);

  const conflictingStatuses = [...statusByPhoneTs.entries()]
    .filter(([, set]) => set.size > 1)
    .map(([key, set]) => `${key.split('::')[0]} (${[...set].join(' vs ')})`);

  const makeDiag = (
    id: string,
    label: string,
    list: string[],
    severityWhenNonZero: 'warning' | 'error',
    detail: string
  ): DataQualityDiagnosticItem => ({
    id,
    label,
    count: list.length,
    severity: list.length === 0 ? 'ok' : severityWhenNonZero,
    detail,
    samples: list.slice(0, 6),
  });

  const dataQualityDiagnostics: DataQualityDiagnosticItem[] = [
    makeDiag(
      'missing_phone',
      'Missing Phone Numbers',
      missingPhoneRecords,
      'error',
      'Call records with empty raw and normalized phone fields.'
    ),
    makeDiag(
      'invalid_phone',
      'Invalid Phone Numbers',
      invalidPhoneRecords,
      'warning',
      'Normalized phone numbers outside 7–15 numeric digits.'
    ),
    makeDiag(
      'unknown_agents',
      'Unknown / Unmapped Agents',
      unknownAgentRecords,
      'warning',
      'Named agents not in the 21 approved roster; grouped under Unassigned.'
    ),
    makeDiag(
      'unassigned_records',
      'Unassigned Records',
      unassignedAgentRecords,
      'warning',
      'Call legs with no agent listed in MyOperator User Detail.'
    ),
    makeDiag(
      'duplicate_uids',
      'Duplicate Event IDs (UID)',
      duplicateEventIds,
      'error',
      'Records sharing identical UID inside the selected period.'
    ),
    makeDiag(
      'conflicting_statuses',
      'Conflicting Call Statuses',
      conflictingStatuses,
      'warning',
      'Same phone number and second having conflicting call outcomes.'
    ),
    makeDiag(
      'missing_timestamps',
      'Missing / Invalid Timestamps',
      missingTimestampRecords,
      'error',
      'Records lacking a valid ISO timestamp.'
    ),
    makeDiag(
      'invalid_direction',
      'Invalid / Unclear Call Direction',
      invalidDirectionRecords,
      'warning',
      'Records whose event/type cannot be classified as incoming or outgoing.'
    ),
    makeDiag(
      'no_explicit_uid',
      'Records Without Explicit UID',
      noExplicitUidRecords,
      'warning',
      'Rows that required a generated/synthetic UID during import.'
    ),
  ];

  const nonRosterAgentNames = [...nonRosterMap.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  const hasSampleData = importBatches.some((b) => b.fileType === 'sample_seed');

  return {
    activePeriodLabel: formatPeriodLabel(dateOnlyFilters, periodRecords),
    timezone: 'Asia/Kolkata',
    recoveryWindowHours,
    totalStoredRecords: allRecords.length,
    comparisonRows,
    overallDay,
    overallHour,
    overallTotal,
    agentReconciliationRows,
    agentReconciliationTotal,
    recoverySummary: {
      actualUniqueMissed,
      recoveredUnique,
      inboundRecoveredCount,
      outboundCallbackRecoveredCount,
      lostUnique,
      pendingWithinWindow,
      recoveryPct: pctOrNull(recoveredUnique, actualUniqueMissed),
      lostPct: pctOrNull(lostUnique, actualUniqueMissed),
      avgRecoverySeconds: avgOrNull(recoverySecondsList),
      postPeriodRecoveredCount,
      cumulativeBuckets: CUMULATIVE_MINUTES.map((m) => {
        const count = cumBucketCounts.get(m) ?? 0;
        return {
          label: `Within ${m} Min`,
          minutes: m,
          count,
          pct: pctOrNull(count, actualUniqueMissed),
        };
      }),
      above60Count,
      above60Pct: pctOrNull(above60Count, actualUniqueMissed),
    },
    recoveryAgentRows,
    recoveryAgentTotal,
    crossAgentPairs,
    reconciliationChecks,
    reconciliationAllPassed: reconciliationChecks.every((c) => c.passed),
    dataQualityDiagnostics,
    dailyTotalsMatchHourly,
    nonRosterAgentNames,
    customerOutcomes: customerOutcomes.slice(0, 500).map((c) => ({
      phoneNormalized: c.phoneNormalized,
      phoneDisplay: c.phoneDisplay,
      primaryAgent: c.primaryAgent,
      missedCallAgent: c.missedCallAgent,
      receivingAgent: c.receivingAgent,
      receivingCallIso: c.receivingCallIso,
      receivingCallLabel: c.receivingCallLabel,
      recoveryAgent: c.recoveryAgent,
      recoveryCallIso: c.recoveryCallIso,
      recoveryCallLabel: c.recoveryCallLabel,
      overallRecoveryAgent: c.overallRecoveryAgent,
      recoveryChannel: c.recoveryChannel,
      firstMissedIso: c.firstMissedIso,
      firstMissedLabel: c.firstMissedLabel,
      missedEventsCount: c.missedEventsCount,
      firstConnectedIso: c.firstConnectedIso,
      firstConnectedLabel: c.firstConnectedLabel,
      recoverySeconds: c.recoverySeconds,
      status: c.status,
      withinOpenWindow: c.withinOpenWindow,
      recoveredAfterPeriod: c.recoveredAfterPeriod,
    })),
    hasSampleData,
    frtAcd: computeFrtAcdData(periodRecords, allRecords, agentMappings).payload,
  };
}

// Re-export count helper used by other modules if needed
export function countUniqueConnectedInPeriod(
  periodRecords: CallRecord[],
  agentMappings: AgentMapping[]
): number {
  const set = new Set<string>();
  for (const r of periodRecords) {
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    if (!phone) continue;
    const legs = expandRecordToLegs(r, agentMappings);
    if (legs.some((l) => l.outcome === 'received' || l.outcome === 'connected')) {
      set.add(phone);
    }
  }
  return set.size;
}
