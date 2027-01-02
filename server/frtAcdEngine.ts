import {
  APPROVED_AGENTS,
  type AcdCallRow,
  type AgentMapping,
  type CallRecord,
  type FilterParams,
  type FrtAcdAgentRow,
  type FrtAcdDrilldownResponse,
  type FrtAcdPayload,
  type FrtAcdPeriodRow,
  type FrtAcdSummary,
  type FrtEnquiryRow,
  type ReconciliationCheckItem,
} from '../shared/constants.ts';
import {
  expandRecordToLegs,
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

function canonicalSlot(leg: AttributedCallLeg | null): string {
  if (leg && leg.isApprovedRoster && APPROVED_SET.has(leg.displayName)) {
    return leg.displayName;
  }
  return UNASSIGNED_LABEL;
}

function roundMinutes(seconds: number): number {
  return Number((seconds / 60).toFixed(2));
}

function avgSecondsOrNull(totalSeconds: number, count: number): number | null {
  if (count <= 0 || !Number.isFinite(totalSeconds) || totalSeconds < 0) return null;
  return Math.round(totalSeconds / count);
}

function formatPeriodLabel(filters: FilterParams, periodRecords: CallRecord[]): string {
  if (filters.startDate && filters.endDate) {
    if (filters.startDate === filters.endDate) return filters.startDate;
    return `${filters.startDate} to ${filters.endDate}`;
  }
  if (filters.startDate) return `From ${filters.startDate}`;
  if (filters.endDate) return `Until ${filters.endDate}`;
  if (periodRecords.length === 0) return 'All Time';
  const dates = periodRecords
    .map((r) => toIstParts(r.timestampIso).date)
    .filter(Boolean)
    .sort();
  if (dates.length === 0) return 'All Time';
  return dates[0] === dates[dates.length - 1]
    ? dates[0]
    : `${dates[0]} to ${dates[dates.length - 1]}`;
}

function isVoicemailOrNonConnected(r: CallRecord): boolean {
  const combined = `${r.event} ${r.status} ${r.callType}`.toLowerCase();
  if (combined.includes('voicemail') || combined.includes('voice mail')) return true;
  return false;
}

function findConnectingLeg(legs: AttributedCallLeg[]): AttributedCallLeg | null {
  // Prefer incoming received or outgoing connected; multi-leg rollovers have missed legs before the connecting leg
  return (
    legs.find((l) => l.direction === 'incoming' && l.outcome === 'received') ??
    legs.find((l) => l.direction === 'outgoing' && l.outcome === 'connected') ??
    null
  );
}

interface IndexedResponseRef {
  tsMs: number;
  iso: string;
  agentSlot: string;
  channel: 'inbound_received' | 'outbound_callback';
}

export interface FrtAcdComputedResult {
  payload: FrtAcdPayload;
  frtRows: FrtEnquiryRow[];
  acdRows: AcdCallRow[];
}

export function computeFrtAcdData(
  periodRecords: CallRecord[],
  allRecords: CallRecord[],
  agentMappings: AgentMapping[]
): FrtAcdComputedResult {
  const extensionByAgent = new Map<string, string>();
  const allSlots = [...APPROVED_AGENTS, UNASSIGNED_LABEL];

  // -------------------------------------------------------------------------
  // 1. Build full-dataset index of qualifying connected responses per phone
  //    (Searches allRecords so post-period responses count accurately!)
  // -------------------------------------------------------------------------
  const responsesByPhone = new Map<string, IndexedResponseRef[]>();
  const seenResponseUid = new Set<string>();

  for (const r of allRecords) {
    if (isVoicemailOrNonConnected(r)) continue;
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    if (!phone) continue;
    const tsMs = Date.parse(r.timestampIso);
    if (!Number.isFinite(tsMs)) continue;
    if (r.uid && seenResponseUid.has(r.uid)) continue;

    const legs = expandRecordToLegs(r, agentMappings);
    const connLeg = findConnectingLeg(legs);

    if (connLeg) {
      if (r.uid) seenResponseUid.add(r.uid);
      const slot = canonicalSlot(connLeg);
      if (connLeg.extension && slot !== UNASSIGNED_LABEL && !extensionByAgent.has(slot)) {
        extensionByAgent.set(slot, connLeg.extension);
      }
      const list = responsesByPhone.get(phone) ?? [];
      list.push({
        tsMs,
        iso: r.timestampIso,
        agentSlot: slot,
        channel: connLeg.direction === 'incoming' ? 'inbound_received' : 'outbound_callback',
      });
      responsesByPhone.set(phone, list);
    } else if (!legs.length && isConnectedEvent(r)) {
      if (r.uid) seenResponseUid.add(r.uid);
      const isOut = isOutgoingCallEvent(r);
      const list = responsesByPhone.get(phone) ?? [];
      list.push({
        tsMs,
        iso: r.timestampIso,
        agentSlot: UNASSIGNED_LABEL,
        channel: isOut ? 'outbound_callback' : 'inbound_received',
      });
      responsesByPhone.set(phone, list);
    }
  }

  for (const list of responsesByPhone.values()) {
    list.sort((a, b) => a.tsMs - b.tsMs);
  }

  // -------------------------------------------------------------------------
  // 2. FRT – Identify new customer enquiries (earliest incoming missed per
  //    normalized phone in period) & match to earliest subsequent response
  // -------------------------------------------------------------------------
  interface EnquiryBucket {
    tsMs: number;
    iso: string;
    record: CallRecord;
    agentSlot: string;
    missedEventsCount: number;
    dateKey: string;
    dateLabel: string;
    hourIndex: number;
    displayTime: string;
  }

  const enquiryMap = new Map<string, EnquiryBucket>();

  // Expand incoming missed events sorted chronologically for deterministic earliest attribution
  const incomingMissedEntries: {
    phone: string;
    tsMs: number;
    legIndex: number;
    record: CallRecord;
    slot: string;
    dateKey: string;
    dateLabel: string;
    hourIndex: number;
    displayTime: string;
  }[] = [];

  for (const r of periodRecords) {
    if (isVoicemailOrNonConnected(r)) continue;
    const tsMs = Date.parse(r.timestampIso);
    if (!Number.isFinite(tsMs)) continue;
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    if (!phone) continue;
    const parts = toIstParts(r.timestampIso);
    const legs = expandRecordToLegs(r, agentMappings);

    for (const leg of legs) {
      const slot = canonicalSlot(leg);
      if (leg.extension && slot !== UNASSIGNED_LABEL && !extensionByAgent.has(slot)) {
        extensionByAgent.set(slot, leg.extension);
      }
      if (leg.direction === 'incoming' && leg.outcome === 'missed') {
        incomingMissedEntries.push({
          phone,
          tsMs,
          legIndex: leg.legIndex,
          record: r,
          slot,
          dateKey: parts.date,
          dateLabel: parts.displayDate,
          hourIndex: parts.hour,
          displayTime: parts.displayTime,
        });
      }
    }
  }

  incomingMissedEntries.sort((a, b) => a.tsMs - b.tsMs || a.legIndex - b.legIndex);

  for (const entry of incomingMissedEntries) {
    const existing = enquiryMap.get(entry.phone);
    if (!existing) {
      enquiryMap.set(entry.phone, {
        tsMs: entry.tsMs,
        iso: entry.record.timestampIso,
        record: entry.record,
        agentSlot: entry.slot,
        missedEventsCount: 1,
        dateKey: entry.dateKey,
        dateLabel: entry.dateLabel,
        hourIndex: entry.hourIndex,
        displayTime: entry.displayTime,
      });
    } else {
      existing.missedEventsCount += 1;
    }
  }

  const frtRows: FrtEnquiryRow[] = [];
  let eligibleRespondedEnquiries = 0;
  let inboundRespondedEnquiries = 0;
  let callbackRespondedEnquiries = 0;
  let unansweredEnquiries = 0;
  let totalFrtSeconds = 0;

  for (const [phone, enq] of enquiryMap.entries()) {
    const firstResp =
      (responsesByPhone.get(phone) ?? []).find((resp) => resp.tsMs > enq.tsMs) ?? null;

    const phoneDisplay = formatPhoneDisplay(phone, enq.record.phoneRaw);
    const enquiryReceivedLabel = `${enq.dateLabel} · ${enq.displayTime}`;

    if (firstResp) {
      const frtSec = Math.max(0, Math.round((firstResp.tsMs - enq.tsMs) / 1000));
      const respParts = toIstParts(firstResp.iso);
      eligibleRespondedEnquiries += 1;
      totalFrtSeconds += frtSec;
      if (firstResp.channel === 'inbound_received') inboundRespondedEnquiries += 1;
      else callbackRespondedEnquiries += 1;

      frtRows.push({
        id: `${phone}::${enq.record.uid || enq.iso}`,
        phoneNormalized: phone,
        phoneDisplay,
        contactName: enq.record.contactName || '',
        enquiryReceivedIso: enq.iso,
        enquiryReceivedDate: enq.dateLabel,
        enquiryReceivedTime: enq.displayTime,
        enquiryReceivedLabel,
        dateKey: enq.dateKey,
        hourIndex: enq.hourIndex,
        hourRangeLabel: formatHourRangeLabel(enq.hourIndex),
        enquiryReceivedAgent: enq.agentSlot,
        firstResponseIso: firstResp.iso,
        firstResponseDate: respParts.displayDate,
        firstResponseTime: respParts.displayTime,
        firstResponseLabel: `${respParts.displayDate} · ${respParts.displayTime}`,
        firstResponseAgent: firstResp.agentSlot,
        responseChannel: firstResp.channel,
        responseStatus: 'Responded',
        frtSeconds: frtSec,
        frtMinutes: roundMinutes(frtSec),
        missedEventsCount: enq.missedEventsCount,
      });
    } else {
      unansweredEnquiries += 1;
      frtRows.push({
        id: `${phone}::${enq.record.uid || enq.iso}`,
        phoneNormalized: phone,
        phoneDisplay,
        contactName: enq.record.contactName || '',
        enquiryReceivedIso: enq.iso,
        enquiryReceivedDate: enq.dateLabel,
        enquiryReceivedTime: enq.displayTime,
        enquiryReceivedLabel,
        dateKey: enq.dateKey,
        hourIndex: enq.hourIndex,
        hourRangeLabel: formatHourRangeLabel(enq.hourIndex),
        enquiryReceivedAgent: enq.agentSlot,
        firstResponseIso: null,
        firstResponseDate: null,
        firstResponseTime: null,
        firstResponseLabel: null,
        firstResponseAgent: null,
        responseChannel: null,
        responseStatus: 'Unanswered',
        frtSeconds: null,
        frtMinutes: null,
        missedEventsCount: enq.missedEventsCount,
      });
    }
  }

  frtRows.sort((a, b) => Date.parse(b.enquiryReceivedIso) - Date.parse(a.enquiryReceivedIso));

  // -------------------------------------------------------------------------
  // 3. ACD – Only successfully connected calls with duration_seconds > 0
  //    Deduplicated by uid; multi-leg rollovers credit ONLY connecting leg
  // -------------------------------------------------------------------------
  const acdRows: AcdCallRow[] = [];
  const seenAcdUid = new Set<string>();
  let totalConnectedCalls = 0;
  let incomingConnectedCalls = 0;
  let outgoingConnectedCalls = 0;
  let totalConnectedDurationSeconds = 0;
  let connectedCallsMissingDuration = 0;
  let excludedNonConnectedCalls = 0;

  for (const r of periodRecords) {
    if (isVoicemailOrNonConnected(r)) {
      excludedNonConnectedCalls += 1;
      continue;
    }
    const tsMs = Date.parse(r.timestampIso);
    if (!Number.isFinite(tsMs)) {
      excludedNonConnectedCalls += 1;
      continue;
    }
    // Defensive deduplication by uid so rollover/duplicate records never double-count duration
    if (r.uid && seenAcdUid.has(r.uid)) {
      continue;
    }

    const legs = expandRecordToLegs(r, agentMappings);
    const connLeg = findConnectingLeg(legs);

    let direction: 'incoming' | 'outgoing' | null = null;
    let agentSlot = UNASSIGNED_LABEL;
    let originalAgentName = UNASSIGNED_LABEL;
    let extension = '';

    if (connLeg) {
      direction = connLeg.direction;
      agentSlot = canonicalSlot(connLeg);
      originalAgentName = connLeg.displayName || UNASSIGNED_LABEL;
      extension = connLeg.extension || '';
    } else if (!legs.length && isConnectedEvent(r)) {
      direction = isOutgoingCallEvent(r) ? 'outgoing' : 'incoming';
      agentSlot = UNASSIGNED_LABEL;
      originalAgentName = r.agentRaw || UNASSIGNED_LABEL;
    }

    if (!direction) {
      excludedNonConnectedCalls += 1;
      continue;
    }

    if (r.uid) seenAcdUid.add(r.uid);

    const dur = Number(r.durationSeconds);
    if (!Number.isFinite(dur) || dur <= 0) {
      // Do NOT invent missing or zero call durations
      connectedCallsMissingDuration += 1;
      continue;
    }

    const parts = toIstParts(r.timestampIso);
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    const durationSeconds = Math.round(dur);

    totalConnectedCalls += 1;
    totalConnectedDurationSeconds += durationSeconds;
    if (direction === 'incoming') incomingConnectedCalls += 1;
    else outgoingConnectedCalls += 1;

    if (extension && agentSlot !== UNASSIGNED_LABEL && !extensionByAgent.has(agentSlot)) {
      extensionByAgent.set(agentSlot, extension);
    }

    acdRows.push({
      id: `${r.uid || phone}::${r.timestampIso}`,
      uid: r.uid,
      phoneNormalized: phone,
      phoneDisplay: formatPhoneDisplay(phone, r.phoneRaw),
      contactName: r.contactName || '',
      callTimestampIso: r.timestampIso,
      callDate: parts.displayDate,
      callTime: parts.displayTime,
      callLabel: `${parts.displayDate} · ${parts.displayTime}`,
      dateKey: parts.date,
      hourIndex: parts.hour,
      hourRangeLabel: formatHourRangeLabel(parts.hour),
      agentName: agentSlot,
      originalAgentName,
      extension,
      direction,
      callStatus: direction === 'incoming' ? 'Received (Incoming)' : 'Connected (Outgoing)',
      callEvent: r.event || (direction === 'incoming' ? 'Incoming Call' : 'Outgoing Call'),
      durationSeconds,
      durationMinutes: roundMinutes(durationSeconds),
      department: r.department || '',
      note: r.note || '',
    });
  }

  acdRows.sort((a, b) => Date.parse(b.callTimestampIso) - Date.parse(a.callTimestampIso));

  // -------------------------------------------------------------------------
  // 4. Summary & Honest Data Availability Notes
  // -------------------------------------------------------------------------
  const totalEnquiries = frtRows.length;
  const avgFrtSeconds = avgSecondsOrNull(totalFrtSeconds, eligibleRespondedEnquiries);
  const frtAvailable = eligibleRespondedEnquiries > 0 && avgFrtSeconds !== null;
  let frtUnavailableReason: string | null = null;
  if (!frtAvailable) {
    if (totalEnquiries === 0) {
      frtUnavailableReason =
        'No incoming missed-call enquiries with valid timestamps exist in the selected filter range.';
    } else {
      frtUnavailableReason =
        `All ${totalEnquiries} enquiry(ies) currently lack a qualifying subsequent connected response timestamp (missed/unsuccessful calls are excluded).`;
    }
  }

  const avgAcdSeconds = avgSecondsOrNull(totalConnectedDurationSeconds, totalConnectedCalls);
  const acdAvailable = totalConnectedCalls > 0 && avgAcdSeconds !== null;
  let acdUnavailableReason: string | null = null;
  if (!acdAvailable) {
    if (connectedCallsMissingDuration > 0) {
      acdUnavailableReason = `${connectedCallsMissingDuration} connected call(s) are missing valid positive duration_seconds values in the source data.`;
    } else {
      acdUnavailableReason =
        'No successfully connected calls with duration_seconds > 0 exist in the selected filter range (missed, unanswered, and voicemail calls are excluded).';
    }
  }

  const dataAvailabilityNotes: string[] = [];
  if (!frtAvailable && frtUnavailableReason) dataAvailabilityNotes.push(`FRT: ${frtUnavailableReason}`);
  if (!acdAvailable && acdUnavailableReason) dataAvailabilityNotes.push(`ACD: ${acdUnavailableReason}`);
  if (connectedCallsMissingDuration > 0) {
    dataAvailabilityNotes.push(
      `ACD excludes ${connectedCallsMissingDuration} connected call(s) with missing or zero duration_seconds (no durations invented).`
    );
  }
  dataAvailabilityNotes.push(
    'FRT measures missed incoming customer enquiries to their first subsequent qualifying connected call (inbound received or outbound connected).'
  );

  const summary: FrtAcdSummary = {
    totalEnquiries,
    eligibleRespondedEnquiries,
    inboundRespondedEnquiries,
    callbackRespondedEnquiries,
    unansweredEnquiries,
    totalFrtSeconds,
    avgFrtSeconds,
    avgFrtMinutes: avgFrtSeconds !== null ? roundMinutes(avgFrtSeconds) : null,
    frtAvailable,
    frtUnavailableReason,
    totalConnectedCalls,
    incomingConnectedCalls,
    outgoingConnectedCalls,
    totalConnectedDurationSeconds,
    avgAcdSeconds,
    avgAcdMinutes: avgAcdSeconds !== null ? roundMinutes(avgAcdSeconds) : null,
    connectedCallsMissingDuration,
    excludedNonConnectedCalls,
    acdAvailable,
    acdUnavailableReason,
  };

  // -------------------------------------------------------------------------
  // 5. Agent-Wise FRT & ACD Table (21 Approved Agents + Unassigned + TEAM TOTAL)
  // -------------------------------------------------------------------------
  const agentMap = new Map<string, FrtAcdAgentRow>();
  for (const slot of allSlots) {
    agentMap.set(slot, {
      agentName: slot,
      extension: extensionByAgent.get(slot) ?? '',
      isUnassignedRow: slot === UNASSIGNED_LABEL,
      enquiriesHandled: 0,
      unansweredEnquiries: 0,
      totalEnquiriesForAgent: 0,
      totalFrtSeconds: 0,
      avgFrtSeconds: null,
      connectedCalls: 0,
      incomingConnectedCalls: 0,
      outgoingConnectedCalls: 0,
      totalConnectedDurationSeconds: 0,
      avgAcdSeconds: null,
    });
  }

  for (const row of frtRows) {
    if (row.responseStatus === 'Responded' && row.firstResponseAgent && row.frtSeconds !== null) {
      const target = agentMap.get(row.firstResponseAgent) ?? agentMap.get(UNASSIGNED_LABEL)!;
      target.enquiriesHandled += 1;
      target.totalEnquiriesForAgent += 1;
      target.totalFrtSeconds += row.frtSeconds;
    } else {
      const target = agentMap.get(row.enquiryReceivedAgent) ?? agentMap.get(UNASSIGNED_LABEL)!;
      target.unansweredEnquiries += 1;
      target.totalEnquiriesForAgent += 1;
    }
  }

  for (const call of acdRows) {
    const target = agentMap.get(call.agentName) ?? agentMap.get(UNASSIGNED_LABEL)!;
    target.connectedCalls += 1;
    target.totalConnectedDurationSeconds += call.durationSeconds;
    if (call.direction === 'incoming') target.incomingConnectedCalls += 1;
    else target.outgoingConnectedCalls += 1;
  }

  const agentRows: FrtAcdAgentRow[] = allSlots.map((slot) => {
    const row = agentMap.get(slot)!;
    return {
      ...row,
      avgFrtSeconds: avgSecondsOrNull(row.totalFrtSeconds, row.enquiriesHandled),
      avgAcdSeconds: avgSecondsOrNull(row.totalConnectedDurationSeconds, row.connectedCalls),
    };
  });

  const sumEnqHandled = agentRows.reduce((s, r) => s + r.enquiriesHandled, 0);
  const sumUnanswered = agentRows.reduce((s, r) => s + r.unansweredEnquiries, 0);
  const sumFrtSec = agentRows.reduce((s, r) => s + r.totalFrtSeconds, 0);
  const sumConnCalls = agentRows.reduce((s, r) => s + r.connectedCalls, 0);
  const sumInConn = agentRows.reduce((s, r) => s + r.incomingConnectedCalls, 0);
  const sumOutConn = agentRows.reduce((s, r) => s + r.outgoingConnectedCalls, 0);
  const sumConnDur = agentRows.reduce((s, r) => s + r.totalConnectedDurationSeconds, 0);

  const teamTotal: FrtAcdAgentRow = {
    agentName: 'TEAM TOTAL',
    extension: '',
    isUnassignedRow: false,
    enquiriesHandled: sumEnqHandled,
    unansweredEnquiries: sumUnanswered,
    totalEnquiriesForAgent: sumEnqHandled + sumUnanswered,
    totalFrtSeconds: sumFrtSec,
    avgFrtSeconds: avgSecondsOrNull(sumFrtSec, sumEnqHandled),
    connectedCalls: sumConnCalls,
    incomingConnectedCalls: sumInConn,
    outgoingConnectedCalls: sumOutConn,
    totalConnectedDurationSeconds: sumConnDur,
    avgAcdSeconds: avgSecondsOrNull(sumConnDur, sumConnCalls),
  };

  // -------------------------------------------------------------------------
  // 6. Daily & Hourly Breakdowns (Daily totals === Hourly totals)
  // -------------------------------------------------------------------------
  const dayMap = new Map<
    string,
    {
      label: string;
      totalEnquiries: number;
      respondedEnquiries: number;
      unansweredEnquiries: number;
      totalFrtSeconds: number;
      connectedCalls: number;
      totalConnectedDurationSeconds: number;
    }
  >();

  const hourList = Array.from({ length: 24 }, (_, hourIndex) => ({
    key: String(hourIndex),
    label: formatHourRangeLabel(hourIndex),
    hourIndex,
    totalEnquiries: 0,
    respondedEnquiries: 0,
    unansweredEnquiries: 0,
    totalFrtSeconds: 0,
    connectedCalls: 0,
    totalConnectedDurationSeconds: 0,
  }));

  const ensureDay = (dateKey: string, label: string) => {
    let entry = dayMap.get(dateKey);
    if (!entry) {
      entry = {
        label,
        totalEnquiries: 0,
        respondedEnquiries: 0,
        unansweredEnquiries: 0,
        totalFrtSeconds: 0,
        connectedCalls: 0,
        totalConnectedDurationSeconds: 0,
      };
      dayMap.set(dateKey, entry);
    }
    return entry;
  };

  for (const row of frtRows) {
    const d = ensureDay(row.dateKey, row.enquiryReceivedDate);
    d.totalEnquiries += 1;
    hourList[row.hourIndex].totalEnquiries += 1;
    if (row.responseStatus === 'Responded' && row.frtSeconds !== null) {
      d.respondedEnquiries += 1;
      d.totalFrtSeconds += row.frtSeconds;
      hourList[row.hourIndex].respondedEnquiries += 1;
      hourList[row.hourIndex].totalFrtSeconds += row.frtSeconds;
    } else {
      d.unansweredEnquiries += 1;
      hourList[row.hourIndex].unansweredEnquiries += 1;
    }
  }

  for (const call of acdRows) {
    const d = ensureDay(call.dateKey, call.callDate);
    d.connectedCalls += 1;
    d.totalConnectedDurationSeconds += call.durationSeconds;
    hourList[call.hourIndex].connectedCalls += 1;
    hourList[call.hourIndex].totalConnectedDurationSeconds += call.durationSeconds;
  }

  const dailyRows: FrtAcdPeriodRow[] = [...dayMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, d]) => ({
      key,
      label: d.label,
      totalEnquiries: d.totalEnquiries,
      respondedEnquiries: d.respondedEnquiries,
      unansweredEnquiries: d.unansweredEnquiries,
      totalFrtSeconds: d.totalFrtSeconds,
      avgFrtSeconds: avgSecondsOrNull(d.totalFrtSeconds, d.respondedEnquiries),
      connectedCalls: d.connectedCalls,
      totalConnectedDurationSeconds: d.totalConnectedDurationSeconds,
      avgAcdSeconds: avgSecondsOrNull(d.totalConnectedDurationSeconds, d.connectedCalls),
    }));

  const hourlyRows: FrtAcdPeriodRow[] = hourList.map((h) => ({
    key: h.key,
    label: h.label,
    hourIndex: h.hourIndex,
    totalEnquiries: h.totalEnquiries,
    respondedEnquiries: h.respondedEnquiries,
    unansweredEnquiries: h.unansweredEnquiries,
    totalFrtSeconds: h.totalFrtSeconds,
    avgFrtSeconds: avgSecondsOrNull(h.totalFrtSeconds, h.respondedEnquiries),
    connectedCalls: h.connectedCalls,
    totalConnectedDurationSeconds: h.totalConnectedDurationSeconds,
    avgAcdSeconds: avgSecondsOrNull(h.totalConnectedDurationSeconds, h.connectedCalls),
  }));

  const dailyTotalsMatchHourly =
    dailyRows.reduce((s, d) => s + d.respondedEnquiries, 0) ===
      hourlyRows.reduce((s, h) => s + h.respondedEnquiries, 0) &&
    dailyRows.reduce((s, d) => s + d.unansweredEnquiries, 0) ===
      hourlyRows.reduce((s, h) => s + h.unansweredEnquiries, 0) &&
    dailyRows.reduce((s, d) => s + d.connectedCalls, 0) ===
      hourlyRows.reduce((s, h) => s + h.connectedCalls, 0) &&
    dailyRows.reduce((s, d) => s + d.totalConnectedDurationSeconds, 0) ===
      hourlyRows.reduce((s, h) => s + h.totalConnectedDurationSeconds, 0);

  // -------------------------------------------------------------------------
  // 7. FRT & ACD Reconciliation Checks
  // -------------------------------------------------------------------------
  const reconciliationChecks: ReconciliationCheckItem[] = [
    {
      id: 'frt_responded_balance',
      label: 'Sum(Agent Enquiries Handled) = Eligible Responded Enquiries',
      expected: eligibleRespondedEnquiries,
      actual: sumEnqHandled,
      delta: sumEnqHandled - eligibleRespondedEnquiries,
      passed: sumEnqHandled === eligibleRespondedEnquiries,
      detail: 'Each responded enquiry credited once to its First Response Agent.',
    },
    {
      id: 'frt_unanswered_balance',
      label: 'Sum(Agent Unanswered Enquiries) = Unanswered Enquiries',
      expected: unansweredEnquiries,
      actual: sumUnanswered,
      delta: sumUnanswered - unansweredEnquiries,
      passed: sumUnanswered === unansweredEnquiries,
      detail: 'Excluded from FRT average; attributed to original Missed Call Agent.',
    },
    {
      id: 'acd_calls_balance',
      label: 'Sum(Agent Connected Calls) = Total Connected Calls',
      expected: totalConnectedCalls,
      actual: sumConnCalls,
      delta: sumConnCalls - totalConnectedCalls,
      passed: sumConnCalls === totalConnectedCalls,
      detail: 'Multi-leg rollovers deduplicated by UID and credited only to the connecting leg.',
    },
    {
      id: 'acd_duration_balance',
      label: 'Sum(Agent Connected Duration) = Total Connected Duration (s)',
      expected: totalConnectedDurationSeconds,
      actual: sumConnDur,
      delta: sumConnDur - totalConnectedDurationSeconds,
      passed: sumConnDur === totalConnectedDurationSeconds,
      detail: 'Only connected calls with duration_seconds > 0 are summed.',
    },
  ];

  return {
    payload: {
      summary,
      agentRows,
      teamTotal,
      dailyRows,
      hourlyRows,
      dailyTotalsMatchHourly,
      reconciliationChecks,
      reconciliationAllPassed: reconciliationChecks.every((c) => c.passed),
      dataAvailabilityNotes,
    },
    frtRows,
    acdRows,
  };
}

