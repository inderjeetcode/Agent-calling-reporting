import {
  AGEING_CATEGORIES,
  APPROVED_AGENTS,
  EXCLUSIVE_BUCKETS,
  type AgeingCategory,
  type AgentMapping,
  type AgentPerformanceRow,
  type AppSettings,
  type CallRecord,
  type DashboardPayload,
  type DrilldownKind,
  type DrilldownResponse,
  type ExclusiveBucket,
  type FilterParams,
  type HistoricalPeriodRow,
  type ImportBatch,
  type KpiMetric,
  type LeadClassification,
  type LeadOverride,
  type MissedCallCase,
  type MissedEventLegRow,
  type OutgoingAttemptRow,
  type OverviewAgentRow,
  type OverviewDayRow,
  type OverviewDrilldownResponse,
  type OverviewDrilldownScope,
  type OverviewHourRow,
  type OverviewReportPayload,
  type TimelineEvent,
  type UniqueCustomerSummaryRow,
} from '../shared/constants.ts';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const APPROVED_LOOKUP = new Map<string, string>(
  APPROVED_AGENTS.map((name) => [name.toLowerCase(), name])
);

export function normalizePhone(raw: string): string {
  if (!raw) return '';
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length > 10 && digits.startsWith('0091')) return digits.slice(4);
  return digits;
}

export function formatPhoneDisplay(normalized: string, rawFallback?: string): string {
  if (normalized.length === 10) {
    return `+91 ${normalized.slice(0, 5)} ${normalized.slice(5)}`;
  }
  return rawFallback && rawFallback.trim() ? rawFallback.trim() : normalized || 'Unknown';
}

export interface ParsedUserDetailLeg {
  rawSegment: string;
  agentName: string;
  extension: string;
  legStatus: 'missed' | 'received' | null;
}

const LEG_MISSED_RE =
  /\s*\((?:missed|no\s*answer|unanswered|busy|abandoned|failed|not\s*connected|voicemail|drop(?:ped)?|ring(?:ing)?)\)\s*/i;
const LEG_RECEIVED_RE =
  /\s*\((?:received|connected|answered|completed)\)\s*/i;
const LEG_DIR_RE =
  /\s*\((?:outgoing|incoming)\)\s*$/i;

