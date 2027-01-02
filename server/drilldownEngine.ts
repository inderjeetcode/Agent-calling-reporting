import {
  APPROVED_AGENTS,
  type AgentDirectoryRow,
  type AgentDrilldownMetric,
  type AgentDrilldownResponse,
  type AgentDrilldownSummary,
  type AgentMapping,
  type AppSettings,
  type CallRecord,
  type DrilldownCustomerRow,
  type DrilldownEventRow,
  type FilterParams,
  type UnassignedReason,
} from '../shared/constants.ts';
import {
  expandRecordToLegs,
  filterRecords,
  formatHourRangeLabel,
  formatPhoneDisplay,
  isConnectedEvent,
  isOutgoingCallEvent,
  normalizePhone,
  toIstParts,
  type AttributedCallLeg,
} from './recoveryEngine.ts';

const APPROVED_SET = new Set<string>(APPROVED_AGENTS);
const UNASSIGNED_LABEL = 'Unassigned';
const TEAM_TOTAL_LABEL = 'TEAM TOTAL';

export const VALID_AGENT_DRILLDOWN_METRICS = new Set<AgentDrilldownMetric>([
  'agent_directory',
  'all_call_events',
  'unique_customers',
  'missed_events',
  'unique_missed_customers',
  'recovered_customers',
  'lost_customers',
  'received_calls',
  'recovery_time',
  'overall_incoming',
  'overall_missed',
  'overall_recovery_time',
  'unassigned_records',
]);

function canonicalSlot(leg: AttributedCallLeg): string {
  if (leg.isApprovedRoster && APPROVED_SET.has(leg.displayName)) {
    return leg.displayName;
  }
  return UNASSIGNED_LABEL;
}

function classifyUnassignedReason(leg: AttributedCallLeg): UnassignedReason | null {
  if (leg.isApprovedRoster && APPROVED_SET.has(leg.displayName)) return null;
  const rawName = (leg.displayName || '').trim();
  const rawRecordAgent = (leg.record.agentRaw || '').trim();
  if (!rawName || rawName === UNASSIGNED_LABEL) {
    if (rawRecordAgent && rawRecordAgent.toLowerCase() !== 'unassigned') {
      return 'Unmapped Agent';
    }
    return 'Agent Name Missing';
  }
  return 'Unmapped Agent';
}

function formatLegStatus(outcome: AttributedCallLeg['outcome']): string {
  switch (outcome) {
    case 'missed':
      return 'Missed';
    case 'received':
      return 'Received';
    case 'connected':
      return 'Connected';
    case 'unsuccessful':
      return 'Unsuccessful';
    default:
      return 'Other';
  }
}

function pctOrNull(num: number, denom: number): number | null {
  if (denom <= 0 || !Number.isFinite(num) || !Number.isFinite(denom)) return null;
  return Number(((num / denom) * 100).toFixed(1));
}

function avgOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((s, v) => s + v, 0) / values.length);
}

function formatIstLabel(iso: string): string {
  const p = toIstParts(iso);
  return `${p.displayDate} · ${p.displayTime}`;
}

function formatPeriodLabel(filters: FilterParams, records: CallRecord[]): string {
  if (filters.startDate && filters.endDate) {
    if (filters.startDate === filters.endDate) return filters.startDate;
    return `${filters.startDate} to ${filters.endDate}`;
  }
  if (filters.startDate) return `From ${filters.startDate}`;
  if (filters.endDate) return `Until ${filters.endDate}`;
  if (records.length === 0) return 'All Time';
  const dates = records.map((r) => toIstParts(r.timestampIso).date).filter(Boolean).sort();
  if (dates.length === 0) return 'All Time';
  return dates[0] === dates[dates.length - 1] ? dates[0] : `${dates[0]} to ${dates[dates.length - 1]}`;
}

export interface AgentDrilldownQueryOptions {
  metric: AgentDrilldownMetric;
  agent?: string; // specific agent, 'Unassigned', 'TEAM TOTAL', or 'ALL'
  mode?: 'day' | 'hour';
  dateKey?: string; // specific row date from Overall Day
  hour?: number; // specific row hour from Overall Hour
  // Drawer-level server-side refinement filters
  search?: string;
  filterDate?: string;
  filterAgent?: string;
  filterStatus?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  skipPagination?: boolean; // used by CSV/Excel export
}

interface LegEntry {
  leg: AttributedCallLeg;
  slot: string;
  unassignedReason: UnassignedReason | null;
  tsMs: number;
  phone: string;
  dateKey: string;
  dateLabel: string;
  hourIndex: number;
  displayTime: string;
  hourRangeLabel: string;
}

interface ConnectedRef {
  tsMs: number;
  iso: string;
  agentSlot: string;
  channel: 'inbound_received' | 'outbound_callback';
}

interface CustomerOutcomeInfo {
  phone: string;
  phoneDisplay: string;
  contactName: string;
  earliestMissed: LegEntry;
  missedCallAgent: string;
  missedEventsCount: number;
  receivingAgent: string | null;
  receivingCallIso: string | null;
  receivingCallLabel: string | null;
  recoveryAgent: string | null;
  recoveryCallIso: string | null;
  recoveryCallLabel: string | null;
  overallRecoveryAgent: string | null;
  recoveryChannel: 'inbound_received' | 'outbound_callback' | null;
  firstConnectedLabel: string | null;
  recoverySeconds: number | null;
  status: 'Recovered' | 'Lost';
  withinOpenWindow: boolean;
  recoveredAfterPeriod: boolean;
}