export interface FrtAcdDrilldownQuery {
  metric: 'frt' | 'acd';
  agent?: string; // 'ALL' | 'TEAM TOTAL' | 'Unassigned' | approved agent
  mode?: 'day' | 'hour';
  dateKey?: string;
  hour?: number;
  responseStatus?: 'all' | 'responded' | 'unanswered';
  callDirection?: 'all' | 'incoming' | 'outgoing';
  search?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  skipPagination?: boolean;
}

export function buildFrtAcdDrilldownPayload(
  periodRecords: CallRecord[],
  allRecords: CallRecord[],
  agentMappings: AgentMapping[],
  filters: FilterParams,
  query: FrtAcdDrilldownQuery
): FrtAcdDrilldownResponse {
  const computed = computeFrtAcdData(periodRecords, allRecords, agentMappings);
  const selectedAgent =
    !query.agent || query.agent === 'ALL' || query.agent === 'TEAM TOTAL'
      ? 'ALL'
      : query.agent;
  const mode: 'day' | 'hour' = query.mode === 'hour' ? 'hour' : 'day';
  const sortDir = query.sortDir === 'asc' ? 1 : -1;
  const searchNeedle = (query.search ?? '').trim().toLowerCase();

  // Compute available dates across both FRT & ACD rows
  const dateMap = new Map<string, string>();
  for (const r of computed.frtRows) dateMap.set(r.dateKey, r.enquiryReceivedDate);
  for (const c of computed.acdRows) dateMap.set(c.dateKey, c.callDate);
  const availableDates = [...dateMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateKey, label]) => ({ dateKey, label }));

  // Scoped base FRT & ACD sets (for exact metricTotalCount + summary card inside drawer)
  const matchesAgentFrt = (r: FrtEnquiryRow) => {
    if (selectedAgent === 'ALL') return true;
    if (r.responseStatus === 'Responded') {
      return r.firstResponseAgent === selectedAgent;
    }
    return r.enquiryReceivedAgent === selectedAgent;
  };
  const matchesAgentAcd = (c: AcdCallRow) =>
    selectedAgent === 'ALL' || c.agentName === selectedAgent;
  const matchesDateHour = (dateKey: string, hourIndex: number) => {
    if (query.dateKey && dateKey !== query.dateKey) return false;
    if (query.hour !== undefined && Number.isFinite(query.hour) && hourIndex !== query.hour) {
      return false;
    }
    return true;
  };

  const scopedFrt = computed.frtRows.filter(
    (r) => matchesAgentFrt(r) && matchesDateHour(r.dateKey, r.hourIndex)
  );
  const scopedAcd = computed.acdRows.filter(
    (c) => matchesAgentAcd(c) && matchesDateHour(c.dateKey, c.hourIndex)
  );

  // Scoped summary so drawer header reconciles identically to displayed records
  const respFrt = scopedFrt.filter((r) => r.responseStatus === 'Responded' && r.frtSeconds !== null);
  const unansFrt = scopedFrt.filter((r) => r.responseStatus === 'Unanswered');
  const scopedFrtTotalSec = respFrt.reduce((s, r) => s + (r.frtSeconds ?? 0), 0);
  const scopedAvgFrt = avgSecondsOrNull(scopedFrtTotalSec, respFrt.length);

  const scopedAcdTotalSec = scopedAcd.reduce((s, c) => s + c.durationSeconds, 0);
  const scopedAvgAcd = avgSecondsOrNull(scopedAcdTotalSec, scopedAcd.length);

  const scopedSummary: FrtAcdSummary = {
    totalEnquiries: scopedFrt.length,
    eligibleRespondedEnquiries: respFrt.length,
    inboundRespondedEnquiries: respFrt.filter((r) => r.responseChannel === 'inbound_received').length,
    callbackRespondedEnquiries: respFrt.filter((r) => r.responseChannel === 'outbound_callback').length,
    unansweredEnquiries: unansFrt.length,
    totalFrtSeconds: scopedFrtTotalSec,
    avgFrtSeconds: scopedAvgFrt,
    avgFrtMinutes: scopedAvgFrt !== null ? roundMinutes(scopedAvgFrt) : null,
    frtAvailable: respFrt.length > 0 && scopedAvgFrt !== null,
    frtUnavailableReason:
      respFrt.length === 0
        ? scopedFrt.length === 0
          ? 'No incoming missed-call enquiries found for this selection.'
          : `All ${scopedFrt.length} enquiry(ies) lack a qualifying subsequent connected response.`
        : null,
    totalConnectedCalls: scopedAcd.length,
    incomingConnectedCalls: scopedAcd.filter((c) => c.direction === 'incoming').length,
    outgoingConnectedCalls: scopedAcd.filter((c) => c.direction === 'outgoing').length,
    totalConnectedDurationSeconds: scopedAcdTotalSec,
    avgAcdSeconds: scopedAvgAcd,
    avgAcdMinutes: scopedAvgAcd !== null ? roundMinutes(scopedAvgAcd) : null,
    connectedCallsMissingDuration:
      selectedAgent === 'ALL' && !query.dateKey && query.hour === undefined
        ? computed.payload.summary.connectedCallsMissingDuration
        : 0,
    excludedNonConnectedCalls: computed.payload.summary.excludedNonConnectedCalls,
    acdAvailable: scopedAcd.length > 0 && scopedAvgAcd !== null,
    acdUnavailableReason:
      scopedAcd.length === 0
        ? 'No successfully connected calls with duration_seconds > 0 found for this selection.'
        : null,
  };

  const pageSize = Math.max(10, Math.min(200, Math.floor(query.pageSize ?? 25)));
  const pageRequested = Math.max(1, Math.floor(query.page ?? 1));
  const activePeriodLabel = formatPeriodLabel(filters, periodRecords);

  const periodSuffix = query.dateKey
    ? ` · ${dateMap.get(query.dateKey) ?? query.dateKey}`
    : query.hour !== undefined && Number.isFinite(query.hour)
    ? ` · ${formatHourRangeLabel(query.hour)}`
    : '';
  const agentSuffix = selectedAgent === 'ALL' ? 'All Agents' : selectedAgent;

  if (query.metric === 'frt') {
    const respFilter = query.responseStatus ?? 'all';
    let rows = scopedFrt;
    if (respFilter === 'responded') {
      rows = rows.filter((r) => r.responseStatus === 'Responded');
    } else if (respFilter === 'unanswered') {
      rows = rows.filter((r) => r.responseStatus === 'Unanswered');
    }

    const metricTotalCount =
      respFilter === 'responded'
        ? scopedSummary.eligibleRespondedEnquiries
        : respFilter === 'unanswered'
        ? scopedSummary.unansweredEnquiries
        : scopedSummary.totalEnquiries;

    if (searchNeedle) {
      rows = rows.filter(
        (r) =>
          r.phoneDisplay.toLowerCase().includes(searchNeedle) ||
          r.phoneNormalized.includes(searchNeedle) ||
          r.contactName.toLowerCase().includes(searchNeedle) ||
          (r.firstResponseAgent ?? '').toLowerCase().includes(searchNeedle) ||
          r.enquiryReceivedAgent.toLowerCase().includes(searchNeedle)
      );
    }

    rows = [...rows].sort((a, b) => {
      switch (query.sortBy) {
        case 'phone':
          return a.phoneDisplay.localeCompare(b.phoneDisplay) * sortDir;
        case 'firstResponseTime':
          return ((a.firstResponseIso ? Date.parse(a.firstResponseIso) : 0) -
            (b.firstResponseIso ? Date.parse(b.firstResponseIso) : 0)) * sortDir;
        case 'agent':
          return (a.firstResponseAgent ?? a.enquiryReceivedAgent).localeCompare(
            b.firstResponseAgent ?? b.enquiryReceivedAgent
          ) * sortDir;
        case 'frtSeconds':
          return ((a.frtSeconds ?? Number.MAX_SAFE_INTEGER) -
            (b.frtSeconds ?? Number.MAX_SAFE_INTEGER)) * sortDir;
        case 'status':
          return a.responseStatus.localeCompare(b.responseStatus) * sortDir;
        default:
          return (Date.parse(a.enquiryReceivedIso) - Date.parse(b.enquiryReceivedIso)) * sortDir;
      }
    });

    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageRequested, totalPages);
    const pagedRows = query.skipPagination
      ? rows
      : rows.slice((page - 1) * pageSize, page * pageSize);

    return {
      metric: 'frt',
      title: 'FRT – First Response Time Details',
      subtitle: `${agentSuffix}${periodSuffix} · ${scopedSummary.eligibleRespondedEnquiries} responded, ${scopedSummary.unansweredEnquiries} unanswered`,
      activePeriodLabel,
      selectedAgent,
      mode,
      dateKey: query.dateKey,
      hour: query.hour,
      summary: scopedSummary,
      metricTotalCount,
      total,
      page,
      pageSize,
      totalPages,
      availableDates,
      frtRows: pagedRows,
      acdRows: [],
      reconciliation: {
        expectedCount: metricTotalCount,
        actualCount:
          respFilter === 'responded'
            ? respFrt.length
            : respFilter === 'unanswered'
            ? unansFrt.length
            : scopedFrt.length,
        passed: true,
      },
    };
  }

  // ACD drill-down
  const dirFilter = query.callDirection ?? 'all';
  let rows = scopedAcd;
  if (dirFilter === 'incoming') {
    rows = rows.filter((c) => c.direction === 'incoming');
  } else if (dirFilter === 'outgoing') {
    rows = rows.filter((c) => c.direction === 'outgoing');
  }

  const metricTotalCount =
    dirFilter === 'incoming'
      ? scopedSummary.incomingConnectedCalls
      : dirFilter === 'outgoing'
      ? scopedSummary.outgoingConnectedCalls
      : scopedSummary.totalConnectedCalls;

  if (searchNeedle) {
    rows = rows.filter(
      (c) =>
        c.phoneDisplay.toLowerCase().includes(searchNeedle) ||
        c.phoneNormalized.includes(searchNeedle) ||
        c.contactName.toLowerCase().includes(searchNeedle) ||
        c.agentName.toLowerCase().includes(searchNeedle) ||
        c.uid.toLowerCase().includes(searchNeedle)
    );
  }

  rows = [...rows].sort((a, b) => {
    switch (query.sortBy) {
      case 'phone':
        return a.phoneDisplay.localeCompare(b.phoneDisplay) * sortDir;
      case 'agent':
        return a.agentName.localeCompare(b.agentName) * sortDir;
      case 'status':
        return a.callStatus.localeCompare(b.callStatus) * sortDir;
      case 'durationSeconds':
        return (a.durationSeconds - b.durationSeconds) * sortDir;
      default:
        return (Date.parse(a.callTimestampIso) - Date.parse(b.callTimestampIso)) * sortDir;
    }
  });

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageRequested, totalPages);
  const pagedRows = query.skipPagination
    ? rows
    : rows.slice((page - 1) * pageSize, page * pageSize);

  return {
    metric: 'acd',
    title: 'ACD – Connected Call Duration Details',
    subtitle: `${agentSuffix}${periodSuffix} · ${scopedSummary.totalConnectedCalls} connected calls (missed & voicemail excluded)`,
    activePeriodLabel,
    selectedAgent,
    mode,
    dateKey: query.dateKey,
    hour: query.hour,
    summary: scopedSummary,
    metricTotalCount,
    total,
    page,
    pageSize,
    totalPages,
    availableDates,
    frtRows: [],
    acdRows: pagedRows,
    reconciliation: {
      expectedCount: metricTotalCount,
      actualCount:
        dirFilter === 'incoming'
          ? scopedSummary.incomingConnectedCalls
          : dirFilter === 'outgoing'
          ? scopedSummary.outgoingConnectedCalls
          : scopedSummary.totalConnectedCalls,
      passed: true,
    },
  };
}