function parseSingleUserDetail(raw: string): {
  agentName: string;
  extension: string;
  legStatus: 'missed' | 'received' | null;
} {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return { agentName: 'Unassigned', extension: '', legStatus: null };

  let legStatus: 'missed' | 'received' | null = null;
  if (LEG_RECEIVED_RE.test(cleaned)) {
    legStatus = 'received';
  } else if (LEG_MISSED_RE.test(cleaned)) {
    legStatus = 'missed';
  }

  let working = cleaned
    .replace(LEG_RECEIVED_RE, ' ')
    .replace(LEG_MISSED_RE, ' ')
    .replace(LEG_DIR_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let extension = '';
  // Extract explicit extension: "ext. 30", "ext 15", "ext: 209", "ext-209", "extension 42"
  const extMatch = working.match(/(?:\(|[-–,]|\s|^)(?:ext(?:ension)?\.?\s*[:#-]?\s*)(\d{1,6})\)?/i);
  if (extMatch) {
    extension = extMatch[1];
    // Remove only if name still exists before/after extension (keep "Ext-209 Overflow" intact as label)
    const stripped = working
      .replace(/\s*\(\s*ext(?:ension)?\.?\s*[:#-]?\s*\d{1,6}\s*\)/i, '')
      .replace(/\s+[-–,]?\s*ext(?:ension)?\.?\s*[:#-]?\s*\d{1,6}\b/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped.length >= 2) {
      working = stripped;
    }
  } else {
    // Trailing numeric extension like "Inderjeet - 104"
    const trailDash = working.match(/^(.+?)\s*[-–]\s*(\d{2,5})$/);
    if (trailDash) {
      working = trailDash[1].trim();
      extension = trailDash[2];
    }
  }

  return { agentName: working || cleaned, extension, legStatus };
}

export function parseUserDetailLegs(raw: string): ParsedUserDetailLeg[] {
  const full = (raw ?? '').trim();
  if (!full) {
    return [{ rawSegment: '', agentName: 'Unassigned', extension: '', legStatus: null }];
  }
  if (!full.includes('|')) {
    const single = parseSingleUserDetail(full);
    return [{ rawSegment: full, ...single }];
  }
  const parts = full
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return [{ rawSegment: '', agentName: 'Unassigned', extension: '', legStatus: null }];
  }
  return parts.map((segment) => ({
    rawSegment: segment,
    ...parseSingleUserDetail(segment),
  }));
}

export function parseUserDetail(raw: string): { agentName: string; extension: string } {
  const legs = parseUserDetailLegs(raw);
  // For multi-leg pipe-delimited strings, prefer the last received/connected leg, else the first leg
  const preferred =
    legs.length > 1
      ? ([...legs].reverse().find((l) => l.legStatus === 'received') ?? legs[0])
      : legs[0];
  return { agentName: preferred.agentName, extension: preferred.extension };
}

export function resolveCanonicalAgent(
  rawName: string,
  mappings: AgentMapping[]
): { canonical: string | null; isUnmapped: boolean } {
  const parsed = parseUserDetail(rawName);
  const cleaned = parsed.agentName;
  if (!cleaned || cleaned === 'Unassigned') return { canonical: null, isUnmapped: false };
  const lower = cleaned.toLowerCase();

  const exact = APPROVED_LOOKUP.get(lower);
  if (exact) return { canonical: exact, isUnmapped: false };

  const stripped = lower.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  const strippedExact = APPROVED_LOOKUP.get(stripped);
  if (strippedExact) return { canonical: strippedExact, isUnmapped: false };

  const manual = mappings.find(
    (m) =>
      m.rawName.trim().toLowerCase() === (rawName ?? '').trim().toLowerCase() ||
      m.rawName.trim().toLowerCase() === lower
  );
  if (manual && APPROVED_LOOKUP.has(manual.canonicalAgent.toLowerCase())) {
    return {
      canonical: APPROVED_LOOKUP.get(manual.canonicalAgent.toLowerCase())!,
      isUnmapped: false,
    };
  }

  return { canonical: null, isUnmapped: true };
}

export function resolveAttributedAgent(
  rawName: string,
  mappings: AgentMapping[],
  existingExtension?: string
): { displayName: string; extension: string; isApprovedRoster: boolean } {
  const parsed = parseUserDetail(rawName);
  const extension = existingExtension?.trim() || parsed.extension;
  const resolved = resolveCanonicalAgent(rawName, mappings);
  if (resolved.canonical) {
    return { displayName: resolved.canonical, extension, isApprovedRoster: true };
  }
  return {
    displayName: parsed.agentName || 'Unassigned',
    extension,
    isApprovedRoster: false,
  };
}

export interface AttributedCallLeg {
  displayName: string;
  extension: string;
  isApprovedRoster: boolean;
  direction: 'incoming' | 'outgoing';
  outcome: 'missed' | 'received' | 'connected' | 'unsuccessful' | 'other';
  rawSegment: string;
  record: CallRecord;
  legIndex: number;
  legCount: number;
}

export function expandRecordToLegs(
  r: CallRecord,
  mappings: AgentMapping[]
): AttributedCallLeg[] {
  const rawDetail = (r.userDetail || r.agentRaw || '').trim();
  const parsedLegs = parseUserDetailLegs(rawDetail);
  const direction: 'incoming' | 'outgoing' = isOutgoingCallEvent(r) ? 'outgoing' : 'incoming';
  const rowIsMissed = isMissedCallEvent(r);
  const rowIsConnected = isConnectedEvent(r);

  return parsedLegs.map((seg, legIndex) => {
    const fallbackExt = parsedLegs.length === 1 ? r.agentExtension : '';
    const attr = resolveAttributedAgent(seg.rawSegment, mappings, seg.extension || fallbackExt);

    let outcome: AttributedCallLeg['outcome'];
    if (direction === 'outgoing') {
      if (seg.legStatus === 'received') outcome = 'connected';
      else if (seg.legStatus === 'missed') outcome = 'unsuccessful';
      else outcome = rowIsConnected ? 'connected' : 'unsuccessful';
    } else {
      if (seg.legStatus === 'missed') outcome = 'missed';
      else if (seg.legStatus === 'received') outcome = 'received';
      else if (rowIsMissed) outcome = 'missed';
      else if (rowIsConnected) outcome = 'received';
      else outcome = 'other';
    }

    return {
      displayName: attr.displayName,
      extension: attr.extension,
      isApprovedRoster: attr.isApprovedRoster,
      direction,
      outcome,
      rawSegment: seg.rawSegment,
      record: r,
      legIndex,
      legCount: parsedLegs.length,
    };
  });
}

export function toIstParts(iso: string): {
  date: string;
  time: string;
  hhmm: string;
  hour: number;
  monthKey: string;
  monthLabel: string;
  weekKey: string;
  displayDate: string;
  displayTime: string;
} {
  const d = new Date(iso);
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const hh = shifted.getUTCHours();
  const mm = shifted.getUTCMinutes();
  const ss = shifted.getUTCSeconds();

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const ampm = hh >= 12 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;

  // ISO week start (Monday) in IST
  const dayOfWeek = (shifted.getUTCDay() + 6) % 7; // 0 = Mon
  const weekStart = new Date(Date.UTC(y, m, day - dayOfWeek));
  const wkY = weekStart.getUTCFullYear();
  const wkM = String(weekStart.getUTCMonth() + 1).padStart(2, '0');
  const wkD = String(weekStart.getUTCDate()).padStart(2, '0');

  return {
    date: `${y}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`,
    hhmm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    hour: hh,
    monthKey: `${y}-${String(m + 1).padStart(2, '0')}`,
    monthLabel: `${months[m]} ${y}`,
    weekKey: `${wkY}-${wkM}-${wkD}`,
    displayDate: `${String(day).padStart(2, '0')} ${months[m]} ${y}`,
    displayTime: `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${ampm}`,
  };
}

export function istDateRangeToUtcMs(
  startDate?: string,
  endDate?: string
): { startMs: number | null; endMs: number | null } {
  const startMs =
    startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)
      ? Date.parse(`${startDate}T00:00:00+05:30`)
      : null;
  const endMs =
    endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)
      ? Date.parse(`${endDate}T23:59:59.999+05:30`)
      : null;
  return {
    startMs: startMs !== null && Number.isFinite(startMs) ? startMs : null,
    endMs: endMs !== null && Number.isFinite(endMs) ? endMs : null,
  };
}

function parseTimeToMinutes(t?: string): number | null {
  if (!t || !/^\d{2}:\d{2}$/.test(t)) return null;
  const [hh, mm] = t.split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function matchesTimeWindow(iso: string, startTime?: string, endTime?: string): boolean {
  const s = parseTimeToMinutes(startTime);
  const e = parseTimeToMinutes(endTime);
  if (s === null && e === null) return true;

  const parts = toIstParts(iso);
  const mins = parts.hour * 60 + Number(parts.hhmm.slice(3, 5));

  if (s !== null && e !== null) {
    if (s <= e) return mins >= s && mins <= e;
    return mins >= s || mins <= e;
  }
  if (s !== null) return mins >= s;
  if (e !== null) return mins <= e;
  return true;
}

export function isMissedCallEvent(r: CallRecord): boolean {
  if (r.sourceKind === 'missed_call_detail') return true;
  const status = r.status.toLowerCase();
  const type = r.callType.toLowerCase();
  const event = r.event.toLowerCase();

  const isOutgoing =
    type.includes('out') ||
    event.includes('out') ||
    event.includes('callback') ||
    event.includes('dial');
  if (isOutgoing) return false;

  const isIncoming =
    type.includes('in') ||
    event.includes('in') ||
    type === 'missed' ||
    event.includes('missed') ||
    (!type && !event);

  if (!isIncoming) return false;

  return (
    status.includes('miss') ||
    status.includes('no answer') ||
    status.includes('no_answer') ||
    status.includes('unanswered') ||
    status.includes('abandon') ||
    status.includes('voicemail') ||
    status.includes('busy') ||
    status.includes('drop') ||
    status.includes('not connected')
  );
}

export function isOutgoingCallEvent(r: CallRecord): boolean {
  const type = r.callType.toLowerCase();
  const event = r.event.toLowerCase();
  return type.includes('out') || event.includes('out') || event.includes('callback') || event.includes('dial');
}

export function isConnectedEvent(r: CallRecord): boolean {
  const status = r.status.toLowerCase();
  if (
    status.includes('miss') ||
    status.includes('no answer') ||
    status.includes('no_answer') ||
    status.includes('unanswered') ||
    status.includes('abandon') ||
    status.includes('fail') ||
    status.includes('busy') ||
    status.includes('not connected') ||
    status.includes('cancel')
  ) {
    return false;
  }
  return (
    status.includes('connect') ||
    status.includes('answer') ||
    status.includes('complete') ||
    status.includes('received') ||
    r.durationSeconds > 0
  );
}

export function classifyExclusiveBucket(
  recoveryMinutes: number | null,
  elapsedMinutes: number,
  observationWindowMinutes: number
): ExclusiveBucket {
  if (recoveryMinutes === null) {
    return elapsedMinutes > observationWindowMinutes ? 'Lost' : 'Pending';
  }
  if (recoveryMinutes <= 5) return '0–5 min';
  if (recoveryMinutes <= 10) return 'Above 5–10 min';
  if (recoveryMinutes <= 15) return 'Above 10–15 min';
  if (recoveryMinutes <= 20) return 'Above 15–20 min';
  if (recoveryMinutes <= 25) return 'Above 20–25 min';
  if (recoveryMinutes <= 30) return 'Above 25–30 min';
  if (recoveryMinutes <= 60) return 'Above 30–60 min';
  return 'Above 60 min';
}

export function classifyAgeingCategory(ageMinutes: number): AgeingCategory {
  if (ageMinutes < 5) return 'Under 5 min';
  if (ageMinutes < 15) return '5–15 min';
  if (ageMinutes < 30) return '15–30 min';
  if (ageMinutes < 60) return '30–60 min';
  if (ageMinutes < 240) return '1–4 hours';
  if (ageMinutes < 1440) return 'Above 4 hours';
  return 'Above 24 hours';
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export function buildAllMissedCallCases(
  records: CallRecord[],
  settings: AppSettings,
  overrides: LeadOverride[],
  nowMs: number = Date.now(),
  mappings: AgentMapping[] = []
): { cases: MissedCallCase[]; matchedCallbackUids: Set<string>; totalMissedEvents: number } {
  const observationWindowMinutes = settings.observationWindowHours * 60;
  const observationWindowMs = observationWindowMinutes * 60_000;
  const slaThreshold = settings.slaThresholdMinutes;
  const overrideMap = new Map(overrides.map((o) => [o.caseKey, o]));

  const byPhone = new Map<string, CallRecord[]>();
  for (const r of records) {
    if (!r.phoneNormalized) continue;
    let list = byPhone.get(r.phoneNormalized);
    if (!list) {
      list = [];
      byPhone.set(r.phoneNormalized, list);
    }
    list.push(r);
  }

  interface MissedLegEntry {
    record: CallRecord;
    agentDisplay: string;
    ownerName: string;
    isApprovedRoster: boolean;
    rawSegment: string;
    legIndex: number;
  }

  interface OpenCase {
    caseKey: string;
    phone: string;
    callGroupId: string;
    owner: string;
    isUnmapped: boolean;
    missedByLabel: string;
    events: CallRecord[];
    missedLegs: MissedLegEntry[];
    callbacks: CallRecord[];
    firstMs: number;
    lastMissedMs: number;
    connectedIso: string | null;
    connectedBy: string | null;
    connectedEventUid: string | null;
    recoverySource: MissedCallCase['recoverySource'];
  }

  const completedGroups: OpenCase[] = [];
  const usedRecoveryUids = new Set<string>();
  const matchedCallbackUids = new Set<string>();
  let totalMissedEvents = 0;

  for (const [phone, rawEvents] of byPhone.entries()) {
    const sortedEvents = [...rawEvents].sort(
      (a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso)
    );
    let openCase: OpenCase | null = null;

    for (const ev of sortedEvents) {
      const evMs = Date.parse(ev.timestampIso);
      const evGroup = (ev.callGroupId ?? '').trim();
      const legs = expandRecordToLegs(ev, mappings);
      const incomingMissedLegs = legs.filter(
        (l) => l.direction === 'incoming' && l.outcome === 'missed'
      );
      const rowIsMissed = isMissedCallEvent(ev) || incomingMissedLegs.length > 0;
      const receivedLeg =
        ev.sourceKind !== 'missed_call_detail'
          ? [...legs]
              .reverse()
              .find((l) => l.outcome === 'received' || l.outcome === 'connected') ?? null
          : null;
      const hasRowConnection =
        ev.sourceKind !== 'missed_call_detail' &&
        (receivedLeg !== null ? (legs.length > 1 || isConnectedEvent(ev)) : isConnectedEvent(ev));

      if (rowIsMissed) {
        const missedEntriesForRow: MissedLegEntry[] =
          incomingMissedLegs.length > 0
            ? incomingMissedLegs.map((l) => ({
                record: ev,
                agentDisplay: l.extension
                  ? `${l.displayName} (ext. ${l.extension})`
                  : l.displayName,
                ownerName: l.displayName,
                isApprovedRoster: l.isApprovedRoster,
                rawSegment: l.rawSegment,
                legIndex: l.legIndex,
              }))
            : [
                (() => {
                  const first = legs[0];
                  return {
                    record: ev,
                    agentDisplay: first.extension
                      ? `${first.displayName} (ext. ${first.extension})`
                      : first.displayName,
                    ownerName: first.displayName,
                    isApprovedRoster: first.isApprovedRoster,
                    rawSegment: first.rawSegment,
                    legIndex: 0,
                  };
                })(),
              ];

        totalMissedEvents += missedEntriesForRow.length;

        const sameGroupId =
          !evGroup || !openCase?.callGroupId || evGroup === openCase.callGroupId;
        const withinOpenEpisode =
          openCase !== null &&
          sameGroupId &&
          evMs - openCase.lastMissedMs <= observationWindowMs;

        if (withinOpenEpisode && openCase) {
          openCase.events.push(ev);
          openCase.missedLegs.push(...missedEntriesForRow);
          openCase.lastMissedMs = evMs;
        } else {
          if (openCase) completedGroups.push(openCase);
          const firstMiss = missedEntriesForRow[0];
          openCase = {
            caseKey: `${phone}::${ev.uid}`,
            phone,
            callGroupId: evGroup,
            owner: firstMiss.ownerName,
            isUnmapped: !firstMiss.isApprovedRoster,
            missedByLabel: firstMiss.rawSegment || firstMiss.agentDisplay,
            events: [ev],
            missedLegs: [...missedEntriesForRow],
            callbacks: [],
            firstMs: evMs,
            lastMissedMs: evMs,
            connectedIso: null,
            connectedBy: null,
            connectedEventUid: null,
            recoverySource: null,
          };
        }

        // If this same multi-leg row ended with a (received)/(connected) leg, recover and close this single case
        if (hasRowConnection && !usedRecoveryUids.has(ev.uid) && openCase) {
          openCase.connectedIso = ev.timestampIso;
          openCase.connectedBy = receivedLeg?.displayName || openCase.owner;
          openCase.connectedEventUid = ev.uid;
          openCase.recoverySource = isOutgoingCallEvent(ev)
            ? 'outgoing_callback'
            : 'incoming_received';
          usedRecoveryUids.add(ev.uid);
          matchedCallbackUids.add(ev.uid);
          completedGroups.push(openCase);
          openCase = null;
        }
        continue;
      }

      // Non-missed event: only evaluate against an active open missed-call case (Rule C.7)
      if (!openCase) continue;

      const sameGroupId =
        !evGroup || !openCase.callGroupId || evGroup === openCase.callGroupId;
      const withinWindow = evMs <= openCase.lastMissedMs + observationWindowMs;
      if (!sameGroupId || !withinWindow) {
        if (!withinWindow) {
          completedGroups.push(openCase);
          openCase = null;
        }
        continue;
      }

      if (isOutgoingCallEvent(ev)) {
        openCase.callbacks.push(ev);
        matchedCallbackUids.add(ev.uid);
      }

      // Check direct connection (only first valid connected event recovers this single case)
      if (
        ev.sourceKind !== 'missed_call_detail' &&
        !usedRecoveryUids.has(ev.uid) &&
        isConnectedEvent(ev)
      ) {
        openCase.connectedIso = ev.timestampIso;
        openCase.connectedBy = receivedLeg?.displayName || openCase.owner;
        openCase.connectedEventUid = ev.uid;
        openCase.recoverySource = isOutgoingCallEvent(ev)
          ? 'outgoing_callback'
          : 'incoming_received';
        usedRecoveryUids.add(ev.uid);
        matchedCallbackUids.add(ev.uid);
        completedGroups.push(openCase);
        openCase = null;
      }
    }

    if (openCase) {
      completedGroups.push(openCase);
    }
  }

  const cases: MissedCallCase[] = [];

  for (const grp of completedGroups) {
    const firstMissed = grp.events[0];
    const lastMissed = grp.events[grp.events.length - 1];
    const firstMissedMs = grp.firstMs;

    let connectedIso = grp.connectedIso;
    let connectedBy = grp.connectedBy;
    let connectedEventUid = grp.connectedEventUid;
    let recoverySource = grp.recoverySource;

    // Also honor direct connection metadata from Missed Call Details import if earlier/only recovery
    for (const ev of grp.events) {
      if (
        ev.sourceKind === 'missed_call_detail' &&
        ev.connectedDateIso &&
        ev.connectedStatusRaw.toLowerCase().includes('connect') &&
        !ev.connectedStatusRaw.toLowerCase().includes('not')
      ) {
        if (!connectedIso || Date.parse(ev.connectedDateIso) < Date.parse(connectedIso)) {
          connectedIso = ev.connectedDateIso;
          connectedBy = ev.connectedByRaw
            ? resolveAttributedAgent(ev.connectedByRaw, mappings).displayName
            : grp.owner;
          connectedEventUid = `${ev.uid}-conn`;
          recoverySource = 'import_metadata';
        }
      }
    }

    const recoverySeconds = connectedIso
      ? Math.max(0, Math.round((Date.parse(connectedIso) - firstMissedMs) / 1000))
      : null;
    const recoveryMinutes = recoverySeconds !== null ? recoverySeconds / 60 : null;
    const elapsedMinutes = Math.max(0, (nowMs - firstMissedMs) / 60000);
    const exclusiveBucket = classifyExclusiveBucket(
      recoveryMinutes,
      elapsedMinutes,
      observationWindowMinutes
    );

    const classification: LeadClassification =
      recoveryMinutes !== null ? 'Recovered' : exclusiveBucket === 'Lost' ? 'Lost' : 'Pending';

    const withinSla = recoveryMinutes !== null && recoveryMinutes <= slaThreshold;
    const slaBreached =
      (recoveryMinutes !== null && recoveryMinutes > slaThreshold) ||
      (recoveryMinutes === null && elapsedMinutes > slaThreshold);

    const slaStatus: MissedCallCase['slaStatus'] = withinSla
      ? 'Within SLA'
      : classification === 'Lost'
      ? 'Lost Lead'
      : slaBreached
      ? 'SLA Breached'
      : 'Pending';

    const recoveredByDifferentAgent = Boolean(
      connectedBy && connectedBy.toLowerCase() !== grp.owner.toLowerCase()
    );

    const timeline: TimelineEvent[] = [];
    for (let i = 0; i < grp.missedLegs.length; i++) {
      const mLeg = grp.missedLegs[i];
      const ev = mLeg.record;
      const p = toIstParts(ev.timestampIso);
      timeline.push({
        uid: `${ev.uid}-leg-${mLeg.legIndex}`,
        kind: i === 0 ? 'first_missed' : 'repeat_missed',
        event: ev.event,
        status: 'Missed',
        callType: ev.callType,
        agent: mLeg.agentDisplay,
        durationSeconds: 0,
        timestampIso: ev.timestampIso,
        dateIst: p.displayDate,
        timeIst: p.displayTime,
        note: ev.note,
      });
    }
    for (const ev of grp.callbacks) {
      if (ev.uid === connectedEventUid) continue;
      const p = toIstParts(ev.timestampIso);
      const cbLeg = expandRecordToLegs(ev, mappings).slice(-1)[0];
      timeline.push({
        uid: ev.uid,
        kind: 'callback_attempt',
        event: ev.event,
        status: ev.status,
        callType: ev.callType,
        agent: cbLeg.extension ? `${cbLeg.displayName} (ext. ${cbLeg.extension})` : cbLeg.displayName,
        durationSeconds: ev.durationSeconds,
        timestampIso: ev.timestampIso,
        dateIst: p.displayDate,
        timeIst: p.displayTime,
        note: ev.note,
      });
    }
    if (connectedIso) {
      const p = toIstParts(connectedIso);
      const matchedEv =
        (byPhone.get(grp.phone) ?? []).find((ev) => ev.uid === connectedEventUid) ?? null;
      timeline.push({
        uid: connectedEventUid ?? `${grp.caseKey}-conn`,
        kind: 'connected',
        event:
          recoverySource === 'incoming_received'
            ? 'Incoming Received (Recovered)'
            : recoverySource === 'outgoing_callback'
            ? 'Outgoing Callback (Connected)'
            : 'Successful Connection',
        status: 'Connected',
        callType: matchedEv?.callType ?? 'Connected',
        agent: connectedBy || grp.owner,
        durationSeconds: matchedEv?.durationSeconds ?? 0,
        timestampIso: connectedIso,
        dateIst: p.displayDate,
        timeIst: p.displayTime,
        note: '',
      });
    }
    timeline.sort((a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso));

    const firstParts = toIstParts(firstMissed.timestampIso);
    const lastParts = toIstParts(lastMissed.timestampIso);
    const firstCallback = grp.callbacks[0] ?? null;
    const lastCallback = grp.callbacks[grp.callbacks.length - 1] ?? null;
    const firstCbParts = firstCallback ? toIstParts(firstCallback.timestampIso) : null;
    const lastCbParts = lastCallback ? toIstParts(lastCallback.timestampIso) : null;
    const connParts = connectedIso ? toIstParts(connectedIso) : null;
    const legacyKey = `${grp.phone}::${grp.owner.toLowerCase()}`;
    const override = overrideMap.get(grp.caseKey) ?? overrideMap.get(legacyKey);

    cases.push({
      caseKey: grp.caseKey,
      phoneNormalized: grp.phone,
      phoneDisplay: formatPhoneDisplay(grp.phone, firstMissed.phoneRaw),
      contactName: firstMissed.contactName || '',
      leadOwner: grp.owner,
      isUnmappedOwner: grp.isUnmapped,
      missedBy: grp.missedByLabel || grp.owner,
      department: firstMissed.department || 'General',
      missedCallIso: firstMissed.timestampIso,
      missedCallDate: firstParts.displayDate,
      missedCallTime: firstParts.displayTime,
      lastMissedCallIso: lastMissed.timestampIso,
      lastMissedCallDate: lastParts.displayDate,
      lastMissedCallTime: lastParts.displayTime,
      firstCallbackIso: firstCallback?.timestampIso ?? null,
      firstCallbackDate: firstCbParts?.displayDate ?? null,
      firstCallbackTime: firstCbParts?.displayTime ?? null,
      lastCallbackIso: lastCallback?.timestampIso ?? null,
      lastCallbackDate: lastCbParts?.displayDate ?? null,
      lastCallbackTime: lastCbParts?.displayTime ?? null,
      connectedIso,
      connectedDate: connParts?.displayDate ?? null,
      connectedTime: connParts?.displayTime ?? null,
      connectedStatus: connectedIso ? 'Connected' : 'Not Connected',
      connectedBy,
      recoverySource,
      recoveredByDifferentAgent,
      recoverySeconds,
      recoveryMinutes: recoveryMinutes !== null ? Number(recoveryMinutes.toFixed(1)) : null,
      elapsedMinutes: Math.round(elapsedMinutes),
      ageingCategory: classifyAgeingCategory(elapsedMinutes),
      exclusiveBucket,
      callbackAttempts: grp.callbacks.length,
      repeatMissedCalls: Math.max(0, grp.missedLegs.length - 1),
      classification,
      withinSla,
      slaBreached,
      slaStatus,
      followUpStatus:
        override?.followUpStatus ?? (classification === 'Recovered' ? 'Resolved' : 'Open'),
      notes: override?.notes ?? '',
      overrideUpdatedAt: override?.updatedAt ?? null,
      timeline,
    });
  }

  cases.sort((a, b) => Date.parse(b.missedCallIso) - Date.parse(a.missedCallIso));
  return { cases, matchedCallbackUids, totalMissedEvents };
}

export function filterRecords(records: CallRecord[], filters: FilterParams): CallRecord[] {
  const { startMs, endMs } = istDateRangeToUtcMs(filters.startDate, filters.endDate);
  const phoneNeedle = normalizePhone(filters.phone ?? '');
  const rawPhoneNeedle = (filters.phone ?? '').trim().toLowerCase();

  return records.filter((r) => {
    const ms = Date.parse(r.timestampIso);
    if (startMs !== null && ms < startMs) return false;
    if (endMs !== null && ms > endMs) return false;
    if (!matchesTimeWindow(r.timestampIso, filters.startTime, filters.endTime)) return false;

    if (filters.agent && filters.agent !== 'ALL') {
      const target = filters.agent.toLowerCase();
      const canon = (r.agentCanonical ?? '').toLowerCase();
      const legs = parseUserDetailLegs(r.userDetail || r.agentRaw);
      const anyLegMatches = legs.some((l) => l.agentName.toLowerCase() === target);
      if (canon !== target && !anyLegMatches) return false;
    }
    if (filters.department && filters.department !== 'ALL') {
      if (r.department.toLowerCase() !== filters.department.toLowerCase()) return false;
    }
    if (filters.status && filters.status !== 'ALL') {
      const s = filters.status.toLowerCase();
      if (s === 'incoming') {
        if (isOutgoingCallEvent(r)) return false;
        if (!r.callType.toLowerCase().includes('in') && !r.event.toLowerCase().includes('in')) return false;
      } else if (s === 'outgoing') {
        if (!isOutgoingCallEvent(r)) return false;
      } else if (s === 'missed') {
        const hasMissedLeg =
          !isOutgoingCallEvent(r) &&
          parseUserDetailLegs(r.userDetail || r.agentRaw).some((l) => l.legStatus === 'missed');
        if (!isMissedCallEvent(r) && !hasMissedLeg) return false;
      } else if (s === 'connected') {
        const hasReceivedLeg = parseUserDetailLegs(r.userDetail || r.agentRaw).some(
          (l) => l.legStatus === 'received'
        );
        if (!isConnectedEvent(r) && !hasReceivedLeg) return false;
      } else if (!r.status.toLowerCase().includes(s)) {
        return false;
      }
    }
    if (rawPhoneNeedle) {
      const hitNorm = phoneNeedle && r.phoneNormalized.includes(phoneNeedle);
      const hitRaw = r.phoneRaw.toLowerCase().includes(rawPhoneNeedle);
      const hitName = r.contactName.toLowerCase().includes(rawPhoneNeedle);
      if (!hitNorm && !hitRaw && !hitName) return false;
    }
    return true;
  });
}

export function filterCases(cases: MissedCallCase[], filters: FilterParams): MissedCallCase[] {
  const { startMs, endMs } = istDateRangeToUtcMs(filters.startDate, filters.endDate);
  const phoneNeedle = normalizePhone(filters.phone ?? '');
  const rawPhoneNeedle = (filters.phone ?? '').trim().toLowerCase();

  return cases.filter((c) => {
    const ms = Date.parse(c.missedCallIso);
    if (startMs !== null && ms < startMs) return false;
    if (endMs !== null && ms > endMs) return false;
    if (!matchesTimeWindow(c.missedCallIso, filters.startTime, filters.endTime)) return false;

    if (filters.agent && filters.agent !== 'ALL') {
      if (c.leadOwner !== filters.agent) return false;
    }
    if (filters.department && filters.department !== 'ALL') {
      if (c.department.toLowerCase() !== filters.department.toLowerCase()) return false;
    }
    if (filters.classification && filters.classification !== 'ALL') {
      if (c.classification !== filters.classification) return false;
    }
    if (filters.bucket && filters.bucket !== 'ALL') {
      if (c.exclusiveBucket !== filters.bucket) return false;
    }
    if (filters.status && filters.status !== 'ALL') {
      const s = filters.status.toLowerCase();
      if (s === 'connected' && c.connectedStatus !== 'Connected') return false;
      if (s === 'missed' && c.connectedStatus === 'Connected') return false;
    }
    if (rawPhoneNeedle) {
      const hitNorm = phoneNeedle && c.phoneNormalized.includes(phoneNeedle);
      const hitRaw = c.phoneDisplay.toLowerCase().includes(rawPhoneNeedle);
      const hitName = c.contactName.toLowerCase().includes(rawPhoneNeedle);
      if (!hitNorm && !hitRaw && !hitName) return false;
    }
    return true;
  });
}

function calcDeltaPercent(curr: number, prev: number): number | null {
  if (prev === 0) return curr === 0 ? 0 : null;
  return Number((((curr - prev) / prev) * 100).toFixed(1));
}

function buildMetric(
  value: number,
  previousValue: number,
  tooltip: string,
  rate?: number,
  previousRate?: number
): KpiMetric {
  return {
    value: Number(value.toFixed(1)),
    previousValue: Number(previousValue.toFixed(1)),
    deltaPercent: calcDeltaPercent(value, previousValue),
    rate: rate !== undefined ? Number(rate.toFixed(1)) : undefined,
    previousRate: previousRate !== undefined ? Number(previousRate.toFixed(1)) : undefined,
    tooltip,
  };
}

function computeSummaryStats(records: CallRecord[], cases: MissedCallCase[], slaMinutes: number) {
  const totalCalls = records.length;
  const totalMissedCalls = cases.length;
  const connectedCases = cases.filter((c) => c.classification === 'Recovered');
  const successfullyConnected = connectedCases.length;
  const lostLeads = cases.filter((c) => c.classification === 'Lost').length;
  const pendingRecovery = cases.filter((c) => c.classification === 'Pending').length;
  const balanceRecovered = totalMissedCalls - lostLeads - pendingRecovery;
  const recoveryRate = totalMissedCalls > 0 ? (successfullyConnected / totalMissedCalls) * 100 : 0;
  const lostLeadRate = totalMissedCalls > 0 ? (lostLeads / totalMissedCalls) * 100 : 0;

  const recoveryTimes = connectedCases
    .map((c) => c.recoveryMinutes)
    .filter((v): v is number => v !== null);
  const avgRecoveryTime =
    recoveryTimes.length > 0
      ? recoveryTimes.reduce((acc, v) => acc + v, 0) / recoveryTimes.length
      : 0;
  const medianRecoveryTime = computeMedian(recoveryTimes);

  const withinSlaCount = connectedCases.filter(
    (c) => c.recoveryMinutes !== null && c.recoveryMinutes <= slaMinutes
  ).length;
  const slaRate = totalMissedCalls > 0 ? (withinSlaCount / totalMissedCalls) * 100 : 0;

  return {
    totalCalls,
    totalMissedCalls,
    successfullyConnected,
    lostLeads,
    pendingRecovery,
    balanceRecovered,
    recoveryRate,
    lostLeadRate,
    avgRecoveryTime,
    medianRecoveryTime,
    withinSlaCount,
    slaRate,
  };
}

function computeWeightedScore(
  recoveryRate: number,
  slaRate: number,
  avgRecMinutes: number | null,
  lostRate: number,
  weights: AppSettings['scoreWeights']
): number | null {
  const totalW =
    weights.recoveryRate + weights.slaCompliance + weights.fastRecovery + weights.lowLostRate;
  if (totalW <= 0) return null;
  const fastScore =
    avgRecMinutes === null ? 0 : Math.max(0, Math.min(100, 100 - (avgRecMinutes / 60) * 100));
  const lowLostScore = Math.max(0, 100 - lostRate);
  const raw =
    (recoveryRate * weights.recoveryRate +
      slaRate * weights.slaCompliance +
      fastScore * weights.fastRecovery +
      lowLostScore * weights.lowLostRate) /
    totalW;
  return Number(raw.toFixed(1));
}

function computeAgentRow(
  agentName: string,
  extension: string,
  isApprovedRoster: boolean,
  agentLegs: AttributedCallLeg[],
  assignedCases: MissedCallCase[],
  allFilteredCases: MissedCallCase[],
  settings: AppSettings
): AgentPerformanceRow {
  // A. Event-level Call Activity (every individual agent leg from MyOperator User Detail)
  const totalCalls = agentLegs.length;
  let incomingMissedEvents = 0;
  let incomingReceivedEvents = 0;
  let outgoingConnectedEvents = 0;
  let outgoingUnsuccessfulEvents = 0;

  for (const leg of agentLegs) {
    if (leg.outcome === 'connected') {
      outgoingConnectedEvents++;
    } else if (leg.outcome === 'unsuccessful') {
      outgoingUnsuccessfulEvents++;
    } else if (leg.outcome === 'missed') {
      incomingMissedEvents++;
    } else if (leg.outcome === 'received') {
      incomingReceivedEvents++;
    }
  }

  // B. Customer-level Unique Missed Call Recovery
  const totalMissedCalls = assignedCases.length;
  const assignedRecoveredCases = assignedCases.filter((c) => c.classification === 'Recovered');
  const assignedCasesRecovered = assignedRecoveredCases.length;

  // Actual connecting agent attribution (Rule C.3)
  const creditedRecoveries = allFilteredCases.filter(
    (c) =>
      c.classification === 'Recovered' &&
      (c.connectedBy ?? '').toLowerCase() === agentName.toLowerCase()
  );
  const uniqueCasesRecovered = creditedRecoveries.length;

  // Cumulative (for assigned cases)
  const within5 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 5).length;
  const within10 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 10).length;
  const within15 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 15).length;
  const within20 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 20).length;
  const within25 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 25).length;
  const within30 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 30).length;
  const within60 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 60).length;
  const after60 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 0) > 60).length;

  // Exclusive buckets (for assigned cases)
  const ex5 = assignedCases.filter((c) => c.exclusiveBucket === '0–5 min').length;
  const ex10 = assignedCases.filter((c) => c.exclusiveBucket === 'Above 5–10 min').length;
  const ex15 = assignedCases.filter((c) => c.exclusiveBucket === 'Above 10–15 min').length;
  const ex20 = assignedCases.filter((c) => c.exclusiveBucket === 'Above 15–20 min').length;
  const ex25 = assignedCases.filter((c) => c.exclusiveBucket === 'Above 20–25 min').length;
  const ex30 = assignedCases.filter((c) => c.exclusiveBucket === 'Above 25–30 min').length;
  const ex60 = assignedCases.filter((c) => c.exclusiveBucket === 'Above 30–60 min').length;
  const exAfter60 = assignedCases.filter((c) => c.exclusiveBucket === 'Above 60 min').length;

  const lostLeads = assignedCases.filter((c) => c.classification === 'Lost').length;
  const pendingRecovery = assignedCases.filter((c) => c.classification === 'Pending').length;
  const balanceRecovered = totalMissedCalls - lostLeads - pendingRecovery;

  const recoveryRate =
    totalMissedCalls > 0 ? Number(((assignedCasesRecovered / totalMissedCalls) * 100).toFixed(1)) : 0;
  const slaHits = assignedRecoveredCases.filter(
    (c) => c.recoveryMinutes !== null && c.recoveryMinutes <= settings.slaThresholdMinutes
  ).length;
  const slaBreachedCount = assignedCases.filter((c) => c.slaBreached).length;
  const slaAchievementRate =
    totalMissedCalls > 0 ? Number(((slaHits / totalMissedCalls) * 100).toFixed(1)) : 0;
  const lostLeadRate =
    totalMissedCalls > 0 ? Number(((lostLeads / totalMissedCalls) * 100).toFixed(1)) : 0;

  const recoveredByOthersCount = assignedCases.filter((c) => c.recoveredByDifferentAgent).length;
  const recoveredForOthersCount = creditedRecoveries.filter(
    (c) => c.leadOwner.toLowerCase() !== agentName.toLowerCase()
  ).length;

  const recTimes = assignedRecoveredCases
    .map((c) => c.recoveryMinutes)
    .filter((v): v is number => v !== null);
  const avgRecoveryMinutes =
    recTimes.length > 0
      ? Number((recTimes.reduce((s, v) => s + v, 0) / recTimes.length).toFixed(1))
      : null;

  const sufficientData = totalMissedCalls >= settings.minSampleForRanking;

  return {
    agentName,
    extension,
    isApprovedRoster,
    totalCalls,
    incomingMissedEvents,
    incomingReceivedEvents,
    outgoingConnectedEvents,
    outgoingUnsuccessfulEvents,
    totalMissedCalls,
    uniqueCasesRecovered,
    assignedCasesRecovered,
    within5,
    within10,
    within15,
    within20,
    within25,
    within30,
    within60,
    after60,
    ex5,
    ex10,
    ex15,
    ex20,
    ex25,
    ex30,
    ex60,
    exAfter60,
    lostLeads,
    pendingRecovery,
    balanceRecovered,
    recoveryRate,
    slaAchievementRate,
    slaBreachedCount,
    recoveredByOthersCount,
    recoveredForOthersCount,
    avgRecoveryMinutes,
    lostLeadRate,
    overallScore: sufficientData
      ? computeWeightedScore(
          recoveryRate,
          slaAchievementRate,
          avgRecoveryMinutes,
          lostLeadRate,
          settings.scoreWeights
        )
      : null,
    sufficientData,
  };
}