export function buildAgentDrilldownPayload(
  periodInputRecords: CallRecord[],
  followUpRecords: CallRecord[],
  agentMappings: AgentMapping[],
  settings: AppSettings,
  baseFilters: FilterParams,
  options: AgentDrilldownQueryOptions,
  nowMs: number = Date.now()
): AgentDrilldownResponse {
  const mode: 'day' | 'hour' = options.mode === 'hour' ? 'hour' : 'day';
  const recoveryWindowHours = Math.max(1, Math.min(720, settings.observationWindowHours ?? 24));
  const recoveryWindowMs = recoveryWindowHours * 3600_000;

  // Apply exact same date/time filter as centralEngine
  const dateOnlyFilters: FilterParams = {
    startDate: baseFilters.startDate,
    endDate: baseFilters.endDate,
    startTime: baseFilters.startTime,
    endTime: baseFilters.endTime,
    department: baseFilters.department,
    phone: baseFilters.phone,
  };
  const periodRecords = filterRecords(periodInputRecords, dateOnlyFilters);

  let periodEndMs = 0;
  if (dateOnlyFilters.endDate) {
    const endTime =
      dateOnlyFilters.endTime && /^\d{2}:\d{2}$/.test(dateOnlyFilters.endTime)
        ? dateOnlyFilters.endTime
        : '23:59';
    const parsed = Date.parse(`${dateOnlyFilters.endDate}T${endTime}:59.999+05:30`);
    if (Number.isFinite(parsed)) periodEndMs = parsed;
  }
  if (!periodEndMs) {
    for (const r of periodRecords) {
      const ms = Date.parse(r.timestampIso);
      if (Number.isFinite(ms) && ms > periodEndMs) periodEndMs = ms;
    }
    if (!periodEndMs) periodEndMs = nowMs;
  }

  // Merge periodRecords + followUpRecords (deduped by UID) solely for subsequent recovery lookup
  const allByUid = new Map<string, CallRecord>();
  for (const r of periodInputRecords) allByUid.set(r.uid, r);
  for (const r of followUpRecords) allByUid.set(r.uid, r);
  const allRecords = [...allByUid.values()];

  // Build available dates list for the drawer date dropdown
  const availableDatesMap = new Map<string, string>();
  const extensionByAgent = new Map<string, string>();
  const periodLegs: LegEntry[] = [];

  for (const r of periodRecords) {
    const tsMs = Date.parse(r.timestampIso);
    if (!Number.isFinite(tsMs)) continue;
    const parts = toIstParts(r.timestampIso);
    availableDatesMap.set(parts.date, parts.displayDate);
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    const legs = expandRecordToLegs(r, agentMappings);

    for (const leg of legs) {
      const slot = canonicalSlot(leg);
      const unassignedReason = slot === UNASSIGNED_LABEL ? classifyUnassignedReason(leg) : null;
      if (leg.extension && slot !== UNASSIGNED_LABEL && !extensionByAgent.has(slot)) {
        extensionByAgent.set(slot, leg.extension);
      }
      periodLegs.push({
        leg,
        slot,
        unassignedReason,
        tsMs,
        phone,
        dateKey: parts.date,
        dateLabel: parts.displayDate,
        hourIndex: parts.hour,
        displayTime: parts.displayTime,
        hourRangeLabel: formatHourRangeLabel(parts.hour),
      });
    }
  }

  periodLegs.sort((a, b) => a.tsMs - b.tsMs || a.leg.legIndex - b.leg.legIndex);

  const availableDates = [...availableDatesMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateKey, label]) => ({ dateKey, label }));

  // Connected event lookup separated strictly by direction (inbound received vs outbound callback)
  const inboundReceivedByPhone = new Map<string, ConnectedRef[]>();
  const outboundCallbackByPhone = new Map<string, ConnectedRef[]>();

  for (const r of allRecords) {
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    if (!phone) continue;
    const tsMs = Date.parse(r.timestampIso);
    if (!Number.isFinite(tsMs)) continue;
    const legs = expandRecordToLegs(r, agentMappings);

    const inboundLeg = legs.find((l) => l.direction === 'incoming' && l.outcome === 'received');
    const outboundLeg = legs.find((l) => l.direction === 'outgoing' && l.outcome === 'connected');

    if (inboundLeg) {
      const list = inboundReceivedByPhone.get(phone) ?? [];
      list.push({
        tsMs,
        iso: r.timestampIso,
        agentSlot: canonicalSlot(inboundLeg),
        channel: 'inbound_received',
      });
      inboundReceivedByPhone.set(phone, list);
    }

    if (outboundLeg) {
      const list = outboundCallbackByPhone.get(phone) ?? [];
      list.push({
        tsMs,
        iso: r.timestampIso,
        agentSlot: canonicalSlot(outboundLeg),
        channel: 'outbound_callback',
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
        channel: isOut ? 'outbound_callback' : 'inbound_received',
      });
      target.set(phone, list);
    }
  }
  for (const list of inboundReceivedByPhone.values()) list.sort((a, b) => a.tsMs - b.tsMs);
  for (const list of outboundCallbackByPhone.values()) list.sort((a, b) => a.tsMs - b.tsMs);

  // Per-phone totals & earliest event attribution (matches centralEngine.ts strictly)
  const totalEventsByPhone = new Map<string, number>();
  const uniqueCustomerEarliest = new Map<string, LegEntry>();
  const incomingMissedLegs = periodLegs.filter(
    (e) => e.leg.direction === 'incoming' && e.leg.outcome === 'missed'
  );
  const incomingLegs = periodLegs.filter((e) => e.leg.direction === 'incoming');
  const uniqueMissedMap = new Map<string, { earliest: LegEntry; missedEventsCount: number }>();

  for (const e of periodLegs) {
    if (!e.phone) continue;
    totalEventsByPhone.set(e.phone, (totalEventsByPhone.get(e.phone) ?? 0) + 1);
    if (!uniqueCustomerEarliest.has(e.phone)) {
      uniqueCustomerEarliest.set(e.phone, e);
    }
  }

  for (const e of incomingMissedLegs) {
    if (!e.phone) continue;
    const prev = uniqueMissedMap.get(e.phone);
    if (!prev) {
      uniqueMissedMap.set(e.phone, { earliest: e, missedEventsCount: 1 });
    } else {
      prev.missedEventsCount++;
    }
  }

  // Evaluate recovery outcomes per unique missed customer
  const outcomeByPhone = new Map<string, CustomerOutcomeInfo>();
  for (const [phone, info] of uniqueMissedMap.entries()) {
    const firstMissedMs = info.earliest.tsMs;
    const firstReceiving =
      (inboundReceivedByPhone.get(phone) ?? []).find((c) => c.tsMs > firstMissedMs) ?? null;
    const firstCallback =
      (outboundCallbackByPhone.get(phone) ?? []).find((c) => c.tsMs > firstMissedMs) ?? null;

    let firstConn: ConnectedRef | null = null;
    if (firstReceiving && firstCallback) {
      firstConn = firstReceiving.tsMs <= firstCallback.tsMs ? firstReceiving : firstCallback;
    } else {
      firstConn = firstReceiving ?? firstCallback;
    }

    const isRecovered = Boolean(firstConn);
    const recoverySeconds = firstConn
      ? Math.max(0, Math.round((firstConn.tsMs - firstMissedMs) / 1000))
      : null;

    outcomeByPhone.set(phone, {
      phone,
      phoneDisplay: formatPhoneDisplay(phone, info.earliest.leg.record.phoneRaw),
      contactName: info.earliest.leg.record.contactName || '',
      earliestMissed: info.earliest,
      missedCallAgent: info.earliest.slot,
      missedEventsCount: info.missedEventsCount,
      receivingAgent: firstReceiving ? firstReceiving.agentSlot : null,
      receivingCallIso: firstReceiving ? firstReceiving.iso : null,
      receivingCallLabel: firstReceiving ? formatIstLabel(firstReceiving.iso) : null,
      recoveryAgent: firstCallback ? firstCallback.agentSlot : null,
      recoveryCallIso: firstCallback ? firstCallback.iso : null,
      recoveryCallLabel: firstCallback ? formatIstLabel(firstCallback.iso) : null,
      overallRecoveryAgent: firstConn ? firstConn.agentSlot : null,
      recoveryChannel: firstConn ? firstConn.channel : null,
      firstConnectedLabel: firstConn ? formatIstLabel(firstConn.iso) : null,
      recoverySeconds,
      status: isRecovered ? 'Recovered' : 'Lost',
      withinOpenWindow: !isRecovered && nowMs - firstMissedMs < recoveryWindowMs,
      recoveredAfterPeriod: firstConn ? firstConn.tsMs > periodEndMs : false,
    });
  }

  // Determine normalized agent selection
  const rawAgent = (options.agent ?? '').trim();
  const isSpecificAgent =
    Boolean(rawAgent) && rawAgent !== 'ALL' && rawAgent.toUpperCase() !== TEAM_TOTAL_LABEL;
  const selectedAgentLabel = isSpecificAgent
    ? rawAgent
    : rawAgent.toUpperCase() === TEAM_TOTAL_LABEL
    ? TEAM_TOTAL_LABEL
    : 'ALL';

  // Compute summary stats for any slot (or TEAM TOTAL)
  const buildSummary = (target: string): AgentDrilldownSummary => {
    const matchSlot = (slot: string) =>
      target === 'ALL' || target === TEAM_TOTAL_LABEL ? true : slot === target;

    const totalCallEvents = periodLegs.filter((e) => matchSlot(e.slot)).length;
    const eventWiseMissedCalls = incomingMissedLegs.filter((e) => matchSlot(e.slot)).length;
    const receivedCalls = periodLegs.filter(
      (e) => e.leg.direction === 'incoming' && e.leg.outcome === 'received' && matchSlot(e.slot)
    ).length;

    let totalUniqueCustomers = 0;
    for (const e of uniqueCustomerEarliest.values()) {
      if (matchSlot(e.slot)) totalUniqueCustomers++;
    }

    let actualUniqueMissedCustomers = 0;
    let recoveredUniqueCustomers = 0;
    let lostUniqueCustomers = 0;
    const recTimes: number[] = [];
    for (const co of outcomeByPhone.values()) {
      if (!matchSlot(co.missedCallAgent)) continue;
      actualUniqueMissedCustomers++;
      if (co.status === 'Recovered') {
        recoveredUniqueCustomers++;
        if (co.recoverySeconds !== null) recTimes.push(co.recoverySeconds);
      } else {
        lostUniqueCustomers++;
      }
    }

    let missingAgentCount: number | undefined;
    let unmappedAgentCount: number | undefined;
    if (target === UNASSIGNED_LABEL) {
      missingAgentCount = periodLegs.filter(
        (e) => e.slot === UNASSIGNED_LABEL && e.unassignedReason === 'Agent Name Missing'
      ).length;
      unmappedAgentCount = periodLegs.filter(
        (e) => e.slot === UNASSIGNED_LABEL && e.unassignedReason === 'Unmapped Agent'
      ).length;
    }

    return {
      agentName: target === 'ALL' ? TEAM_TOTAL_LABEL : target,
      extension: extensionByAgent.get(target) ?? '',
      isUnassigned: target === UNASSIGNED_LABEL,
      isTeamTotal: target === 'ALL' || target === TEAM_TOTAL_LABEL,
      totalUniqueCustomers,
      totalCallEvents,
      eventWiseMissedCalls,
      actualUniqueMissedCustomers,
      recoveredUniqueCustomers,
      lostUniqueCustomers,
      receivedCalls,
      recoveryPercentage: pctOrNull(recoveredUniqueCustomers, actualUniqueMissedCustomers),
      avgRecoverySeconds: avgOrNull(recTimes),
      missingAgentCount,
      unmappedAgentCount,
    };
  };

  // Unassigned diagnostics breakdown
  const unmappedCounts = new Map<string, number>();
  let missingAgentEvents = 0;
  let unmappedAgentEvents = 0;
  for (const e of periodLegs) {
    if (e.slot !== UNASSIGNED_LABEL) continue;
    if (e.unassignedReason === 'Agent Name Missing') {
      missingAgentEvents++;
    } else {
      unmappedAgentEvents++;
      const label = (e.leg.displayName || e.leg.record.agentRaw || 'Unknown').trim();
      unmappedCounts.set(label, (unmappedCounts.get(label) ?? 0) + 1);
    }
  }
  const unassignedBreakdown = {
    missingAgentEvents,
    unmappedAgentEvents,
    unmappedNames: [...unmappedCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
  };

  // Build helper row mappers
  const toEventRow = (e: LegEntry): DrilldownEventRow => {
    const co = e.phone ? outcomeByPhone.get(e.phone) : undefined;
    const rawName = (e.leg.displayName || e.leg.record.agentRaw || '').trim();
    return {
      id: `${e.leg.record.uid}::${e.leg.legIndex}`,
      uid: e.leg.record.uid,
      phoneNormalized: e.phone,
      phoneDisplay: formatPhoneDisplay(e.phone, e.leg.record.phoneRaw),
      contactName: e.leg.record.contactName || '',
      callDate: e.dateLabel,
      callTime: e.displayTime,
      timestampIso: e.leg.record.timestampIso,
      hourIndex: e.hourIndex,
      hourRangeLabel: e.hourRangeLabel,
      direction: e.leg.direction,
      callEvent: e.leg.record.event || e.leg.record.callType,
      callStatus: formatLegStatus(e.leg.outcome),
      rowStatus: e.leg.record.status,
      durationSeconds: e.leg.record.durationSeconds ?? 0,
      agentName: e.slot,
      originalAgentName: rawName || '—',
      unassignedReason: e.unassignedReason,
      missedCallAgent: co
        ? co.missedCallAgent
        : e.leg.direction === 'incoming' && e.leg.outcome === 'missed'
        ? e.slot
        : '—',
      receivingAgent: co
        ? co.receivingAgent
        : e.leg.direction === 'incoming' && e.leg.outcome === 'received'
        ? e.slot
        : null,
      recoveryAgent: co
        ? co.recoveryAgent
        : e.leg.direction === 'outgoing' && e.leg.outcome === 'connected'
        ? e.slot
        : null,
      receivingCallLabel: co?.receivingCallLabel ?? null,
      recoveryCallLabel: co?.recoveryCallLabel ?? null,
      recoveryStatus: co ? co.status : '—',
      recoverySeconds: co?.recoverySeconds ?? null,
      department: e.leg.record.department || 'General',
      importBatchId: e.leg.record.importBatchId || '—',
      note: e.leg.record.note || '',
    };
  };

  const toCustomerRowFromEntry = (entry: LegEntry): DrilldownCustomerRow => {
    const co = entry.phone ? outcomeByPhone.get(entry.phone) : undefined;
    if (co) {
      return {
        phoneNormalized: co.phone,
        phoneDisplay: co.phoneDisplay,
        contactName: co.contactName || entry.leg.record.contactName || '',
        callDate: co.earliestMissed.dateLabel,
        callTime: co.earliestMissed.displayTime,
        timestampIso: co.earliestMissed.leg.record.timestampIso,
        hourIndex: co.earliestMissed.hourIndex,
        hourRangeLabel: co.earliestMissed.hourRangeLabel,
        totalCallEvents: totalEventsByPhone.get(co.phone) ?? 1,
        missedEventsCount: co.missedEventsCount,
        missedCallAgent: co.missedCallAgent,
        receivingAgent: co.receivingAgent,
        recoveryAgent: co.recoveryAgent,
        overallRecoveryAgent: co.overallRecoveryAgent,
        recoveryChannel: co.recoveryChannel,
        receivingCallIso: co.receivingCallIso,
        receivingCallLabel: co.receivingCallLabel,
        recoveryCallIso: co.recoveryCallIso,
        recoveryCallLabel: co.recoveryCallLabel,
        firstConnectedLabel: co.firstConnectedLabel,
        recoveryStatus: co.status,
        recoverySeconds: co.recoverySeconds,
        withinOpenWindow: co.withinOpenWindow,
        recoveredAfterPeriod: co.recoveredAfterPeriod,
        importBatchId: co.earliestMissed.leg.record.importBatchId || '—',
        callStatus: 'Missed',
      };
    }
    return {
      phoneNormalized: entry.phone,
      phoneDisplay: formatPhoneDisplay(entry.phone, entry.leg.record.phoneRaw),
      contactName: entry.leg.record.contactName || '',
      callDate: entry.dateLabel,
      callTime: entry.displayTime,
      timestampIso: entry.leg.record.timestampIso,
      hourIndex: entry.hourIndex,
      hourRangeLabel: entry.hourRangeLabel,
      totalCallEvents: totalEventsByPhone.get(entry.phone) ?? 1,
      missedEventsCount: 0,
      missedCallAgent: entry.slot,
      receivingAgent:
        entry.leg.direction === 'incoming' && entry.leg.outcome === 'received' ? entry.slot : null,
      recoveryAgent:
        entry.leg.direction === 'outgoing' && entry.leg.outcome === 'connected' ? entry.slot : null,
      overallRecoveryAgent: null,
      recoveryChannel: null,
      receivingCallIso: null,
      receivingCallLabel: null,
      recoveryCallIso: null,
      recoveryCallLabel: null,
      firstConnectedLabel: null,
      recoveryStatus: 'No Missed Call',
      recoverySeconds: null,
      withinOpenWindow: false,
      recoveredAfterPeriod: false,
      importBatchId: entry.leg.record.importBatchId || '—',
      callStatus: formatLegStatus(entry.leg.outcome),
    };
  };

  const toCustomerRowFromOutcome = (co: CustomerOutcomeInfo): DrilldownCustomerRow => ({
    phoneNormalized: co.phone,
    phoneDisplay: co.phoneDisplay,
    contactName: co.contactName,
    callDate: co.earliestMissed.dateLabel,
    callTime: co.earliestMissed.displayTime,
    timestampIso: co.earliestMissed.leg.record.timestampIso,
    hourIndex: co.earliestMissed.hourIndex,
    hourRangeLabel: co.earliestMissed.hourRangeLabel,
    totalCallEvents: totalEventsByPhone.get(co.phone) ?? 1,
    missedEventsCount: co.missedEventsCount,
    missedCallAgent: co.missedCallAgent,
    receivingAgent: co.receivingAgent,
    recoveryAgent: co.recoveryAgent,
    overallRecoveryAgent: co.overallRecoveryAgent,
    recoveryChannel: co.recoveryChannel,
    receivingCallIso: co.receivingCallIso,
    receivingCallLabel: co.receivingCallLabel,
    recoveryCallIso: co.recoveryCallIso,
    recoveryCallLabel: co.recoveryCallLabel,
    firstConnectedLabel: co.firstConnectedLabel,
    recoveryStatus: co.status,
    recoverySeconds: co.recoverySeconds,
    withinOpenWindow: co.withinOpenWindow,
    recoveredAfterPeriod: co.recoveredAfterPeriod,
    importBatchId: co.earliestMissed.leg.record.importBatchId || '—',
    callStatus: 'Missed',
  });

  // Match optional overall dateKey or hour scope
  const matchesTimeScope = (entry: { dateKey: string; hourIndex: number }) => {
    if (options.dateKey && entry.dateKey !== options.dateKey) return false;
    if (options.hour !== undefined && entry.hourIndex !== options.hour) return false;
    return true;
  };

  const matchesAgent = (slot: string) => (!isSpecificAgent ? true : slot === selectedAgentLabel);

  const summary = buildSummary(selectedAgentLabel);

  let rowType: 'events' | 'customers' | 'agents' = 'events';
  let title = '';
  let subtitle = '';
  let events: DrilldownEventRow[] = [];
  let customers: DrilldownCustomerRow[] = [];
  let agents: AgentDirectoryRow[] = [];
  let expectedMetricCount = 0;

  const scopeSuffix = options.dateKey
    ? ` · ${options.dateKey}`
    : options.hour !== undefined
    ? ` · ${formatHourRangeLabel(options.hour)}`
    : '';

  switch (options.metric) {
    case 'agent_directory': {
      rowType = 'agents';
      const allSlots = [...APPROVED_AGENTS, UNASSIGNED_LABEL];
      agents = allSlots.map((slot) => {
        const s = buildSummary(slot);
        return {
          agentName: slot,
          extension: s.extension,
          isUnassignedRow: slot === UNASSIGNED_LABEL,
          totalCallEvents: s.totalCallEvents,
          totalUniqueCustomers: s.totalUniqueCustomers,
          eventWiseMissedCalls: s.eventWiseMissedCalls,
          actualUniqueMissedCustomers: s.actualUniqueMissedCustomers,
          recoveredUniqueCustomers: s.recoveredUniqueCustomers,
          lostUniqueCustomers: s.lostUniqueCustomers,
          receivedCalls: s.receivedCalls,
          recoveryPercentage: s.recoveryPercentage,
          avgRecoverySeconds: s.avgRecoverySeconds,
        };
      });
      title = 'Agent Directory & Reconciliation Summary';
      subtitle = '21 approved agents plus Unassigned. Click any agent name to inspect actual call records.';
      expectedMetricCount = agents.length;
      break;
    }

    case 'all_call_events': {
      rowType = 'events';
      const filtered = periodLegs.filter((e) => matchesAgent(e.slot) && matchesTimeScope(e));
      events = filtered.map(toEventRow);
      title = isSpecificAgent
        ? `${selectedAgentLabel} — All Call Events`
        : 'All Call Events (Team Total)';
      subtitle = `Every individual incoming and outgoing call event attributed to ${isSpecificAgent ? selectedAgentLabel : 'all agents + Unassigned'}.`;
      expectedMetricCount = isSpecificAgent && !options.dateKey && options.hour === undefined
        ? summary.totalCallEvents
        : events.length;
      break;
    }

    case 'unassigned_records': {
      rowType = 'events';
      const filtered = periodLegs.filter((e) => e.slot === UNASSIGNED_LABEL && matchesTimeScope(e));
      events = filtered.map(toEventRow);
      title = 'Unassigned Call Records';
      subtitle = `${missingAgentEvents} Agent Name Missing · ${unmappedAgentEvents} Unmapped Agent (never auto-assigned to any approved agent).`;
      expectedMetricCount = events.length;
      break;
    }

    case 'missed_events': {
      rowType = 'events';
      const filtered = incomingMissedLegs.filter((e) => matchesAgent(e.slot) && matchesTimeScope(e));
      // When viewing across all agents from column header, sort grouped by agent then newest first
      if (!isSpecificAgent) {
        filtered.sort(
          (a, b) => a.slot.localeCompare(b.slot) || b.tsMs - a.tsMs
        );
      }
      events = filtered.map(toEventRow);
      title = isSpecificAgent
        ? `${selectedAgentLabel} — Event-wise Missed Calls`
        : 'Event-wise Missed Calls (Grouped by Agent)';
      subtitle = 'Every individual incoming missed call event counted without deduplication.';
      expectedMetricCount = isSpecificAgent && !options.dateKey && options.hour === undefined
        ? summary.eventWiseMissedCalls
        : events.length;
      break;
    }

    case 'received_calls': {
      rowType = 'events';
      const filtered = periodLegs.filter(
        (e) =>
          e.leg.direction === 'incoming' &&
          e.leg.outcome === 'received' &&
          matchesAgent(e.slot) &&
          matchesTimeScope(e)
      );
      events = filtered.map(toEventRow);
      title = isSpecificAgent
        ? `${selectedAgentLabel} — Received Calls`
        : 'All Received Incoming Calls';
      subtitle = 'Incoming calls successfully received and answered.';
      expectedMetricCount = isSpecificAgent && !options.dateKey && options.hour === undefined
        ? summary.receivedCalls
        : events.length;
      break;
    }

    case 'unique_customers': {
      rowType = 'customers';
      customers = [...uniqueCustomerEarliest.values()]
        .filter((e) => matchesAgent(e.slot) && matchesTimeScope(e))
        .map(toCustomerRowFromEntry);
      title = isSpecificAgent
        ? `${selectedAgentLabel} — Total Unique Customers`
        : 'Total Unique Customers (Team Total)';
      subtitle = 'Distinct normalized phone numbers attributed to their earliest call event agent.';
      expectedMetricCount = isSpecificAgent && !options.dateKey && options.hour === undefined
        ? summary.totalUniqueCustomers
        : customers.length;
      break;
    }

    case 'unique_missed_customers': {
      rowType = 'customers';
      customers = [...outcomeByPhone.values()]
        .filter((co) => matchesAgent(co.missedCallAgent) && matchesTimeScope(co.earliestMissed))
        .map(toCustomerRowFromOutcome);
      title = isSpecificAgent
        ? `${selectedAgentLabel} — Actual Unique Missed Customers`
        : 'Actual Unique Missed Customers (Team Total)';
      subtitle = 'Each customer counted once, attributed to their earliest qualifying missed call agent.';
      expectedMetricCount = isSpecificAgent && !options.dateKey && options.hour === undefined
        ? summary.actualUniqueMissedCustomers
        : customers.length;
      break;
    }

    case 'recovered_customers': {
      rowType = 'customers';
      customers = [...outcomeByPhone.values()]
        .filter(
          (co) =>
            co.status === 'Recovered' &&
            matchesAgent(co.missedCallAgent) &&
            matchesTimeScope(co.earliestMissed)
        )
        .map(toCustomerRowFromOutcome);
      title = isSpecificAgent
        ? `${selectedAgentLabel} — Recovered Unique Customers`
        : 'Recovered Unique Customers (Team Total)';
      subtitle = 'Unique missed customers subsequently reached via inbound received call or outbound callback.';
      expectedMetricCount = isSpecificAgent && !options.dateKey && options.hour === undefined
        ? summary.recoveredUniqueCustomers
        : customers.length;
      break;
    }

    case 'lost_customers': {
      rowType = 'customers';
      customers = [...outcomeByPhone.values()]
        .filter(
          (co) =>
            co.status === 'Lost' &&
            matchesAgent(co.missedCallAgent) &&
            matchesTimeScope(co.earliestMissed)
        )
        .map(toCustomerRowFromOutcome);
      title = isSpecificAgent
        ? `${selectedAgentLabel} — Lost Unique Customers`
        : 'Lost Unique Customers (Team Total)';
      subtitle = 'Unique missed customers with no subsequent successful connection yet.';
      expectedMetricCount = isSpecificAgent && !options.dateKey && options.hour === undefined
        ? summary.lostUniqueCustomers
        : customers.length;
      break;
    }

    case 'recovery_time': {
      rowType = 'customers';
      customers = [...outcomeByPhone.values()]
        .filter(
          (co) =>
            co.status === 'Recovered' &&
            co.recoverySeconds !== null &&
            matchesAgent(co.missedCallAgent) &&
            matchesTimeScope(co.earliestMissed)
        )
        .map(toCustomerRowFromOutcome)
        .sort((a, b) => (a.recoverySeconds ?? 0) - (b.recoverySeconds ?? 0));
      title = isSpecificAgent
        ? `${selectedAgentLabel} — Recovery Time Details`
        : 'Customer-wise Recovery Time Details';
      subtitle = 'Elapsed time from earliest missed call to first subsequent successful connection.';
      expectedMetricCount = isSpecificAgent && !options.dateKey && options.hour === undefined
        ? summary.recoveredUniqueCustomers
        : customers.length;
      break;
    }

    case 'overall_incoming': {
      rowType = 'events';
      const filtered = incomingLegs.filter((e) => matchesTimeScope(e));
      events = filtered.map(toEventRow);
      title = `Overall Total Incoming Calls${scopeSuffix}`;
      subtitle = 'All incoming call events (received and missed) matching the active Overall Day / Hour scope.';
      expectedMetricCount = events.length;
      break;
    }

    case 'overall_missed': {
      rowType = 'events';
      const filtered = incomingMissedLegs.filter((e) => matchesTimeScope(e));
      events = filtered.map(toEventRow);
      title = `Overall Total Missed Calls${scopeSuffix}`;
      subtitle = 'All individual incoming missed call events matching the active Overall Day / Hour scope.';
      expectedMetricCount = events.length;
      break;
    }

    case 'overall_recovery_time': {
      rowType = 'customers';
      customers = [...outcomeByPhone.values()]
        .filter((co) => co.status === 'Recovered' && matchesTimeScope(co.earliestMissed))
        .map(toCustomerRowFromOutcome)
        .sort((a, b) => (a.recoverySeconds ?? 0) - (b.recoverySeconds ?? 0));
      title = `Overall Recovery Time Records${scopeSuffix}`;
      subtitle = 'Customer-wise recovery durations matching the active Overall Day / Hour scope.';
      expectedMetricCount = customers.length;
      break;
    }
  }

  const metricTotalCount =
    rowType === 'events' ? events.length : rowType === 'customers' ? customers.length : agents.length;

  // Apply drawer-level server-side filters (search, date, agent, status/reason)
  const needle = (options.search ?? '').trim().toLowerCase();
  const filterDate = (options.filterDate ?? '').trim();
  const filterAgent = (options.filterAgent ?? '').trim();
  const filterStatus = (options.filterStatus ?? '').trim().toLowerCase();
  const sortDir = options.sortDir === 'asc' ? 1 : -1;
  const sortBy = (options.sortBy ?? '').trim();

  if (rowType === 'events') {
    if (filterDate && /^\d{4}-\d{2}-\d{2}$/.test(filterDate)) {
      events = events.filter((e) => toIstParts(e.timestampIso).date === filterDate);
    }
    if (filterAgent && filterAgent !== 'ALL') {
      events = events.filter((e) => e.agentName === filterAgent);
    }
    if (filterStatus && filterStatus !== 'all') {
      events = events.filter((e) => {
        if (filterStatus === 'missing') return e.unassignedReason === 'Agent Name Missing';
        if (filterStatus === 'unmapped') return e.unassignedReason === 'Unmapped Agent';
        if (filterStatus === 'recovered') return e.recoveryStatus === 'Recovered';
        if (filterStatus === 'lost') return e.recoveryStatus === 'Lost';
        return e.callStatus.toLowerCase() === filterStatus;
      });
    }
    if (needle) {
      events = events.filter(
        (e) =>
          e.phoneNormalized.includes(needle) ||
          e.phoneDisplay.toLowerCase().includes(needle) ||
          e.contactName.toLowerCase().includes(needle) ||
          e.agentName.toLowerCase().includes(needle) ||
          e.originalAgentName.toLowerCase().includes(needle) ||
          e.importBatchId.toLowerCase().includes(needle) ||
          e.uid.toLowerCase().includes(needle)
      );
    }
    // Sort (default: newest first, except missed_events across all agents stays grouped by agent)
    if (sortBy) {
      events = [...events].sort((a, b) => {
        switch (sortBy) {
          case 'phone':
            return a.phoneNormalized.localeCompare(b.phoneNormalized) * sortDir;
          case 'agent':
            return a.agentName.localeCompare(b.agentName) * sortDir;
          case 'status':
            return a.callStatus.localeCompare(b.callStatus) * sortDir;
          case 'batch':
            return a.importBatchId.localeCompare(b.importBatchId) * sortDir;
          case 'recoverySeconds':
            return ((a.recoverySeconds ?? 9999999) - (b.recoverySeconds ?? 9999999)) * sortDir;
          default:
            return (Date.parse(a.timestampIso) - Date.parse(b.timestampIso)) * sortDir;
        }
      });
    } else if (!(options.metric === 'missed_events' && !isSpecificAgent)) {
      events = [...events].sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
    }
  } else if (rowType === 'customers') {
    if (filterDate && /^\d{4}-\d{2}-\d{2}$/.test(filterDate)) {
      customers = customers.filter((c) => toIstParts(c.timestampIso).date === filterDate);
    }
    if (filterAgent && filterAgent !== 'ALL') {
      customers = customers.filter(
        (c) =>
          c.missedCallAgent === filterAgent ||
          c.receivingAgent === filterAgent ||
          c.recoveryAgent === filterAgent
      );
    }
    if (filterStatus && filterStatus !== 'all') {
      customers = customers.filter((c) => {
        if (filterStatus === 'recovered') return c.recoveryStatus === 'Recovered';
        if (filterStatus === 'lost') return c.recoveryStatus === 'Lost';
        if (filterStatus === 'no_missed') return c.recoveryStatus === 'No Missed Call';
        return c.callStatus.toLowerCase() === filterStatus;
      });
    }
    if (needle) {
      customers = customers.filter(
        (c) =>
          c.phoneNormalized.includes(needle) ||
          c.phoneDisplay.toLowerCase().includes(needle) ||
          c.contactName.toLowerCase().includes(needle) ||
          c.missedCallAgent.toLowerCase().includes(needle) ||
          (c.receivingAgent ?? '').toLowerCase().includes(needle) ||
          (c.recoveryAgent ?? '').toLowerCase().includes(needle)
      );
    }
    if (sortBy) {
      customers = [...customers].sort((a, b) => {
        switch (sortBy) {
          case 'phone':
            return a.phoneNormalized.localeCompare(b.phoneNormalized) * sortDir;
          case 'missedEvents':
            return (a.missedEventsCount - b.missedEventsCount) * sortDir;
          case 'agent':
            return a.missedCallAgent.localeCompare(b.missedCallAgent) * sortDir;
          case 'status':
            return a.recoveryStatus.localeCompare(b.recoveryStatus) * sortDir;
          case 'recoverySeconds':
            return ((a.recoverySeconds ?? 9999999) - (b.recoverySeconds ?? 9999999)) * sortDir;
          default:
            return (Date.parse(a.timestampIso) - Date.parse(b.timestampIso)) * sortDir;
        }
      });
    } else if (options.metric !== 'recovery_time' && options.metric !== 'overall_recovery_time') {
      customers = [...customers].sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
    }
  } else if (rowType === 'agents') {
    if (needle) {
      agents = agents.filter((a) => a.agentName.toLowerCase().includes(needle));
    }
    if (sortBy) {
      agents = [...agents].sort((a, b) => {
        if (a.isUnassignedRow !== b.isUnassignedRow) return a.isUnassignedRow ? 1 : -1;
        if (sortBy === 'agentName') return a.agentName.localeCompare(b.agentName) * sortDir;
        const k = sortBy as keyof Pick<
          AgentDirectoryRow,
          | 'totalCallEvents'
          | 'totalUniqueCustomers'
          | 'eventWiseMissedCalls'
          | 'actualUniqueMissedCustomers'
          | 'recoveredUniqueCustomers'
          | 'lostUniqueCustomers'
          | 'receivedCalls'
          | 'avgRecoverySeconds'
        >;
        return ((a[k] ?? -1) - (b[k] ?? -1)) * sortDir;
      });
    }
  }

  const total =
    rowType === 'events' ? events.length : rowType === 'customers' ? customers.length : agents.length;
  const pageSize = Math.max(1, Math.min(200, Math.floor(options.pageSize ?? 25)));
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Math.floor(options.page ?? 1)));
  const offset = (page - 1) * pageSize;

  return {
    metric: options.metric,
    rowType,
    title,
    subtitle,
    activePeriodLabel: formatPeriodLabel(dateOnlyFilters, periodRecords),
    mode,
    dateKey: options.dateKey,
    hour: options.hour,
    selectedAgent: selectedAgentLabel,
    summary,
    metricTotalCount,
    total,
    page: options.skipPagination ? 1 : page,
    pageSize: options.skipPagination ? total || pageSize : pageSize,
    totalPages: options.skipPagination ? 1 : totalPages,
    availableDates,
    events: rowType === 'events' ? (options.skipPagination ? events : events.slice(offset, offset + pageSize)) : [],
    customers:
      rowType === 'customers'
        ? options.skipPagination
          ? customers
          : customers.slice(offset, offset + pageSize)
        : [],
    agents: rowType === 'agents' ? (options.skipPagination ? agents : agents.slice(offset, offset + pageSize)) : [],
    unassignedBreakdown:
      selectedAgentLabel === UNASSIGNED_LABEL || options.metric === 'unassigned_records'
        ? unassignedBreakdown
        : undefined,
    reconciliation: {
      expectedMetricCount,
      actualMetricCount: metricTotalCount,
      passed: expectedMetricCount === metricTotalCount,
    },
  };
}