function getPreviousPeriodDates(startDate?: string, endDate?: string, fallbackRecords: CallRecord[] = []) {
  let sMs: number;
  let eMs: number;
  const parsed = istDateRangeToUtcMs(startDate, endDate);
  if (parsed.startMs !== null && parsed.endMs !== null) {
    sMs = parsed.startMs;
    eMs = parsed.endMs;
  } else if (fallbackRecords.length > 0) {
    const times = fallbackRecords.map((r) => Date.parse(r.timestampIso));
    sMs = Math.min(...times);
    eMs = Math.max(...times);
  } else {
    eMs = Date.now();
    sMs = eMs - 7 * 24 * 60 * 60 * 1000;
  }
  const duration = Math.max(24 * 60 * 60 * 1000, eMs - sMs + 1);
  const prevEndMs = sMs - 1;
  const prevStartMs = prevEndMs - duration + 1;

  const sParts = toIstParts(new Date(sMs).toISOString());
  const eParts = toIstParts(new Date(eMs).toISOString());
  const psParts = toIstParts(new Date(prevStartMs).toISOString());
  const peParts = toIstParts(new Date(prevEndMs).toISOString());

  return {
    activeLabel: `${sParts.displayDate} – ${eParts.displayDate} (IST)`,
    prevLabel: `${psParts.displayDate} – ${peParts.displayDate}`,
    prevStartDate: psParts.date,
    prevEndDate: peParts.date,
  };
}

function shortAgentLabel(name: string): string {
  if (name === 'Patient Care Coordinator') return 'PCC';
  if (name === 'Dhananjay Bhardwaj') return 'Dhananjay';
  if (name === 'Emergency EOK') return 'Emerg. EOK';
  if (name === 'EOK Emergency') return 'EOK Emerg.';
  if (name === 'Night Emergency') return 'Night Emerg.';
  if (name === 'GK Landline 2') return 'GK LL 2';
  return name.split(' ')[0];
}

function buildHistoricalRollups(
  records: CallRecord[],
  cases: MissedCallCase[],
  mode: 'daily' | 'weekly' | 'monthly',
  slaMinutes: number
): HistoricalPeriodRow[] {
  const bucket = new Map<
    string,
    { label: string; totalCalls: number; cases: MissedCallCase[] }
  >();

  for (const r of records) {
    const p = toIstParts(r.timestampIso);
    const key = mode === 'daily' ? p.date : mode === 'weekly' ? p.weekKey : p.monthKey;
    const label =
      mode === 'daily'
        ? p.displayDate
        : mode === 'weekly'
        ? `Wk of ${p.weekKey.slice(5)}`
        : p.monthLabel;
    let entry = bucket.get(key);
    if (!entry) {
      entry = { label, totalCalls: 0, cases: [] };
      bucket.set(key, entry);
    }
    entry.totalCalls++;
  }

  for (const c of cases) {
    const p = toIstParts(c.missedCallIso);
    const key = mode === 'daily' ? p.date : mode === 'weekly' ? p.weekKey : p.monthKey;
    const label =
      mode === 'daily'
        ? p.displayDate
        : mode === 'weekly'
        ? `Wk of ${p.weekKey.slice(5)}`
        : p.monthLabel;
    let entry = bucket.get(key);
    if (!entry) {
      entry = { label, totalCalls: 0, cases: [] };
      bucket.set(key, entry);
    }
    entry.cases.push(c);
  }

  return Array.from(bucket.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([key, e]) => {
      const totalMissed = e.cases.length;
      const connected = e.cases.filter((c) => c.classification === 'Recovered');
      const lost = e.cases.filter((c) => c.classification === 'Lost').length;
      const pending = e.cases.filter((c) => c.classification === 'Pending').length;
      const slaHits = connected.filter(
        (c) => c.recoveryMinutes !== null && c.recoveryMinutes <= slaMinutes
      ).length;
      const recTimes = connected
        .map((c) => c.recoveryMinutes)
        .filter((v): v is number => v !== null);
      return {
        key,
        label: e.label,
        totalCalls: e.totalCalls,
        totalMissedCalls: totalMissed,
        successfullyConnected: connected.length,
        lostLeads: lost,
        pendingVerification: pending,
        recoveryRate:
          totalMissed > 0 ? Number(((connected.length / totalMissed) * 100).toFixed(1)) : 0,
        avgRecoveryMinutes:
          recTimes.length > 0
            ? Number((recTimes.reduce((s, v) => s + v, 0) / recTimes.length).toFixed(1))
            : null,
        slaCompliancePct:
          totalMissed > 0 ? Number(((slaHits / totalMissed) * 100).toFixed(1)) : 0,
      };
    });
}

export function buildDashboardPayload(
  allRecords: CallRecord[],
  batches: ImportBatch[],
  overrides: LeadOverride[],
  mappings: AgentMapping[],
  settings: AppSettings,
  filters: FilterParams,
  nowMs: number = Date.now()
): DashboardPayload {
  const { cases: allCases, matchedCallbackUids, totalMissedEvents } = buildAllMissedCallCases(
    allRecords,
    settings,
    overrides,
    nowMs,
    mappings
  );
  const filteredRecords = filterRecords(allRecords, filters);
  const filteredCases = filterCases(allCases, filters);

  const periodInfo = getPreviousPeriodDates(filters.startDate, filters.endDate, allRecords);
  const prevFilters: FilterParams = {
    ...filters,
    startDate: periodInfo.prevStartDate,
    endDate: periodInfo.prevEndDate,
  };
  const prevRecords = filterRecords(allRecords, prevFilters);
  const prevCases = filterCases(allCases, prevFilters);

  const curr = computeSummaryStats(filteredRecords, filteredCases, settings.slaThresholdMinutes);
  const prev = computeSummaryStats(prevRecords, prevCases, settings.slaThresholdMinutes);

  const exclusiveBuckets = EXCLUSIVE_BUCKETS.map((bucket) => {
    const count = filteredCases.filter((c) => c.exclusiveBucket === bucket).length;
    const percentage =
      filteredCases.length > 0 ? Number(((count / filteredCases.length) * 100).toFixed(1)) : 0;
    return { bucket, count, percentage };
  });

  // Cumulative recovery cards: Within 5, 10, 15, 20, 25, 30, 60 min + Above 60 min (all 8)
  const cumulativeRecovery = [
    ...[5, 10, 15, 20, 25, 30, 60].map((minutes) => {
      const matched = filteredCases.filter(
        (c) =>
          c.classification === 'Recovered' &&
          c.recoveryMinutes !== null &&
          c.recoveryMinutes <= minutes
      );
      const count = matched.length;
      const associatedMissedEvents = matched.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      const percentage =
        filteredCases.length > 0 ? Number(((count / filteredCases.length) * 100).toFixed(1)) : 0;
      return { label: `Within ${minutes} min`, minutes, count, percentage, associatedMissedEvents };
    }),
    (() => {
      const matched = filteredCases.filter((c) => c.exclusiveBucket === 'Above 60 min');
      const count = matched.length;
      const associatedMissedEvents = matched.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      const percentage =
        filteredCases.length > 0 ? Number(((count / filteredCases.length) * 100).toFixed(1)) : 0;
      return { label: 'Above 60 min', minutes: null as number | null, count, percentage, associatedMissedEvents };
    })(),
  ];

  const above60Cases = filteredCases.filter((c) => c.exclusiveBucket === 'Above 60 min');
  const above60Count = above60Cases.length;
  const above60AssociatedMissedEvents = above60Cases.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
  const neverConnectedCases = filteredCases.filter((c) => c.classification !== 'Recovered');
  const neverConnectedCount = curr.lostLeads + curr.pendingRecovery;
  const neverConnectedAssociatedMissedEvents = neverConnectedCases.reduce(
    (s, c) => s + 1 + c.repeatMissedCalls,
    0
  );

  // Unique Missed Customers summary (distinct normalized phones from missed incoming events)
  const uniqueCustomerRows = buildUniqueCustomerRows(filteredCases);
  const uniqueMissedCustomers = uniqueCustomerRows.length;
  const successfullyConnectedUniqueCustomers = uniqueCustomerRows.filter(
    (u) => u.status === 'Recovered'
  ).length;
  const pendingVerificationCustomers = uniqueCustomerRows.filter(
    (u) => u.status === 'Pending'
  ).length;
  const lostUniqueCustomers = uniqueCustomerRows.filter((u) => u.status === 'Lost').length;
  const uniqueCustomersFormulaPassed =
    lostUniqueCustomers ===
    uniqueMissedCustomers - successfullyConnectedUniqueCustomers - pendingVerificationCustomers;

  const totalIncomingMissedEventsCount = filteredRecords.reduce((sum, r) => {
    const legs = expandRecordToLegs(r, mappings);
    return sum + legs.filter((l) => l.direction === 'incoming' && l.outcome === 'missed').length;
  }, 0);
  const totalOutgoingFailedAttemptsCount = filteredRecords.reduce((sum, r) => {
    const legs = expandRecordToLegs(r, mappings);
    return sum + legs.filter((l) => l.direction === 'outgoing' && l.outcome === 'unsuccessful').length;
  }, 0);
  const totalCallbackAttemptsCount = filteredCases.reduce((s, c) => s + c.callbackAttempts, 0);
  const totalMissedEventsBeforeRecoveryCount = filteredCases
    .filter((c) => c.classification === 'Recovered')
    .reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);

  // Read-only additive Overview metrics (distinct phones & Support Dept unassigned missed legs)
  const uniquePhoneSetAll = new Set<string>();
  const uniquePhoneSetConnected = new Set<string>();
  let unassignedSupportMissedEvents = 0;
  for (const r of filteredRecords) {
    if (r.phoneNormalized) {
      uniquePhoneSetAll.add(r.phoneNormalized);
      if (isConnectedEvent(r)) {
        uniquePhoneSetConnected.add(r.phoneNormalized);
      }
    }
    const isSupportDept = (r.department || '').toLowerCase().includes('support');
    if (isSupportDept) {
      for (const leg of expandRecordToLegs(r, mappings)) {
        if (leg.direction === 'incoming' && leg.outcome === 'missed' && leg.displayName === 'Unassigned') {
          unassignedSupportMissedEvents++;
        }
      }
    }
  }

  const coreMetrics = {
    totalIncomingMissedEvents: totalIncomingMissedEventsCount,
    totalOutgoingFailedAttempts: totalOutgoingFailedAttemptsCount,
    uniqueMissedCustomers,
    successfullyConnectedUniqueCustomers,
    lostUniqueCustomers,
    pendingVerificationCustomers,
    totalCallbackAttempts: totalCallbackAttemptsCount,
    totalMissedEventsBeforeRecovery: totalMissedEventsBeforeRecoveryCount,
    uniqueCustomerRecoveryRate:
      uniqueMissedCustomers > 0
        ? Number(((successfullyConnectedUniqueCustomers / uniqueMissedCustomers) * 100).toFixed(1))
        : 0,
    uniqueCustomerLostRate:
      uniqueMissedCustomers > 0
        ? Number(((lostUniqueCustomers / uniqueMissedCustomers) * 100).toFixed(1))
        : 0,
    uniqueCustomersFormulaPassed,
    uniqueMissedCases: filteredCases.length,
    totalUniqueCalls: uniquePhoneSetAll.size,
    uniqueConnectedCalls: uniquePhoneSetConnected.size,
    unassignedSupportMissedEvents,
  };

  // Agent performance: ALL 21 approved agents PLUS any non-roster agents present in MyOperator User Detail legs
  const legsByAgent = new Map<string, AttributedCallLeg[]>();
  const extensionByAgent = new Map<string, string>();
  const rosterFlagByAgent = new Map<string, boolean>();
  const allFilteredLegs: AttributedCallLeg[] = [];

  for (const name of APPROVED_AGENTS) {
    legsByAgent.set(name, []);
    rosterFlagByAgent.set(name, true);
  }

  for (const r of filteredRecords) {
    const legs = expandRecordToLegs(r, mappings);
    for (const leg of legs) {
      allFilteredLegs.push(leg);
      const list = legsByAgent.get(leg.displayName) ?? [];
      list.push(leg);
      legsByAgent.set(leg.displayName, list);
      if (leg.extension && !extensionByAgent.has(leg.displayName)) {
        extensionByAgent.set(leg.displayName, leg.extension);
      }
      if (!rosterFlagByAgent.has(leg.displayName)) {
        rosterFlagByAgent.set(leg.displayName, leg.isApprovedRoster);
      }
    }
  }

  for (const c of filteredCases) {
    if (!legsByAgent.has(c.leadOwner)) {
      legsByAgent.set(c.leadOwner, []);
      rosterFlagByAgent.set(c.leadOwner, !c.isUnmappedOwner);
    }
    if (c.connectedBy && !legsByAgent.has(c.connectedBy)) {
      legsByAgent.set(c.connectedBy, []);
      rosterFlagByAgent.set(c.connectedBy, APPROVED_LOOKUP.has(c.connectedBy.toLowerCase()));
    }
  }

  const allAgentNames = Array.from(legsByAgent.keys());
  const agentPerformance = allAgentNames.map((name) =>
    computeAgentRow(
      name,
      extensionByAgent.get(name) ?? '',
      rosterFlagByAgent.get(name) ?? false,
      legsByAgent.get(name) ?? [],
      filteredCases.filter((c) => c.leadOwner === name),
      filteredCases,
      settings
    )
  );

  // TEAM TOTAL sums ALL attributed agents so Event Reconciliation & Recovery Reconciliation hold 100%
  const teamTotal: AgentPerformanceRow = {
    agentName: 'TEAM TOTAL',
    extension: '',
    isApprovedRoster: true,
    totalCalls: agentPerformance.reduce((s, r) => s + r.totalCalls, 0),
    incomingMissedEvents: agentPerformance.reduce((s, r) => s + r.incomingMissedEvents, 0),
    incomingReceivedEvents: agentPerformance.reduce((s, r) => s + r.incomingReceivedEvents, 0),
    outgoingConnectedEvents: agentPerformance.reduce((s, r) => s + r.outgoingConnectedEvents, 0),
    outgoingUnsuccessfulEvents: agentPerformance.reduce((s, r) => s + r.outgoingUnsuccessfulEvents, 0),
    totalMissedCalls: agentPerformance.reduce((s, r) => s + r.totalMissedCalls, 0),
    uniqueCasesRecovered: agentPerformance.reduce((s, r) => s + r.uniqueCasesRecovered, 0),
    assignedCasesRecovered: agentPerformance.reduce((s, r) => s + r.assignedCasesRecovered, 0),
    within5: agentPerformance.reduce((s, r) => s + r.within5, 0),
    within10: agentPerformance.reduce((s, r) => s + r.within10, 0),
    within15: agentPerformance.reduce((s, r) => s + r.within15, 0),
    within20: agentPerformance.reduce((s, r) => s + r.within20, 0),
    within25: agentPerformance.reduce((s, r) => s + r.within25, 0),
    within30: agentPerformance.reduce((s, r) => s + r.within30, 0),
    within60: agentPerformance.reduce((s, r) => s + r.within60, 0),
    after60: agentPerformance.reduce((s, r) => s + r.after60, 0),
    ex5: agentPerformance.reduce((s, r) => s + r.ex5, 0),
    ex10: agentPerformance.reduce((s, r) => s + r.ex10, 0),
    ex15: agentPerformance.reduce((s, r) => s + r.ex15, 0),
    ex20: agentPerformance.reduce((s, r) => s + r.ex20, 0),
    ex25: agentPerformance.reduce((s, r) => s + r.ex25, 0),
    ex30: agentPerformance.reduce((s, r) => s + r.ex30, 0),
    ex60: agentPerformance.reduce((s, r) => s + r.ex60, 0),
    exAfter60: agentPerformance.reduce((s, r) => s + r.exAfter60, 0),
    lostLeads: agentPerformance.reduce((s, r) => s + r.lostLeads, 0),
    pendingRecovery: agentPerformance.reduce((s, r) => s + r.pendingRecovery, 0),
    balanceRecovered: agentPerformance.reduce((s, r) => s + r.balanceRecovered, 0),
    recoveryRate: 0,
    slaAchievementRate: 0,
    slaBreachedCount: agentPerformance.reduce((s, r) => s + r.slaBreachedCount, 0),
    recoveredByOthersCount: agentPerformance.reduce((s, r) => s + r.recoveredByOthersCount, 0),
    recoveredForOthersCount: agentPerformance.reduce((s, r) => s + r.recoveredForOthersCount, 0),
    avgRecoveryMinutes: null,
    lostLeadRate: 0,
    overallScore: null,
    sufficientData: true,
  };

  const allTeamRecTimes = filteredCases
    .filter((c) => c.classification === 'Recovered' && c.recoveryMinutes !== null)
    .map((c) => c.recoveryMinutes as number);
  const teamSlaHits = filteredCases.filter(
    (c) =>
      c.classification === 'Recovered' &&
      c.recoveryMinutes !== null &&
      c.recoveryMinutes <= settings.slaThresholdMinutes
  ).length;

  teamTotal.recoveryRate =
    teamTotal.totalMissedCalls > 0
      ? Number(((teamTotal.uniqueCasesRecovered / teamTotal.totalMissedCalls) * 100).toFixed(1))
      : 0;
  teamTotal.slaAchievementRate =
    teamTotal.totalMissedCalls > 0
      ? Number(((teamSlaHits / teamTotal.totalMissedCalls) * 100).toFixed(1))
      : 0;
  teamTotal.lostLeadRate =
    teamTotal.totalMissedCalls > 0
      ? Number(((teamTotal.lostLeads / teamTotal.totalMissedCalls) * 100).toFixed(1))
      : 0;
  teamTotal.avgRecoveryMinutes =
    allTeamRecTimes.length > 0
      ? Number((allTeamRecTimes.reduce((s, v) => s + v, 0) / allTeamRecTimes.length).toFixed(1))
      : null;

  // Separate summary of non-roster agents (now ALSO attributed above, kept here for reference)
  const unassignedSummary = computeAgentRow(
    'Non-Roster / Custom Agents',
    '',
    false,
    allFilteredLegs.filter((leg) => !leg.isApprovedRoster),
    filteredCases.filter((c) => c.isUnmappedOwner),
    filteredCases,
    settings
  );

  // Hourly trend (00:00–01:00 to 23:00–00:00 IST)
  // Counts EVERY incoming missed event at its original timestamp — NEVER deduplicated!
  const hourlyMap = Array.from({ length: 24 }, (_, hour) => ({
    hourIndex: hour,
    hour: `${String(hour).padStart(2, '0')}:00`,
    rangeLabel: formatHourRangeLabel(hour),
    missed: 0,
    recovered: 0,
    totalCalls: 0,
  }));
  for (const leg of allFilteredLegs) {
    const h = toIstParts(leg.record.timestampIso).hour;
    hourlyMap[h].totalCalls++;
    if (leg.direction === 'incoming' && leg.outcome === 'missed') {
      hourlyMap[h].missed++;
    }
  }
  for (const c of filteredCases) {
    if (c.classification === 'Recovered') {
      const h = toIstParts(c.missedCallIso).hour;
      hourlyMap[h].recovered++;
    }
  }

  // Daily trend
  const dailyMap = new Map<
    string,
    {
      date: string;
      label: string;
      missed: number;
      recovered: number;
      lost: number;
      pending: number;
      slaHits: number;
    }
  >();
  for (const c of filteredCases) {
    const p = toIstParts(c.missedCallIso);
    let entry = dailyMap.get(p.date);
    if (!entry) {
      entry = {
        date: p.date,
        label: p.displayDate.slice(0, 6),
        missed: 0,
        recovered: 0,
        lost: 0,
        pending: 0,
        slaHits: 0,
      };
      dailyMap.set(p.date, entry);
    }
    entry.missed++;
    if (c.classification === 'Recovered') {
      entry.recovered++;
      if (c.withinSla) entry.slaHits++;
    } else if (c.classification === 'Lost') entry.lost++;
    else entry.pending++;
  }
  const dailyTrend = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      label: d.label,
      missed: d.missed,
      recovered: d.recovered,
      lost: d.lost,
      pending: d.pending,
      slaPct: d.missed > 0 ? Number(((d.slaHits / d.missed) * 100).toFixed(1)) : 0,
    }));

  // Repeat callers analysis
  const repeatPhoneMap = new Map<
    string,
    {
      phoneNormalized: string;
      phoneDisplay: string;
      contactName: string;
      totalMissedCalls: number;
      firstMissedIso: string;
      lastMissedIso: string;
      totalCallbackAttempts: number;
      successfulConnections: number;
      successfullyConnected: boolean;
      assignedAgent: string;
      currentStatus: LeadClassification;
    }
  >();
  for (const c of filteredCases) {
    const eventCount = 1 + c.repeatMissedCalls;
    let entry = repeatPhoneMap.get(c.phoneNormalized);
    if (!entry) {
      entry = {
        phoneNormalized: c.phoneNormalized,
        phoneDisplay: c.phoneDisplay,
        contactName: c.contactName,
        totalMissedCalls: eventCount,
        firstMissedIso: c.missedCallIso,
        lastMissedIso: c.lastMissedCallIso,
        totalCallbackAttempts: c.callbackAttempts,
        successfulConnections: c.classification === 'Recovered' ? 1 : 0,
        successfullyConnected: c.classification === 'Recovered',
        assignedAgent: c.leadOwner,
        currentStatus: c.classification,
      };
      repeatPhoneMap.set(c.phoneNormalized, entry);
    } else {
      entry.totalMissedCalls += eventCount;
      entry.totalCallbackAttempts += c.callbackAttempts;
      if (c.classification === 'Recovered') {
        entry.successfulConnections++;
        entry.successfullyConnected = true;
      }
      if (Date.parse(c.missedCallIso) < Date.parse(entry.firstMissedIso)) {
        entry.firstMissedIso = c.missedCallIso;
      }
      if (Date.parse(c.lastMissedCallIso) > Date.parse(entry.lastMissedIso)) {
        entry.lastMissedIso = c.lastMissedCallIso;
        entry.assignedAgent = c.leadOwner;
        entry.currentStatus = c.classification;
      }
    }
  }
  const repeatCallers = Array.from(repeatPhoneMap.values())
    .map((e) => {
      const f = toIstParts(e.firstMissedIso);
      const l = toIstParts(e.lastMissedIso);
      const category =
        e.totalMissedCalls <= 1
          ? '1 missed call'
          : e.totalMissedCalls <= 3
          ? '2–3 missed calls'
          : e.totalMissedCalls <= 5
          ? '4–5 missed calls'
          : 'More than 5 missed calls';
      return {
        ...e,
        firstMissedLabel: `${f.displayDate} ${f.displayTime}`,
        lastMissedLabel: `${l.displayDate} ${l.displayTime}`,
        category,
      };
    })
    .sort((a, b) => b.totalMissedCalls - a.totalMissedCalls);

  const repeatCategories = [
    '1 missed call',
    '2–3 missed calls',
    '4–5 missed calls',
    'More than 5 missed calls',
  ].map((label) => ({
    label,
    count: repeatCallers.filter((r) => r.category === label).length,
  }));

  // SLA summary
  const recoveredWithinSla = filteredCases.filter((c) => c.withinSla).length;
  const recoveredAfterSla = filteredCases.filter(
    (c) => c.classification === 'Recovered' && !c.withinSla
  ).length;
  const currentlyBreaching = filteredCases.filter(
    (c) => c.classification !== 'Recovered' && c.elapsedMinutes > settings.slaThresholdMinutes
  ).length;
  const stillPendingWithinSla = filteredCases.filter(
    (c) => c.classification === 'Pending' && c.elapsedMinutes <= settings.slaThresholdMinutes
  ).length;

  // Callback management summary + operational ageing
  const awaitingCallback = filteredCases.filter(
    (c) => c.classification !== 'Recovered' && c.callbackAttempts === 0
  ).length;
  const attemptedNotConnected = filteredCases.filter(
    (c) => c.classification !== 'Recovered' && c.callbackAttempts > 0
  ).length;
  const repeatCustomerCount = filteredCases.filter((c) => c.repeatMissedCalls > 0).length;
  const ageingBreakdown = AGEING_CATEGORIES.map((category) => ({
    category,
    count: filteredCases.filter((c) => c.ageingCategory === category).length,
  }));

  // Data Quality & Reconciliation
  const unmappedMap = new Map<string, { rawName: string; count: number; lastSeenIso: string }>();
  let invalidPhoneCount = 0;
  let missingTimestampCount = 0;
  let unmatchedCallbacks = 0;
  for (const r of allRecords) {
    if (!r.phoneNormalized || r.phoneNormalized.length < 7) invalidPhoneCount++;
    if (!r.timestampIso || Number.isNaN(Date.parse(r.timestampIso))) missingTimestampCount++;
    if (isOutgoingCallEvent(r) && !matchedCallbackUids.has(r.uid)) unmatchedCallbacks++;
    for (const leg of expandRecordToLegs(r, mappings)) {
      if (!leg.isApprovedRoster && leg.displayName !== 'Unassigned') {
        const raw = leg.displayName.trim();
        if (!raw) continue;
        const key = raw.toLowerCase();
        const prevEntry = unmappedMap.get(key);
        if (!prevEntry) {
          unmappedMap.set(key, { rawName: raw, count: 1, lastSeenIso: r.timestampIso });
        } else {
          prevEntry.count++;
          if (Date.parse(r.timestampIso) > Date.parse(prevEntry.lastSeenIso)) {
            prevEntry.lastSeenIso = r.timestampIso;
          }
        }
      }
    }
  }

  const exclusiveSum = exclusiveBuckets.reduce((s, b) => s + b.count, 0);

  return {
    activePeriodLabel: periodInfo.activeLabel,
    previousPeriodLabel: periodInfo.prevLabel,
    observationWindowNote: `Callbacks tracked up to ${settings.observationWindowHours}h after missed call (cases beyond selected date still resolve recovery).`,
    timezone: 'Asia/Kolkata',
    hasSampleData: batches.some((b) => b.fileType === 'sample_seed'),
    totalStoredRecords: allRecords.length,
    settings,
    kpis: {
      totalCalls: buildMetric(
        curr.totalCalls,
        prev.totalCalls,
        'Total incoming and outgoing call events in the selected reporting period.'
      ),
      totalMissedCalls: buildMetric(
        curr.totalMissedCalls,
        prev.totalMissedCalls,
        'Unique missed-call cases identified by normalized Phone Number + Lead Owner.'
      ),
      successfullyConnected: buildMetric(
        curr.successfullyConnected,
        prev.successfullyConnected,
        'Unique missed-call cases with a verified subsequent successful connection.',
        curr.recoveryRate,
        prev.recoveryRate
      ),
      lostLeads: buildMetric(
        curr.lostLeads,
        prev.lostLeads,
        `Unconnected missed-call cases older than the ${settings.observationWindowHours}-hour observation window.`,
        curr.lostLeadRate,
        prev.lostLeadRate
      ),
      pendingRecovery: buildMetric(
        curr.pendingRecovery,
        prev.pendingRecovery,
        `Unconnected cases still awaiting verification within the ${settings.observationWindowHours}-hour window.`,
        curr.totalMissedCalls > 0 ? (curr.pendingRecovery / curr.totalMissedCalls) * 100 : 0,
        prev.totalMissedCalls > 0 ? (prev.pendingRecovery / prev.totalMissedCalls) * 100 : 0
      ),
      balanceRecovered: buildMetric(
        curr.balanceRecovered,
        prev.balanceRecovered,
        'Total Missed Calls − Lost Leads − Pending Verification. Must equal Successfully Connected.',
        curr.recoveryRate,
        prev.recoveryRate
      ),
      recoveryRate: buildMetric(
        curr.recoveryRate,
        prev.recoveryRate,
        'Successfully Connected ÷ Total Missed Calls × 100.'
      ),
      lostLeadRate: buildMetric(
        curr.lostLeadRate,
        prev.lostLeadRate,
        'Lost Leads ÷ Total Missed Calls × 100.'
      ),
      avgRecoveryTime: buildMetric(
        curr.avgRecoveryTime,
        prev.avgRecoveryTime,
        'Mean time (minutes) from first missed call to first successful connection.'
      ),
      medianRecoveryTime: buildMetric(
        curr.medianRecoveryTime,
        prev.medianRecoveryTime,
        'Median time (minutes) from first missed call to first successful connection.'
      ),
      slaAchievement: buildMetric(
        curr.withinSlaCount,
        prev.withinSlaCount,
        `Missed calls successfully connected within ${settings.slaThresholdMinutes} minutes.`,
        curr.slaRate,
        prev.slaRate
      ),
    },
    exclusiveBuckets,
    cumulativeRecovery,
    secondaryRecovery: {
      above60Count,
      above60Pct:
        curr.totalMissedCalls > 0
          ? Number(((above60Count / curr.totalMissedCalls) * 100).toFixed(1))
          : 0,
      above60AssociatedMissedEvents,
      neverConnectedCount,
      neverConnectedPct:
        curr.totalMissedCalls > 0
          ? Number(((neverConnectedCount / curr.totalMissedCalls) * 100).toFixed(1))
          : 0,
      neverConnectedAssociatedMissedEvents,
      averageMinutes: Number(curr.avgRecoveryTime.toFixed(1)),
      medianMinutes: Number(curr.medianRecoveryTime.toFixed(1)),
    },
    coreMetrics,
    agentPerformance,
    teamTotal,
    unassignedSummary,
    charts: {
      overallRecovery: [
        {
          name: 'Selected Period',
          connected: curr.successfullyConnected,
          lost: curr.lostLeads,
          pending: curr.pendingRecovery,
        },
        {
          name: 'Previous Period',
          connected: prev.successfullyConnected,
          lost: prev.lostLeads,
          pending: prev.pendingRecovery,
        },
      ],
      recoveryDistribution: exclusiveBuckets
        .filter((b) => b.bucket !== 'Lost' && b.bucket !== 'Pending')
        .map((b) => ({
          bucket: b.bucket.replace('Above ', ''),
          count: b.count,
          associatedMissedEvents: filteredCases
            .filter((c) => c.exclusiveBucket === b.bucket)
            .reduce((s, c) => s + 1 + c.repeatMissedCalls, 0),
        })),
      agentMissedCalls: agentPerformance.map((a) => ({
        agent: shortAgentLabel(a.agentName),
        fullName: a.agentName,
        missed: a.totalMissedCalls,
      })),
      agentRecoveryComparison: agentPerformance.map((a) => ({
        agent: shortAgentLabel(a.agentName),
        fullName: a.agentName,
        totalMissed: a.totalMissedCalls,
        recovered: a.balanceRecovered,
        lost: a.lostLeads,
        pending: a.pendingRecovery,
      })),
      hourlyTrend: hourlyMap,
      recoveryRateByAgent: agentPerformance.map((a) => ({
        agent: shortAgentLabel(a.agentName),
        fullName: a.agentName,
        rate: a.recoveryRate,
        slaRate: a.slaAchievementRate,
        missed: a.totalMissedCalls,
      })),
      dailyTrend,
      slaSplit: [
        { name: 'Within SLA', value: recoveredWithinSla, fill: '#16a34a' },
        { name: 'SLA Breached (Recovered)', value: recoveredAfterSla, fill: '#ea580c' },
        { name: 'SLA Breached (Open/Lost)', value: currentlyBreaching, fill: '#dc2626' },
        { name: 'Pending (In SLA)', value: stillPendingWithinSla, fill: '#94a3b8' },
      ],
      repeatSummary: {
        uniqueNumbers: repeatCallers.length,
        repeatCallers: repeatCallers.filter((r) => r.totalMissedCalls > 1).length,
        totalRepeatEvents: repeatCallers.reduce(
          (s, r) => s + Math.max(0, r.totalMissedCalls - 1),
          0
        ),
        categories: repeatCategories,
        topNumbers: repeatCallers.slice(0, 8).map((r) => ({
          phoneDisplay: r.phoneDisplay,
          phoneNormalized: r.phoneNormalized,
          totalMissedCalls: r.totalMissedCalls,
          callbackAttempts: r.totalCallbackAttempts,
          connected: r.successfullyConnected,
          assignedAgent: r.assignedAgent,
          status: r.currentStatus,
        })),
      },
    },
    sla: {
      thresholdMinutes: settings.slaThresholdMinutes,
      recoveredWithinSla,
      recoveredAfterSla,
      currentlyBreaching,
      stillPendingWithinSla,
      slaAchievementPct: Number(curr.slaRate.toFixed(1)),
      breaches: filteredCases
        .filter((c) => c.slaBreached)
        .sort((a, b) => b.elapsedMinutes - a.elapsedMinutes)
        .slice(0, 120),
    },
    callbackSummary: {
      awaitingCallback,
      attemptedNotConnected,
      slaBreached: filteredCases.filter((c) => c.slaBreached).length,
      recovered: curr.successfullyConnected,
      lost: curr.lostLeads,
      repeatCustomer: repeatCustomerCount,
      ageingBreakdown,
    },
    historical: {
      daily: buildHistoricalRollups(filteredRecords, filteredCases, 'daily', settings.slaThresholdMinutes),
      weekly: buildHistoricalRollups(filteredRecords, filteredCases, 'weekly', settings.slaThresholdMinutes),
      monthly: buildHistoricalRollups(allRecords, allCases, 'monthly', settings.slaThresholdMinutes),
    },
    repeatCallers,
    dataQuality: {
      totalCallRecords: allRecords.length,
      totalMissedCases: allCases.length,
      totalMissedEvents,
      totalCallbackAttempts: allCases.reduce((s, c) => s + c.callbackAttempts, 0),
      totalSuccessfulRecoveries: allCases.filter((c) => c.classification === 'Recovered').length,
      unmatchedCallbacks,
      balanceCheckPassed: curr.balanceRecovered === curr.successfullyConnected,
      expectedBalance: curr.balanceRecovered,
      actualConnected: curr.successfullyConnected,
      discrepancy: curr.balanceRecovered - curr.successfullyConnected,
      exclusiveSumPassed: exclusiveSum === filteredCases.length,
      exclusiveSum,
      eventReconciliation: (() => {
        const totalCallEvents = allFilteredLegs.length;
        const filteredMissedEvents = allFilteredLegs.filter(
          (l) => l.direction === 'incoming' && l.outcome === 'missed'
        ).length;
        return {
          totalCallEvents,
          sumAgentCallEvents: teamTotal.totalCalls,
          totalMissedEvents: filteredMissedEvents,
          sumAgentMissedEvents: teamTotal.incomingMissedEvents,
          incomingReceivedEvents: teamTotal.incomingReceivedEvents,
          outgoingConnectedEvents: teamTotal.outgoingConnectedEvents,
          outgoingUnsuccessfulEvents: teamTotal.outgoingUnsuccessfulEvents,
          passed:
            totalCallEvents === teamTotal.totalCalls &&
            filteredMissedEvents === teamTotal.incomingMissedEvents,
        };
      })(),
      recoveryReconciliation: {
        uniqueMissedCases: filteredCases.length,
        uniqueRecoveredCases: curr.successfullyConnected,
        uniqueLostCases: curr.lostLeads,
        pendingVerificationCases: curr.pendingRecovery,
        sumOutcomeCases: curr.successfullyConnected + curr.lostLeads + curr.pendingRecovery,
        sumAgentAssignedCases: teamTotal.totalMissedCalls,
        sumAgentCreditedRecoveries: teamTotal.uniqueCasesRecovered,
        passed:
          filteredCases.length ===
            curr.successfullyConnected + curr.lostLeads + curr.pendingRecovery &&
          teamTotal.totalMissedCalls === filteredCases.length &&
          teamTotal.uniqueCasesRecovered === curr.successfullyConnected,
      },
      unmappedAgents: Array.from(unmappedMap.values()).sort((a, b) => b.count - a.count),
      unassignedMissedCount: allCases.filter((c) => c.isUnmappedOwner).length,
      invalidPhoneCount,
      missingTimestampCount,
      duplicatePreventedTotal: batches.reduce((s, b) => s + b.duplicateRows, 0),
      activeMappings: mappings,
    },
  };
}

export function formatHourRangeLabel(hour: number): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const next = (h + 1) % 24;
  return `${String(h).padStart(2, '0')}:00–${String(next).padStart(2, '0')}:00`;
}

export function buildUniqueCustomerRows(cases: MissedCallCase[]): UniqueCustomerSummaryRow[] {
  const map = new Map<
    string,
    {
      phoneNormalized: string;
      phoneDisplay: string;
      contactName: string;
      totalMissedEvents: number;
      missedEventsBeforeRecovery: number;
      callbackAttempts: number;
      totalCases: number;
      recoveredCases: number;
      lostCases: number;
      pendingCases: number;
      firstMissedIso: string;
      lastMissedIso: string;
      firstConnectedIso: string | null;
      recoveryMinutes: number | null;
      connectedBy: string | null;
      assignedAgent: string;
      latestCaseKey: string;
    }
  >();

  for (const c of cases) {
    const missedCount = 1 + c.repeatMissedCalls;
    let entry = map.get(c.phoneNormalized);
    if (!entry) {
      entry = {
        phoneNormalized: c.phoneNormalized,
        phoneDisplay: c.phoneDisplay,
        contactName: c.contactName,
        totalMissedEvents: missedCount,
        missedEventsBeforeRecovery: c.classification === 'Recovered' ? missedCount : 0,
        callbackAttempts: c.callbackAttempts,
        totalCases: 1,
        recoveredCases: c.classification === 'Recovered' ? 1 : 0,
        lostCases: c.classification === 'Lost' ? 1 : 0,
        pendingCases: c.classification === 'Pending' ? 1 : 0,
        firstMissedIso: c.missedCallIso,
        lastMissedIso: c.lastMissedCallIso,
        firstConnectedIso: c.connectedIso,
        recoveryMinutes: c.recoveryMinutes,
        connectedBy: c.connectedBy,
        assignedAgent: c.leadOwner,
        latestCaseKey: c.caseKey,
      };
      map.set(c.phoneNormalized, entry);
    } else {
      entry.totalMissedEvents += missedCount;
      if (c.classification === 'Recovered') {
        entry.missedEventsBeforeRecovery += missedCount;
        entry.recoveredCases++;
      } else if (c.classification === 'Lost') {
        entry.lostCases++;
      } else {
        entry.pendingCases++;
      }
      entry.callbackAttempts += c.callbackAttempts;
      entry.totalCases++;
      if (!entry.contactName && c.contactName) entry.contactName = c.contactName;
      if (Date.parse(c.missedCallIso) < Date.parse(entry.firstMissedIso)) {
        entry.firstMissedIso = c.missedCallIso;
      }
      if (Date.parse(c.lastMissedCallIso) >= Date.parse(entry.lastMissedIso)) {
        entry.lastMissedIso = c.lastMissedCallIso;
        entry.assignedAgent = c.leadOwner;
        entry.latestCaseKey = c.caseKey;
      }
      if (c.connectedIso) {
        if (!entry.firstConnectedIso || Date.parse(c.connectedIso) < Date.parse(entry.firstConnectedIso)) {
          entry.firstConnectedIso = c.connectedIso;
          entry.recoveryMinutes = c.recoveryMinutes;
          entry.connectedBy = c.connectedBy;
        }
      }
    }
  }

  return Array.from(map.values())
    .map((e) => {
      const f = toIstParts(e.firstMissedIso);
      const l = toIstParts(e.lastMissedIso);
      const conn = e.firstConnectedIso ? toIstParts(e.firstConnectedIso) : null;
      // Distinct customer classification ensures Lost = Unique - Connected - Pending exactly
      const status: LeadClassification =
        e.lostCases > 0 ? 'Lost' : e.pendingCases > 0 ? 'Pending' : 'Recovered';
      return {
        phoneNormalized: e.phoneNormalized,
        phoneDisplay: e.phoneDisplay,
        contactName: e.contactName,
        totalMissedEvents: e.totalMissedEvents,
        totalConnectedEvents: 0,
        missedEventsBeforeRecovery: e.missedEventsBeforeRecovery,
        callbackAttempts: e.callbackAttempts,
        totalCases: e.totalCases,
        recoveredCases: e.recoveredCases,
        status,
        firstMissedIso: e.firstMissedIso,
        firstMissedLabel: `${f.displayDate} ${f.displayTime}`,
        lastMissedIso: e.lastMissedIso,
        lastMissedLabel: `${l.displayDate} ${l.displayTime}`,
        firstConnectedIso: e.firstConnectedIso,
        firstConnectedLabel: conn ? `${conn.displayDate} ${conn.displayTime}` : null,
        recoveryMinutes: e.recoveryMinutes,
        connectedBy: e.connectedBy,
        assignedAgent: e.assignedAgent,
        latestCaseKey: e.latestCaseKey,
      };
    })
    .sort((a, b) => b.totalMissedEvents - a.totalMissedEvents || Date.parse(b.lastMissedIso) - Date.parse(a.lastMissedIso));
}

function toMissedEventLegRows(
  records: CallRecord[],
  mappings: AgentMapping[],
  hourFilter?: number
): MissedEventLegRow[] {
  const rows: MissedEventLegRow[] = [];
  for (const r of records) {
    const p = toIstParts(r.timestampIso);
    if (hourFilter !== undefined && p.hour !== hourFilter) continue;
    const legs = expandRecordToLegs(r, mappings);
    for (const leg of legs) {
      if (leg.direction !== 'incoming' || leg.outcome !== 'missed') continue;
      rows.push({
        uid: `${r.uid}-leg-${leg.legIndex}`,
        timestampIso: r.timestampIso,
        dateIst: p.displayDate,
        timeIst: p.displayTime,
        hourIndex: p.hour,
        hourRangeLabel: formatHourRangeLabel(p.hour),
        phoneNormalized: r.phoneNormalized,
        phoneDisplay: formatPhoneDisplay(r.phoneNormalized, r.phoneRaw),
        contactName: r.contactName || '',
        agentName: leg.displayName,
        extension: leg.extension,
        isApprovedRoster: leg.isApprovedRoster,
        department: r.department || 'General',
        callEvent: r.event,
        rowStatus: r.status,
        legStatus: 'Missed',
        durationSeconds: r.durationSeconds,
        note: r.note,
        isMultiLegRollover: leg.legCount > 1,
      });
    }
  }
  return rows.sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
}

export function buildDrilldownPayload(
  allRecords: CallRecord[],
  overrides: LeadOverride[],
  mappings: AgentMapping[],
  settings: AppSettings,
  filters: FilterParams,
  kind: DrilldownKind,
  options: { maxMinutes?: number | null; above60?: boolean; hour?: number } = {},
  nowMs: number = Date.now()
): DrilldownResponse {
  const { cases: allCases, matchedCallbackUids } = buildAllMissedCallCases(
    allRecords,
    settings,
    overrides,
    nowMs,
    mappings
  );
  const filteredRecords = filterRecords(allRecords, filters);
  const filteredCases = filterCases(allCases, filters);
  const connectedCountByPhone = new Map<string, number>();
  for (const r of filteredRecords) {
    if (!r.phoneNormalized || !isConnectedEvent(r)) continue;
    connectedCountByPhone.set(
      r.phoneNormalized,
      (connectedCountByPhone.get(r.phoneNormalized) ?? 0) + 1
    );
  }
  const uniqueCustomers = buildUniqueCustomerRows(filteredCases).map((u) => ({
    ...u,
    totalConnectedEvents: connectedCountByPhone.get(u.phoneNormalized) ?? 0,
  }));

  switch (kind) {
    case 'missed_events': {
      const missedEvents = toMissedEventLegRows(filteredRecords, mappings);
      return {
        kind,
        title: 'Total Incoming Missed Events',
        subtitle: `Every incoming missed event leg (${missedEvents.length}) in the selected period — duplicate phone numbers preserved.`,
        rowType: 'missed_events',
        totalCount: missedEvents.length,
        totalAssociatedMissedEvents: missedEvents.length,
        missedEvents,
        customers: [],
        cases: [],
        outgoingAttempts: [],
      };
    }

    case 'hourly_missed': {
      const hour =
        options.hour !== undefined && Number.isFinite(options.hour)
          ? Math.max(0, Math.min(23, Math.floor(options.hour)))
          : 0;
      const range = formatHourRangeLabel(hour);
      const missedEvents = toMissedEventLegRows(filteredRecords, mappings, hour);
      return {
        kind,
        title: `Missed Calls: ${range} IST`,
        subtitle: `All ${missedEvents.length} incoming missed call events between ${range} (never deduplicated).`,
        rowType: 'missed_events',
        totalCount: missedEvents.length,
        totalAssociatedMissedEvents: missedEvents.length,
        missedEvents,
        customers: [],
        cases: [],
        outgoingAttempts: [],
      };
    }

    case 'outgoing_failed': {
      const outgoingAttempts: OutgoingAttemptRow[] = [];
      for (const r of filteredRecords) {
        const p = toIstParts(r.timestampIso);
        for (const leg of expandRecordToLegs(r, mappings)) {
          if (leg.direction !== 'outgoing' || leg.outcome !== 'unsuccessful') continue;
          outgoingAttempts.push({
            uid: `${r.uid}-leg-${leg.legIndex}`,
            timestampIso: r.timestampIso,
            dateIst: p.displayDate,
            timeIst: p.displayTime,
            phoneNormalized: r.phoneNormalized,
            phoneDisplay: formatPhoneDisplay(r.phoneNormalized, r.phoneRaw),
            contactName: r.contactName || '',
            agentName: leg.displayName,
            extension: leg.extension,
            department: r.department || 'General',
            event: r.event,
            status: r.status,
            durationSeconds: r.durationSeconds,
            matchedToMissedCase: matchedCallbackUids.has(r.uid),
            note: r.note,
          });
        }
      }
      outgoingAttempts.sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
      return {
        kind,
        title: 'Total Outgoing Failed Attempts',
        subtitle: `${outgoingAttempts.length} unsuccessful outgoing call attempts — tracked separately from incoming missed events.`,
        rowType: 'outgoing_attempts',
        totalCount: outgoingAttempts.length,
        missedEvents: [],
        customers: [],
        cases: [],
        outgoingAttempts,
      };
    }

    case 'callback_attempts': {
      const matchedPhones = new Set(filteredCases.map((c) => c.phoneNormalized));
      const outgoingAttempts: OutgoingAttemptRow[] = [];
      for (const r of filteredRecords) {
        if (!isOutgoingCallEvent(r) || !matchedCallbackUids.has(r.uid)) continue;
        if (!matchedPhones.has(r.phoneNormalized)) continue;
        const p = toIstParts(r.timestampIso);
        const leg = expandRecordToLegs(r, mappings).slice(-1)[0];
        outgoingAttempts.push({
          uid: r.uid,
          timestampIso: r.timestampIso,
          dateIst: p.displayDate,
          timeIst: p.displayTime,
          phoneNormalized: r.phoneNormalized,
          phoneDisplay: formatPhoneDisplay(r.phoneNormalized, r.phoneRaw),
          contactName: r.contactName || '',
          agentName: leg.displayName,
          extension: leg.extension,
          department: r.department || 'General',
          event: r.event,
          status: r.status,
          durationSeconds: r.durationSeconds,
          matchedToMissedCase: true,
          note: r.note,
        });
      }
      outgoingAttempts.sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
      return {
        kind,
        title: 'Total Callback Attempts',
        subtitle: `${outgoingAttempts.length} outgoing callback attempts linked to missed-call customer chains.`,
        rowType: 'outgoing_attempts',
        totalCount: outgoingAttempts.length,
        missedEvents: [],
        customers: [],
        cases: [],
        outgoingAttempts,
      };
    }

    case 'unique_customers':
      return {
        kind,
        title: 'Unique Missed Customers',
        subtitle: `${uniqueCustomers.length} distinct normalized customer phone numbers from incoming missed events.`,
        rowType: 'customers',
        totalCount: uniqueCustomers.length,
        totalAssociatedMissedEvents: uniqueCustomers.reduce((s, u) => s + u.totalMissedEvents, 0),
        missedEvents: [],
        customers: uniqueCustomers,
        cases: [],
        outgoingAttempts: [],
      };

    case 'connected_customers': {
      const cases = filteredCases.filter((c) => c.classification === 'Recovered');
      const totalAssoc = cases.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      return {
        kind,
        title: 'Successfully Connected Customer Cases',
        subtitle: `${cases.length} recovered customer chains (${totalAssoc} missed events preserved before recovery). Click any row for full call timeline.`,
        rowType: 'cases',
        totalCount: cases.length,
        totalAssociatedMissedEvents: totalAssoc,
        missedEvents: [],
        customers: [],
        cases,
        outgoingAttempts: [],
      };
    }

    case 'lost_customers': {
      const lostCustomers = uniqueCustomers.filter((u) => u.status === 'Lost');
      return {
        kind,
        title: 'Lost Unique Customers',
        subtitle: `${lostCustomers.length} distinct customers with no matching successful connection in the available call history past the observation window.`,
        rowType: 'customers',
        totalCount: lostCustomers.length,
        totalAssociatedMissedEvents: lostCustomers.reduce((s, u) => s + u.totalMissedEvents, 0),
        missedEvents: [],
        customers: lostCustomers,
        cases: [],
        outgoingAttempts: [],
      };
    }

    case 'pending_customers': {
      const pendingCustomers = uniqueCustomers.filter((u) => u.status === 'Pending');
      return {
        kind,
        title: 'Pending Verification Customers',
        subtitle: `${pendingCustomers.length} distinct customers awaiting verification within the ${settings.observationWindowHours}-hour observation window.`,
        rowType: 'customers',
        totalCount: pendingCustomers.length,
        totalAssociatedMissedEvents: pendingCustomers.reduce((s, u) => s + u.totalMissedEvents, 0),
        missedEvents: [],
        customers: pendingCustomers,
        cases: [],
        outgoingAttempts: [],
      };
    }

    case 'missed_before_recovery': {
      const recoveredCases = filteredCases.filter((c) => c.classification === 'Recovered');
      const recoveredUids = new Set<string>();
      for (const c of recoveredCases) {
        for (const ev of c.timeline) {
          if (ev.kind === 'first_missed' || ev.kind === 'repeat_missed') {
            recoveredUids.add(ev.uid);
          }
        }
      }
      const allMissedLegs = toMissedEventLegRows(filteredRecords, mappings);
      const missedEvents = allMissedLegs.filter((row) => recoveredUids.has(row.uid));
      return {
        kind,
        title: 'Missed Events Before Recovery',
        subtitle: `${missedEvents.length} original incoming missed events associated with ${recoveredCases.length} recovered customer chains — never subtracted.`,
        rowType: 'missed_events',
        totalCount: missedEvents.length,
        totalAssociatedMissedEvents: missedEvents.length,
        missedEvents,
        customers: [],
        cases: [],
        outgoingAttempts: [],
      };
    }

    case 'recovery_bucket': {
      const isAbove60 = options.above60 === true || options.maxMinutes === null;
      const maxMin = options.maxMinutes ?? 60;
      const cases = isAbove60
        ? filteredCases.filter((c) => c.exclusiveBucket === 'Above 60 min')
        : filteredCases.filter(
            (c) =>
              c.classification === 'Recovered' &&
              c.recoveryMinutes !== null &&
              c.recoveryMinutes <= maxMin
          );
      const totalAssoc = cases.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      return {
        kind,
        title: isAbove60 ? 'Recovered Above 60 Minutes' : `Recovered Within ${maxMin} Minutes`,
        subtitle: `${cases.length} customer chains recovered (${totalAssoc} associated missed events preserved). Click any row to inspect timeline.`,
        rowType: 'cases',
        totalCount: cases.length,
        totalAssociatedMissedEvents: totalAssoc,
        missedEvents: [],
        customers: [],
        cases,
        outgoingAttempts: [],
      };
    }

    case 'never_connected': {
      const cases = filteredCases.filter((c) => c.classification !== 'Recovered');
      const totalAssoc = cases.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      return {
        kind,
        title: 'Never Connected (Lost + Pending)',
        subtitle: `${cases.length} unresolved customer chains (${totalAssoc} missed incoming events).`,
        rowType: 'cases',
        totalCount: cases.length,
        totalAssociatedMissedEvents: totalAssoc,
        missedEvents: [],
        customers: [],
        cases,
        outgoingAttempts: [],
      };
    }

    case 'total_unique_calls':
    case 'unique_connected_calls': {
      const onlyConnected = kind === 'unique_connected_calls';
      const byPhoneMap = new Map<
        string,
        {
          phoneNormalized: string;
          phoneDisplay: string;
          contactName: string;
          totalMissedEvents: number;
          totalConnectedEvents: number;
          firstCallIso: string;
          lastCallIso: string;
          assignedAgent: string;
          connectedBy: string | null;
          firstConnectedIso: string | null;
        }
      >();
      const missedCaseByPhone = new Map<string, UniqueCustomerSummaryRow>();
      for (const u of uniqueCustomers) missedCaseByPhone.set(u.phoneNormalized, u);

      for (const r of filteredRecords) {
        if (!r.phoneNormalized) continue;
        const legs = expandRecordToLegs(r, mappings);
        const missedInRow = legs.filter(
          (l) => l.direction === 'incoming' && l.outcome === 'missed'
        ).length;
        const isConn = isConnectedEvent(r);
        const connLeg = [...legs]
          .reverse()
          .find((l) => l.outcome === 'received' || l.outcome === 'connected');
        const lastLeg = legs[legs.length - 1];

        let entry = byPhoneMap.get(r.phoneNormalized);
        if (!entry) {
          entry = {
            phoneNormalized: r.phoneNormalized,
            phoneDisplay: formatPhoneDisplay(r.phoneNormalized, r.phoneRaw),
            contactName: r.contactName || '',
            totalMissedEvents: missedInRow,
            totalConnectedEvents: isConn ? 1 : 0,
            firstCallIso: r.timestampIso,
            lastCallIso: r.timestampIso,
            assignedAgent: lastLeg?.displayName || 'Unassigned',
            connectedBy: isConn ? connLeg?.displayName || lastLeg?.displayName || null : null,
            firstConnectedIso: isConn ? r.timestampIso : null,
          };
          byPhoneMap.set(r.phoneNormalized, entry);
        } else {
          entry.totalMissedEvents += missedInRow;
          if (isConn) {
            entry.totalConnectedEvents++;
            if (!entry.firstConnectedIso || Date.parse(r.timestampIso) < Date.parse(entry.firstConnectedIso)) {
              entry.firstConnectedIso = r.timestampIso;
              entry.connectedBy = connLeg?.displayName || lastLeg?.displayName || entry.connectedBy;
            }
          }
          if (!entry.contactName && r.contactName) entry.contactName = r.contactName;
          if (Date.parse(r.timestampIso) < Date.parse(entry.firstCallIso)) {
            entry.firstCallIso = r.timestampIso;
          }
          if (Date.parse(r.timestampIso) >= Date.parse(entry.lastCallIso)) {
            entry.lastCallIso = r.timestampIso;
            entry.assignedAgent = lastLeg?.displayName || entry.assignedAgent;
          }
        }
      }

      const customers: UniqueCustomerSummaryRow[] = Array.from(byPhoneMap.values())
        .filter((e) => (!onlyConnected ? true : e.totalConnectedEvents > 0))
        .map((e) => {
          const mc = missedCaseByPhone.get(e.phoneNormalized);
          const f = toIstParts(e.firstCallIso);
          const l = toIstParts(e.lastCallIso);
          const conn = e.firstConnectedIso ? toIstParts(e.firstConnectedIso) : null;
          const status: LeadClassification = mc
            ? mc.status
            : e.totalConnectedEvents > 0
            ? 'Recovered'
            : 'Pending';
          return {
            phoneNormalized: e.phoneNormalized,
            phoneDisplay: e.phoneDisplay,
            contactName: e.contactName || mc?.contactName || '',
            totalMissedEvents: e.totalMissedEvents,
            totalConnectedEvents: e.totalConnectedEvents,
            missedEventsBeforeRecovery: mc?.missedEventsBeforeRecovery ?? 0,
            callbackAttempts: mc?.callbackAttempts ?? 0,
            totalCases: mc?.totalCases ?? 0,
            recoveredCases: mc?.recoveredCases ?? (e.totalConnectedEvents > 0 ? 1 : 0),
            status,
            firstMissedIso: e.firstCallIso,
            firstMissedLabel: `${f.displayDate} ${f.displayTime}`,
            lastMissedIso: e.lastCallIso,
            lastMissedLabel: `${l.displayDate} ${l.displayTime}`,
            firstConnectedIso: e.firstConnectedIso,
            firstConnectedLabel: conn ? `${conn.displayDate} ${conn.displayTime}` : null,
            recoveryMinutes: mc?.recoveryMinutes ?? null,
            connectedBy: mc?.connectedBy ?? e.connectedBy,
            assignedAgent: mc?.assignedAgent ?? e.assignedAgent,
            latestCaseKey: mc?.latestCaseKey ?? '',
          };
        })
        .sort(
          (a, b) =>
            b.totalMissedEvents - a.totalMissedEvents ||
            b.totalConnectedEvents - a.totalConnectedEvents ||
            Date.parse(b.lastMissedIso) - Date.parse(a.lastMissedIso)
        );

      return {
        kind,
        title: onlyConnected ? 'Unique Connected Customers' : 'Total Unique Calls',
        subtitle: onlyConnected
          ? `${customers.length} distinct customer phone numbers with at least one successfully connected call.`
          : `${customers.length} distinct normalized customer phone numbers across incoming & outgoing calls.`,
        rowType: 'customers',
        totalCount: customers.length,
        totalAssociatedMissedEvents: customers.reduce((s, c) => s + c.totalMissedEvents, 0),
        missedEvents: [],
        customers,
        cases: [],
        outgoingAttempts: [],
      };
    }

    case 'unassigned_support_missed': {
      const missedEvents = toMissedEventLegRows(filteredRecords, mappings).filter(
        (m) =>
          m.agentName === 'Unassigned' &&
          m.department.toLowerCase().includes('support')
      );
      return {
        kind,
        title: 'Unassigned (Support Department)',
        subtitle: `${missedEvents.length} incoming missed calls in Support Department that could not be assigned to an individual agent.`,
        rowType: 'missed_events',
        totalCount: missedEvents.length,
        totalAssociatedMissedEvents: missedEvents.length,
        missedEvents,
        customers: [],
        cases: [],
        outgoingAttempts: [],
      };
    }
  }
}

const RECOVERY_BUCKET_MAP: Record<number, string> = {
  5: '0–5 min',
  10: 'Above 5–10 min',
  15: 'Above 10–15 min',
  20: 'Above 15–20 min',
  25: 'Above 20–25 min',
  30: 'Above 25–30 min',
  60: 'Above 30–60 min',
};

function calcPct(missed: number, incoming: number): number | null {
  if (incoming <= 0) return null;
  return Number(((missed / incoming) * 100).toFixed(1));
}

function calcAvgSeconds(cases: MissedCallCase[]): { count: number; avgSeconds: number | null } {
  const secs = cases
    .filter((c) => c.classification === 'Recovered' && c.recoverySeconds !== null)
    .map((c) => c.recoverySeconds as number);
  if (secs.length === 0) return { count: 0, avgSeconds: null };
  return {
    count: secs.length,
    avgSeconds: Math.round(secs.reduce((s, v) => s + v, 0) / secs.length),
  };
}

export function buildOverviewReportPayload(
  allRecords: CallRecord[],
  overrides: LeadOverride[],
  mappings: AgentMapping[],
  settings: AppSettings,
  filters: FilterParams,
  nowMs: number = Date.now()
): OverviewReportPayload {
  const { cases: allCases } = buildAllMissedCallCases(
    allRecords,
    settings,
    overrides,
    nowMs,
    mappings
  );

  // Date/time scoped records & cases (no agent/bucket stripping on the overview report)
  const dtFilters: FilterParams = {
    startDate: filters.startDate,
    endDate: filters.endDate,
    startTime: filters.startTime,
    endTime: filters.endTime,
  };
  const filteredRecords = filterRecords(allRecords, dtFilters);
  const filteredCases = filterCases(allCases, dtFilters);
  const periodInfo = getPreviousPeriodDates(filters.startDate, filters.endDate, allRecords);

  const dayMap = new Map<
    string,
    { dateLabel: string; incoming: number; missed: number; cases: MissedCallCase[] }
  >();

  // Pre-seed every date in explicit startDate..endDate range (max 92 days) for crisp reporting
  if (filters.startDate && filters.endDate) {
    const startMs = Date.parse(`${filters.startDate}T12:00:00Z`);
    const endMs = Date.parse(`${filters.endDate}T12:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      const spanDays = Math.floor((endMs - startMs) / 86400_000);
      if (spanDays <= 92 && spanDays === 0) {
        const p = toIstParts(new Date(startMs).toISOString());
        dayMap.set(p.date, { dateLabel: p.displayDate, incoming: 0, missed: 0, cases: [] });
      }
    }
  }

  const hourBuckets = Array.from({ length: 24 }, (_, hourIndex) => ({
    hourIndex,
    hourRangeLabel: formatHourRangeLabel(hourIndex),
    incoming: 0,
    missed: 0,
    cases: [] as MissedCallCase[],
  }));

  const agentTotals = new Map<string, OverviewAgentRow>();
  for (const name of APPROVED_AGENTS) {
    agentTotals.set(name, {
      agentName: name,
      extension: '',
      totalCalls: 0,
      totalMissedCalls: 0,
      rec5: 0,
      rec10: 0,
      rec15: 0,
      rec20: 0,
      rec25: 0,
      rec30: 0,
      rec60: 0,
    });
  }

  let totalIncomingAll = 0;
  let totalMissedAll = 0;

  for (const r of filteredRecords) {
    const p = toIstParts(r.timestampIso);
    const legs = expandRecordToLegs(r, mappings);

    let dayEntry = dayMap.get(p.date);
    if (!dayEntry) {
      dayEntry = { dateLabel: p.displayDate, incoming: 0, missed: 0, cases: [] };
      dayMap.set(p.date, dayEntry);
    }

    for (const leg of legs) {
      if (leg.direction === 'incoming') {
        totalIncomingAll++;
        dayEntry.incoming++;
        hourBuckets[p.hour].incoming++;
        if (leg.outcome === 'missed') {
          totalMissedAll++;
          dayEntry.missed++;
          hourBuckets[p.hour].missed++;
        }
      }

      const row = agentTotals.get(leg.displayName);
      if (row) {
        row.totalCalls++;
        if (leg.extension && !row.extension) row.extension = leg.extension;
        if (leg.direction === 'incoming' && leg.outcome === 'missed') {
          row.totalMissedCalls++;
        }
      }
    }
  }

  // Attribute customer-level recoveries to:
  //  - Day/Hour of the customer's FIRST missed incoming call
  //  - Actual connecting agent (connectedBy) in the fixed 21-agent table
  for (const c of filteredCases) {
    const p = toIstParts(c.missedCallIso);
    let dayEntry = dayMap.get(p.date);
    if (!dayEntry) {
      dayEntry = { dateLabel: p.displayDate, incoming: 0, missed: 0, cases: [] };
      dayMap.set(p.date, dayEntry);
    }
    dayEntry.cases.push(c);
    hourBuckets[p.hour].cases.push(c);

    if (c.classification === 'Recovered' && c.connectedBy) {
      const aRow = agentTotals.get(c.connectedBy);
      if (aRow) {
        switch (c.exclusiveBucket) {
          case '0–5 min':
            aRow.rec5++;
            break;
          case 'Above 5–10 min':
            aRow.rec10++;
            break;
          case 'Above 10–15 min':
            aRow.rec15++;
            break;
          case 'Above 15–20 min':
            aRow.rec20++;
            break;
          case 'Above 20–25 min':
            aRow.rec25++;
            break;
          case 'Above 25–30 min':
            aRow.rec30++;
            break;
          case 'Above 30–60 min':
            aRow.rec60++;
            break;
          default:
            break;
        }
      }
    }
  }

  const overallDay: OverviewDayRow[] = Array.from(dayMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateKey, d]) => {
      const avg = calcAvgSeconds(d.cases);
      return {
        dateKey,
        dateLabel: d.dateLabel,
        totalIncomingCalls: d.incoming,
        totalMissedCalls: d.missed,
        missedPercentage: calcPct(d.missed, d.incoming),
        recoveredCount: avg.count,
        avgRecoverySeconds: avg.avgSeconds,
      };
    });

  const overallHour: OverviewHourRow[] = hourBuckets.map((h) => {
    const avg = calcAvgSeconds(h.cases);
    return {
      hourIndex: h.hourIndex,
      hourRangeLabel: h.hourRangeLabel,
      totalIncomingCalls: h.incoming,
      totalMissedCalls: h.missed,
      missedPercentage: calcPct(h.missed, h.incoming),
      recoveredCount: avg.count,
      avgRecoverySeconds: avg.avgSeconds,
    };
  });

  const totalAvg = calcAvgSeconds(filteredCases);
  const overallTotal = {
    label: 'OVERALL TOTAL',
    totalIncomingCalls: totalIncomingAll,
    totalMissedCalls: totalMissedAll,
    missedPercentage: calcPct(totalMissedAll, totalIncomingAll),
    recoveredCount: totalAvg.count,
    avgRecoverySeconds: totalAvg.avgSeconds,
  };

  const agentRows = APPROVED_AGENTS.map((name) => agentTotals.get(name)!);
  const teamTotal: OverviewAgentRow = {
    agentName: 'TEAM TOTAL',
    extension: '',
    totalCalls: agentRows.reduce((s, r) => s + r.totalCalls, 0),
    totalMissedCalls: agentRows.reduce((s, r) => s + r.totalMissedCalls, 0),
    rec5: agentRows.reduce((s, r) => s + r.rec5, 0),
    rec10: agentRows.reduce((s, r) => s + r.rec10, 0),
    rec15: agentRows.reduce((s, r) => s + r.rec15, 0),
    rec20: agentRows.reduce((s, r) => s + r.rec20, 0),
    rec25: agentRows.reduce((s, r) => s + r.rec25, 0),
    rec30: agentRows.reduce((s, r) => s + r.rec30, 0),
    rec60: agentRows.reduce((s, r) => s + r.rec60, 0),
  };

  return {
    activePeriodLabel: periodInfo.activeLabel,
    timezone: 'Asia/Kolkata',
    overallDay,
    overallHour,
    overallTotal,
    agentRows,
    teamTotal,
  };
}

export function buildOverviewDrilldownPayload(
  allRecords: CallRecord[],
  overrides: LeadOverride[],
  mappings: AgentMapping[],
  settings: AppSettings,
  filters: FilterParams,
  scope: OverviewDrilldownScope,
  params: { dateKey?: string; hour?: number; agentName?: string; bucketMinutes?: number } = {},
  nowMs: number = Date.now()
): OverviewDrilldownResponse {
  const { cases: allCases } = buildAllMissedCallCases(
    allRecords,
    settings,
    overrides,
    nowMs,
    mappings
  );

  const dtFilters: FilterParams = {
    startDate: filters.startDate,
    endDate: filters.endDate,
    startTime: filters.startTime,
    endTime: filters.endTime,
  };
  const filteredRecords = filterRecords(allRecords, dtFilters);
  const filteredCases = filterCases(allCases, dtFilters);

  const toCallLegs = (
    opts: { dateKey?: string; hour?: number; agentName?: string; onlyMissed: boolean }
  ): MissedEventLegRow[] => {
    const out: MissedEventLegRow[] = [];
    for (const r of filteredRecords) {
      const p = toIstParts(r.timestampIso);
      if (opts.dateKey && p.date !== opts.dateKey) continue;
      if (opts.hour !== undefined && p.hour !== opts.hour) continue;
      for (const leg of expandRecordToLegs(r, mappings)) {
        if (leg.direction !== 'incoming') continue;
        if (opts.onlyMissed && leg.outcome !== 'missed') continue;
        if (opts.agentName && leg.displayName !== opts.agentName) continue;
        out.push({
          uid: `${r.uid}-leg-${leg.legIndex}`,
          timestampIso: r.timestampIso,
          dateIst: p.displayDate,
          timeIst: p.displayTime,
          hourIndex: p.hour,
          hourRangeLabel: formatHourRangeLabel(p.hour),
          phoneNormalized: r.phoneNormalized,
          phoneDisplay: formatPhoneDisplay(r.phoneNormalized, r.phoneRaw),
          contactName: r.contactName || '',
          agentName: leg.displayName,
          extension: leg.extension,
          isApprovedRoster: leg.isApprovedRoster,
          department: r.department || 'General',
          callEvent: r.event,
          rowStatus: r.status,
          legStatus: leg.outcome === 'missed' ? 'Missed' : 'Received',
          durationSeconds: r.durationSeconds,
          note: r.note,
          isMultiLegRollover: leg.legCount > 1,
        });
      }
    }
    return out.sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
  };

  switch (scope) {
    case 'day_missed': {
      const label = params.dateKey ?? 'Selected Period';
      const callLegs = toCallLegs({ dateKey: params.dateKey, onlyMissed: true });
      return {
        scope,
        title: `Missed Calls — ${label}`,
        subtitle: `${callLegs.length} incoming missed call events (duplicate phone numbers preserved).`,
        rowType: 'call_legs',
        totalCount: callLegs.length,
        callLegs,
        cases: [],
      };
    }

    case 'hour_missed': {
      const hour = Math.max(0, Math.min(23, Math.floor(params.hour ?? 0)));
      const range = formatHourRangeLabel(hour);
      const callLegs = toCallLegs({ hour, onlyMissed: true });
      return {
        scope,
        title: `Missed Calls — ${range} IST`,
        subtitle: `${callLegs.length} incoming missed call events between ${range} IST.`,
        rowType: 'call_legs',
        totalCount: callLegs.length,
        callLegs,
        cases: [],
      };
    }

    case 'hour_calls': {
      const hour = Math.max(0, Math.min(23, Math.floor(params.hour ?? 0)));
      const range = formatHourRangeLabel(hour);
      const callLegs = toCallLegs({ hour, onlyMissed: false });
      return {
        scope,
        title: `Incoming Call Records — ${range} IST`,
        subtitle: `${callLegs.length} incoming call events (Connected + Missed) between ${range} IST.`,
        rowType: 'call_legs',
        totalCount: callLegs.length,
        callLegs,
        cases: [],
      };
    }

    case 'agent_missed': {
      const agentName = params.agentName ?? '';
      const callLegs = toCallLegs({ agentName, onlyMissed: true });
      return {
        scope,
        title: `Missed Calls — ${agentName}`,
        subtitle: `${callLegs.length} incoming missed call events attributed to ${agentName}.`,
        rowType: 'call_legs',
        totalCount: callLegs.length,
        callLegs,
        cases: [],
      };
    }

    case 'agent_recovered_bucket': {
      const agentName = params.agentName ?? '';
      const bucketLabel = params.bucketMinutes ? RECOVERY_BUCKET_MAP[params.bucketMinutes] : undefined;
      const cases = filteredCases.filter(
        (c) =>
          c.classification === 'Recovered' &&
          c.connectedBy === agentName &&
          (!bucketLabel || c.exclusiveBucket === bucketLabel)
      );
      return {
        scope,
        title: `Recovered by ${agentName}${bucketLabel ? ` (${bucketLabel})` : ''}`,
        subtitle: `${cases.length} unique customer cases recovered by ${agentName}${bucketLabel ? ` in ${bucketLabel}` : ''}.`,
        rowType: 'cases',
        totalCount: cases.length,
        callLegs: [],
        cases,
      };
    }

    case 'day_recovered': {
      const cases = filteredCases.filter(
        (c) =>
          c.classification === 'Recovered' &&
          (!params.dateKey || toIstParts(c.missedCallIso).date === params.dateKey)
      );
      return {
        scope,
        title: `Recovered Customers — ${params.dateKey ?? 'Selected Period'}`,
        subtitle: `${cases.length} recovered customer cases contributing to average recovery time.`,
        rowType: 'cases',
        totalCount: cases.length,
        callLegs: [],
        cases,
      };
    }

    case 'hour_recovered': {
      const hour = Math.max(0, Math.min(23, Math.floor(params.hour ?? 0)));
      const range = formatHourRangeLabel(hour);
      const cases = filteredCases.filter(
        (c) =>
          c.classification === 'Recovered' &&
          toIstParts(c.missedCallIso).hour === hour
      );
      return {
        scope,
        title: `Recovered Customers — ${range} IST`,
        subtitle: `${cases.length} recovered customer cases whose first missed call occurred in ${range} IST.`,
        rowType: 'cases',
        totalCount: cases.length,
        callLegs: [],
        cases,
      };
    }

    case 'total_recovered': {
      const cases = filteredCases.filter((c) => c.classification === 'Recovered');
      return {
        scope,
        title: 'All Recovered Customer Cases',
        subtitle: `${cases.length} recovered customer cases contributing to overall average recovery time.`,
        rowType: 'cases',
        totalCount: cases.length,
        callLegs: [],
        cases,
      };
    }

    case 'total_missed':
    default: {
      const callLegs = toCallLegs({ onlyMissed: true });
      return {
        scope: 'total_missed',
        title: 'All Incoming Missed Calls',
        subtitle: `${callLegs.length} incoming missed call events in the selected period.`,
        rowType: 'call_legs',
        totalCount: callLegs.length,
        callLegs,
        cases: [],
      };
    }
  }
}


