// server.ts
import dotenv from "dotenv";
import fs2 from "node:fs";
import path2 from "node:path";
import express2 from "express";

// server/app.ts
import crypto2 from "node:crypto";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import multer from "multer";
import * as XLSX2 from "xlsx";
import { z } from "zod";

// shared/constants.ts
var APPROVED_AGENTS = [
  "Alisha",
  "Arjun Singh",
  "Asif",
  "Damini Kumari",
  "Dhananjay Bhardwaj",
  "Emergency EOK",
  "EOK Emergency",
  "GK Landline 2",
  "Harsh Sharma",
  "Himanshi Saini",
  "Hyderabad",
  "Ikra Siddiqui",
  "Inderjeet",
  "IPD Mobile",
  "Muskan",
  "Naman Kumar",
  "Night Emergency",
  "Patient Care Coordinator",
  "Payal Saini",
  "Vivek Mishra",
  "Vivek Rawat"
];
var DEFAULT_DEPARTMENTS = [
  "OPD",
  "Emergency",
  "IPD",
  "Diagnostics",
  "Reception",
  "Hyderabad",
  "Night Shift",
  "General"
];
var EXCLUSIVE_BUCKETS = [
  "0\u20135 min",
  "Above 5\u201310 min",
  "Above 10\u201315 min",
  "Above 15\u201320 min",
  "Above 20\u201325 min",
  "Above 25\u201330 min",
  "Above 30\u201360 min",
  "Above 60 min",
  "Lost",
  "Pending"
];
var AGEING_CATEGORIES = [
  "Under 5 min",
  "5\u201315 min",
  "15\u201330 min",
  "30\u201360 min",
  "1\u20134 hours",
  "Above 4 hours",
  "Above 24 hours"
];
var FOLLOW_UP_STATUSES = [
  "Open",
  "In Progress",
  "Contacted",
  "Resolved",
  "Escalated",
  "Closed"
];

// server/recoveryEngine.ts
var IST_OFFSET_MS = 5.5 * 60 * 60 * 1e3;
var APPROVED_LOOKUP = new Map(
  APPROVED_AGENTS.map((name) => [name.toLowerCase(), name])
);
function normalizePhone(raw) {
  if (!raw) return "";
  const digits = String(raw).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  if (digits.length > 10 && digits.startsWith("0091")) return digits.slice(4);
  return digits;
}
function formatPhoneDisplay(normalized, rawFallback) {
  if (normalized.length === 10) {
    return `+91 ${normalized.slice(0, 5)} ${normalized.slice(5)}`;
  }
  return rawFallback && rawFallback.trim() ? rawFallback.trim() : normalized || "Unknown";
}
var LEG_MISSED_RE = /\s*\((?:missed|no\s*answer|unanswered|busy|abandoned|failed|not\s*connected|voicemail|drop(?:ped)?|ring(?:ing)?)\)\s*/i;
var LEG_RECEIVED_RE = /\s*\((?:received|connected|answered|completed)\)\s*/i;
var LEG_DIR_RE = /\s*\((?:outgoing|incoming)\)\s*$/i;
function parseSingleUserDetail(raw) {
  const cleaned = (raw ?? "").trim();
  if (!cleaned) return { agentName: "Unassigned", extension: "", legStatus: null };
  let legStatus = null;
  if (LEG_RECEIVED_RE.test(cleaned)) {
    legStatus = "received";
  } else if (LEG_MISSED_RE.test(cleaned)) {
    legStatus = "missed";
  }
  let working = cleaned.replace(LEG_RECEIVED_RE, " ").replace(LEG_MISSED_RE, " ").replace(LEG_DIR_RE, " ").replace(/\s+/g, " ").trim();
  let extension = "";
  const extMatch = working.match(/(?:\(|[-–,]|\s|^)(?:ext(?:ension)?\.?\s*[:#-]?\s*)(\d{1,6})\)?/i);
  if (extMatch) {
    extension = extMatch[1];
    const stripped = working.replace(/\s*\(\s*ext(?:ension)?\.?\s*[:#-]?\s*\d{1,6}\s*\)/i, "").replace(/\s+[-–,]?\s*ext(?:ension)?\.?\s*[:#-]?\s*\d{1,6}\b/i, "").replace(/\s+/g, " ").trim();
    if (stripped.length >= 2) {
      working = stripped;
    }
  } else {
    const trailDash = working.match(/^(.+?)\s*[-–]\s*(\d{2,5})$/);
    if (trailDash) {
      working = trailDash[1].trim();
      extension = trailDash[2];
    }
  }
  return { agentName: working || cleaned, extension, legStatus };
}
function parseUserDetailLegs(raw) {
  const full = (raw ?? "").trim();
  if (!full) {
    return [{ rawSegment: "", agentName: "Unassigned", extension: "", legStatus: null }];
  }
  if (!full.includes("|")) {
    const single = parseSingleUserDetail(full);
    return [{ rawSegment: full, ...single }];
  }
  const parts = full.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    return [{ rawSegment: "", agentName: "Unassigned", extension: "", legStatus: null }];
  }
  return parts.map((segment) => ({
    rawSegment: segment,
    ...parseSingleUserDetail(segment)
  }));
}
function parseUserDetail(raw) {
  const legs = parseUserDetailLegs(raw);
  const preferred = legs.length > 1 ? [...legs].reverse().find((l) => l.legStatus === "received") ?? legs[0] : legs[0];
  return { agentName: preferred.agentName, extension: preferred.extension };
}
function resolveCanonicalAgent(rawName, mappings) {
  const parsed = parseUserDetail(rawName);
  const cleaned = parsed.agentName;
  if (!cleaned || cleaned === "Unassigned") return { canonical: null, isUnmapped: false };
  const lower = cleaned.toLowerCase();
  const exact = APPROVED_LOOKUP.get(lower);
  if (exact) return { canonical: exact, isUnmapped: false };
  const stripped = lower.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  const strippedExact = APPROVED_LOOKUP.get(stripped);
  if (strippedExact) return { canonical: strippedExact, isUnmapped: false };
  const manual = mappings.find(
    (m) => m.rawName.trim().toLowerCase() === (rawName ?? "").trim().toLowerCase() || m.rawName.trim().toLowerCase() === lower
  );
  if (manual && APPROVED_LOOKUP.has(manual.canonicalAgent.toLowerCase())) {
    return {
      canonical: APPROVED_LOOKUP.get(manual.canonicalAgent.toLowerCase()),
      isUnmapped: false
    };
  }
  return { canonical: null, isUnmapped: true };
}
function resolveAttributedAgent(rawName, mappings, existingExtension) {
  const parsed = parseUserDetail(rawName);
  const extension = existingExtension?.trim() || parsed.extension;
  const resolved = resolveCanonicalAgent(rawName, mappings);
  if (resolved.canonical) {
    return { displayName: resolved.canonical, extension, isApprovedRoster: true };
  }
  return {
    displayName: parsed.agentName || "Unassigned",
    extension,
    isApprovedRoster: false
  };
}
function expandRecordToLegs(r, mappings) {
  const rawDetail = (r.userDetail || r.agentRaw || "").trim();
  const parsedLegs = parseUserDetailLegs(rawDetail);
  const direction = isOutgoingCallEvent(r) ? "outgoing" : "incoming";
  const rowIsMissed = isMissedCallEvent(r);
  const rowIsConnected = isConnectedEvent(r);
  return parsedLegs.map((seg, legIndex) => {
    const fallbackExt = parsedLegs.length === 1 ? r.agentExtension : "";
    const attr = resolveAttributedAgent(seg.rawSegment, mappings, seg.extension || fallbackExt);
    let outcome;
    if (direction === "outgoing") {
      if (seg.legStatus === "received") outcome = "connected";
      else if (seg.legStatus === "missed") outcome = "unsuccessful";
      else outcome = rowIsConnected ? "connected" : "unsuccessful";
    } else {
      if (seg.legStatus === "missed") outcome = "missed";
      else if (seg.legStatus === "received") outcome = "received";
      else if (rowIsMissed) outcome = "missed";
      else if (rowIsConnected) outcome = "received";
      else outcome = "other";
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
      legCount: parsedLegs.length
    };
  });
}
function toIstParts(iso) {
  const d = new Date(iso);
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const hh = shifted.getUTCHours();
  const mm = shifted.getUTCMinutes();
  const ss = shifted.getUTCSeconds();
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ampm = hh >= 12 ? "PM" : "AM";
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  const dayOfWeek = (shifted.getUTCDay() + 6) % 7;
  const weekStart = new Date(Date.UTC(y, m, day - dayOfWeek));
  const wkY = weekStart.getUTCFullYear();
  const wkM = String(weekStart.getUTCMonth() + 1).padStart(2, "0");
  const wkD = String(weekStart.getUTCDate()).padStart(2, "0");
  return {
    date: `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`,
    hhmm: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
    hour: hh,
    monthKey: `${y}-${String(m + 1).padStart(2, "0")}`,
    monthLabel: `${months[m]} ${y}`,
    weekKey: `${wkY}-${wkM}-${wkD}`,
    displayDate: `${String(day).padStart(2, "0")} ${months[m]} ${y}`,
    displayTime: `${String(h12).padStart(2, "0")}:${String(mm).padStart(2, "0")} ${ampm}`
  };
}
function istDateRangeToUtcMs(startDate, endDate) {
  const startMs = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? Date.parse(`${startDate}T00:00:00+05:30`) : null;
  const endMs = endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? Date.parse(`${endDate}T23:59:59.999+05:30`) : null;
  return {
    startMs: startMs !== null && Number.isFinite(startMs) ? startMs : null,
    endMs: endMs !== null && Number.isFinite(endMs) ? endMs : null
  };
}
function parseTimeToMinutes(t) {
  if (!t || !/^\d{2}:\d{2}$/.test(t)) return null;
  const [hh, mm] = t.split(":").map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}
function matchesTimeWindow(iso, startTime, endTime) {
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
function isMissedCallEvent(r) {
  if (r.sourceKind === "missed_call_detail") return true;
  const status = r.status.toLowerCase();
  const type = r.callType.toLowerCase();
  const event = r.event.toLowerCase();
  const isOutgoing = type.includes("out") || event.includes("out") || event.includes("callback") || event.includes("dial");
  if (isOutgoing) return false;
  const isIncoming = type.includes("in") || event.includes("in") || type === "missed" || event.includes("missed") || !type && !event;
  if (!isIncoming) return false;
  return status.includes("miss") || status.includes("no answer") || status.includes("no_answer") || status.includes("unanswered") || status.includes("abandon") || status.includes("voicemail") || status.includes("busy") || status.includes("drop") || status.includes("not connected");
}
function isOutgoingCallEvent(r) {
  const type = r.callType.toLowerCase();
  const event = r.event.toLowerCase();
  return type.includes("out") || event.includes("out") || event.includes("callback") || event.includes("dial");
}
function isConnectedEvent(r) {
  const status = r.status.toLowerCase();
  if (status.includes("miss") || status.includes("no answer") || status.includes("no_answer") || status.includes("unanswered") || status.includes("abandon") || status.includes("fail") || status.includes("busy") || status.includes("not connected") || status.includes("cancel")) {
    return false;
  }
  return status.includes("connect") || status.includes("answer") || status.includes("complete") || status.includes("received") || r.durationSeconds > 0;
}
function classifyExclusiveBucket(recoveryMinutes, elapsedMinutes, observationWindowMinutes) {
  if (recoveryMinutes === null) {
    return elapsedMinutes > observationWindowMinutes ? "Lost" : "Pending";
  }
  if (recoveryMinutes <= 5) return "0\u20135 min";
  if (recoveryMinutes <= 10) return "Above 5\u201310 min";
  if (recoveryMinutes <= 15) return "Above 10\u201315 min";
  if (recoveryMinutes <= 20) return "Above 15\u201320 min";
  if (recoveryMinutes <= 25) return "Above 20\u201325 min";
  if (recoveryMinutes <= 30) return "Above 25\u201330 min";
  if (recoveryMinutes <= 60) return "Above 30\u201360 min";
  return "Above 60 min";
}
function classifyAgeingCategory(ageMinutes) {
  if (ageMinutes < 5) return "Under 5 min";
  if (ageMinutes < 15) return "5\u201315 min";
  if (ageMinutes < 30) return "15\u201330 min";
  if (ageMinutes < 60) return "30\u201360 min";
  if (ageMinutes < 240) return "1\u20134 hours";
  if (ageMinutes < 1440) return "Above 4 hours";
  return "Above 24 hours";
}
function computeMedian(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}
function buildAllMissedCallCases(records, settings, overrides, nowMs = Date.now(), mappings = []) {
  const observationWindowMinutes = settings.observationWindowHours * 60;
  const observationWindowMs = observationWindowMinutes * 6e4;
  const slaThreshold = settings.slaThresholdMinutes;
  const overrideMap = new Map(overrides.map((o) => [o.caseKey, o]));
  const byPhone = /* @__PURE__ */ new Map();
  for (const r of records) {
    if (!r.phoneNormalized) continue;
    let list = byPhone.get(r.phoneNormalized);
    if (!list) {
      list = [];
      byPhone.set(r.phoneNormalized, list);
    }
    list.push(r);
  }
  const completedGroups = [];
  const usedRecoveryUids = /* @__PURE__ */ new Set();
  const matchedCallbackUids = /* @__PURE__ */ new Set();
  let totalMissedEvents = 0;
  for (const [phone, rawEvents] of byPhone.entries()) {
    const sortedEvents = [...rawEvents].sort(
      (a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso)
    );
    let openCase = null;
    for (const ev of sortedEvents) {
      const evMs = Date.parse(ev.timestampIso);
      const evGroup = (ev.callGroupId ?? "").trim();
      const legs = expandRecordToLegs(ev, mappings);
      const incomingMissedLegs = legs.filter(
        (l) => l.direction === "incoming" && l.outcome === "missed"
      );
      const rowIsMissed = isMissedCallEvent(ev) || incomingMissedLegs.length > 0;
      const receivedLeg = ev.sourceKind !== "missed_call_detail" ? [...legs].reverse().find((l) => l.outcome === "received" || l.outcome === "connected") ?? null : null;
      const hasRowConnection = ev.sourceKind !== "missed_call_detail" && (receivedLeg !== null ? legs.length > 1 || isConnectedEvent(ev) : isConnectedEvent(ev));
      if (rowIsMissed) {
        const missedEntriesForRow = incomingMissedLegs.length > 0 ? incomingMissedLegs.map((l) => ({
          record: ev,
          agentDisplay: l.extension ? `${l.displayName} (ext. ${l.extension})` : l.displayName,
          ownerName: l.displayName,
          isApprovedRoster: l.isApprovedRoster,
          rawSegment: l.rawSegment,
          legIndex: l.legIndex
        })) : [
          (() => {
            const first = legs[0];
            return {
              record: ev,
              agentDisplay: first.extension ? `${first.displayName} (ext. ${first.extension})` : first.displayName,
              ownerName: first.displayName,
              isApprovedRoster: first.isApprovedRoster,
              rawSegment: first.rawSegment,
              legIndex: 0
            };
          })()
        ];
        totalMissedEvents += missedEntriesForRow.length;
        const sameGroupId2 = !evGroup || !openCase?.callGroupId || evGroup === openCase.callGroupId;
        const withinOpenEpisode = openCase !== null && sameGroupId2 && evMs - openCase.lastMissedMs <= observationWindowMs;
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
            recoverySource: null
          };
        }
        if (hasRowConnection && !usedRecoveryUids.has(ev.uid) && openCase) {
          openCase.connectedIso = ev.timestampIso;
          openCase.connectedBy = receivedLeg?.displayName || openCase.owner;
          openCase.connectedEventUid = ev.uid;
          openCase.recoverySource = isOutgoingCallEvent(ev) ? "outgoing_callback" : "incoming_received";
          usedRecoveryUids.add(ev.uid);
          matchedCallbackUids.add(ev.uid);
          completedGroups.push(openCase);
          openCase = null;
        }
        continue;
      }
      if (!openCase) continue;
      const sameGroupId = !evGroup || !openCase.callGroupId || evGroup === openCase.callGroupId;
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
      if (ev.sourceKind !== "missed_call_detail" && !usedRecoveryUids.has(ev.uid) && isConnectedEvent(ev)) {
        openCase.connectedIso = ev.timestampIso;
        openCase.connectedBy = receivedLeg?.displayName || openCase.owner;
        openCase.connectedEventUid = ev.uid;
        openCase.recoverySource = isOutgoingCallEvent(ev) ? "outgoing_callback" : "incoming_received";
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
  const cases = [];
  for (const grp of completedGroups) {
    const firstMissed = grp.events[0];
    const lastMissed = grp.events[grp.events.length - 1];
    const firstMissedMs = grp.firstMs;
    let connectedIso = grp.connectedIso;
    let connectedBy = grp.connectedBy;
    let connectedEventUid = grp.connectedEventUid;
    let recoverySource = grp.recoverySource;
    for (const ev of grp.events) {
      if (ev.sourceKind === "missed_call_detail" && ev.connectedDateIso && ev.connectedStatusRaw.toLowerCase().includes("connect") && !ev.connectedStatusRaw.toLowerCase().includes("not")) {
        if (!connectedIso || Date.parse(ev.connectedDateIso) < Date.parse(connectedIso)) {
          connectedIso = ev.connectedDateIso;
          connectedBy = ev.connectedByRaw ? resolveAttributedAgent(ev.connectedByRaw, mappings).displayName : grp.owner;
          connectedEventUid = `${ev.uid}-conn`;
          recoverySource = "import_metadata";
        }
      }
    }
    const recoverySeconds = connectedIso ? Math.max(0, Math.round((Date.parse(connectedIso) - firstMissedMs) / 1e3)) : null;
    const recoveryMinutes = recoverySeconds !== null ? recoverySeconds / 60 : null;
    const elapsedMinutes = Math.max(0, (nowMs - firstMissedMs) / 6e4);
    const exclusiveBucket = classifyExclusiveBucket(
      recoveryMinutes,
      elapsedMinutes,
      observationWindowMinutes
    );
    const classification = recoveryMinutes !== null ? "Recovered" : exclusiveBucket === "Lost" ? "Lost" : "Pending";
    const withinSla = recoveryMinutes !== null && recoveryMinutes <= slaThreshold;
    const slaBreached = recoveryMinutes !== null && recoveryMinutes > slaThreshold || recoveryMinutes === null && elapsedMinutes > slaThreshold;
    const slaStatus = withinSla ? "Within SLA" : classification === "Lost" ? "Lost Lead" : slaBreached ? "SLA Breached" : "Pending";
    const recoveredByDifferentAgent = Boolean(
      connectedBy && connectedBy.toLowerCase() !== grp.owner.toLowerCase()
    );
    const timeline = [];
    for (let i = 0; i < grp.missedLegs.length; i++) {
      const mLeg = grp.missedLegs[i];
      const ev = mLeg.record;
      const p = toIstParts(ev.timestampIso);
      timeline.push({
        uid: `${ev.uid}-leg-${mLeg.legIndex}`,
        kind: i === 0 ? "first_missed" : "repeat_missed",
        event: ev.event,
        status: "Missed",
        callType: ev.callType,
        agent: mLeg.agentDisplay,
        durationSeconds: 0,
        timestampIso: ev.timestampIso,
        dateIst: p.displayDate,
        timeIst: p.displayTime,
        note: ev.note
      });
    }
    for (const ev of grp.callbacks) {
      if (ev.uid === connectedEventUid) continue;
      const p = toIstParts(ev.timestampIso);
      const cbLeg = expandRecordToLegs(ev, mappings).slice(-1)[0];
      timeline.push({
        uid: ev.uid,
        kind: "callback_attempt",
        event: ev.event,
        status: ev.status,
        callType: ev.callType,
        agent: cbLeg.extension ? `${cbLeg.displayName} (ext. ${cbLeg.extension})` : cbLeg.displayName,
        durationSeconds: ev.durationSeconds,
        timestampIso: ev.timestampIso,
        dateIst: p.displayDate,
        timeIst: p.displayTime,
        note: ev.note
      });
    }
    if (connectedIso) {
      const p = toIstParts(connectedIso);
      const matchedEv = (byPhone.get(grp.phone) ?? []).find((ev) => ev.uid === connectedEventUid) ?? null;
      timeline.push({
        uid: connectedEventUid ?? `${grp.caseKey}-conn`,
        kind: "connected",
        event: recoverySource === "incoming_received" ? "Incoming Received (Recovered)" : recoverySource === "outgoing_callback" ? "Outgoing Callback (Connected)" : "Successful Connection",
        status: "Connected",
        callType: matchedEv?.callType ?? "Connected",
        agent: connectedBy || grp.owner,
        durationSeconds: matchedEv?.durationSeconds ?? 0,
        timestampIso: connectedIso,
        dateIst: p.displayDate,
        timeIst: p.displayTime,
        note: ""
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
      contactName: firstMissed.contactName || "",
      leadOwner: grp.owner,
      isUnmappedOwner: grp.isUnmapped,
      missedBy: grp.missedByLabel || grp.owner,
      department: firstMissed.department || "General",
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
      connectedStatus: connectedIso ? "Connected" : "Not Connected",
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
      followUpStatus: override?.followUpStatus ?? (classification === "Recovered" ? "Resolved" : "Open"),
      notes: override?.notes ?? "",
      overrideUpdatedAt: override?.updatedAt ?? null,
      timeline
    });
  }
  cases.sort((a, b) => Date.parse(b.missedCallIso) - Date.parse(a.missedCallIso));
  return { cases, matchedCallbackUids, totalMissedEvents };
}
function filterRecords(records, filters) {
  const { startMs, endMs } = istDateRangeToUtcMs(filters.startDate, filters.endDate);
  const phoneNeedle = normalizePhone(filters.phone ?? "");
  const rawPhoneNeedle = (filters.phone ?? "").trim().toLowerCase();
  return records.filter((r) => {
    const ms = Date.parse(r.timestampIso);
    if (startMs !== null && ms < startMs) return false;
    if (endMs !== null && ms > endMs) return false;
    if (!matchesTimeWindow(r.timestampIso, filters.startTime, filters.endTime)) return false;
    if (filters.agent && filters.agent !== "ALL") {
      const target = filters.agent.toLowerCase();
      const canon = (r.agentCanonical ?? "").toLowerCase();
      const legs = parseUserDetailLegs(r.userDetail || r.agentRaw);
      const anyLegMatches = legs.some((l) => l.agentName.toLowerCase() === target);
      if (canon !== target && !anyLegMatches) return false;
    }
    if (filters.department && filters.department !== "ALL") {
      if (r.department.toLowerCase() !== filters.department.toLowerCase()) return false;
    }
    if (filters.status && filters.status !== "ALL") {
      const s = filters.status.toLowerCase();
      if (s === "incoming") {
        if (isOutgoingCallEvent(r)) return false;
        if (!r.callType.toLowerCase().includes("in") && !r.event.toLowerCase().includes("in")) return false;
      } else if (s === "outgoing") {
        if (!isOutgoingCallEvent(r)) return false;
      } else if (s === "missed") {
        const hasMissedLeg = !isOutgoingCallEvent(r) && parseUserDetailLegs(r.userDetail || r.agentRaw).some((l) => l.legStatus === "missed");
        if (!isMissedCallEvent(r) && !hasMissedLeg) return false;
      } else if (s === "connected") {
        const hasReceivedLeg = parseUserDetailLegs(r.userDetail || r.agentRaw).some(
          (l) => l.legStatus === "received"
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
function filterCases(cases, filters) {
  const { startMs, endMs } = istDateRangeToUtcMs(filters.startDate, filters.endDate);
  const phoneNeedle = normalizePhone(filters.phone ?? "");
  const rawPhoneNeedle = (filters.phone ?? "").trim().toLowerCase();
  return cases.filter((c) => {
    const ms = Date.parse(c.missedCallIso);
    if (startMs !== null && ms < startMs) return false;
    if (endMs !== null && ms > endMs) return false;
    if (!matchesTimeWindow(c.missedCallIso, filters.startTime, filters.endTime)) return false;
    if (filters.agent && filters.agent !== "ALL") {
      if (c.leadOwner !== filters.agent) return false;
    }
    if (filters.department && filters.department !== "ALL") {
      if (c.department.toLowerCase() !== filters.department.toLowerCase()) return false;
    }
    if (filters.classification && filters.classification !== "ALL") {
      if (c.classification !== filters.classification) return false;
    }
    if (filters.bucket && filters.bucket !== "ALL") {
      if (c.exclusiveBucket !== filters.bucket) return false;
    }
    if (filters.status && filters.status !== "ALL") {
      const s = filters.status.toLowerCase();
      if (s === "connected" && c.connectedStatus !== "Connected") return false;
      if (s === "missed" && c.connectedStatus === "Connected") return false;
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
function calcDeltaPercent(curr, prev) {
  if (prev === 0) return curr === 0 ? 0 : null;
  return Number(((curr - prev) / prev * 100).toFixed(1));
}
function buildMetric(value, previousValue, tooltip, rate, previousRate) {
  return {
    value: Number(value.toFixed(1)),
    previousValue: Number(previousValue.toFixed(1)),
    deltaPercent: calcDeltaPercent(value, previousValue),
    rate: rate !== void 0 ? Number(rate.toFixed(1)) : void 0,
    previousRate: previousRate !== void 0 ? Number(previousRate.toFixed(1)) : void 0,
    tooltip
  };
}
function computeSummaryStats(records, cases, slaMinutes) {
  const totalCalls = records.length;
  const totalMissedCalls = cases.length;
  const connectedCases = cases.filter((c) => c.classification === "Recovered");
  const successfullyConnected = connectedCases.length;
  const lostLeads = cases.filter((c) => c.classification === "Lost").length;
  const pendingRecovery = cases.filter((c) => c.classification === "Pending").length;
  const balanceRecovered = totalMissedCalls - lostLeads - pendingRecovery;
  const recoveryRate = totalMissedCalls > 0 ? successfullyConnected / totalMissedCalls * 100 : 0;
  const lostLeadRate = totalMissedCalls > 0 ? lostLeads / totalMissedCalls * 100 : 0;
  const recoveryTimes = connectedCases.map((c) => c.recoveryMinutes).filter((v) => v !== null);
  const avgRecoveryTime = recoveryTimes.length > 0 ? recoveryTimes.reduce((acc, v) => acc + v, 0) / recoveryTimes.length : 0;
  const medianRecoveryTime = computeMedian(recoveryTimes);
  const withinSlaCount = connectedCases.filter(
    (c) => c.recoveryMinutes !== null && c.recoveryMinutes <= slaMinutes
  ).length;
  const slaRate = totalMissedCalls > 0 ? withinSlaCount / totalMissedCalls * 100 : 0;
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
    slaRate
  };
}
function computeWeightedScore(recoveryRate, slaRate, avgRecMinutes, lostRate, weights) {
  const totalW = weights.recoveryRate + weights.slaCompliance + weights.fastRecovery + weights.lowLostRate;
  if (totalW <= 0) return null;
  const fastScore = avgRecMinutes === null ? 0 : Math.max(0, Math.min(100, 100 - avgRecMinutes / 60 * 100));
  const lowLostScore = Math.max(0, 100 - lostRate);
  const raw = (recoveryRate * weights.recoveryRate + slaRate * weights.slaCompliance + fastScore * weights.fastRecovery + lowLostScore * weights.lowLostRate) / totalW;
  return Number(raw.toFixed(1));
}
function computeAgentRow(agentName, extension, isApprovedRoster, agentLegs, assignedCases, allFilteredCases, settings) {
  const totalCalls = agentLegs.length;
  let incomingMissedEvents = 0;
  let incomingReceivedEvents = 0;
  let outgoingConnectedEvents = 0;
  let outgoingUnsuccessfulEvents = 0;
  for (const leg of agentLegs) {
    if (leg.outcome === "connected") {
      outgoingConnectedEvents++;
    } else if (leg.outcome === "unsuccessful") {
      outgoingUnsuccessfulEvents++;
    } else if (leg.outcome === "missed") {
      incomingMissedEvents++;
    } else if (leg.outcome === "received") {
      incomingReceivedEvents++;
    }
  }
  const totalMissedCalls = assignedCases.length;
  const assignedRecoveredCases = assignedCases.filter((c) => c.classification === "Recovered");
  const assignedCasesRecovered = assignedRecoveredCases.length;
  const creditedRecoveries = allFilteredCases.filter(
    (c) => c.classification === "Recovered" && (c.connectedBy ?? "").toLowerCase() === agentName.toLowerCase()
  );
  const uniqueCasesRecovered = creditedRecoveries.length;
  const within5 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 5).length;
  const within10 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 10).length;
  const within15 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 15).length;
  const within20 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 20).length;
  const within25 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 25).length;
  const within30 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 30).length;
  const within60 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 9999) <= 60).length;
  const after60 = assignedRecoveredCases.filter((c) => (c.recoveryMinutes ?? 0) > 60).length;
  const ex5 = assignedCases.filter((c) => c.exclusiveBucket === "0\u20135 min").length;
  const ex10 = assignedCases.filter((c) => c.exclusiveBucket === "Above 5\u201310 min").length;
  const ex15 = assignedCases.filter((c) => c.exclusiveBucket === "Above 10\u201315 min").length;
  const ex20 = assignedCases.filter((c) => c.exclusiveBucket === "Above 15\u201320 min").length;
  const ex25 = assignedCases.filter((c) => c.exclusiveBucket === "Above 20\u201325 min").length;
  const ex30 = assignedCases.filter((c) => c.exclusiveBucket === "Above 25\u201330 min").length;
  const ex60 = assignedCases.filter((c) => c.exclusiveBucket === "Above 30\u201360 min").length;
  const exAfter60 = assignedCases.filter((c) => c.exclusiveBucket === "Above 60 min").length;
  const lostLeads = assignedCases.filter((c) => c.classification === "Lost").length;
  const pendingRecovery = assignedCases.filter((c) => c.classification === "Pending").length;
  const balanceRecovered = totalMissedCalls - lostLeads - pendingRecovery;
  const recoveryRate = totalMissedCalls > 0 ? Number((assignedCasesRecovered / totalMissedCalls * 100).toFixed(1)) : 0;
  const slaHits = assignedRecoveredCases.filter(
    (c) => c.recoveryMinutes !== null && c.recoveryMinutes <= settings.slaThresholdMinutes
  ).length;
  const slaBreachedCount = assignedCases.filter((c) => c.slaBreached).length;
  const slaAchievementRate = totalMissedCalls > 0 ? Number((slaHits / totalMissedCalls * 100).toFixed(1)) : 0;
  const lostLeadRate = totalMissedCalls > 0 ? Number((lostLeads / totalMissedCalls * 100).toFixed(1)) : 0;
  const recoveredByOthersCount = assignedCases.filter((c) => c.recoveredByDifferentAgent).length;
  const recoveredForOthersCount = creditedRecoveries.filter(
    (c) => c.leadOwner.toLowerCase() !== agentName.toLowerCase()
  ).length;
  const recTimes = assignedRecoveredCases.map((c) => c.recoveryMinutes).filter((v) => v !== null);
  const avgRecoveryMinutes = recTimes.length > 0 ? Number((recTimes.reduce((s, v) => s + v, 0) / recTimes.length).toFixed(1)) : null;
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
    overallScore: sufficientData ? computeWeightedScore(
      recoveryRate,
      slaAchievementRate,
      avgRecoveryMinutes,
      lostLeadRate,
      settings.scoreWeights
    ) : null,
    sufficientData
  };
}
function getPreviousPeriodDates(startDate, endDate, fallbackRecords = []) {
  let sMs;
  let eMs;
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
    sMs = eMs - 7 * 24 * 60 * 60 * 1e3;
  }
  const duration = Math.max(24 * 60 * 60 * 1e3, eMs - sMs + 1);
  const prevEndMs = sMs - 1;
  const prevStartMs = prevEndMs - duration + 1;
  const sParts = toIstParts(new Date(sMs).toISOString());
  const eParts = toIstParts(new Date(eMs).toISOString());
  const psParts = toIstParts(new Date(prevStartMs).toISOString());
  const peParts = toIstParts(new Date(prevEndMs).toISOString());
  return {
    activeLabel: `${sParts.displayDate} \u2013 ${eParts.displayDate} (IST)`,
    prevLabel: `${psParts.displayDate} \u2013 ${peParts.displayDate}`,
    prevStartDate: psParts.date,
    prevEndDate: peParts.date
  };
}
function shortAgentLabel(name) {
  if (name === "Patient Care Coordinator") return "PCC";
  if (name === "Dhananjay Bhardwaj") return "Dhananjay";
  if (name === "Emergency EOK") return "Emerg. EOK";
  if (name === "EOK Emergency") return "EOK Emerg.";
  if (name === "Night Emergency") return "Night Emerg.";
  if (name === "GK Landline 2") return "GK LL 2";
  return name.split(" ")[0];
}
function buildHistoricalRollups(records, cases, mode, slaMinutes) {
  const bucket = /* @__PURE__ */ new Map();
  for (const r of records) {
    const p = toIstParts(r.timestampIso);
    const key = mode === "daily" ? p.date : mode === "weekly" ? p.weekKey : p.monthKey;
    const label = mode === "daily" ? p.displayDate : mode === "weekly" ? `Wk of ${p.weekKey.slice(5)}` : p.monthLabel;
    let entry = bucket.get(key);
    if (!entry) {
      entry = { label, totalCalls: 0, cases: [] };
      bucket.set(key, entry);
    }
    entry.totalCalls++;
  }
  for (const c of cases) {
    const p = toIstParts(c.missedCallIso);
    const key = mode === "daily" ? p.date : mode === "weekly" ? p.weekKey : p.monthKey;
    const label = mode === "daily" ? p.displayDate : mode === "weekly" ? `Wk of ${p.weekKey.slice(5)}` : p.monthLabel;
    let entry = bucket.get(key);
    if (!entry) {
      entry = { label, totalCalls: 0, cases: [] };
      bucket.set(key, entry);
    }
    entry.cases.push(c);
  }
  return Array.from(bucket.entries()).sort((a, b) => b[0].localeCompare(a[0])).map(([key, e]) => {
    const totalMissed = e.cases.length;
    const connected = e.cases.filter((c) => c.classification === "Recovered");
    const lost = e.cases.filter((c) => c.classification === "Lost").length;
    const pending = e.cases.filter((c) => c.classification === "Pending").length;
    const slaHits = connected.filter(
      (c) => c.recoveryMinutes !== null && c.recoveryMinutes <= slaMinutes
    ).length;
    const recTimes = connected.map((c) => c.recoveryMinutes).filter((v) => v !== null);
    return {
      key,
      label: e.label,
      totalCalls: e.totalCalls,
      totalMissedCalls: totalMissed,
      successfullyConnected: connected.length,
      lostLeads: lost,
      pendingVerification: pending,
      recoveryRate: totalMissed > 0 ? Number((connected.length / totalMissed * 100).toFixed(1)) : 0,
      avgRecoveryMinutes: recTimes.length > 0 ? Number((recTimes.reduce((s, v) => s + v, 0) / recTimes.length).toFixed(1)) : null,
      slaCompliancePct: totalMissed > 0 ? Number((slaHits / totalMissed * 100).toFixed(1)) : 0
    };
  });
}
function buildDashboardPayload(allRecords, batches, overrides, mappings, settings, filters, nowMs = Date.now()) {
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
  const prevFilters = {
    ...filters,
    startDate: periodInfo.prevStartDate,
    endDate: periodInfo.prevEndDate
  };
  const prevRecords = filterRecords(allRecords, prevFilters);
  const prevCases = filterCases(allCases, prevFilters);
  const curr = computeSummaryStats(filteredRecords, filteredCases, settings.slaThresholdMinutes);
  const prev = computeSummaryStats(prevRecords, prevCases, settings.slaThresholdMinutes);
  const exclusiveBuckets = EXCLUSIVE_BUCKETS.map((bucket) => {
    const count = filteredCases.filter((c) => c.exclusiveBucket === bucket).length;
    const percentage = filteredCases.length > 0 ? Number((count / filteredCases.length * 100).toFixed(1)) : 0;
    return { bucket, count, percentage };
  });
  const cumulativeRecovery = [
    ...[5, 10, 15, 20, 25, 30, 60].map((minutes) => {
      const matched = filteredCases.filter(
        (c) => c.classification === "Recovered" && c.recoveryMinutes !== null && c.recoveryMinutes <= minutes
      );
      const count = matched.length;
      const associatedMissedEvents = matched.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      const percentage = filteredCases.length > 0 ? Number((count / filteredCases.length * 100).toFixed(1)) : 0;
      return { label: `Within ${minutes} min`, minutes, count, percentage, associatedMissedEvents };
    }),
    (() => {
      const matched = filteredCases.filter((c) => c.exclusiveBucket === "Above 60 min");
      const count = matched.length;
      const associatedMissedEvents = matched.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      const percentage = filteredCases.length > 0 ? Number((count / filteredCases.length * 100).toFixed(1)) : 0;
      return { label: "Above 60 min", minutes: null, count, percentage, associatedMissedEvents };
    })()
  ];
  const above60Cases = filteredCases.filter((c) => c.exclusiveBucket === "Above 60 min");
  const above60Count = above60Cases.length;
  const above60AssociatedMissedEvents = above60Cases.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
  const neverConnectedCases = filteredCases.filter((c) => c.classification !== "Recovered");
  const neverConnectedCount = curr.lostLeads + curr.pendingRecovery;
  const neverConnectedAssociatedMissedEvents = neverConnectedCases.reduce(
    (s, c) => s + 1 + c.repeatMissedCalls,
    0
  );
  const uniqueCustomerRows = buildUniqueCustomerRows(filteredCases);
  const uniqueMissedCustomers = uniqueCustomerRows.length;
  const successfullyConnectedUniqueCustomers = uniqueCustomerRows.filter(
    (u) => u.status === "Recovered"
  ).length;
  const pendingVerificationCustomers = uniqueCustomerRows.filter(
    (u) => u.status === "Pending"
  ).length;
  const lostUniqueCustomers = uniqueCustomerRows.filter((u) => u.status === "Lost").length;
  const uniqueCustomersFormulaPassed = lostUniqueCustomers === uniqueMissedCustomers - successfullyConnectedUniqueCustomers - pendingVerificationCustomers;
  const totalIncomingMissedEventsCount = filteredRecords.reduce((sum, r) => {
    const legs = expandRecordToLegs(r, mappings);
    return sum + legs.filter((l) => l.direction === "incoming" && l.outcome === "missed").length;
  }, 0);
  const totalOutgoingFailedAttemptsCount = filteredRecords.reduce((sum, r) => {
    const legs = expandRecordToLegs(r, mappings);
    return sum + legs.filter((l) => l.direction === "outgoing" && l.outcome === "unsuccessful").length;
  }, 0);
  const totalCallbackAttemptsCount = filteredCases.reduce((s, c) => s + c.callbackAttempts, 0);
  const totalMissedEventsBeforeRecoveryCount = filteredCases.filter((c) => c.classification === "Recovered").reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
  const uniquePhoneSetAll = /* @__PURE__ */ new Set();
  const uniquePhoneSetConnected = /* @__PURE__ */ new Set();
  let unassignedSupportMissedEvents = 0;
  for (const r of filteredRecords) {
    if (r.phoneNormalized) {
      uniquePhoneSetAll.add(r.phoneNormalized);
      if (isConnectedEvent(r)) {
        uniquePhoneSetConnected.add(r.phoneNormalized);
      }
    }
    const isSupportDept = (r.department || "").toLowerCase().includes("support");
    if (isSupportDept) {
      for (const leg of expandRecordToLegs(r, mappings)) {
        if (leg.direction === "incoming" && leg.outcome === "missed" && leg.displayName === "Unassigned") {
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
    uniqueCustomerRecoveryRate: uniqueMissedCustomers > 0 ? Number((successfullyConnectedUniqueCustomers / uniqueMissedCustomers * 100).toFixed(1)) : 0,
    uniqueCustomerLostRate: uniqueMissedCustomers > 0 ? Number((lostUniqueCustomers / uniqueMissedCustomers * 100).toFixed(1)) : 0,
    uniqueCustomersFormulaPassed,
    uniqueMissedCases: filteredCases.length,
    totalUniqueCalls: uniquePhoneSetAll.size,
    uniqueConnectedCalls: uniquePhoneSetConnected.size,
    unassignedSupportMissedEvents
  };
  const legsByAgent = /* @__PURE__ */ new Map();
  const extensionByAgent = /* @__PURE__ */ new Map();
  const rosterFlagByAgent = /* @__PURE__ */ new Map();
  const allFilteredLegs = [];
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
  const agentPerformance = allAgentNames.map(
    (name) => computeAgentRow(
      name,
      extensionByAgent.get(name) ?? "",
      rosterFlagByAgent.get(name) ?? false,
      legsByAgent.get(name) ?? [],
      filteredCases.filter((c) => c.leadOwner === name),
      filteredCases,
      settings
    )
  );
  const teamTotal = {
    agentName: "TEAM TOTAL",
    extension: "",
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
    sufficientData: true
  };
  const allTeamRecTimes = filteredCases.filter((c) => c.classification === "Recovered" && c.recoveryMinutes !== null).map((c) => c.recoveryMinutes);
  const teamSlaHits = filteredCases.filter(
    (c) => c.classification === "Recovered" && c.recoveryMinutes !== null && c.recoveryMinutes <= settings.slaThresholdMinutes
  ).length;
  teamTotal.recoveryRate = teamTotal.totalMissedCalls > 0 ? Number((teamTotal.uniqueCasesRecovered / teamTotal.totalMissedCalls * 100).toFixed(1)) : 0;
  teamTotal.slaAchievementRate = teamTotal.totalMissedCalls > 0 ? Number((teamSlaHits / teamTotal.totalMissedCalls * 100).toFixed(1)) : 0;
  teamTotal.lostLeadRate = teamTotal.totalMissedCalls > 0 ? Number((teamTotal.lostLeads / teamTotal.totalMissedCalls * 100).toFixed(1)) : 0;
  teamTotal.avgRecoveryMinutes = allTeamRecTimes.length > 0 ? Number((allTeamRecTimes.reduce((s, v) => s + v, 0) / allTeamRecTimes.length).toFixed(1)) : null;
  const unassignedSummary = computeAgentRow(
    "Non-Roster / Custom Agents",
    "",
    false,
    allFilteredLegs.filter((leg) => !leg.isApprovedRoster),
    filteredCases.filter((c) => c.isUnmappedOwner),
    filteredCases,
    settings
  );
  const hourlyMap = Array.from({ length: 24 }, (_, hour) => ({
    hourIndex: hour,
    hour: `${String(hour).padStart(2, "0")}:00`,
    rangeLabel: formatHourRangeLabel(hour),
    missed: 0,
    recovered: 0,
    totalCalls: 0
  }));
  for (const leg of allFilteredLegs) {
    const h = toIstParts(leg.record.timestampIso).hour;
    hourlyMap[h].totalCalls++;
    if (leg.direction === "incoming" && leg.outcome === "missed") {
      hourlyMap[h].missed++;
    }
  }
  for (const c of filteredCases) {
    if (c.classification === "Recovered") {
      const h = toIstParts(c.missedCallIso).hour;
      hourlyMap[h].recovered++;
    }
  }
  const dailyMap = /* @__PURE__ */ new Map();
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
        slaHits: 0
      };
      dailyMap.set(p.date, entry);
    }
    entry.missed++;
    if (c.classification === "Recovered") {
      entry.recovered++;
      if (c.withinSla) entry.slaHits++;
    } else if (c.classification === "Lost") entry.lost++;
    else entry.pending++;
  }
  const dailyTrend = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({
    date: d.date,
    label: d.label,
    missed: d.missed,
    recovered: d.recovered,
    lost: d.lost,
    pending: d.pending,
    slaPct: d.missed > 0 ? Number((d.slaHits / d.missed * 100).toFixed(1)) : 0
  }));
  const repeatPhoneMap = /* @__PURE__ */ new Map();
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
        successfulConnections: c.classification === "Recovered" ? 1 : 0,
        successfullyConnected: c.classification === "Recovered",
        assignedAgent: c.leadOwner,
        currentStatus: c.classification
      };
      repeatPhoneMap.set(c.phoneNormalized, entry);
    } else {
      entry.totalMissedCalls += eventCount;
      entry.totalCallbackAttempts += c.callbackAttempts;
      if (c.classification === "Recovered") {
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
  const repeatCallers = Array.from(repeatPhoneMap.values()).map((e) => {
    const f = toIstParts(e.firstMissedIso);
    const l = toIstParts(e.lastMissedIso);
    const category = e.totalMissedCalls <= 1 ? "1 missed call" : e.totalMissedCalls <= 3 ? "2\u20133 missed calls" : e.totalMissedCalls <= 5 ? "4\u20135 missed calls" : "More than 5 missed calls";
    return {
      ...e,
      firstMissedLabel: `${f.displayDate} ${f.displayTime}`,
      lastMissedLabel: `${l.displayDate} ${l.displayTime}`,
      category
    };
  }).sort((a, b) => b.totalMissedCalls - a.totalMissedCalls);
  const repeatCategories = [
    "1 missed call",
    "2\u20133 missed calls",
    "4\u20135 missed calls",
    "More than 5 missed calls"
  ].map((label) => ({
    label,
    count: repeatCallers.filter((r) => r.category === label).length
  }));
  const recoveredWithinSla = filteredCases.filter((c) => c.withinSla).length;
  const recoveredAfterSla = filteredCases.filter(
    (c) => c.classification === "Recovered" && !c.withinSla
  ).length;
  const currentlyBreaching = filteredCases.filter(
    (c) => c.classification !== "Recovered" && c.elapsedMinutes > settings.slaThresholdMinutes
  ).length;
  const stillPendingWithinSla = filteredCases.filter(
    (c) => c.classification === "Pending" && c.elapsedMinutes <= settings.slaThresholdMinutes
  ).length;
  const awaitingCallback = filteredCases.filter(
    (c) => c.classification !== "Recovered" && c.callbackAttempts === 0
  ).length;
  const attemptedNotConnected = filteredCases.filter(
    (c) => c.classification !== "Recovered" && c.callbackAttempts > 0
  ).length;
  const repeatCustomerCount = filteredCases.filter((c) => c.repeatMissedCalls > 0).length;
  const ageingBreakdown = AGEING_CATEGORIES.map((category) => ({
    category,
    count: filteredCases.filter((c) => c.ageingCategory === category).length
  }));
  const unmappedMap = /* @__PURE__ */ new Map();
  let invalidPhoneCount = 0;
  let missingTimestampCount = 0;
  let unmatchedCallbacks = 0;
  for (const r of allRecords) {
    if (!r.phoneNormalized || r.phoneNormalized.length < 7) invalidPhoneCount++;
    if (!r.timestampIso || Number.isNaN(Date.parse(r.timestampIso))) missingTimestampCount++;
    if (isOutgoingCallEvent(r) && !matchedCallbackUids.has(r.uid)) unmatchedCallbacks++;
    for (const leg of expandRecordToLegs(r, mappings)) {
      if (!leg.isApprovedRoster && leg.displayName !== "Unassigned") {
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
    timezone: "Asia/Kolkata",
    hasSampleData: batches.some((b) => b.fileType === "sample_seed"),
    totalStoredRecords: allRecords.length,
    settings,
    kpis: {
      totalCalls: buildMetric(
        curr.totalCalls,
        prev.totalCalls,
        "Total incoming and outgoing call events in the selected reporting period."
      ),
      totalMissedCalls: buildMetric(
        curr.totalMissedCalls,
        prev.totalMissedCalls,
        "Unique missed-call cases identified by normalized Phone Number + Lead Owner."
      ),
      successfullyConnected: buildMetric(
        curr.successfullyConnected,
        prev.successfullyConnected,
        "Unique missed-call cases with a verified subsequent successful connection.",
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
        curr.totalMissedCalls > 0 ? curr.pendingRecovery / curr.totalMissedCalls * 100 : 0,
        prev.totalMissedCalls > 0 ? prev.pendingRecovery / prev.totalMissedCalls * 100 : 0
      ),
      balanceRecovered: buildMetric(
        curr.balanceRecovered,
        prev.balanceRecovered,
        "Total Missed Calls \u2212 Lost Leads \u2212 Pending Verification. Must equal Successfully Connected.",
        curr.recoveryRate,
        prev.recoveryRate
      ),
      recoveryRate: buildMetric(
        curr.recoveryRate,
        prev.recoveryRate,
        "Successfully Connected \xF7 Total Missed Calls \xD7 100."
      ),
      lostLeadRate: buildMetric(
        curr.lostLeadRate,
        prev.lostLeadRate,
        "Lost Leads \xF7 Total Missed Calls \xD7 100."
      ),
      avgRecoveryTime: buildMetric(
        curr.avgRecoveryTime,
        prev.avgRecoveryTime,
        "Mean time (minutes) from first missed call to first successful connection."
      ),
      medianRecoveryTime: buildMetric(
        curr.medianRecoveryTime,
        prev.medianRecoveryTime,
        "Median time (minutes) from first missed call to first successful connection."
      ),
      slaAchievement: buildMetric(
        curr.withinSlaCount,
        prev.withinSlaCount,
        `Missed calls successfully connected within ${settings.slaThresholdMinutes} minutes.`,
        curr.slaRate,
        prev.slaRate
      )
    },
    exclusiveBuckets,
    cumulativeRecovery,
    secondaryRecovery: {
      above60Count,
      above60Pct: curr.totalMissedCalls > 0 ? Number((above60Count / curr.totalMissedCalls * 100).toFixed(1)) : 0,
      above60AssociatedMissedEvents,
      neverConnectedCount,
      neverConnectedPct: curr.totalMissedCalls > 0 ? Number((neverConnectedCount / curr.totalMissedCalls * 100).toFixed(1)) : 0,
      neverConnectedAssociatedMissedEvents,
      averageMinutes: Number(curr.avgRecoveryTime.toFixed(1)),
      medianMinutes: Number(curr.medianRecoveryTime.toFixed(1))
    },
    coreMetrics,
    agentPerformance,
    teamTotal,
    unassignedSummary,
    charts: {
      overallRecovery: [
        {
          name: "Selected Period",
          connected: curr.successfullyConnected,
          lost: curr.lostLeads,
          pending: curr.pendingRecovery
        },
        {
          name: "Previous Period",
          connected: prev.successfullyConnected,
          lost: prev.lostLeads,
          pending: prev.pendingRecovery
        }
      ],
      recoveryDistribution: exclusiveBuckets.filter((b) => b.bucket !== "Lost" && b.bucket !== "Pending").map((b) => ({
        bucket: b.bucket.replace("Above ", ""),
        count: b.count,
        associatedMissedEvents: filteredCases.filter((c) => c.exclusiveBucket === b.bucket).reduce((s, c) => s + 1 + c.repeatMissedCalls, 0)
      })),
      agentMissedCalls: agentPerformance.map((a) => ({
        agent: shortAgentLabel(a.agentName),
        fullName: a.agentName,
        missed: a.totalMissedCalls
      })),
      agentRecoveryComparison: agentPerformance.map((a) => ({
        agent: shortAgentLabel(a.agentName),
        fullName: a.agentName,
        totalMissed: a.totalMissedCalls,
        recovered: a.balanceRecovered,
        lost: a.lostLeads,
        pending: a.pendingRecovery
      })),
      hourlyTrend: hourlyMap,
      recoveryRateByAgent: agentPerformance.map((a) => ({
        agent: shortAgentLabel(a.agentName),
        fullName: a.agentName,
        rate: a.recoveryRate,
        slaRate: a.slaAchievementRate,
        missed: a.totalMissedCalls
      })),
      dailyTrend,
      slaSplit: [
        { name: "Within SLA", value: recoveredWithinSla, fill: "#16a34a" },
        { name: "SLA Breached (Recovered)", value: recoveredAfterSla, fill: "#ea580c" },
        { name: "SLA Breached (Open/Lost)", value: currentlyBreaching, fill: "#dc2626" },
        { name: "Pending (In SLA)", value: stillPendingWithinSla, fill: "#94a3b8" }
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
          status: r.currentStatus
        }))
      }
    },
    sla: {
      thresholdMinutes: settings.slaThresholdMinutes,
      recoveredWithinSla,
      recoveredAfterSla,
      currentlyBreaching,
      stillPendingWithinSla,
      slaAchievementPct: Number(curr.slaRate.toFixed(1)),
      breaches: filteredCases.filter((c) => c.slaBreached).sort((a, b) => b.elapsedMinutes - a.elapsedMinutes).slice(0, 120)
    },
    callbackSummary: {
      awaitingCallback,
      attemptedNotConnected,
      slaBreached: filteredCases.filter((c) => c.slaBreached).length,
      recovered: curr.successfullyConnected,
      lost: curr.lostLeads,
      repeatCustomer: repeatCustomerCount,
      ageingBreakdown
    },
    historical: {
      daily: buildHistoricalRollups(filteredRecords, filteredCases, "daily", settings.slaThresholdMinutes),
      weekly: buildHistoricalRollups(filteredRecords, filteredCases, "weekly", settings.slaThresholdMinutes),
      monthly: buildHistoricalRollups(allRecords, allCases, "monthly", settings.slaThresholdMinutes)
    },
    repeatCallers,
    dataQuality: {
      totalCallRecords: allRecords.length,
      totalMissedCases: allCases.length,
      totalMissedEvents,
      totalCallbackAttempts: allCases.reduce((s, c) => s + c.callbackAttempts, 0),
      totalSuccessfulRecoveries: allCases.filter((c) => c.classification === "Recovered").length,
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
          (l) => l.direction === "incoming" && l.outcome === "missed"
        ).length;
        return {
          totalCallEvents,
          sumAgentCallEvents: teamTotal.totalCalls,
          totalMissedEvents: filteredMissedEvents,
          sumAgentMissedEvents: teamTotal.incomingMissedEvents,
          incomingReceivedEvents: teamTotal.incomingReceivedEvents,
          outgoingConnectedEvents: teamTotal.outgoingConnectedEvents,
          outgoingUnsuccessfulEvents: teamTotal.outgoingUnsuccessfulEvents,
          passed: totalCallEvents === teamTotal.totalCalls && filteredMissedEvents === teamTotal.incomingMissedEvents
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
        passed: filteredCases.length === curr.successfullyConnected + curr.lostLeads + curr.pendingRecovery && teamTotal.totalMissedCalls === filteredCases.length && teamTotal.uniqueCasesRecovered === curr.successfullyConnected
      },
      unmappedAgents: Array.from(unmappedMap.values()).sort((a, b) => b.count - a.count),
      unassignedMissedCount: allCases.filter((c) => c.isUnmappedOwner).length,
      invalidPhoneCount,
      missingTimestampCount,
      duplicatePreventedTotal: batches.reduce((s, b) => s + b.duplicateRows, 0),
      activeMappings: mappings
    }
  };
}
function formatHourRangeLabel(hour) {
  const h = (Math.floor(hour) % 24 + 24) % 24;
  const next = (h + 1) % 24;
  return `${String(h).padStart(2, "0")}:00\u2013${String(next).padStart(2, "0")}:00`;
}
function buildUniqueCustomerRows(cases) {
  const map = /* @__PURE__ */ new Map();
  for (const c of cases) {
    const missedCount = 1 + c.repeatMissedCalls;
    let entry = map.get(c.phoneNormalized);
    if (!entry) {
      entry = {
        phoneNormalized: c.phoneNormalized,
        phoneDisplay: c.phoneDisplay,
        contactName: c.contactName,
        totalMissedEvents: missedCount,
        missedEventsBeforeRecovery: c.classification === "Recovered" ? missedCount : 0,
        callbackAttempts: c.callbackAttempts,
        totalCases: 1,
        recoveredCases: c.classification === "Recovered" ? 1 : 0,
        lostCases: c.classification === "Lost" ? 1 : 0,
        pendingCases: c.classification === "Pending" ? 1 : 0,
        firstMissedIso: c.missedCallIso,
        lastMissedIso: c.lastMissedCallIso,
        firstConnectedIso: c.connectedIso,
        recoveryMinutes: c.recoveryMinutes,
        connectedBy: c.connectedBy,
        assignedAgent: c.leadOwner,
        latestCaseKey: c.caseKey
      };
      map.set(c.phoneNormalized, entry);
    } else {
      entry.totalMissedEvents += missedCount;
      if (c.classification === "Recovered") {
        entry.missedEventsBeforeRecovery += missedCount;
        entry.recoveredCases++;
      } else if (c.classification === "Lost") {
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
  return Array.from(map.values()).map((e) => {
    const f = toIstParts(e.firstMissedIso);
    const l = toIstParts(e.lastMissedIso);
    const conn = e.firstConnectedIso ? toIstParts(e.firstConnectedIso) : null;
    const status = e.lostCases > 0 ? "Lost" : e.pendingCases > 0 ? "Pending" : "Recovered";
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
      latestCaseKey: e.latestCaseKey
    };
  }).sort((a, b) => b.totalMissedEvents - a.totalMissedEvents || Date.parse(b.lastMissedIso) - Date.parse(a.lastMissedIso));
}
function toMissedEventLegRows(records, mappings, hourFilter) {
  const rows = [];
  for (const r of records) {
    const p = toIstParts(r.timestampIso);
    if (hourFilter !== void 0 && p.hour !== hourFilter) continue;
    const legs = expandRecordToLegs(r, mappings);
    for (const leg of legs) {
      if (leg.direction !== "incoming" || leg.outcome !== "missed") continue;
      rows.push({
        uid: `${r.uid}-leg-${leg.legIndex}`,
        timestampIso: r.timestampIso,
        dateIst: p.displayDate,
        timeIst: p.displayTime,
        hourIndex: p.hour,
        hourRangeLabel: formatHourRangeLabel(p.hour),
        phoneNormalized: r.phoneNormalized,
        phoneDisplay: formatPhoneDisplay(r.phoneNormalized, r.phoneRaw),
        contactName: r.contactName || "",
        agentName: leg.displayName,
        extension: leg.extension,
        isApprovedRoster: leg.isApprovedRoster,
        department: r.department || "General",
        callEvent: r.event,
        rowStatus: r.status,
        legStatus: "Missed",
        durationSeconds: r.durationSeconds,
        note: r.note,
        isMultiLegRollover: leg.legCount > 1
      });
    }
  }
  return rows.sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
}
function buildDrilldownPayload(allRecords, overrides, mappings, settings, filters, kind, options = {}, nowMs = Date.now()) {
  const { cases: allCases, matchedCallbackUids } = buildAllMissedCallCases(
    allRecords,
    settings,
    overrides,
    nowMs,
    mappings
  );
  const filteredRecords = filterRecords(allRecords, filters);
  const filteredCases = filterCases(allCases, filters);
  const connectedCountByPhone = /* @__PURE__ */ new Map();
  for (const r of filteredRecords) {
    if (!r.phoneNormalized || !isConnectedEvent(r)) continue;
    connectedCountByPhone.set(
      r.phoneNormalized,
      (connectedCountByPhone.get(r.phoneNormalized) ?? 0) + 1
    );
  }
  const uniqueCustomers = buildUniqueCustomerRows(filteredCases).map((u) => ({
    ...u,
    totalConnectedEvents: connectedCountByPhone.get(u.phoneNormalized) ?? 0
  }));
  switch (kind) {
    case "missed_events": {
      const missedEvents = toMissedEventLegRows(filteredRecords, mappings);
      return {
        kind,
        title: "Total Incoming Missed Events",
        subtitle: `Every incoming missed event leg (${missedEvents.length}) in the selected period \u2014 duplicate phone numbers preserved.`,
        rowType: "missed_events",
        totalCount: missedEvents.length,
        totalAssociatedMissedEvents: missedEvents.length,
        missedEvents,
        customers: [],
        cases: [],
        outgoingAttempts: []
      };
    }
    case "hourly_missed": {
      const hour = options.hour !== void 0 && Number.isFinite(options.hour) ? Math.max(0, Math.min(23, Math.floor(options.hour))) : 0;
      const range = formatHourRangeLabel(hour);
      const missedEvents = toMissedEventLegRows(filteredRecords, mappings, hour);
      return {
        kind,
        title: `Missed Calls: ${range} IST`,
        subtitle: `All ${missedEvents.length} incoming missed call events between ${range} (never deduplicated).`,
        rowType: "missed_events",
        totalCount: missedEvents.length,
        totalAssociatedMissedEvents: missedEvents.length,
        missedEvents,
        customers: [],
        cases: [],
        outgoingAttempts: []
      };
    }
    case "outgoing_failed": {
      const outgoingAttempts = [];
      for (const r of filteredRecords) {
        const p = toIstParts(r.timestampIso);
        for (const leg of expandRecordToLegs(r, mappings)) {
          if (leg.direction !== "outgoing" || leg.outcome !== "unsuccessful") continue;
          outgoingAttempts.push({
            uid: `${r.uid}-leg-${leg.legIndex}`,
            timestampIso: r.timestampIso,
            dateIst: p.displayDate,
            timeIst: p.displayTime,
            phoneNormalized: r.phoneNormalized,
            phoneDisplay: formatPhoneDisplay(r.phoneNormalized, r.phoneRaw),
            contactName: r.contactName || "",
            agentName: leg.displayName,
            extension: leg.extension,
            department: r.department || "General",
            event: r.event,
            status: r.status,
            durationSeconds: r.durationSeconds,
            matchedToMissedCase: matchedCallbackUids.has(r.uid),
            note: r.note
          });
        }
      }
      outgoingAttempts.sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
      return {
        kind,
        title: "Total Outgoing Failed Attempts",
        subtitle: `${outgoingAttempts.length} unsuccessful outgoing call attempts \u2014 tracked separately from incoming missed events.`,
        rowType: "outgoing_attempts",
        totalCount: outgoingAttempts.length,
        missedEvents: [],
        customers: [],
        cases: [],
        outgoingAttempts
      };
    }
    case "callback_attempts": {
      const matchedPhones = new Set(filteredCases.map((c) => c.phoneNormalized));
      const outgoingAttempts = [];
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
          contactName: r.contactName || "",
          agentName: leg.displayName,
          extension: leg.extension,
          department: r.department || "General",
          event: r.event,
          status: r.status,
          durationSeconds: r.durationSeconds,
          matchedToMissedCase: true,
          note: r.note
        });
      }
      outgoingAttempts.sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
      return {
        kind,
        title: "Total Callback Attempts",
        subtitle: `${outgoingAttempts.length} outgoing callback attempts linked to missed-call customer chains.`,
        rowType: "outgoing_attempts",
        totalCount: outgoingAttempts.length,
        missedEvents: [],
        customers: [],
        cases: [],
        outgoingAttempts
      };
    }
    case "unique_customers":
      return {
        kind,
        title: "Unique Missed Customers",
        subtitle: `${uniqueCustomers.length} distinct normalized customer phone numbers from incoming missed events.`,
        rowType: "customers",
        totalCount: uniqueCustomers.length,
        totalAssociatedMissedEvents: uniqueCustomers.reduce((s, u) => s + u.totalMissedEvents, 0),
        missedEvents: [],
        customers: uniqueCustomers,
        cases: [],
        outgoingAttempts: []
      };
    case "connected_customers": {
      const cases = filteredCases.filter((c) => c.classification === "Recovered");
      const totalAssoc = cases.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      return {
        kind,
        title: "Successfully Connected Customer Cases",
        subtitle: `${cases.length} recovered customer chains (${totalAssoc} missed events preserved before recovery). Click any row for full call timeline.`,
        rowType: "cases",
        totalCount: cases.length,
        totalAssociatedMissedEvents: totalAssoc,
        missedEvents: [],
        customers: [],
        cases,
        outgoingAttempts: []
      };
    }
    case "lost_customers": {
      const lostCustomers = uniqueCustomers.filter((u) => u.status === "Lost");
      return {
        kind,
        title: "Lost Unique Customers",
        subtitle: `${lostCustomers.length} distinct customers with no matching successful connection in the available call history past the observation window.`,
        rowType: "customers",
        totalCount: lostCustomers.length,
        totalAssociatedMissedEvents: lostCustomers.reduce((s, u) => s + u.totalMissedEvents, 0),
        missedEvents: [],
        customers: lostCustomers,
        cases: [],
        outgoingAttempts: []
      };
    }
    case "pending_customers": {
      const pendingCustomers = uniqueCustomers.filter((u) => u.status === "Pending");
      return {
        kind,
        title: "Pending Verification Customers",
        subtitle: `${pendingCustomers.length} distinct customers awaiting verification within the ${settings.observationWindowHours}-hour observation window.`,
        rowType: "customers",
        totalCount: pendingCustomers.length,
        totalAssociatedMissedEvents: pendingCustomers.reduce((s, u) => s + u.totalMissedEvents, 0),
        missedEvents: [],
        customers: pendingCustomers,
        cases: [],
        outgoingAttempts: []
      };
    }
    case "missed_before_recovery": {
      const recoveredCases = filteredCases.filter((c) => c.classification === "Recovered");
      const recoveredUids = /* @__PURE__ */ new Set();
      for (const c of recoveredCases) {
        for (const ev of c.timeline) {
          if (ev.kind === "first_missed" || ev.kind === "repeat_missed") {
            recoveredUids.add(ev.uid);
          }
        }
      }
      const allMissedLegs = toMissedEventLegRows(filteredRecords, mappings);
      const missedEvents = allMissedLegs.filter((row) => recoveredUids.has(row.uid));
      return {
        kind,
        title: "Missed Events Before Recovery",
        subtitle: `${missedEvents.length} original incoming missed events associated with ${recoveredCases.length} recovered customer chains \u2014 never subtracted.`,
        rowType: "missed_events",
        totalCount: missedEvents.length,
        totalAssociatedMissedEvents: missedEvents.length,
        missedEvents,
        customers: [],
        cases: [],
        outgoingAttempts: []
      };
    }
    case "recovery_bucket": {
      const isAbove60 = options.above60 === true || options.maxMinutes === null;
      const maxMin = options.maxMinutes ?? 60;
      const cases = isAbove60 ? filteredCases.filter((c) => c.exclusiveBucket === "Above 60 min") : filteredCases.filter(
        (c) => c.classification === "Recovered" && c.recoveryMinutes !== null && c.recoveryMinutes <= maxMin
      );
      const totalAssoc = cases.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      return {
        kind,
        title: isAbove60 ? "Recovered Above 60 Minutes" : `Recovered Within ${maxMin} Minutes`,
        subtitle: `${cases.length} customer chains recovered (${totalAssoc} associated missed events preserved). Click any row to inspect timeline.`,
        rowType: "cases",
        totalCount: cases.length,
        totalAssociatedMissedEvents: totalAssoc,
        missedEvents: [],
        customers: [],
        cases,
        outgoingAttempts: []
      };
    }
    case "never_connected": {
      const cases = filteredCases.filter((c) => c.classification !== "Recovered");
      const totalAssoc = cases.reduce((s, c) => s + 1 + c.repeatMissedCalls, 0);
      return {
        kind,
        title: "Never Connected (Lost + Pending)",
        subtitle: `${cases.length} unresolved customer chains (${totalAssoc} missed incoming events).`,
        rowType: "cases",
        totalCount: cases.length,
        totalAssociatedMissedEvents: totalAssoc,
        missedEvents: [],
        customers: [],
        cases,
        outgoingAttempts: []
      };
    }
    case "total_unique_calls":
    case "unique_connected_calls": {
      const onlyConnected = kind === "unique_connected_calls";
      const byPhoneMap = /* @__PURE__ */ new Map();
      const missedCaseByPhone = /* @__PURE__ */ new Map();
      for (const u of uniqueCustomers) missedCaseByPhone.set(u.phoneNormalized, u);
      for (const r of filteredRecords) {
        if (!r.phoneNormalized) continue;
        const legs = expandRecordToLegs(r, mappings);
        const missedInRow = legs.filter(
          (l) => l.direction === "incoming" && l.outcome === "missed"
        ).length;
        const isConn = isConnectedEvent(r);
        const connLeg = [...legs].reverse().find((l) => l.outcome === "received" || l.outcome === "connected");
        const lastLeg = legs[legs.length - 1];
        let entry = byPhoneMap.get(r.phoneNormalized);
        if (!entry) {
          entry = {
            phoneNormalized: r.phoneNormalized,
            phoneDisplay: formatPhoneDisplay(r.phoneNormalized, r.phoneRaw),
            contactName: r.contactName || "",
            totalMissedEvents: missedInRow,
            totalConnectedEvents: isConn ? 1 : 0,
            firstCallIso: r.timestampIso,
            lastCallIso: r.timestampIso,
            assignedAgent: lastLeg?.displayName || "Unassigned",
            connectedBy: isConn ? connLeg?.displayName || lastLeg?.displayName || null : null,
            firstConnectedIso: isConn ? r.timestampIso : null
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
      const customers = Array.from(byPhoneMap.values()).filter((e) => !onlyConnected ? true : e.totalConnectedEvents > 0).map((e) => {
        const mc = missedCaseByPhone.get(e.phoneNormalized);
        const f = toIstParts(e.firstCallIso);
        const l = toIstParts(e.lastCallIso);
        const conn = e.firstConnectedIso ? toIstParts(e.firstConnectedIso) : null;
        const status = mc ? mc.status : e.totalConnectedEvents > 0 ? "Recovered" : "Pending";
        return {
          phoneNormalized: e.phoneNormalized,
          phoneDisplay: e.phoneDisplay,
          contactName: e.contactName || mc?.contactName || "",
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
          latestCaseKey: mc?.latestCaseKey ?? ""
        };
      }).sort(
        (a, b) => b.totalMissedEvents - a.totalMissedEvents || b.totalConnectedEvents - a.totalConnectedEvents || Date.parse(b.lastMissedIso) - Date.parse(a.lastMissedIso)
      );
      return {
        kind,
        title: onlyConnected ? "Unique Connected Customers" : "Total Unique Calls",
        subtitle: onlyConnected ? `${customers.length} distinct customer phone numbers with at least one successfully connected call.` : `${customers.length} distinct normalized customer phone numbers across incoming & outgoing calls.`,
        rowType: "customers",
        totalCount: customers.length,
        totalAssociatedMissedEvents: customers.reduce((s, c) => s + c.totalMissedEvents, 0),
        missedEvents: [],
        customers,
        cases: [],
        outgoingAttempts: []
      };
    }
    case "unassigned_support_missed": {
      const missedEvents = toMissedEventLegRows(filteredRecords, mappings).filter(
        (m) => m.agentName === "Unassigned" && m.department.toLowerCase().includes("support")
      );
      return {
        kind,
        title: "Unassigned (Support Department)",
        subtitle: `${missedEvents.length} incoming missed calls in Support Department that could not be assigned to an individual agent.`,
        rowType: "missed_events",
        totalCount: missedEvents.length,
        totalAssociatedMissedEvents: missedEvents.length,
        missedEvents,
        customers: [],
        cases: [],
        outgoingAttempts: []
      };
    }
  }
}
var RECOVERY_BUCKET_MAP = {
  5: "0\u20135 min",
  10: "Above 5\u201310 min",
  15: "Above 10\u201315 min",
  20: "Above 15\u201320 min",
  25: "Above 20\u201325 min",
  30: "Above 25\u201330 min",
  60: "Above 30\u201360 min"
};
function calcPct(missed, incoming) {
  if (incoming <= 0) return null;
  return Number((missed / incoming * 100).toFixed(1));
}
function calcAvgSeconds(cases) {
  const secs = cases.filter((c) => c.classification === "Recovered" && c.recoverySeconds !== null).map((c) => c.recoverySeconds);
  if (secs.length === 0) return { count: 0, avgSeconds: null };
  return {
    count: secs.length,
    avgSeconds: Math.round(secs.reduce((s, v) => s + v, 0) / secs.length)
  };
}
function buildOverviewReportPayload(allRecords, overrides, mappings, settings, filters, nowMs = Date.now()) {
  const { cases: allCases } = buildAllMissedCallCases(
    allRecords,
    settings,
    overrides,
    nowMs,
    mappings
  );
  const dtFilters = {
    startDate: filters.startDate,
    endDate: filters.endDate,
    startTime: filters.startTime,
    endTime: filters.endTime
  };
  const filteredRecords = filterRecords(allRecords, dtFilters);
  const filteredCases = filterCases(allCases, dtFilters);
  const periodInfo = getPreviousPeriodDates(filters.startDate, filters.endDate, allRecords);
  const dayMap = /* @__PURE__ */ new Map();
  if (filters.startDate && filters.endDate) {
    const startMs = Date.parse(`${filters.startDate}T12:00:00Z`);
    const endMs = Date.parse(`${filters.endDate}T12:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      const spanDays = Math.floor((endMs - startMs) / 864e5);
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
    cases: []
  }));
  const agentTotals = /* @__PURE__ */ new Map();
  for (const name of APPROVED_AGENTS) {
    agentTotals.set(name, {
      agentName: name,
      extension: "",
      totalCalls: 0,
      totalMissedCalls: 0,
      rec5: 0,
      rec10: 0,
      rec15: 0,
      rec20: 0,
      rec25: 0,
      rec30: 0,
      rec60: 0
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
      if (leg.direction === "incoming") {
        totalIncomingAll++;
        dayEntry.incoming++;
        hourBuckets[p.hour].incoming++;
        if (leg.outcome === "missed") {
          totalMissedAll++;
          dayEntry.missed++;
          hourBuckets[p.hour].missed++;
        }
      }
      const row = agentTotals.get(leg.displayName);
      if (row) {
        row.totalCalls++;
        if (leg.extension && !row.extension) row.extension = leg.extension;
        if (leg.direction === "incoming" && leg.outcome === "missed") {
          row.totalMissedCalls++;
        }
      }
    }
  }
  for (const c of filteredCases) {
    const p = toIstParts(c.missedCallIso);
    let dayEntry = dayMap.get(p.date);
    if (!dayEntry) {
      dayEntry = { dateLabel: p.displayDate, incoming: 0, missed: 0, cases: [] };
      dayMap.set(p.date, dayEntry);
    }
    dayEntry.cases.push(c);
    hourBuckets[p.hour].cases.push(c);
    if (c.classification === "Recovered" && c.connectedBy) {
      const aRow = agentTotals.get(c.connectedBy);
      if (aRow) {
        switch (c.exclusiveBucket) {
          case "0\u20135 min":
            aRow.rec5++;
            break;
          case "Above 5\u201310 min":
            aRow.rec10++;
            break;
          case "Above 10\u201315 min":
            aRow.rec15++;
            break;
          case "Above 15\u201320 min":
            aRow.rec20++;
            break;
          case "Above 20\u201325 min":
            aRow.rec25++;
            break;
          case "Above 25\u201330 min":
            aRow.rec30++;
            break;
          case "Above 30\u201360 min":
            aRow.rec60++;
            break;
          default:
            break;
        }
      }
    }
  }
  const overallDay = Array.from(dayMap.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([dateKey, d]) => {
    const avg = calcAvgSeconds(d.cases);
    return {
      dateKey,
      dateLabel: d.dateLabel,
      totalIncomingCalls: d.incoming,
      totalMissedCalls: d.missed,
      missedPercentage: calcPct(d.missed, d.incoming),
      recoveredCount: avg.count,
      avgRecoverySeconds: avg.avgSeconds
    };
  });
  const overallHour = hourBuckets.map((h) => {
    const avg = calcAvgSeconds(h.cases);
    return {
      hourIndex: h.hourIndex,
      hourRangeLabel: h.hourRangeLabel,
      totalIncomingCalls: h.incoming,
      totalMissedCalls: h.missed,
      missedPercentage: calcPct(h.missed, h.incoming),
      recoveredCount: avg.count,
      avgRecoverySeconds: avg.avgSeconds
    };
  });
  const totalAvg = calcAvgSeconds(filteredCases);
  const overallTotal = {
    label: "OVERALL TOTAL",
    totalIncomingCalls: totalIncomingAll,
    totalMissedCalls: totalMissedAll,
    missedPercentage: calcPct(totalMissedAll, totalIncomingAll),
    recoveredCount: totalAvg.count,
    avgRecoverySeconds: totalAvg.avgSeconds
  };
  const agentRows = APPROVED_AGENTS.map((name) => agentTotals.get(name));
  const teamTotal = {
    agentName: "TEAM TOTAL",
    extension: "",
    totalCalls: agentRows.reduce((s, r) => s + r.totalCalls, 0),
    totalMissedCalls: agentRows.reduce((s, r) => s + r.totalMissedCalls, 0),
    rec5: agentRows.reduce((s, r) => s + r.rec5, 0),
    rec10: agentRows.reduce((s, r) => s + r.rec10, 0),
    rec15: agentRows.reduce((s, r) => s + r.rec15, 0),
    rec20: agentRows.reduce((s, r) => s + r.rec20, 0),
    rec25: agentRows.reduce((s, r) => s + r.rec25, 0),
    rec30: agentRows.reduce((s, r) => s + r.rec30, 0),
    rec60: agentRows.reduce((s, r) => s + r.rec60, 0)
  };
  return {
    activePeriodLabel: periodInfo.activeLabel,
    timezone: "Asia/Kolkata",
    overallDay,
    overallHour,
    overallTotal,
    agentRows,
    teamTotal
  };
}
function buildOverviewDrilldownPayload(allRecords, overrides, mappings, settings, filters, scope, params = {}, nowMs = Date.now()) {
  const { cases: allCases } = buildAllMissedCallCases(
    allRecords,
    settings,
    overrides,
    nowMs,
    mappings
  );
  const dtFilters = {
    startDate: filters.startDate,
    endDate: filters.endDate,
    startTime: filters.startTime,
    endTime: filters.endTime
  };
  const filteredRecords = filterRecords(allRecords, dtFilters);
  const filteredCases = filterCases(allCases, dtFilters);
  const toCallLegs = (opts) => {
    const out = [];
    for (const r of filteredRecords) {
      const p = toIstParts(r.timestampIso);
      if (opts.dateKey && p.date !== opts.dateKey) continue;
      if (opts.hour !== void 0 && p.hour !== opts.hour) continue;
      for (const leg of expandRecordToLegs(r, mappings)) {
        if (leg.direction !== "incoming") continue;
        if (opts.onlyMissed && leg.outcome !== "missed") continue;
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
          contactName: r.contactName || "",
          agentName: leg.displayName,
          extension: leg.extension,
          isApprovedRoster: leg.isApprovedRoster,
          department: r.department || "General",
          callEvent: r.event,
          rowStatus: r.status,
          legStatus: leg.outcome === "missed" ? "Missed" : "Received",
          durationSeconds: r.durationSeconds,
          note: r.note,
          isMultiLegRollover: leg.legCount > 1
        });
      }
    }
    return out.sort((a, b) => Date.parse(b.timestampIso) - Date.parse(a.timestampIso));
  };
  switch (scope) {
    case "day_missed": {
      const label = params.dateKey ?? "Selected Period";
      const callLegs = toCallLegs({ dateKey: params.dateKey, onlyMissed: true });
      return {
        scope,
        title: `Missed Calls \u2014 ${label}`,
        subtitle: `${callLegs.length} incoming missed call events (duplicate phone numbers preserved).`,
        rowType: "call_legs",
        totalCount: callLegs.length,
        callLegs,
        cases: []
      };
    }
    case "hour_missed": {
      const hour = Math.max(0, Math.min(23, Math.floor(params.hour ?? 0)));
      const range = formatHourRangeLabel(hour);
      const callLegs = toCallLegs({ hour, onlyMissed: true });
      return {
        scope,
        title: `Missed Calls \u2014 ${range} IST`,
        subtitle: `${callLegs.length} incoming missed call events between ${range} IST.`,
        rowType: "call_legs",
        totalCount: callLegs.length,
        callLegs,
        cases: []
      };
    }
    case "hour_calls": {
      const hour = Math.max(0, Math.min(23, Math.floor(params.hour ?? 0)));
      const range = formatHourRangeLabel(hour);
      const callLegs = toCallLegs({ hour, onlyMissed: false });
      return {
        scope,
        title: `Incoming Call Records \u2014 ${range} IST`,
        subtitle: `${callLegs.length} incoming call events (Connected + Missed) between ${range} IST.`,
        rowType: "call_legs",
        totalCount: callLegs.length,
        callLegs,
        cases: []
      };
    }
    case "agent_missed": {
      const agentName = params.agentName ?? "";
      const callLegs = toCallLegs({ agentName, onlyMissed: true });
      return {
        scope,
        title: `Missed Calls \u2014 ${agentName}`,
        subtitle: `${callLegs.length} incoming missed call events attributed to ${agentName}.`,
        rowType: "call_legs",
        totalCount: callLegs.length,
        callLegs,
        cases: []
      };
    }
    case "agent_recovered_bucket": {
      const agentName = params.agentName ?? "";
      const bucketLabel = params.bucketMinutes ? RECOVERY_BUCKET_MAP[params.bucketMinutes] : void 0;
      const cases = filteredCases.filter(
        (c) => c.classification === "Recovered" && c.connectedBy === agentName && (!bucketLabel || c.exclusiveBucket === bucketLabel)
      );
      return {
        scope,
        title: `Recovered by ${agentName}${bucketLabel ? ` (${bucketLabel})` : ""}`,
        subtitle: `${cases.length} unique customer cases recovered by ${agentName}${bucketLabel ? ` in ${bucketLabel}` : ""}.`,
        rowType: "cases",
        totalCount: cases.length,
        callLegs: [],
        cases
      };
    }
    case "day_recovered": {
      const cases = filteredCases.filter(
        (c) => c.classification === "Recovered" && (!params.dateKey || toIstParts(c.missedCallIso).date === params.dateKey)
      );
      return {
        scope,
        title: `Recovered Customers \u2014 ${params.dateKey ?? "Selected Period"}`,
        subtitle: `${cases.length} recovered customer cases contributing to average recovery time.`,
        rowType: "cases",
        totalCount: cases.length,
        callLegs: [],
        cases
      };
    }
    case "hour_recovered": {
      const hour = Math.max(0, Math.min(23, Math.floor(params.hour ?? 0)));
      const range = formatHourRangeLabel(hour);
      const cases = filteredCases.filter(
        (c) => c.classification === "Recovered" && toIstParts(c.missedCallIso).hour === hour
      );
      return {
        scope,
        title: `Recovered Customers \u2014 ${range} IST`,
        subtitle: `${cases.length} recovered customer cases whose first missed call occurred in ${range} IST.`,
        rowType: "cases",
        totalCount: cases.length,
        callLegs: [],
        cases
      };
    }
    case "total_recovered": {
      const cases = filteredCases.filter((c) => c.classification === "Recovered");
      return {
        scope,
        title: "All Recovered Customer Cases",
        subtitle: `${cases.length} recovered customer cases contributing to overall average recovery time.`,
        rowType: "cases",
        totalCount: cases.length,
        callLegs: [],
        cases
      };
    }
    case "total_missed":
    default: {
      const callLegs = toCallLegs({ onlyMissed: true });
      return {
        scope: "total_missed",
        title: "All Incoming Missed Calls",
        subtitle: `${callLegs.length} incoming missed call events in the selected period.`,
        rowType: "call_legs",
        totalCount: callLegs.length,
        callLegs,
        cases: []
      };
    }
  }
}

// server/centralEngine.ts
var APPROVED_SET = new Set(APPROVED_AGENTS);
var UNASSIGNED_LABEL = "Unassigned";
var CUMULATIVE_MINUTES = [5, 10, 15, 20, 25, 30, 60];
function canonicalSlot(leg) {
  if (leg.isApprovedRoster && APPROVED_SET.has(leg.displayName)) {
    return leg.displayName;
  }
  return UNASSIGNED_LABEL;
}
function pctOrNull(num, denom) {
  if (denom <= 0 || !Number.isFinite(num) || !Number.isFinite(denom)) return null;
  return Number((num / denom * 100).toFixed(1));
}
function avgOrNull(values) {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Math.round(sum / values.length);
}
function formatPeriodLabel(filters, records) {
  if (filters.startDate && filters.endDate) {
    if (filters.startDate === filters.endDate) return filters.startDate;
    return `${filters.startDate} to ${filters.endDate}`;
  }
  if (filters.startDate) return `From ${filters.startDate}`;
  if (filters.endDate) return `Until ${filters.endDate}`;
  if (records.length === 0) return "All Time";
  const dates = records.map((r) => toIstParts(r.timestampIso).date).filter(Boolean).sort();
  if (dates.length === 0) return "All Time";
  return dates[0] === dates[dates.length - 1] ? dates[0] : `${dates[0]} to ${dates[dates.length - 1]}`;
}
function isValidPhone(normalized) {
  return normalized.length >= 7 && normalized.length <= 15 && /^\d+$/.test(normalized);
}
function buildActivePeriodEndMs(filters, periodRecords) {
  if (filters.endDate) {
    const endTime = filters.endTime && /^\d{2}:\d{2}$/.test(filters.endTime) ? filters.endTime : "23:59";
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
function buildCentralDashboardPayload(allRecords, importBatches, agentMappings, settings, filters, nowMs = Date.now(), overrideRecoveryWindowHours) {
  const recoveryWindowHours = Math.max(
    1,
    Math.min(720, overrideRecoveryWindowHours ?? settings.observationWindowHours ?? 24)
  );
  const recoveryWindowMs = recoveryWindowHours * 36e5;
  const dateOnlyFilters = {
    startDate: filters.startDate,
    endDate: filters.endDate,
    startTime: filters.startTime,
    endTime: filters.endTime,
    department: filters.department,
    phone: filters.phone
  };
  const periodRecords = filterRecords(allRecords, dateOnlyFilters);
  const periodEndMs = buildActivePeriodEndMs(dateOnlyFilters, periodRecords);
  const nonRosterMap = /* @__PURE__ */ new Map();
  const extensionByAgent = /* @__PURE__ */ new Map();
  const periodLegs = [];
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
        displayTime: parts.displayTime
      });
    }
  }
  periodLegs.sort((a, b) => a.tsMs - b.tsMs || a.leg.legIndex - b.leg.legIndex);
  const connectedByPhone = /* @__PURE__ */ new Map();
  for (const r of allRecords) {
    const phone = normalizePhone(r.phoneNormalized || r.phoneRaw);
    if (!phone) continue;
    const tsMs = Date.parse(r.timestampIso);
    if (!Number.isFinite(tsMs)) continue;
    const legs = expandRecordToLegs(r, agentMappings);
    const connectedLeg = legs.find(
      (l) => l.outcome === "received" || l.outcome === "connected"
    );
    if (connectedLeg || !legs.length && isConnectedEvent(r)) {
      const slot = connectedLeg ? canonicalSlot(connectedLeg) : UNASSIGNED_LABEL;
      const list = connectedByPhone.get(phone) ?? [];
      list.push({
        tsMs,
        iso: r.timestampIso,
        agentSlot: slot,
        rawAgent: connectedLeg?.displayName ?? UNASSIGNED_LABEL,
        record: r
      });
      connectedByPhone.set(phone, list);
    }
  }
  for (const list of connectedByPhone.values()) {
    list.sort((a, b) => a.tsMs - b.tsMs);
  }
  const eventWiseTotalCalls = periodLegs.length;
  const incomingLegs = periodLegs.filter((e) => e.leg.direction === "incoming");
  const incomingMissedLegs = incomingLegs.filter((e) => e.leg.outcome === "missed");
  const eventWiseMissedCalls = incomingMissedLegs.length;
  const eventWiseConnectedLegs = periodLegs.filter(
    (e) => e.leg.outcome === "received" || e.leg.outcome === "connected"
  ).length;
  const eventWiseUnsuccessfulLegs = periodLegs.filter(
    (e) => e.leg.outcome === "missed" || e.leg.outcome === "unsuccessful"
  ).length;
  const uniqueCustomerEarliest = /* @__PURE__ */ new Map();
  for (const entry of periodLegs) {
    if (!entry.phone) continue;
    if (!uniqueCustomerEarliest.has(entry.phone)) {
      uniqueCustomerEarliest.set(entry.phone, entry);
    }
  }
  const totalUniqueCustomers = uniqueCustomerEarliest.size;
  const uniqueMissedMap = /* @__PURE__ */ new Map();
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
  const customerOutcomes = [];
  let recoveredUnique = 0;
  let lostUnique = 0;
  let pendingWithinWindow = 0;
  let postPeriodRecoveredCount = 0;
  const recoverySecondsList = [];
  for (const [phone, info] of uniqueMissedMap.entries()) {
    const firstMissedMs = info.earliest.tsMs;
    const phoneDisplay = formatPhoneDisplay(phone, info.earliest.leg.record.phoneRaw);
    const firstMissedLabel = `${info.earliest.dateLabel} \xB7 ${info.earliest.displayTime}`;
    const candidates = connectedByPhone.get(phone) ?? [];
    const match = candidates.find((c) => c.tsMs > firstMissedMs);
    const isRecovered = Boolean(match);
    const recoverySeconds = match ? Math.max(0, Math.round((match.tsMs - firstMissedMs) / 1e3)) : null;
    const recoveredAfterPeriod = match ? match.tsMs > periodEndMs : false;
    const withinOpenWindow = !isRecovered && nowMs - firstMissedMs < recoveryWindowMs;
    if (isRecovered) {
      recoveredUnique++;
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
      missedCallAgent: info.earliest.slot,
      recoveryAgent: match ? match.agentSlot : null,
      firstMissedIso: info.earliest.leg.record.timestampIso,
      firstMissedLabel,
      firstMissedMs,
      dateKey: info.earliest.dateKey,
      hourIndex: info.earliest.hourIndex,
      missedEventsCount: info.missedEventsCount,
      firstConnectedIso: match ? match.iso : null,
      firstConnectedLabel: match ? `${toIstParts(match.iso).displayDate} \xB7 ${toIstParts(match.iso).displayTime}` : null,
      recoverySeconds,
      status: isRecovered ? "Recovered" : "Lost",
      withinOpenWindow,
      recoveredAfterPeriod
    });
  }
  customerOutcomes.sort((a, b) => b.firstMissedMs - a.firstMissedMs);
  const uniqueConnectedInPeriod = /* @__PURE__ */ new Set();
  for (const e of periodLegs) {
    if (e.phone && (e.leg.outcome === "received" || e.leg.outcome === "connected")) {
      uniqueConnectedInPeriod.add(e.phone);
    }
  }
  const comparisonRows = [
    {
      metric: "Total Calls",
      eventWise: eventWiseTotalCalls,
      actualUnique: totalUniqueCustomers,
      note: "All qualifying call legs vs distinct normalized phone numbers"
    },
    {
      metric: "Missed Calls",
      eventWise: eventWiseMissedCalls,
      actualUnique: actualUniqueMissed,
      note: "Every incoming missed event vs unique customers who missed a call"
    },
    {
      metric: "Recovered",
      eventWise: eventWiseConnectedLegs,
      actualUnique: recoveredUnique,
      note: "Connected/received call legs vs unique missed customers subsequently connected"
    },
    {
      metric: "Lost",
      eventWise: eventWiseUnsuccessfulLegs,
      actualUnique: lostUnique,
      note: "Unsuccessful call legs vs unique missed customers not yet connected"
    }
  ];
  const allSlots = [...APPROVED_AGENTS, UNASSIGNED_LABEL];
  const agentEvents = /* @__PURE__ */ new Map();
  const agentMissedEvents = /* @__PURE__ */ new Map();
  const agentUniqueCust = /* @__PURE__ */ new Map();
  const agentUniqueMissed = /* @__PURE__ */ new Map();
  const agentRecoveredUnique = /* @__PURE__ */ new Map();
  const agentLostUnique = /* @__PURE__ */ new Map();
  const agentPendingWindow = /* @__PURE__ */ new Map();
  const agentRecoveryTimes = /* @__PURE__ */ new Map();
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
    if (e.leg.direction === "incoming" && e.leg.outcome === "missed") {
      agentMissedEvents.set(e.slot, (agentMissedEvents.get(e.slot) ?? 0) + 1);
    }
  }
  for (const entry of uniqueCustomerEarliest.values()) {
    agentUniqueCust.set(entry.slot, (agentUniqueCust.get(entry.slot) ?? 0) + 1);
  }
  for (const co of customerOutcomes) {
    agentUniqueMissed.set(co.primaryAgent, (agentUniqueMissed.get(co.primaryAgent) ?? 0) + 1);
    if (co.status === "Recovered") {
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
  const agentReconciliationRows = allSlots.map((slot) => {
    const uniqMissed = agentUniqueMissed.get(slot) ?? 0;
    const recUniq = agentRecoveredUnique.get(slot) ?? 0;
    return {
      agentName: slot,
      extension: extensionByAgent.get(slot) ?? "",
      isUnassignedRow: slot === UNASSIGNED_LABEL,
      totalCallEvents: agentEvents.get(slot) ?? 0,
      totalUniqueCustomers: agentUniqueCust.get(slot) ?? 0,
      eventWiseMissedCalls: agentMissedEvents.get(slot) ?? 0,
      actualUniqueMissedCustomers: uniqMissed,
      recoveredUniqueCustomers: recUniq,
      lostUniqueCustomers: agentLostUnique.get(slot) ?? 0,
      pendingWithinWindow: agentPendingWindow.get(slot) ?? 0,
      avgRecoverySeconds: avgOrNull(agentRecoveryTimes.get(slot) ?? []),
      recoveryRatePct: pctOrNull(recUniq, uniqMissed)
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
  const agentReconciliationTotal = {
    agentName: "TEAM TOTAL",
    extension: "",
    isUnassignedRow: false,
    totalCallEvents: sumAgentEvents,
    totalUniqueCustomers: sumAgentUniqueCust,
    eventWiseMissedCalls: sumAgentEventMissed,
    actualUniqueMissedCustomers: sumAgentUniqueMissed,
    recoveredUniqueCustomers: sumAgentRecovered,
    lostUniqueCustomers: sumAgentLost,
    pendingWithinWindow,
    avgRecoverySeconds: avgOrNull(recoverySecondsList),
    recoveryRatePct: pctOrNull(sumAgentRecovered, sumAgentUniqueMissed)
  };
  const recAgentMap = /* @__PURE__ */ new Map();
  const recAgentTimes = /* @__PURE__ */ new Map();
  for (const slot of allSlots) {
    recAgentMap.set(slot, {
      agentName: slot,
      extension: extensionByAgent.get(slot) ?? "",
      isUnassignedRow: slot === UNASSIGNED_LABEL,
      missedCustomersOwned: 0,
      recoveredAsMissedOwner: 0,
      recoveredAsRecoveryAgent: 0,
      avgRecoverySecondsAsRecoveryAgent: null,
      rec5: 0,
      rec10: 0,
      rec15: 0,
      rec20: 0,
      rec25: 0,
      rec30: 0,
      rec60: 0,
      recAbove60: 0
    });
    recAgentTimes.set(slot, []);
  }
  const pairCounts = /* @__PURE__ */ new Map();
  const cumBucketCounts = /* @__PURE__ */ new Map();
  for (const m of CUMULATIVE_MINUTES) cumBucketCounts.set(m, 0);
  let above60Count = 0;
  for (const co of customerOutcomes) {
    const ownerRow = recAgentMap.get(co.missedCallAgent);
    if (ownerRow) {
      ownerRow.missedCustomersOwned++;
      if (co.status === "Recovered") ownerRow.recoveredAsMissedOwner++;
    }
    if (co.status === "Recovered" && co.recoveryAgent && co.recoverySeconds !== null) {
      const minutes = co.recoverySeconds / 60;
      const recRow = recAgentMap.get(co.recoveryAgent);
      if (recRow) {
        recRow.recoveredAsRecoveryAgent++;
        recAgentTimes.get(co.recoveryAgent)?.push(co.recoverySeconds);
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
      const pairKey = `${co.missedCallAgent}||${co.recoveryAgent}`;
      const existingPair = pairCounts.get(pairKey) ?? {
        missed: co.missedCallAgent,
        recovery: co.recoveryAgent,
        times: [],
        count: 0
      };
      existingPair.count++;
      existingPair.times.push(co.recoverySeconds);
      pairCounts.set(pairKey, existingPair);
    }
  }
  const recoveryAgentRows = allSlots.map((slot) => {
    const row = recAgentMap.get(slot);
    return {
      ...row,
      avgRecoverySecondsAsRecoveryAgent: avgOrNull(recAgentTimes.get(slot) ?? [])
    };
  });
  const recoveryAgentTotal = {
    agentName: "TEAM TOTAL",
    extension: "",
    isUnassignedRow: false,
    missedCustomersOwned: recoveryAgentRows.reduce((s, r) => s + r.missedCustomersOwned, 0),
    recoveredAsMissedOwner: recoveryAgentRows.reduce((s, r) => s + r.recoveredAsMissedOwner, 0),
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
    recAbove60: recoveryAgentRows.reduce((s, r) => s + r.recAbove60, 0)
  };
  const crossAgentPairs = [...pairCounts.values()].map((p) => ({
    missedCallAgent: p.missed,
    recoveryAgent: p.recovery,
    count: p.count,
    avgRecoverySeconds: avgOrNull(p.times)
  })).sort((a, b) => b.count - a.count).slice(0, 40);
  const dayStats = /* @__PURE__ */ new Map();
  const hourStats = Array.from({ length: 24 }, (_, hourIndex) => ({
    hourIndex,
    hourRangeLabel: formatHourRangeLabel(hourIndex),
    incoming: 0,
    missed: 0,
    recTimes: []
  }));
  for (const e of incomingLegs) {
    const ds = dayStats.get(e.dateKey) ?? {
      label: e.dateLabel,
      incoming: 0,
      missed: 0,
      recTimes: []
    };
    ds.incoming++;
    if (e.leg.outcome === "missed") ds.missed++;
    dayStats.set(e.dateKey, ds);
    hourStats[e.hourIndex].incoming++;
    if (e.leg.outcome === "missed") hourStats[e.hourIndex].missed++;
  }
  for (const co of customerOutcomes) {
    if (co.status === "Recovered" && co.recoverySeconds !== null) {
      const ds = dayStats.get(co.dateKey);
      if (ds) ds.recTimes.push(co.recoverySeconds);
      hourStats[co.hourIndex].recTimes.push(co.recoverySeconds);
    }
  }
  const overallDay = [...dayStats.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([dateKey, d]) => ({
    dateKey,
    dateLabel: d.label,
    totalIncomingCalls: d.incoming,
    totalMissedCalls: d.missed,
    missedPercentage: pctOrNull(d.missed, d.incoming),
    recoveredCount: d.recTimes.length,
    avgRecoverySeconds: avgOrNull(d.recTimes)
  }));
  const overallHour = hourStats.map((h) => ({
    hourIndex: h.hourIndex,
    hourRangeLabel: h.hourRangeLabel,
    totalIncomingCalls: h.incoming,
    totalMissedCalls: h.missed,
    missedPercentage: pctOrNull(h.missed, h.incoming),
    recoveredCount: h.recTimes.length,
    avgRecoverySeconds: avgOrNull(h.recTimes)
  }));
  const dailyTotalIncoming = overallDay.reduce((s, d) => s + d.totalIncomingCalls, 0);
  const dailyTotalMissed = overallDay.reduce((s, d) => s + d.totalMissedCalls, 0);
  const dailyTotalRecovered = overallDay.reduce((s, d) => s + d.recoveredCount, 0);
  const hourlyTotalIncoming = overallHour.reduce((s, h) => s + h.totalIncomingCalls, 0);
  const hourlyTotalMissed = overallHour.reduce((s, h) => s + h.totalMissedCalls, 0);
  const hourlyTotalRecovered = overallHour.reduce((s, h) => s + h.recoveredCount, 0);
  const dailyTotalsMatchHourly = dailyTotalIncoming === hourlyTotalIncoming && dailyTotalMissed === hourlyTotalMissed && dailyTotalRecovered === hourlyTotalRecovered;
  const overallTotal = {
    label: "OVERALL TOTAL",
    totalIncomingCalls: dailyTotalIncoming,
    totalMissedCalls: dailyTotalMissed,
    missedPercentage: pctOrNull(dailyTotalMissed, dailyTotalIncoming),
    recoveredCount: dailyTotalRecovered,
    avgRecoverySeconds: avgOrNull(recoverySecondsList)
  };
  const reconciliationChecks = [
    {
      id: "total_call_events",
      label: "Total Call Events = Sum(21 Agents) + Unassigned",
      expected: eventWiseTotalCalls,
      actual: sumAgentEvents,
      delta: sumAgentEvents - eventWiseTotalCalls,
      passed: sumAgentEvents === eventWiseTotalCalls,
      detail: "Every incoming and outgoing call leg attributed to one row."
    },
    {
      id: "total_unique_customers",
      label: "Total Unique Customers = Sum(21 Agents) + Unassigned",
      expected: totalUniqueCustomers,
      actual: sumAgentUniqueCust,
      delta: sumAgentUniqueCust - totalUniqueCustomers,
      passed: sumAgentUniqueCust === totalUniqueCustomers,
      detail: "Each normalized phone number attributed to its earliest event agent."
    },
    {
      id: "event_wise_missed",
      label: "Event-wise Missed = Sum(21 Agents) + Unassigned",
      expected: eventWiseMissedCalls,
      actual: sumAgentEventMissed,
      delta: sumAgentEventMissed - eventWiseMissedCalls,
      passed: sumAgentEventMissed === eventWiseMissedCalls,
      detail: "Every incoming missed event counted without deduplication."
    },
    {
      id: "actual_unique_missed",
      label: "Actual Unique Missed = Sum(21 Agents) + Unassigned",
      expected: actualUniqueMissed,
      actual: sumAgentUniqueMissed,
      delta: sumAgentUniqueMissed - actualUniqueMissed,
      passed: sumAgentUniqueMissed === actualUniqueMissed,
      detail: "Each missed customer assigned once to their earliest missed event agent."
    },
    {
      id: "unique_outcome_balance",
      label: "Recovered Unique + Lost Unique = Actual Unique Missed",
      expected: actualUniqueMissed,
      actual: recoveredUnique + lostUnique,
      delta: recoveredUnique + lostUnique - actualUniqueMissed,
      passed: recoveredUnique + lostUnique === actualUniqueMissed,
      detail: `Includes ${pendingWithinWindow} customer(s) still within the ${recoveryWindowHours}h recovery window.`
    },
    {
      id: "recovery_agent_credit_balance",
      label: "Sum(Recovery Agent Credits) = Recovered Unique",
      expected: recoveredUnique,
      actual: recoveryAgentTotal.recoveredAsRecoveryAgent,
      delta: recoveryAgentTotal.recoveredAsRecoveryAgent - recoveredUnique,
      passed: recoveryAgentTotal.recoveredAsRecoveryAgent === recoveredUnique,
      detail: "Each recovered unique customer credits exactly one Recovery Agent."
    },
    {
      id: "daily_vs_hourly",
      label: "Daily Totals = Hourly Totals (Incoming, Missed & Recovered)",
      expected: dailyTotalIncoming + dailyTotalMissed + dailyTotalRecovered,
      actual: hourlyTotalIncoming + hourlyTotalMissed + hourlyTotalRecovered,
      delta: hourlyTotalIncoming + hourlyTotalMissed + hourlyTotalRecovered - (dailyTotalIncoming + dailyTotalMissed + dailyTotalRecovered),
      passed: dailyTotalsMatchHourly,
      detail: `Daily (${dailyTotalIncoming}/${dailyTotalMissed}/${dailyTotalRecovered}) vs Hourly (${hourlyTotalIncoming}/${hourlyTotalMissed}/${hourlyTotalRecovered}).`
    }
  ];
  const missingPhoneRecords = [];
  const invalidPhoneRecords = [];
  const missingTimestampRecords = [];
  const invalidDirectionRecords = [];
  const noExplicitUidRecords = [];
  const unassignedAgentRecords = [];
  const unknownAgentRecords = [];
  const uidCounts = /* @__PURE__ */ new Map();
  const statusByPhoneTs = /* @__PURE__ */ new Map();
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
    const looksIncoming = dirRaw.includes("in") || dirRaw.includes("miss") || r.sourceKind === "missed_call_detail";
    const looksOutgoing = dirRaw.includes("out") || dirRaw.includes("callback") || dirRaw.includes("dial");
    if (!looksIncoming && !looksOutgoing) {
      invalidDirectionRecords.push(`${r.uid} (${r.callType || r.event || "blank"})`);
    }
    if (!r.uid || r.uid.startsWith("SYNTH-") || r.uid.startsWith("GEN-") || r.uid.startsWith("AUTO-")) {
      noExplicitUidRecords.push(r.uid || "(empty)");
    }
    uidCounts.set(r.uid, (uidCounts.get(r.uid) ?? 0) + 1);
    if (norm && Number.isFinite(tsMs)) {
      const key = `${norm}::${Math.floor(tsMs / 1e3)}`;
      const bucket = statusByPhoneTs.get(key) ?? /* @__PURE__ */ new Set();
      const isConn = isConnectedEvent(r);
      const isMiss = isMissedCallEvent(r);
      if (isConn) bucket.add("connected");
      else if (isMiss) bucket.add("missed");
      else if (isOutgoingCallEvent(r)) bucket.add("outgoing_unsuccessful");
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
  const duplicateEventIds = [...uidCounts.entries()].filter(([, count]) => count > 1).map(([uid, count]) => `${uid} (\xD7${count})`);
  const conflictingStatuses = [...statusByPhoneTs.entries()].filter(([, set]) => set.size > 1).map(([key, set]) => `${key.split("::")[0]} (${[...set].join(" vs ")})`);
  const makeDiag = (id, label, list, severityWhenNonZero, detail) => ({
    id,
    label,
    count: list.length,
    severity: list.length === 0 ? "ok" : severityWhenNonZero,
    detail,
    samples: list.slice(0, 6)
  });
  const dataQualityDiagnostics = [
    makeDiag(
      "missing_phone",
      "Missing Phone Numbers",
      missingPhoneRecords,
      "error",
      "Call records with empty raw and normalized phone fields."
    ),
    makeDiag(
      "invalid_phone",
      "Invalid Phone Numbers",
      invalidPhoneRecords,
      "warning",
      "Normalized phone numbers outside 7\u201315 numeric digits."
    ),
    makeDiag(
      "unknown_agents",
      "Unknown / Unmapped Agents",
      unknownAgentRecords,
      "warning",
      "Named agents not in the 21 approved roster; grouped under Unassigned."
    ),
    makeDiag(
      "unassigned_records",
      "Unassigned Records",
      unassignedAgentRecords,
      "warning",
      "Call legs with no agent listed in MyOperator User Detail."
    ),
    makeDiag(
      "duplicate_uids",
      "Duplicate Event IDs (UID)",
      duplicateEventIds,
      "error",
      "Records sharing identical UID inside the selected period."
    ),
    makeDiag(
      "conflicting_statuses",
      "Conflicting Call Statuses",
      conflictingStatuses,
      "warning",
      "Same phone number and second having conflicting call outcomes."
    ),
    makeDiag(
      "missing_timestamps",
      "Missing / Invalid Timestamps",
      missingTimestampRecords,
      "error",
      "Records lacking a valid ISO timestamp."
    ),
    makeDiag(
      "invalid_direction",
      "Invalid / Unclear Call Direction",
      invalidDirectionRecords,
      "warning",
      "Records whose event/type cannot be classified as incoming or outgoing."
    ),
    makeDiag(
      "no_explicit_uid",
      "Records Without Explicit UID",
      noExplicitUidRecords,
      "warning",
      "Rows that required a generated/synthetic UID during import."
    )
  ];
  const nonRosterAgentNames = [...nonRosterMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  const hasSampleData = importBatches.some((b) => b.fileType === "sample_seed");
  return {
    activePeriodLabel: formatPeriodLabel(dateOnlyFilters, periodRecords),
    timezone: "Asia/Kolkata",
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
          pct: pctOrNull(count, actualUniqueMissed)
        };
      }),
      above60Count,
      above60Pct: pctOrNull(above60Count, actualUniqueMissed)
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
      recoveryAgent: c.recoveryAgent,
      firstMissedIso: c.firstMissedIso,
      firstMissedLabel: c.firstMissedLabel,
      missedEventsCount: c.missedEventsCount,
      firstConnectedIso: c.firstConnectedIso,
      firstConnectedLabel: c.firstConnectedLabel,
      recoverySeconds: c.recoverySeconds,
      status: c.status,
      withinOpenWindow: c.withinOpenWindow,
      recoveredAfterPeriod: c.recoveredAfterPeriod
    })),
    hasSampleData
  };
}

// server/db.ts
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
var DEFAULT_SETTINGS = {
  slaThresholdMinutes: 5,
  observationWindowHours: 24,
  minSampleForRanking: 5,
  defaultDateRange: "last30",
  timezone: "Asia/Kolkata",
  retentionDays: 730,
  departments: [...DEFAULT_DEPARTMENTS],
  scoreWeights: {
    recoveryRate: 40,
    slaCompliance: 30,
    fastRecovery: 20,
    lowLostRate: 10
  },
  updatedAt: (/* @__PURE__ */ new Date()).toISOString()
};
var DATA_DIR = path.resolve(process.cwd(), "data");
var STORE_PATH = path.resolve(DATA_DIR, "pulseline-store.json");
var pgPool = null;
var pgInitialized = false;
var memoryStore = null;
function isPostgresConfigured() {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}
function getPool() {
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 12,
      idleTimeoutMillis: 3e4,
      connectionTimeoutMillis: 1e4
    });
  }
  return pgPool;
}
async function checkDatabaseHealth() {
  const started = Date.now();
  if (isPostgresConfigured()) {
    try {
      const pool = getPool();
      await pool.query("SELECT 1");
      return { mode: "postgres", ok: true, latencyMs: Date.now() - started };
    } catch {
      return { mode: "postgres", ok: false, latencyMs: Date.now() - started };
    }
  }
  return { mode: "local", ok: true, latencyMs: Date.now() - started };
}
async function ensurePostgresSchema() {
  if (pgInitialized) return;
  const migrationUrl = (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "").trim();
  const useSeparatePool = Boolean(process.env.DATABASE_URL_UNPOOLED && process.env.DATABASE_URL_UNPOOLED.trim()) && migrationUrl !== (process.env.DATABASE_URL || "").trim();
  const pool = useSeparatePool ? new Pool({
    connectionString: migrationUrl,
    max: 2,
    idleTimeoutMillis: 1e4,
    connectionTimeoutMillis: 1e4
  }) : getPool();
  try {
    const migration001 = path.resolve(process.cwd(), "server/migrations/001_initial_schema.sql");
    if (fs.existsSync(migration001)) {
      await pool.query(fs.readFileSync(migration001, "utf-8"));
    }
    const migration002 = path.resolve(
      process.cwd(),
      "server/migrations/002_batch_protection_and_diagnostics.sql"
    );
    if (fs.existsSync(migration002)) {
      await pool.query(fs.readFileSync(migration002, "utf-8"));
    }
    for (let i = 0; i < APPROVED_AGENTS.length; i++) {
      const name = APPROVED_AGENTS[i];
      await pool.query(
        `INSERT INTO agents (agent_name, department, is_active, sort_order)
         VALUES ($1, $2, TRUE, $3)
         ON CONFLICT (agent_name) DO NOTHING`,
        [name, inferDefaultDepartment(name), i + 1]
      );
    }
    pgInitialized = true;
  } finally {
    if (useSeparatePool) {
      await pool.end();
    }
  }
}
function inferDefaultDepartment(agentName) {
  const lower = agentName.toLowerCase();
  if (lower.includes("night")) return "Night Shift";
  if (lower.includes("emergency")) return "Emergency";
  if (lower.includes("ipd")) return "IPD";
  if (lower.includes("hyderabad")) return "Hyderabad";
  if (lower.includes("gk landline") || lower.includes("patient care")) return "Reception";
  return "OPD";
}
function loadLocalStore() {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, "utf-8");
      const parsed = JSON.parse(raw);
      memoryStore = {
        settings: {
          ...DEFAULT_SETTINGS,
          ...parsed.settings ?? {},
          scoreWeights: {
            ...DEFAULT_SETTINGS.scoreWeights,
            ...parsed.settings?.scoreWeights ?? {}
          }
        },
        callRecords: Array.isArray(parsed.callRecords) ? parsed.callRecords : [],
        importBatches: Array.isArray(parsed.importBatches) ? parsed.importBatches : [],
        leadOverrides: Array.isArray(parsed.leadOverrides) ? parsed.leadOverrides : [],
        leadAuditLog: Array.isArray(parsed.leadAuditLog) ? parsed.leadAuditLog : [],
        agentMappings: Array.isArray(parsed.agentMappings) ? parsed.agentMappings : [],
        adminPasswordHash: typeof parsed.adminPasswordHash === "string" ? parsed.adminPasswordHash : null
      };
      return memoryStore;
    }
  } catch (err) {
    console.error("Failed to read local store, initializing clean store:", err);
  }
  memoryStore = {
    settings: { ...DEFAULT_SETTINGS },
    callRecords: [],
    importBatches: [],
    leadOverrides: [],
    leadAuditLog: [],
    agentMappings: [],
    adminPasswordHash: null
  };
  return memoryStore;
}
function persistLocalStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store), "utf-8");
  fs.renameSync(tmpPath, STORE_PATH);
}
async function getAllDataSnapshot() {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const [settingsRes, agentsRes, recordsRes, batchesRes, notesRes, auditRes, mappingsRes] = await Promise.all([
      pool.query("SELECT * FROM settings WHERE id = 1"),
      pool.query("SELECT id, agent_name FROM agents"),
      pool.query("SELECT * FROM call_records ORDER BY timestamp DESC"),
      pool.query("SELECT * FROM import_batches ORDER BY imported_at DESC"),
      pool.query("SELECT DISTINCT ON (case_key) case_key, follow_up_status, note, updated_by, created_at FROM lead_notes ORDER BY case_key, created_at DESC"),
      pool.query("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500"),
      pool.query("SELECT aa.raw_agent_name, a.agent_name, aa.created_at FROM agent_aliases aa JOIN agents a ON a.id = aa.agent_id ORDER BY aa.created_at DESC")
    ]);
    const agentById = /* @__PURE__ */ new Map();
    for (const a of agentsRes.rows) {
      agentById.set(Number(a.id), String(a.agent_name));
    }
    const s = settingsRes.rows[0];
    const settings = s ? {
      slaThresholdMinutes: Number(s.sla_threshold_minutes),
      observationWindowHours: Number(s.observation_window_hours),
      minSampleForRanking: Number(s.min_sample_for_ranking),
      defaultDateRange: String(s.default_date_range ?? "last30"),
      timezone: String(s.timezone ?? "Asia/Kolkata"),
      retentionDays: Number(s.retention_days ?? 730),
      departments: Array.isArray(s.departments_json) ? s.departments_json : [...DEFAULT_DEPARTMENTS],
      scoreWeights: s.score_weights_json && typeof s.score_weights_json === "object" ? { ...DEFAULT_SETTINGS.scoreWeights, ...s.score_weights_json } : { ...DEFAULT_SETTINGS.scoreWeights },
      updatedAt: new Date(s.updated_at).toISOString()
    } : { ...DEFAULT_SETTINGS };
    const callRecords = recordsRes.rows.map((r) => {
      const canonical = r.agent_id ? agentById.get(Number(r.agent_id)) ?? null : null;
      return {
        uid: String(r.uid),
        importBatchId: r.import_batch_id ? String(r.import_batch_id) : null,
        event: String(r.event),
        callType: String(r.call_type),
        status: String(r.status),
        phoneRaw: String(r.phone_number),
        phoneNormalized: String(r.normalized_phone_number),
        contactName: String(r.contact_name ?? ""),
        country: String(r.country ?? "India"),
        state: String(r.state ?? ""),
        durationSeconds: Number(r.duration_seconds ?? 0),
        billableSeconds: Number(r.billable_seconds ?? 0),
        pulseCount: Number(r.pulse_count ?? 0),
        timestampIso: new Date(r.timestamp).toISOString(),
        userDetail: String(r.user_detail ?? ""),
        agentRaw: String(r.agent_name_raw ?? ""),
        agentCanonical: canonical,
        isUnmappedAgent: !canonical && Boolean(String(r.agent_name_raw ?? "").trim()),
        department: String(r.department ?? "General"),
        logSource: String(r.log_source ?? "MyOperator"),
        note: String(r.any_note ?? ""),
        sourceKind: r.source_kind === "missed_call_detail" ? "missed_call_detail" : "call_record",
        leadOwnerRaw: String(r.lead_owner_raw ?? ""),
        connectedDateIso: r.connected_date_iso ? new Date(r.connected_date_iso).toISOString() : null,
        connectedStatusRaw: String(r.connected_status_raw ?? ""),
        connectedByRaw: String(r.connected_by_raw ?? ""),
        createdAt: new Date(r.created_at).toISOString()
      };
    });
    const importBatches = batchesRes.rows.map((b) => ({
      id: String(b.id),
      fileName: String(b.file_name),
      fileType: b.file_type,
      format: b.format,
      totalRows: Number(b.total_records),
      validRows: Number(b.valid_records ?? b.successful_records ?? 0),
      importedRows: Number(b.successful_records),
      duplicateRows: Number(b.duplicate_records),
      invalidRows: Number(b.invalid_records ?? 0),
      rejectedRows: Number(b.rejected_records ?? b.invalid_records ?? 0),
      failedRows: Number(b.failed_records),
      status: b.import_status ?? "completed",
      fileFingerprint: b.file_fingerprint ? String(b.file_fingerprint) : null,
      unmappedAgents: Array.isArray(b.unmapped_agents_json) ? b.unmapped_agents_json : [],
      columnMapping: b.column_mapping_json && typeof b.column_mapping_json === "object" ? b.column_mapping_json : {},
      notes: String(b.notes ?? ""),
      createdAt: new Date(b.imported_at).toISOString()
    }));
    const leadOverrides = notesRes.rows.map((o) => ({
      caseKey: String(o.case_key),
      followUpStatus: o.follow_up_status,
      notes: String(o.note ?? ""),
      updatedBy: String(o.updated_by ?? "MIS Operator"),
      updatedAt: new Date(o.created_at).toISOString()
    }));
    const leadAuditLog = auditRes.rows.map((a) => ({
      id: String(a.id),
      caseKey: String(a.record_id),
      phoneNormalized: String(a.phone_normalized ?? ""),
      action: String(a.action_type),
      previousStatus: a.previous_value ? String(a.previous_value) : null,
      newStatus: a.new_value ? String(a.new_value) : null,
      previousNotes: null,
      newNotes: null,
      updatedBy: String(a.updated_by ?? "MIS Operator"),
      createdAt: new Date(a.created_at).toISOString()
    }));
    const agentMappings = mappingsRes.rows.map((m) => ({
      rawName: String(m.raw_agent_name),
      canonicalAgent: String(m.agent_name),
      createdAt: new Date(m.created_at).toISOString()
    }));
    return { settings, callRecords, importBatches, leadOverrides, leadAuditLog, agentMappings };
  }
  return loadLocalStore();
}
async function insertCallRecordsIdempotent(batch, records) {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const agentsRes = await client.query("SELECT id, agent_name FROM agents");
      const agentIdMap = /* @__PURE__ */ new Map();
      for (const a of agentsRes.rows) {
        agentIdMap.set(String(a.agent_name).toLowerCase(), Number(a.id));
      }
      await client.query(
        `INSERT INTO import_batches
          (id, file_name, file_type, format, total_records, valid_records, successful_records, duplicate_records, invalid_records, rejected_records, failed_records, import_status, file_fingerprint, unmapped_agents_json, column_mapping_json, notes, imported_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,0,0,$7,$8,$9,'processing',$10,$11::jsonb,$12::jsonb,$13,$14,NOW())`,
        [
          batch.id,
          batch.fileName,
          batch.fileType,
          batch.format,
          batch.totalRows,
          batch.validRows ?? records.length,
          batch.invalidRows,
          batch.rejectedRows ?? batch.invalidRows,
          batch.failedRows,
          batch.fileFingerprint ?? null,
          JSON.stringify(batch.unmappedAgents),
          JSON.stringify(batch.columnMapping),
          batch.notes,
          batch.createdAt
        ]
      );
      let imported2 = 0;
      let duplicates2 = 0;
      for (const r of records) {
        const agentId = r.agentCanonical ? agentIdMap.get(r.agentCanonical.toLowerCase()) ?? null : null;
        const res = await client.query(
          `INSERT INTO call_records
            (uid, event, call_type, status, phone_number, normalized_phone_number, contact_name, country, state, agent_id, agent_name_raw, user_detail, department, duration_seconds, billable_seconds, pulse_count, timestamp, log_source, any_note, source_kind, lead_owner_raw, connected_date_iso, connected_status_raw, connected_by_raw, import_batch_id, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
           ON CONFLICT (uid) DO NOTHING`,
          [
            r.uid,
            r.event,
            r.callType,
            r.status,
            r.phoneRaw,
            r.phoneNormalized,
            r.contactName,
            r.country,
            r.state,
            agentId,
            r.agentRaw,
            r.userDetail,
            r.department,
            r.durationSeconds,
            r.billableSeconds ?? r.durationSeconds,
            r.pulseCount ?? (r.durationSeconds > 0 ? Math.ceil(r.durationSeconds / 60) : 0),
            r.timestampIso,
            r.logSource,
            r.note,
            r.sourceKind,
            r.leadOwnerRaw,
            r.connectedDateIso,
            r.connectedStatusRaw,
            r.connectedByRaw,
            r.importBatchId,
            r.createdAt
          ]
        );
        if ((res.rowCount ?? 0) > 0) imported2++;
        else duplicates2++;
      }
      await client.query(
        `UPDATE import_batches
         SET successful_records = $2,
             duplicate_records = $3,
             import_status = 'completed',
             updated_at = NOW()
         WHERE id = $1`,
        [batch.id, imported2, batch.duplicateRows + duplicates2]
      );
      await client.query("COMMIT");
      return { imported: imported2, duplicates: duplicates2 };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
  const store = loadLocalStore();
  const existingUids = new Set(store.callRecords.map((r) => r.uid));
  let imported = 0;
  let duplicates = 0;
  for (const r of records) {
    if (existingUids.has(r.uid)) {
      duplicates++;
      continue;
    }
    existingUids.add(r.uid);
    store.callRecords.push({
      ...r,
      billableSeconds: r.billableSeconds ?? r.durationSeconds,
      pulseCount: r.pulseCount ?? (r.durationSeconds > 0 ? Math.ceil(r.durationSeconds / 60) : 0)
    });
    imported++;
  }
  store.importBatches.unshift({
    ...batch,
    importedRows: imported,
    duplicateRows: batch.duplicateRows + duplicates
  });
  persistLocalStore(store);
  return { imported, duplicates };
}
async function updateSettings(partial) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const current = (await getAllDataSnapshot()).settings;
    const next = {
      slaThresholdMinutes: partial.slaThresholdMinutes ?? current.slaThresholdMinutes,
      observationWindowHours: partial.observationWindowHours ?? current.observationWindowHours,
      minSampleForRanking: partial.minSampleForRanking ?? current.minSampleForRanking,
      defaultDateRange: partial.defaultDateRange ?? current.defaultDateRange,
      timezone: "Asia/Kolkata",
      retentionDays: partial.retentionDays ?? current.retentionDays,
      departments: partial.departments ?? current.departments,
      scoreWeights: partial.scoreWeights ?? current.scoreWeights,
      updatedAt: now
    };
    await pool.query(
      `UPDATE settings
       SET sla_threshold_minutes = $1,
           observation_window_hours = $2,
           min_sample_for_ranking = $3,
           default_date_range = $4,
           timezone = $5,
           retention_days = $6,
           departments_json = $7::jsonb,
           score_weights_json = $8::jsonb,
           updated_at = $9
       WHERE id = 1`,
      [
        next.slaThresholdMinutes,
        next.observationWindowHours,
        next.minSampleForRanking,
        next.defaultDateRange,
        next.timezone,
        next.retentionDays,
        JSON.stringify(next.departments),
        JSON.stringify(next.scoreWeights),
        next.updatedAt
      ]
    );
    return next;
  }
  const store = loadLocalStore();
  store.settings = {
    slaThresholdMinutes: partial.slaThresholdMinutes ?? store.settings.slaThresholdMinutes,
    observationWindowHours: partial.observationWindowHours ?? store.settings.observationWindowHours,
    minSampleForRanking: partial.minSampleForRanking ?? store.settings.minSampleForRanking,
    defaultDateRange: partial.defaultDateRange ?? store.settings.defaultDateRange,
    timezone: "Asia/Kolkata",
    retentionDays: partial.retentionDays ?? store.settings.retentionDays,
    departments: partial.departments ?? store.settings.departments,
    scoreWeights: partial.scoreWeights ?? store.settings.scoreWeights,
    updatedAt: now
  };
  persistLocalStore(store);
  return store.settings;
}
async function saveLeadOverrideWithAudit(override, auditEntry) {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO lead_notes (id, case_key, follow_up_status, note, updated_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          `NOTE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          override.caseKey,
          override.followUpStatus,
          override.notes,
          override.updatedBy,
          override.updatedAt
        ]
      );
      await client.query(
        `INSERT INTO audit_logs
          (id, action_type, record_id, phone_normalized, previous_value, new_value, updated_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          auditEntry.id,
          auditEntry.action,
          auditEntry.caseKey,
          auditEntry.phoneNormalized,
          `${auditEntry.previousStatus ?? ""} | ${auditEntry.previousNotes ?? ""}`.trim(),
          `${auditEntry.newStatus ?? ""} | ${auditEntry.newNotes ?? ""}`.trim(),
          auditEntry.updatedBy,
          auditEntry.createdAt
        ]
      );
      await client.query("COMMIT");
      return { override, audit: auditEntry };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
  const store = loadLocalStore();
  const idx = store.leadOverrides.findIndex((o) => o.caseKey === override.caseKey);
  if (idx >= 0) store.leadOverrides[idx] = override;
  else store.leadOverrides.push(override);
  store.leadAuditLog.unshift(auditEntry);
  if (store.leadAuditLog.length > 500) {
    store.leadAuditLog = store.leadAuditLog.slice(0, 500);
  }
  persistLocalStore(store);
  return { override, audit: auditEntry };
}
async function saveAgentMapping(rawName, canonicalAgent) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const trimmed = rawName.trim();
  const lower = trimmed.toLowerCase();
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const agentRes = await client.query(
        "SELECT id FROM agents WHERE LOWER(agent_name) = $1 LIMIT 1",
        [canonicalAgent.toLowerCase()]
      );
      if (agentRes.rows.length === 0) throw new Error("Approved agent not found.");
      const agentId = Number(agentRes.rows[0].id);
      await client.query(
        `INSERT INTO agent_aliases (agent_id, raw_agent_name, created_at)
         VALUES ($1,$2,$3)
         ON CONFLICT (raw_agent_name) DO UPDATE SET
           agent_id = EXCLUDED.agent_id,
           created_at = EXCLUDED.created_at`,
        [agentId, trimmed, now]
      );
      await client.query(
        `UPDATE call_records
         SET agent_id = $2
         WHERE LOWER(TRIM(agent_name_raw)) = $1 OR LOWER(TRIM(lead_owner_raw)) = $1`,
        [lower, agentId]
      );
      await client.query("COMMIT");
      return;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
  const store = loadLocalStore();
  const idx = store.agentMappings.findIndex((m) => m.rawName.toLowerCase() === lower);
  if (idx >= 0) {
    store.agentMappings[idx] = { rawName: trimmed, canonicalAgent, createdAt: now };
  } else {
    store.agentMappings.unshift({ rawName: trimmed, canonicalAgent, createdAt: now });
  }
  for (const r of store.callRecords) {
    if (r.agentRaw.trim().toLowerCase() === lower || r.leadOwnerRaw.trim().toLowerCase() === lower) {
      r.agentCanonical = canonicalAgent;
      r.isUnmappedAgent = false;
    }
  }
  persistLocalStore(store);
}
async function clearAllData() {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    await pool.query(
      "TRUNCATE missed_call_events, callback_attempts, missed_call_cases, call_records, import_batches, lead_notes, audit_logs, agent_aliases RESTART IDENTITY CASCADE"
    );
    return;
  }
  const store = loadLocalStore();
  store.callRecords = [];
  store.importBatches = [];
  store.leadOverrides = [];
  store.leadAuditLog = [];
  store.agentMappings = [];
  persistLocalStore(store);
}
async function findBatchByFingerprint(fingerprint) {
  if (!fingerprint) return null;
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const res = await pool.query(
      "SELECT * FROM import_batches WHERE file_fingerprint = $1 LIMIT 1",
      [fingerprint]
    );
    if (res.rows.length === 0) return null;
    const b = res.rows[0];
    return {
      id: String(b.id),
      fileName: String(b.file_name),
      fileType: b.file_type,
      format: b.format,
      totalRows: Number(b.total_records),
      validRows: Number(b.valid_records ?? b.successful_records ?? 0),
      importedRows: Number(b.successful_records),
      duplicateRows: Number(b.duplicate_records),
      invalidRows: Number(b.invalid_records ?? 0),
      rejectedRows: Number(b.rejected_records ?? b.invalid_records ?? 0),
      failedRows: Number(b.failed_records),
      status: b.import_status ?? "completed",
      fileFingerprint: b.file_fingerprint ? String(b.file_fingerprint) : null,
      unmappedAgents: Array.isArray(b.unmapped_agents_json) ? b.unmapped_agents_json : [],
      columnMapping: b.column_mapping_json && typeof b.column_mapping_json === "object" ? b.column_mapping_json : {},
      notes: String(b.notes ?? ""),
      createdAt: new Date(b.imported_at).toISOString()
    };
  }
  const store = loadLocalStore();
  return store.importBatches.find((b) => b.fileFingerprint === fingerprint) ?? null;
}
async function getImportBatchesPaginated(page = 1, pageSize = 25) {
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
  const offset = (safePage - 1) * safeSize;
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const [countRes, rowsRes] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS cnt FROM import_batches"),
      pool.query(
        `SELECT ib.*,
                COALESCE(cr.cnt, 0)::int AS linked_record_count
         FROM import_batches ib
         LEFT JOIN (
           SELECT import_batch_id, COUNT(*) AS cnt
           FROM call_records
           WHERE import_batch_id IS NOT NULL
           GROUP BY import_batch_id
         ) cr ON cr.import_batch_id = ib.id
         ORDER BY ib.imported_at DESC
         LIMIT $1 OFFSET $2`,
        [safeSize, offset]
      )
    ]);
    const total2 = Number(countRes.rows[0]?.cnt ?? 0);
    const items2 = rowsRes.rows.map((b) => ({
      id: String(b.id),
      fileName: String(b.file_name),
      fileType: b.file_type,
      format: b.format,
      totalRows: Number(b.total_records),
      validRows: Number(b.valid_records ?? b.successful_records ?? 0),
      importedRows: Number(b.successful_records),
      duplicateRows: Number(b.duplicate_records),
      invalidRows: Number(b.invalid_records ?? 0),
      rejectedRows: Number(b.rejected_records ?? b.invalid_records ?? 0),
      failedRows: Number(b.failed_records),
      status: b.import_status ?? "completed",
      fileFingerprint: b.file_fingerprint ? String(b.file_fingerprint) : null,
      linkedRecordCount: Number(b.linked_record_count ?? 0),
      unmappedAgents: Array.isArray(b.unmapped_agents_json) ? b.unmapped_agents_json : [],
      columnMapping: b.column_mapping_json && typeof b.column_mapping_json === "object" ? b.column_mapping_json : {},
      notes: String(b.notes ?? ""),
      createdAt: new Date(b.imported_at).toISOString()
    }));
    return {
      items: items2,
      total: total2,
      page: safePage,
      pageSize: safeSize,
      totalPages: Math.max(1, Math.ceil(total2 / safeSize))
    };
  }
  const store = loadLocalStore();
  const countByBatch = /* @__PURE__ */ new Map();
  for (const r of store.callRecords) {
    if (r.importBatchId) {
      countByBatch.set(r.importBatchId, (countByBatch.get(r.importBatchId) ?? 0) + 1);
    }
  }
  const total = store.importBatches.length;
  const items = store.importBatches.slice(offset, offset + safeSize).map((b) => ({
    ...b,
    status: b.status ?? "completed",
    linkedRecordCount: countByBatch.get(b.id) ?? 0
  }));
  return {
    items,
    total,
    page: safePage,
    pageSize: safeSize,
    totalPages: Math.max(1, Math.ceil(total / safeSize))
  };
}
async function deleteImportBatch(batchId) {
  const trimmed = batchId.trim();
  if (!trimmed) return { deleted: false, fileName: null, deletedRecords: 0 };
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query(
        "SELECT id, file_name FROM import_batches WHERE id = $1 LIMIT 1",
        [trimmed]
      );
      if (existing.rows.length === 0) {
        await client.query("ROLLBACK");
        return { deleted: false, fileName: null, deletedRecords: 0 };
      }
      const fileName2 = String(existing.rows[0].file_name);
      const delRecords = await client.query(
        "DELETE FROM call_records WHERE import_batch_id = $1",
        [trimmed]
      );
      await client.query("DELETE FROM import_batches WHERE id = $1", [trimmed]);
      await client.query(
        `INSERT INTO audit_logs
          (id, action_type, record_id, phone_normalized, previous_value, new_value, updated_by, created_at)
         VALUES ($1,$2,$3,'',$4,'deleted',$5,NOW())`,
        [
          `AUD-DEL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          "BATCH_DELETED",
          trimmed,
          `${fileName2} (${delRecords.rowCount ?? 0} call records)`,
          "Admin"
        ]
      );
      await client.query("COMMIT");
      return { deleted: true, fileName: fileName2, deletedRecords: delRecords.rowCount ?? 0 };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
  const store = loadLocalStore();
  const batchIdx = store.importBatches.findIndex((b) => b.id === trimmed);
  if (batchIdx < 0) return { deleted: false, fileName: null, deletedRecords: 0 };
  const fileName = store.importBatches[batchIdx].fileName;
  const before = store.callRecords.length;
  store.callRecords = store.callRecords.filter((r) => r.importBatchId !== trimmed);
  const deletedRecords = before - store.callRecords.length;
  store.importBatches.splice(batchIdx, 1);
  store.leadAuditLog.unshift({
    id: `AUD-DEL-${Date.now()}`,
    caseKey: trimmed,
    phoneNormalized: "",
    action: "BATCH_DELETED",
    previousStatus: `${fileName} (${deletedRecords} records)`,
    newStatus: "deleted",
    previousNotes: null,
    newNotes: null,
    updatedBy: "Admin",
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  persistLocalStore(store);
  return { deleted: true, fileName, deletedRecords };
}
async function getAdminPasswordHash() {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const res = await pool.query("SELECT password_hash FROM app_admin_config WHERE id = 1");
    const hash = res.rows[0]?.password_hash;
    return typeof hash === "string" && hash.trim() ? hash.trim() : null;
  }
  const store = loadLocalStore();
  return store.adminPasswordHash ?? null;
}
async function setAdminPasswordHash(hash) {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    await pool.query(
      `INSERT INTO app_admin_config (id, password_hash, updated_at)
       VALUES (1, $1, NOW())
       ON CONFLICT (id) DO UPDATE SET
         password_hash = EXCLUDED.password_hash,
         updated_at = NOW()`,
      [hash]
    );
    return;
  }
  const store = loadLocalStore();
  store.adminPasswordHash = hash;
  persistLocalStore(store);
}

// server/importParser.ts
import crypto from "node:crypto";
import Papa from "papaparse";
import * as XLSX from "xlsx";
var CALL_RECORD_FIELDS = [
  "uid",
  "event",
  "type",
  "status",
  "from",
  "name",
  "country",
  "state",
  "duration",
  "timestamp",
  "userDetail",
  "department",
  "logSource",
  "note"
];
var MISSED_DETAIL_FIELDS = [
  "missedCallDate",
  "phoneNumber",
  "leadOwner",
  "missedBy",
  "connectedDate",
  "connectedStatus",
  "connectedBy"
];
var HEADER_SYNONYMS = {
  uid: ["uid", "call id", "call_id", "callid", "id", "reference id", "ref id"],
  event: ["event", "call event", "action"],
  type: ["type", "call type", "direction", "call direction"],
  status: ["status", "call status", "disposition"],
  from: ["from", "phone", "phone number", "caller", "number", "mobile", "contact number", "customer number"],
  name: ["name", "caller name", "contact name", "customer name", "client name"],
  country: ["country"],
  state: ["state", "circle", "region"],
  duration: ["duration (in seconds)", "duration", "duration_seconds", "call duration", "talk time", "sec"],
  timestamp: ["timestamp", "date", "time", "date & time", "datetime", "call time", "created at", "start time"],
  userDetail: ["user detail", "user_detail", "agent", "agent name", "user", "handled by", "assigned to", "owner"],
  department: ["department", "dept", "team", "queue", "group"],
  logSource: ["log source", "log_source", "source", "channel"],
  note: ["any note", "note", "notes", "remarks", "comment", "comments"],
  // Missed Call Details fields
  missedCallDate: ["missed call date", "missed date", "missed_call_date", "missed time", "first missed", "missed at"],
  phoneNumber: ["phone number", "phone", "mobile", "number", "from", "contact number", "customer number"],
  leadOwner: ["lead owner", "lead_owner", "owner", "assigned agent", "agent", "agent name"],
  missedBy: ["missed by", "missed_by", "ringing agent", "user detail"],
  connectedDate: ["connected date", "connected_date", "callback date", "connected time", "recovered date"],
  connectedStatus: ["connected status", "connected_status", "recovery status", "callback status", "status"],
  connectedBy: ["connected by", "connected_by", "recovered by", "callback agent"]
};
function sanitizeCell(val) {
  if (val === null || val === void 0) return "";
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val).trim();
}
function parseUploadedBuffer(buffer, fileName) {
  const lowerName = fileName.toLowerCase();
  const isExcel = lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls");
  let headers = [];
  let rows = [];
  if (isExcel) {
    const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) {
      throw new Error("The uploaded Excel workbook contains no sheets.");
    }
    const sheet = wb.Sheets[firstSheetName];
    const jsonRows = XLSX.utils.sheet_to_json(sheet, {
      defval: "",
      raw: false
    });
    if (jsonRows.length > 0) {
      headers = Object.keys(jsonRows[0]).map((h) => h.trim()).filter(Boolean);
      rows = jsonRows.map((row) => {
        const clean = {};
        for (const h of headers) {
          clean[h] = sanitizeCell(row[h]);
        }
        return clean;
      });
    }
  } else {
    const text = buffer.toString("utf-8").replace(/^\uFEFF/, "");
    const parsed = Papa.parse(text, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.trim()
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new Error(`Unable to parse CSV file: ${parsed.errors[0].message}`);
    }
    headers = (parsed.meta.fields ?? []).map((h) => h.trim()).filter(Boolean);
    rows = parsed.data.map((row) => {
      const clean = {};
      for (const h of headers) {
        clean[h] = sanitizeCell(row[h]);
      }
      return clean;
    });
  }
  const headerLowerSet = headers.map((h) => h.toLowerCase());
  const looksLikeMissedDetails = headerLowerSet.some((h) => h.includes("missed call date") || h.includes("lead owner") || h.includes("missed by")) || headerLowerSet.some((h) => h.includes("connected status") || h.includes("connected by"));
  const detectedType = looksLikeMissedDetails ? "missed_call_details" : "call_records";
  const suggestedMapping = autoMapHeaders(headers, detectedType);
  return {
    format: isExcel ? "xlsx" : "csv",
    detectedType,
    headers,
    rows,
    suggestedMapping
  };
}
function autoMapHeaders(headers, fileType) {
  const fields = fileType === "missed_call_details" ? MISSED_DETAIL_FIELDS : CALL_RECORD_FIELDS;
  const mapping = {};
  const lowerHeaders = headers.map((h) => ({ raw: h, lower: h.toLowerCase().trim() }));
  for (const field of fields) {
    const syns = HEADER_SYNONYMS[field] ?? [field.toLowerCase()];
    let found = lowerHeaders.find((h) => syns.includes(h.lower));
    if (!found) {
      found = lowerHeaders.find((h) => syns.some((s) => h.lower.includes(s)));
    }
    if (found) {
      mapping[field] = found.raw;
    }
  }
  return mapping;
}
function parseFlexibleTimestamp(raw) {
  const str = (raw ?? "").trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(str);
    const candidate = hasTz ? str : `${str.replace(" ", "T")}+05:30`;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  const dmy = str.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:[,\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i
  );
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2e3;
    let hour = Number(dmy[4] ?? 0);
    const min = Number(dmy[5] ?? 0);
    const sec = Number(dmy[6] ?? 0);
    const ampm = dmy[7]?.toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const isoIst = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}+05:30`;
      const ms = Date.parse(isoIst);
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
  }
  const fallbackMs = Date.parse(str);
  if (Number.isFinite(fallbackMs)) return new Date(fallbackMs).toISOString();
  return null;
}
function buildRecordsFromParsedRows(rows, fileType, mapping, batchId, existingMappings, existingUids) {
  const records = [];
  const seenUids = new Set(existingUids);
  const unmappedSet = /* @__PURE__ */ new Set();
  const validationErrors = [];
  let invalidRows = 0;
  let duplicateInFileOrDb = 0;
  let failedRows = 0;
  const createdAt = (/* @__PURE__ */ new Date()).toISOString();
  const pick = (row, field) => {
    const col = mapping[field];
    if (!col) return "";
    return (row[col] ?? "").trim();
  };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      if (fileType === "missed_call_details") {
        const phoneRaw = pick(row, "phoneNumber");
        const phoneNormalized = normalizePhone(phoneRaw);
        const missedIso = parseFlexibleTimestamp(pick(row, "missedCallDate"));
        if (!phoneNormalized || phoneNormalized.length < 7) {
          invalidRows++;
          if (validationErrors.length < 25) {
            validationErrors.push({ rowNumber: i + 2, reason: "Invalid or missing phone number" });
          }
          continue;
        }
        if (!missedIso) {
          invalidRows++;
          if (validationErrors.length < 25) {
            validationErrors.push({ rowNumber: i + 2, reason: "Invalid or missing Missed Call Date" });
          }
          continue;
        }
        const leadOwnerRaw = pick(row, "leadOwner") || pick(row, "missedBy");
        const missedBy = pick(row, "missedBy") || leadOwnerRaw;
        const connectedDateIso = parseFlexibleTimestamp(pick(row, "connectedDate"));
        const connectedStatusRaw = pick(row, "connectedStatus") || (connectedDateIso ? "Connected" : "Not Connected");
        const connectedByRaw = pick(row, "connectedBy");
        const deterministicUid = `MCD-${crypto.createHash("sha1").update(`${phoneNormalized}|${missedIso}|${leadOwnerRaw.toLowerCase()}`).digest("hex").slice(0, 18)}`;
        if (seenUids.has(deterministicUid)) {
          duplicateInFileOrDb++;
          continue;
        }
        seenUids.add(deterministicUid);
        const resolved = resolveCanonicalAgent(leadOwnerRaw, existingMappings);
        const parsedDetail = parseUserDetail(missedBy || leadOwnerRaw);
        for (const leg of parseUserDetailLegs(missedBy || leadOwnerRaw)) {
          if (leg.agentName !== "Unassigned" && resolveCanonicalAgent(leg.rawSegment, existingMappings).isUnmapped) {
            unmappedSet.add(leg.agentName);
          }
        }
        records.push({
          uid: deterministicUid,
          importBatchId: batchId,
          event: "Missed Call",
          callType: "incoming",
          status: "missed",
          phoneRaw: phoneRaw || phoneNormalized,
          phoneNormalized,
          contactName: "",
          country: "India",
          state: "",
          durationSeconds: 0,
          timestampIso: missedIso,
          userDetail: missedBy,
          agentRaw: leadOwnerRaw,
          agentCanonical: resolved.canonical,
          agentExtension: parsedDetail.extension,
          isUnmappedAgent: resolved.isUnmapped,
          department: resolved.canonical ? inferDefaultDepartment(resolved.canonical) : "General",
          logSource: "Missed Call Details Import",
          note: "",
          sourceKind: "missed_call_detail",
          leadOwnerRaw,
          connectedDateIso,
          connectedStatusRaw,
          connectedByRaw,
          createdAt
        });
      } else {
        const phoneRaw = pick(row, "from");
        const phoneNormalized = normalizePhone(phoneRaw);
        const timestampIso = parseFlexibleTimestamp(pick(row, "timestamp"));
        if (!phoneNormalized || phoneNormalized.length < 7) {
          invalidRows++;
          if (validationErrors.length < 25) {
            validationErrors.push({ rowNumber: i + 2, reason: "Invalid or missing phone number" });
          }
          continue;
        }
        if (!timestampIso) {
          invalidRows++;
          if (validationErrors.length < 25) {
            validationErrors.push({ rowNumber: i + 2, reason: "Invalid or missing timestamp" });
          }
          continue;
        }
        const rawUid = pick(row, "uid");
        const event = pick(row, "event") || "Call";
        const callType = pick(row, "type") || "incoming";
        const status = pick(row, "status") || "connected";
        const agentRaw = pick(row, "userDetail");
        const uid = rawUid || `MO-${crypto.createHash("sha1").update(`${phoneNormalized}|${timestampIso}|${event}|${callType}|${status}|${agentRaw}`).digest("hex").slice(0, 18)}`;
        if (seenUids.has(uid)) {
          duplicateInFileOrDb++;
          continue;
        }
        seenUids.add(uid);
        const resolved = resolveCanonicalAgent(agentRaw, existingMappings);
        const parsedDetail = parseUserDetail(agentRaw);
        for (const leg of parseUserDetailLegs(agentRaw)) {
          if (leg.agentName !== "Unassigned" && resolveCanonicalAgent(leg.rawSegment, existingMappings).isUnmapped) {
            unmappedSet.add(leg.agentName);
          }
        }
        const durParsed = Number.parseFloat(pick(row, "duration").replace(/[^\d.]/g, ""));
        const durationSeconds = Number.isFinite(durParsed) && durParsed >= 0 ? Math.round(durParsed) : 0;
        const deptRaw = pick(row, "department");
        const department = deptRaw || (resolved.canonical ? inferDefaultDepartment(resolved.canonical) : "General");
        records.push({
          uid,
          importBatchId: batchId,
          event,
          callType,
          status,
          phoneRaw: phoneRaw || phoneNormalized,
          phoneNormalized,
          contactName: pick(row, "name"),
          country: pick(row, "country") || "India",
          state: pick(row, "state"),
          durationSeconds,
          timestampIso,
          userDetail: agentRaw,
          agentRaw,
          agentCanonical: resolved.canonical,
          agentExtension: parsedDetail.extension,
          isUnmappedAgent: resolved.isUnmapped,
          department,
          logSource: pick(row, "logSource") || "MyOperator",
          note: pick(row, "note"),
          sourceKind: "call_record",
          leadOwnerRaw: agentRaw,
          connectedDateIso: null,
          connectedStatusRaw: "",
          connectedByRaw: "",
          createdAt
        });
      }
    } catch {
      failedRows++;
      if (validationErrors.length < 25) {
        validationErrors.push({ rowNumber: i + 2, reason: "Unexpected error while parsing row" });
      }
    }
  }
  return {
    records,
    invalidRows,
    duplicateInFileOrDb,
    failedRows,
    unmappedAgents: Array.from(unmappedSet).sort(),
    validationErrors
  };
}

// server/sampleData.ts
function seededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = s * 16807 % 2147483647;
    return (s - 1) / 2147483646;
  };
}
var CONTACT_NAMES = [
  "Rohan Sharma",
  "Priya Nair",
  "Amit Verma",
  "Neha Kapoor",
  "Siddharth Malhotra",
  "Ananya Iyer",
  "Karan Mehta",
  "Divya Joshi",
  "Rajesh Khanna",
  "Sneha Gupta",
  "Vikram Desai",
  "Meera Krishnan",
  "Arvind Patel",
  "Pooja Bhatia",
  "Suresh Reddy",
  "Kavita Menon",
  "Manish Tiwari",
  "Ritu Chauhan",
  "Gaurav Arora",
  "Nisha Agarwal"
];
var UNMAPPED_RAW_AGENTS = ["Front Desk Temp", "Ext-209 Overflow"];
function generateSampleDataset(nowMs = Date.now()) {
  const rand = seededRandom(20261231);
  const batchId = "batch-sample-maxpetz-001";
  const records = [];
  const createdAt = new Date(nowMs).toISOString();
  const phones = [];
  for (let i = 0; i < 165; i++) {
    const prefix = ["98", "99", "97", "96", "95", "93", "88", "70", "81"][Math.floor(rand() * 9)];
    const tail = String(1e7 + Math.floor(rand() * 89999999));
    const phone = `${prefix}${tail}`;
    const stateList = ["Delhi", "Haryana", "Uttar Pradesh", "Telangana", "Maharashtra"];
    phones.push({
      phone,
      name: CONTACT_NAMES[i % CONTACT_NAMES.length],
      state: stateList[i % stateList.length]
    });
  }
  let uidCounter = 1;
  const nextUid = () => `MO-${batchId}-${String(uidCounter++).padStart(5, "0")}`;
  const totalDays = 28;
  for (let d = 0; d < totalDays; d++) {
    const dayBaseMs = nowMs - d * 24 * 60 * 60 * 1e3;
    const missedPerDay = d === 0 ? 18 : d < 7 ? 16 : 12;
    const answeredPerDay = d < 7 ? 24 : 18;
    for (let a = 0; a < answeredPerDay; a++) {
      const agent = APPROVED_AGENTS[Math.floor(rand() * APPROVED_AGENTS.length)];
      const contact = phones[Math.floor(rand() * phones.length)];
      const hourOffset = Math.floor(rand() * 20) + 1;
      const tsMs = Math.min(nowMs - 6e4, dayBaseMs - hourOffset * 36e5 + Math.floor(rand() * 35e5));
      records.push({
        uid: nextUid(),
        importBatchId: batchId,
        event: "Incoming Call",
        callType: "incoming",
        status: "connected",
        phoneRaw: `+91 ${contact.phone}`,
        phoneNormalized: normalizePhone(contact.phone),
        contactName: contact.name,
        country: "India",
        state: contact.state,
        durationSeconds: 45 + Math.floor(rand() * 260),
        timestampIso: new Date(tsMs).toISOString(),
        userDetail: agent,
        agentRaw: agent,
        agentCanonical: agent,
        isUnmappedAgent: false,
        department: inferDefaultDepartment(agent),
        logSource: "MyOperator IVR",
        note: "Routine veterinary inquiry answered.",
        sourceKind: "call_record",
        leadOwnerRaw: agent,
        connectedDateIso: null,
        connectedStatusRaw: "",
        connectedByRaw: "",
        createdAt
      });
    }
    for (let m = 0; m < missedPerDay; m++) {
      const isRepeat = rand() < 0.28;
      const contact = isRepeat ? phones[Math.floor(rand() * 22)] : phones[22 + Math.floor(rand() * (phones.length - 22))];
      const useUnmapped = rand() < 0.035;
      const agentRaw = useUnmapped ? UNMAPPED_RAW_AGENTS[Math.floor(rand() * UNMAPPED_RAW_AGENTS.length)] : APPROVED_AGENTS[Math.floor(rand() * APPROVED_AGENTS.length)];
      const agentCanonical = useUnmapped ? null : agentRaw;
      const dept = useUnmapped ? "General" : inferDefaultDepartment(agentRaw);
      const maxHoursBack = d === 0 ? 18 : 23;
      const minsBack = Math.floor(rand() * maxHoursBack * 60) + (d === 0 ? 3 : 10);
      const missedMs = Math.max(nowMs - totalDays * 864e5, dayBaseMs - minsBack * 6e4);
      records.push({
        uid: nextUid(),
        importBatchId: batchId,
        event: "Missed Call",
        callType: "incoming",
        status: rand() < 0.7 ? "missed" : "no answer",
        phoneRaw: `+91 ${contact.phone}`,
        phoneNormalized: normalizePhone(contact.phone),
        contactName: contact.name,
        country: "India",
        state: contact.state,
        durationSeconds: 0,
        timestampIso: new Date(missedMs).toISOString(),
        userDetail: agentRaw,
        agentRaw,
        agentCanonical,
        isUnmappedAgent: useUnmapped,
        department: dept,
        logSource: "MyOperator IVR",
        note: dept === "Emergency" ? "Urgent triage line miss." : "",
        sourceKind: "call_record",
        leadOwnerRaw: agentRaw,
        connectedDateIso: null,
        connectedStatusRaw: "",
        connectedByRaw: "",
        createdAt
      });
      if (isRepeat && rand() < 0.55) {
        const repeatMs = Math.min(nowMs - 3e4, missedMs + (2 + Math.floor(rand() * 7)) * 6e4);
        records.push({
          uid: nextUid(),
          importBatchId: batchId,
          event: "Missed Call",
          callType: "incoming",
          status: "missed",
          phoneRaw: `+91 ${contact.phone}`,
          phoneNormalized: normalizePhone(contact.phone),
          contactName: contact.name,
          country: "India",
          state: contact.state,
          durationSeconds: 0,
          timestampIso: new Date(repeatMs).toISOString(),
          userDetail: agentRaw,
          agentRaw,
          agentCanonical,
          isUnmappedAgent: useUnmapped,
          department: dept,
          logSource: "MyOperator IVR",
          note: "Caller retried before callback.",
          sourceKind: "call_record",
          leadOwnerRaw: agentRaw,
          connectedDateIso: null,
          connectedStatusRaw: "",
          connectedByRaw: "",
          createdAt
        });
      }
      const roll = rand();
      const ageHours = (nowMs - missedMs) / 36e5;
      if (ageHours < 22 && roll < 0.34) {
        if (rand() < 0.45 && missedMs + 8 * 6e4 < nowMs) {
          records.push({
            uid: nextUid(),
            importBatchId: batchId,
            event: "Outgoing Call",
            callType: "outgoing",
            status: "no answer",
            phoneRaw: `+91 ${contact.phone}`,
            phoneNormalized: normalizePhone(contact.phone),
            contactName: contact.name,
            country: "India",
            state: contact.state,
            durationSeconds: 0,
            timestampIso: new Date(missedMs + 8 * 6e4).toISOString(),
            userDetail: agentRaw,
            agentRaw,
            agentCanonical,
            isUnmappedAgent: useUnmapped,
            department: dept,
            logSource: "MyOperator Dialer",
            note: "Callback attempted, pet parent did not pick up.",
            sourceKind: "call_record",
            leadOwnerRaw: agentRaw,
            connectedDateIso: null,
            connectedStatusRaw: "",
            connectedByRaw: "",
            createdAt
          });
        }
        continue;
      }
      if (roll < 0.17) {
        if (rand() < 0.65 && missedMs + 40 * 6e4 < nowMs) {
          records.push({
            uid: nextUid(),
            importBatchId: batchId,
            event: "Outgoing Call",
            callType: "outgoing",
            status: "unanswered",
            phoneRaw: `+91 ${contact.phone}`,
            phoneNormalized: normalizePhone(contact.phone),
            contactName: contact.name,
            country: "India",
            state: contact.state,
            durationSeconds: 0,
            timestampIso: new Date(missedMs + (12 + Math.floor(rand() * 35)) * 6e4).toISOString(),
            userDetail: agentRaw,
            agentRaw,
            agentCanonical,
            isUnmappedAgent: useUnmapped,
            department: dept,
            logSource: "MyOperator Dialer",
            note: "No answer on follow-up attempt.",
            sourceKind: "call_record",
            leadOwnerRaw: agentRaw,
            connectedDateIso: null,
            connectedStatusRaw: "",
            connectedByRaw: "",
            createdAt
          });
        }
        continue;
      }
      let recMins;
      const bRoll = rand();
      if (bRoll < 0.34) recMins = 0.8 + rand() * 4;
      else if (bRoll < 0.5) recMins = 5.2 + rand() * 4.6;
      else if (bRoll < 0.62) recMins = 10.2 + rand() * 4.6;
      else if (bRoll < 0.71) recMins = 15.2 + rand() * 4.6;
      else if (bRoll < 0.78) recMins = 20.2 + rand() * 4.6;
      else if (bRoll < 0.84) recMins = 25.2 + rand() * 4.6;
      else if (bRoll < 0.93) recMins = 30.5 + rand() * 28;
      else recMins = 65 + rand() * 140;
      const connMs = missedMs + Math.round(recMins * 6e4);
      if (connMs > nowMs - 1e4) continue;
      if (recMins > 10 && rand() < 0.45) {
        const failMs = missedMs + Math.round(recMins * 0.45 * 6e4);
        records.push({
          uid: nextUid(),
          importBatchId: batchId,
          event: "Outgoing Call",
          callType: "outgoing",
          status: "no answer",
          phoneRaw: `+91 ${contact.phone}`,
          phoneNormalized: normalizePhone(contact.phone),
          contactName: contact.name,
          country: "India",
          state: contact.state,
          durationSeconds: 0,
          timestampIso: new Date(failMs).toISOString(),
          userDetail: agentRaw,
          agentRaw,
          agentCanonical,
          isUnmappedAgent: useUnmapped,
          department: dept,
          logSource: "MyOperator Dialer",
          note: "First callback went unanswered.",
          sourceKind: "call_record",
          leadOwnerRaw: agentRaw,
          connectedDateIso: null,
          connectedStatusRaw: "",
          connectedByRaw: "",
          createdAt
        });
      }
      const connAgent = !useUnmapped && rand() < 0.82 ? agentRaw : APPROVED_AGENTS[Math.floor(rand() * APPROVED_AGENTS.length)];
      records.push({
        uid: nextUid(),
        importBatchId: batchId,
        event: "Outgoing Call",
        callType: "outgoing",
        status: "connected",
        phoneRaw: `+91 ${contact.phone}`,
        phoneNormalized: normalizePhone(contact.phone),
        contactName: contact.name,
        country: "India",
        state: contact.state,
        durationSeconds: 55 + Math.floor(rand() * 240),
        timestampIso: new Date(connMs).toISOString(),
        userDetail: connAgent,
        agentRaw: connAgent,
        agentCanonical: connAgent,
        isUnmappedAgent: false,
        department: dept,
        logSource: "MyOperator Dialer",
        note: "Recovered missed call \u2014 appointment booked / triaged.",
        sourceKind: "call_record",
        leadOwnerRaw: agentRaw,
        connectedDateIso: null,
        connectedStatusRaw: "",
        connectedByRaw: "",
        createdAt
      });
    }
  }
  const batch = {
    id: batchId,
    fileName: "maxpetz_myoperator_28day_sample.csv",
    fileType: "sample_seed",
    format: "seed",
    totalRows: records.length,
    importedRows: records.length,
    duplicateRows: 0,
    invalidRows: 0,
    failedRows: 0,
    unmappedAgents: [...UNMAPPED_RAW_AGENTS],
    columnMapping: {},
    notes: "MaxPetZ 28-day sample calling dataset loaded automatically for instant exploration. Clear or import real MyOperator exports anytime.",
    createdAt
  };
  return { batch, records };
}

// server/app.ts
var VALID_OVERVIEW_SCOPES = /* @__PURE__ */ new Set([
  "day_missed",
  "hour_calls",
  "hour_missed",
  "agent_missed",
  "agent_recovered_bucket",
  "day_recovered",
  "hour_recovered",
  "total_missed",
  "total_recovered"
]);
var VALID_DRILLDOWN_KINDS = /* @__PURE__ */ new Set([
  "missed_events",
  "outgoing_failed",
  "unique_customers",
  "connected_customers",
  "lost_customers",
  "pending_customers",
  "callback_attempts",
  "missed_before_recovery",
  "recovery_bucket",
  "never_connected",
  "hourly_missed",
  "total_unique_calls",
  "unique_connected_calls",
  "unassigned_support_missed"
]);
function hashPassword(password) {
  const salt = crypto2.randomBytes(16).toString("hex");
  const derived = crypto2.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPasswordHash(password, stored) {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto2.scryptSync(password, salt, 64);
    const expected = Buffer.from(keyHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto2.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
function safeEqualStrings(a, b) {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return crypto2.timingSafeEqual(bufA, bufB);
}
function extractAdminToken(req) {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const header = req.headers["x-admin-secret"];
  if (typeof header === "string" && header.trim()) {
    return header.trim();
  }
  return "";
}
async function getAdminStatus() {
  const envSecret = process.env.ADMIN_API_SECRET?.trim();
  if (envSecret) return { configured: true, source: "env" };
  const dbHash = await getAdminPasswordHash();
  if (dbHash) return { configured: true, source: "db" };
  return { configured: false, source: "none" };
}
async function verifyAdminToken(token) {
  if (!token) return false;
  const envSecret = process.env.ADMIN_API_SECRET?.trim();
  if (envSecret) {
    return safeEqualStrings(token, envSecret);
  }
  const dbHash = await getAdminPasswordHash();
  if (!dbHash) return false;
  return verifyPasswordHash(token, dbHash);
}
async function requireAdmin(req, res, next) {
  try {
    const status = await getAdminStatus();
    if (!status.configured) {
      res.status(401).json({
        error: "Admin passcode is not configured yet. Please set up an admin passcode to perform write actions.",
        code: "ADMIN_NOT_CONFIGURED"
      });
      return;
    }
    const token = extractAdminToken(req);
    const ok = await verifyAdminToken(token);
    if (!ok) {
      res.status(401).json({
        error: "Admin authorization required. Please enter the valid admin passcode.",
        code: "ADMIN_UNAUTHORIZED"
      });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}
function computeFileFingerprint(buffer) {
  return crypto2.createHash("sha256").update(buffer).digest("hex");
}
function parseFilters(query) {
  const str = (v) => typeof v === "string" && v.trim() ? v.trim() : void 0;
  const pageRaw = Number(query.page);
  const pageSizeRaw = Number(query.pageSize);
  return {
    startDate: str(query.startDate),
    endDate: str(query.endDate),
    startTime: str(query.startTime),
    endTime: str(query.endTime),
    agent: str(query.agent),
    status: str(query.status),
    classification: str(query.classification),
    bucket: str(query.bucket),
    department: str(query.department),
    phone: str(query.phone),
    sortBy: str(query.sortBy),
    sortDir: query.sortDir === "asc" ? "asc" : "desc",
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
    pageSize: Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1 && pageSizeRaw <= 200 ? Math.floor(pageSizeRaw) : 25
  };
}
function escapeCsvCell(value) {
  const raw = value === null || value === void 0 ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
function sendTabularExport(res, rows, baseFileName, format, sheetName = "Report") {
  if (format === "xlsx") {
    const safeRows = rows.map((row) => {
      const out = {};
      for (const [k, v] of Object.entries(row)) {
        if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) {
          out[k] = `'${v}`;
        } else {
          out[k] = v ?? "";
        }
      }
      return out;
    });
    const wb = XLSX2.utils.book_new();
    const ws = XLSX2.utils.json_to_sheet(safeRows);
    const keys = safeRows.length > 0 ? Object.keys(safeRows[0]) : [];
    ws["!cols"] = keys.map((k) => {
      const maxLen = Math.max(
        k.length,
        ...safeRows.slice(0, 100).map((r) => String(r[k] ?? "").length)
      );
      return { wch: Math.min(36, Math.max(12, maxLen + 3)) };
    });
    if (keys.length > 0 && safeRows.length > 0) {
      const lastCol = XLSX2.utils.encode_col(keys.length - 1);
      ws["!autofilter"] = { ref: `A1:${lastCol}${safeRows.length + 1}` };
      ws["!freeze"] = { xSplit: 0, ySplit: 1 };
    }
    XLSX2.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
    const buf = XLSX2.write(wb, { type: "buffer", bookType: "xlsx" });
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", `attachment; filename="${baseFileName}.xlsx"`);
    res.send(buf);
    return;
  }
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(","))
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${baseFileName}.csv"`);
  res.send(`\uFEFF${lines.join("\r\n")}`);
}
function formatAvgDuration(seconds) {
  if (seconds === null || !Number.isFinite(seconds)) return "N/A";
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}
function parseOverviewDrilldownQuery(query) {
  const scopeRaw = typeof query.scope === "string" ? query.scope.trim() : "";
  if (!VALID_OVERVIEW_SCOPES.has(scopeRaw)) return null;
  const hourRaw = Number(query.hour);
  const bucketRaw = Number(query.bucketMinutes);
  return {
    scope: scopeRaw,
    dateKey: typeof query.dateKey === "string" && query.dateKey.trim() ? query.dateKey.trim() : void 0,
    hour: Number.isFinite(hourRaw) ? Math.max(0, Math.min(23, Math.floor(hourRaw))) : void 0,
    agentName: typeof query.agentName === "string" && query.agentName.trim() ? query.agentName.trim() : void 0,
    bucketMinutes: Number.isFinite(bucketRaw) && bucketRaw > 0 ? Math.floor(bucketRaw) : void 0
  };
}
function parseDrilldownParams(query) {
  const kindRaw = typeof query.kind === "string" ? query.kind.trim() : "";
  if (!VALID_DRILLDOWN_KINDS.has(kindRaw)) return null;
  const above60 = query.above60 === "true" || query.maxMinutes === "above60";
  const maxMinRaw = Number(query.maxMinutes);
  const hourRaw = Number(query.hour);
  return {
    kind: kindRaw,
    above60,
    maxMinutes: above60 ? null : Number.isFinite(maxMinRaw) && maxMinRaw > 0 ? Math.floor(maxMinRaw) : void 0,
    hour: Number.isFinite(hourRaw) ? Math.max(0, Math.min(23, Math.floor(hourRaw))) : void 0
  };
}
function createApiApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false
    })
  );
  app.use((req, res, next) => {
    const allowedOrigin = process.env.CORS_ORIGIN?.trim();
    if (allowedOrigin && req.headers.origin === allowedOrigin) {
      res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,X-Admin-Secret");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: "2mb" }));
  const apiLimiter = rateLimit({
    windowMs: 60 * 1e3,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests. Please wait a moment and try again." }
  });
  const writeLimiter = rateLimit({
    windowMs: 60 * 1e3,
    max: 45,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many update requests. Please slow down." }
  });
  app.use("/api", apiLimiter);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      const lower = file.originalname.toLowerCase();
      if (lower.endsWith(".csv") || lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
        cb(null, true);
      } else {
        cb(new Error("Only CSV, XLSX, and XLS files are supported."));
      }
    }
  });
  app.get("/api/health", async (_req, res) => {
    const health = await checkDatabaseHealth();
    if (!health.ok) {
      res.status(503).json({
        status: "error",
        database: "disconnected",
        mode: health.mode,
        timezone: "Asia/Kolkata",
        latencyMs: health.latencyMs
      });
      return;
    }
    res.json({
      status: "ok",
      database: "connected",
      mode: health.mode,
      timezone: "Asia/Kolkata",
      latencyMs: health.latencyMs
    });
  });
  app.get("/api/health/db", async (_req, res) => {
    const health = await checkDatabaseHealth();
    res.status(health.ok ? 200 : 503).json(health);
  });
  app.get("/api/admin/status", async (_req, res, next) => {
    try {
      const status = await getAdminStatus();
      res.json(status);
    } catch (err) {
      next(err);
    }
  });
  const adminPasscodeSchema = z.object({
    passcode: z.string().min(6, "Passcode must be at least 6 characters.").max(128)
  });
  app.post("/api/admin/setup", writeLimiter, async (req, res, next) => {
    try {
      const status = await getAdminStatus();
      if (status.configured) {
        res.status(409).json({
          error: status.source === "env" ? "Admin passcode is managed by the server ADMIN_API_SECRET environment variable." : "Admin passcode has already been configured."
        });
        return;
      }
      const parsed = adminPasscodeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid passcode." });
        return;
      }
      const hash = hashPassword(parsed.data.passcode);
      await setAdminPasswordHash(hash);
      res.status(201).json({ ok: true, source: "db" });
    } catch (err) {
      next(err);
    }
  });
  app.post("/api/admin/verify", writeLimiter, async (req, res, next) => {
    try {
      const status = await getAdminStatus();
      if (!status.configured) {
        res.status(409).json({ error: "Admin passcode is not configured yet.", code: "ADMIN_NOT_CONFIGURED" });
        return;
      }
      const passcode = typeof req.body?.passcode === "string" ? req.body.passcode.trim() : "";
      const ok = await verifyAdminToken(passcode);
      if (!ok) {
        res.status(401).json({ error: "Incorrect admin passcode." });
        return;
      }
      res.json({ ok: true, source: status.source });
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/central-dashboard", async (req, res, next) => {
    try {
      const filters = parseFilters(req.query);
      const winRaw = Number(req.query.recoveryWindowHours);
      const overrideWindow = Number.isFinite(winRaw) && winRaw >= 1 && winRaw <= 720 ? Math.floor(winRaw) : void 0;
      const snap = await getAllDataSnapshot();
      const payload = buildCentralDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.agentMappings,
        snap.settings,
        filters,
        Date.now(),
        overrideWindow
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/dashboard", async (req, res, next) => {
    try {
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const payload = buildDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/overview-report", async (req, res, next) => {
    try {
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const payload = buildOverviewReportPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/overview-drilldown", async (req, res, next) => {
    try {
      const parsed = parseOverviewDrilldownQuery(req.query);
      if (!parsed) {
        res.status(400).json({ error: "Invalid overview drilldown scope." });
        return;
      }
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const payload = buildOverviewDrilldownPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters,
        parsed.scope,
        {
          dateKey: parsed.dateKey,
          hour: parsed.hour,
          agentName: parsed.agentName,
          bucketMinutes: parsed.bucketMinutes
        }
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/export/overview-drilldown", async (req, res, next) => {
    try {
      const parsed = parseOverviewDrilldownQuery(req.query);
      if (!parsed) {
        res.status(400).json({ error: "Invalid overview drilldown export scope." });
        return;
      }
      const format = req.query.format === "xlsx" ? "xlsx" : "csv";
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const payload = buildOverviewDrilldownPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters,
        parsed.scope,
        {
          dateKey: parsed.dateKey,
          hour: parsed.hour,
          agentName: parsed.agentName,
          bucketMinutes: parsed.bucketMinutes
        }
      );
      const rows = payload.rowType === "call_legs" ? payload.callLegs.map((m) => ({
        Date: m.dateIst,
        Time: m.timeIst,
        Hour: m.hourRangeLabel,
        "Phone Number": m.phoneDisplay,
        "Contact Name": m.contactName,
        Agent: m.agentName,
        Extension: m.extension,
        Department: m.department,
        "Call Event": m.callEvent,
        Status: m.legStatus,
        "Row Status": m.rowStatus,
        Note: m.note
      })) : payload.cases.map((c) => ({
        "Phone Number": c.phoneDisplay,
        "Contact Name": c.contactName,
        "First Missed Date": c.missedCallDate,
        "First Missed Time": c.missedCallTime,
        "Missed Events": 1 + c.repeatMissedCalls,
        "Connected Date": c.connectedDate ?? "",
        "Connected Time": c.connectedTime ?? "",
        "Recovery Duration": formatAvgDuration(c.recoverySeconds),
        "Recovery Bucket": c.exclusiveBucket,
        "Lead Owner": c.leadOwner,
        "Connected By": c.connectedBy ?? "",
        Status: c.classification
      }));
      sendTabularExport(
        res,
        rows,
        `pulseline_overview_${parsed.scope}`,
        format,
        payload.title.slice(0, 31)
      );
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/export/overview-table/:table", async (req, res, next) => {
    try {
      const table = req.params.table;
      const format = req.query.format === "xlsx" ? "xlsx" : "csv";
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const central = buildCentralDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.agentMappings,
        snap.settings,
        filters
      );
      if (table === "overall-day") {
        const rows = [
          ...central.overallDay.map((d) => ({
            Date: d.dateLabel,
            "Total Incoming Calls": d.totalIncomingCalls,
            "Total Missed Calls": d.totalMissedCalls,
            "Missed Percentage": d.missedPercentage === null ? "N/A" : `${d.missedPercentage.toFixed(1)}%`,
            "Average Recovery Time": formatAvgDuration(d.avgRecoverySeconds)
          })),
          {
            Date: central.overallTotal.label,
            "Total Incoming Calls": central.overallTotal.totalIncomingCalls,
            "Total Missed Calls": central.overallTotal.totalMissedCalls,
            "Missed Percentage": central.overallTotal.missedPercentage === null ? "N/A" : `${central.overallTotal.missedPercentage.toFixed(1)}%`,
            "Average Recovery Time": formatAvgDuration(central.overallTotal.avgRecoverySeconds)
          }
        ];
        sendTabularExport(res, rows, "pulseline_overall_day_performance", format, "Overall Day");
        return;
      }
      if (table === "overall-hour") {
        const rows = [
          ...central.overallHour.map((h) => ({
            Hour: h.hourRangeLabel,
            "Total Incoming Calls": h.totalIncomingCalls,
            "Total Missed Calls": h.totalMissedCalls,
            "Missed Percentage": h.missedPercentage === null ? "N/A" : `${h.missedPercentage.toFixed(1)}%`,
            "Average Recovery Time": formatAvgDuration(h.avgRecoverySeconds)
          })),
          {
            Hour: central.overallTotal.label,
            "Total Incoming Calls": central.overallTotal.totalIncomingCalls,
            "Total Missed Calls": central.overallTotal.totalMissedCalls,
            "Missed Percentage": central.overallTotal.missedPercentage === null ? "N/A" : `${central.overallTotal.missedPercentage.toFixed(1)}%`,
            "Average Recovery Time": formatAvgDuration(central.overallTotal.avgRecoverySeconds)
          }
        ];
        sendTabularExport(res, rows, "pulseline_overall_hour_performance", format, "Overall Hour");
        return;
      }
      if (table === "agents") {
        const rows = [...central.agentReconciliationRows, central.agentReconciliationTotal].map((a) => ({
          "Agent Name": a.agentName,
          "Total Call Events": a.totalCallEvents,
          "Total Unique Customers": a.totalUniqueCustomers,
          "Event-wise Missed Calls": a.eventWiseMissedCalls,
          "Actual Unique Missed Customers": a.actualUniqueMissedCustomers,
          "Recovered Unique Customers": a.recoveredUniqueCustomers,
          "Lost Unique Customers": a.lostUniqueCustomers,
          "Recovery Time": formatAvgDuration(a.avgRecoverySeconds)
        }));
        sendTabularExport(res, rows, "pulseline_agent_reconciliation", format, "Agent Reconciliation");
        return;
      }
      if (table === "comparison") {
        const rows = central.comparisonRows.map((c) => ({
          Metric: c.metric,
          "Event-wise": c.eventWise,
          "Actual Unique": c.actualUnique,
          Note: c.note
        }));
        sendTabularExport(res, rows, "pulseline_event_vs_unique", format, "Comparison");
        return;
      }
      res.status(404).json({ error: "Unknown overview export table." });
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/drilldown", async (req, res, next) => {
    try {
      const params = parseDrilldownParams(req.query);
      if (!params) {
        res.status(400).json({ error: "Invalid drilldown type requested." });
        return;
      }
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const payload = buildDrilldownPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters,
        params.kind,
        { maxMinutes: params.maxMinutes, above60: params.above60, hour: params.hour }
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/export/drilldown", async (req, res, next) => {
    try {
      const params = parseDrilldownParams(req.query);
      if (!params) {
        res.status(400).json({ error: "Invalid drilldown export type requested." });
        return;
      }
      const format = req.query.format === "xlsx" ? "xlsx" : "csv";
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const payload = buildDrilldownPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters,
        params.kind,
        { maxMinutes: params.maxMinutes, above60: params.above60, hour: params.hour }
      );
      let rows = [];
      if (payload.rowType === "missed_events") {
        rows = payload.missedEvents.map((m) => ({
          Date: m.dateIst,
          Time: m.timeIst,
          Hour: m.hourRangeLabel,
          "Phone Number": m.phoneDisplay,
          "Contact Name": m.contactName,
          Agent: m.agentName,
          Extension: m.extension,
          Department: m.department,
          "Call Event": m.callEvent,
          "Row Status": m.rowStatus,
          "Leg Status": m.legStatus,
          "Multi-Leg Rollover": m.isMultiLegRollover ? "Yes" : "No",
          Note: m.note
        }));
      } else if (payload.rowType === "customers") {
        rows = payload.customers.map((c) => ({
          "Phone Number": c.phoneDisplay,
          "Contact Name": c.contactName,
          "Total Missed Events": c.totalMissedEvents,
          "Total Connected Events": c.totalConnectedEvents ?? 0,
          "Missed Events Before Recovery": c.missedEventsBeforeRecovery,
          "Callback Attempts": c.callbackAttempts,
          "First Call Date": c.firstMissedLabel,
          "Last Call Date": c.lastMissedLabel,
          "Lead Owner": c.assignedAgent,
          "Connected By": c.connectedBy ?? "",
          "Recovery Status": c.status,
          "Recovery Time (min)": c.recoveryMinutes ?? ""
        }));
      } else if (payload.rowType === "outgoing_attempts") {
        rows = payload.outgoingAttempts.map((o) => ({
          Date: o.dateIst,
          Time: o.timeIst,
          "Phone Number": o.phoneDisplay,
          "Contact Name": o.contactName,
          Agent: o.agentName,
          Extension: o.extension,
          Department: o.department,
          Event: o.event,
          Status: o.status,
          "Duration (sec)": o.durationSeconds,
          "Linked to Missed Case": o.matchedToMissedCase ? "Yes" : "No",
          Note: o.note
        }));
      } else {
        rows = payload.cases.map((c) => ({
          "Phone Number": c.phoneDisplay,
          "Contact Name": c.contactName,
          "First Missed Date": c.missedCallDate,
          "First Missed Time": c.missedCallTime,
          "Associated Missed Events": 1 + c.repeatMissedCalls,
          "Lead Owner": c.leadOwner,
          "Callback Attempts": c.callbackAttempts,
          "Connected Status": c.connectedStatus,
          "Connected Date": c.connectedDate ?? "",
          "Connected Time": c.connectedTime ?? "",
          "Connected By": c.connectedBy ?? "",
          "Recovery Time (min)": c.recoveryMinutes ?? "",
          Bucket: c.exclusiveBucket,
          Classification: c.classification,
          "SLA Status": c.slaStatus,
          Notes: c.notes
        }));
      }
      const slug = params.kind === "hourly_missed" ? `pulseline_missed_hour_${String(params.hour ?? 0).padStart(2, "0")}` : params.kind === "recovery_bucket" ? `pulseline_recovery_${params.above60 ? "above_60m" : `within_${params.maxMinutes ?? 60}m`}` : `pulseline_${params.kind}`;
      sendTabularExport(res, rows, slug, format, payload.title.slice(0, 31));
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/missed-calls", async (req, res, next) => {
    try {
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const { cases: allCases } = buildAllMissedCallCases(
        snap.callRecords,
        snap.settings,
        snap.leadOverrides,
        Date.now(),
        snap.agentMappings
      );
      let filtered = filterCases(allCases, filters);
      const dir = filters.sortDir === "asc" ? 1 : -1;
      filtered = [...filtered].sort((a, b) => {
        switch (filters.sortBy) {
          case "recoveryMinutes":
            return ((a.recoveryMinutes ?? 999999) - (b.recoveryMinutes ?? 999999)) * dir;
          case "callbackAttempts":
            return (a.callbackAttempts - b.callbackAttempts) * dir;
          case "repeatMissedCalls":
            return (a.repeatMissedCalls - b.repeatMissedCalls) * dir;
          case "leadOwner":
            return a.leadOwner.localeCompare(b.leadOwner) * dir;
          case "classification":
            return a.classification.localeCompare(b.classification) * dir;
          case "phoneDisplay":
            return a.phoneNormalized.localeCompare(b.phoneNormalized) * dir;
          case "elapsedMinutes":
            return (a.elapsedMinutes - b.elapsedMinutes) * dir;
          default:
            return (Date.parse(a.missedCallIso) - Date.parse(b.missedCallIso)) * dir;
        }
      });
      const total = filtered.length;
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 25;
      const offset = (page - 1) * pageSize;
      res.json({
        items: filtered.slice(offset, offset + pageSize),
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        summary: {
          totalMissed: allCases.length,
          filteredTotal: total,
          recovered: filtered.filter((c) => c.classification === "Recovered").length,
          lost: filtered.filter((c) => c.classification === "Lost").length,
          pending: filtered.filter((c) => c.classification === "Pending").length,
          repeatCases: filtered.filter((c) => c.repeatMissedCalls > 0).length
        }
      });
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/callbacks", async (req, res, next) => {
    try {
      const filters = parseFilters(req.query);
      const category = typeof req.query.category === "string" ? req.query.category : "awaiting_callback";
      const ageing = typeof req.query.ageing === "string" ? req.query.ageing : "ALL";
      const snap = await getAllDataSnapshot();
      const { cases: allCases } = buildAllMissedCallCases(
        snap.callRecords,
        snap.settings,
        snap.leadOverrides,
        Date.now(),
        snap.agentMappings
      );
      let filtered = filterCases(allCases, filters);
      if (category === "awaiting_callback") {
        filtered = filtered.filter((c) => c.classification !== "Recovered" && c.callbackAttempts === 0);
      } else if (category === "attempted_not_connected") {
        filtered = filtered.filter((c) => c.classification !== "Recovered" && c.callbackAttempts > 0);
      } else if (category === "sla_breached") {
        filtered = filtered.filter((c) => c.slaBreached);
      } else if (category === "recovered") {
        filtered = filtered.filter((c) => c.classification === "Recovered");
      } else if (category === "lost") {
        filtered = filtered.filter((c) => c.classification === "Lost");
      } else if (category === "repeat_customer") {
        filtered = filtered.filter((c) => c.repeatMissedCalls > 0);
      }
      if (ageing && ageing !== "ALL") {
        filtered = filtered.filter((c) => c.ageingCategory === ageing);
      }
      filtered.sort((a, b) => b.elapsedMinutes - a.elapsedMinutes);
      const total = filtered.length;
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 25;
      const offset = (page - 1) * pageSize;
      res.json({
        items: filtered.slice(offset, offset + pageSize),
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize))
      });
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/leads/audit", async (_req, res, next) => {
    try {
      const snap = await getAllDataSnapshot();
      res.json({ items: snap.leadAuditLog });
    } catch (err) {
      next(err);
    }
  });
  const leadUpdateSchema = z.object({
    followUpStatus: z.enum(FOLLOW_UP_STATUSES),
    notes: z.string().max(2e3),
    updatedBy: z.string().min(1).max(80).optional(),
    phoneNormalized: z.string().max(24).optional()
  });
  app.patch("/api/leads/:caseKey", writeLimiter, requireAdmin, async (req, res, next) => {
    try {
      const caseKey = decodeURIComponent(req.params.caseKey);
      if (!caseKey || caseKey.length > 180) {
        res.status(400).json({ error: "Invalid lead identifier." });
        return;
      }
      const parsed = leadUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid follow-up update payload." });
        return;
      }
      const snap = await getAllDataSnapshot();
      const prev = snap.leadOverrides.find((o) => o.caseKey === caseKey);
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const updatedBy = parsed.data.updatedBy?.trim() || "MIS Operator";
      const override = {
        caseKey,
        followUpStatus: parsed.data.followUpStatus,
        notes: parsed.data.notes.trim(),
        updatedBy,
        updatedAt: now
      };
      const audit = {
        id: `AUD-${crypto2.randomBytes(6).toString("hex")}`,
        caseKey,
        phoneNormalized: parsed.data.phoneNormalized ?? caseKey.split("::")[0] ?? "",
        action: prev ? "Updated Follow-Up" : "Created Follow-Up",
        previousStatus: prev?.followUpStatus ?? null,
        newStatus: override.followUpStatus,
        previousNotes: prev?.notes ?? null,
        newNotes: override.notes,
        updatedBy,
        createdAt: now
      };
      const saved = await saveLeadOverrideWithAudit(override, audit);
      res.json(saved);
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/call-records", async (req, res, next) => {
    try {
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      let filtered = filterRecords(snap.callRecords, filters);
      const dir = filters.sortDir === "asc" ? 1 : -1;
      filtered = [...filtered].sort((a, b) => {
        switch (filters.sortBy) {
          case "durationSeconds":
            return (a.durationSeconds - b.durationSeconds) * dir;
          case "agent":
            return (a.agentCanonical ?? a.agentRaw).localeCompare(b.agentCanonical ?? b.agentRaw) * dir;
          case "status":
            return a.status.localeCompare(b.status) * dir;
          case "department":
            return a.department.localeCompare(b.department) * dir;
          case "phone":
            return a.phoneNormalized.localeCompare(b.phoneNormalized) * dir;
          default:
            return (Date.parse(a.timestampIso) - Date.parse(b.timestampIso)) * dir;
        }
      });
      const total = filtered.length;
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 25;
      const offset = (page - 1) * pageSize;
      res.json({
        items: filtered.slice(offset, offset + pageSize).map((r) => {
          const p = toIstParts(r.timestampIso);
          return {
            ...r,
            billableSeconds: r.billableSeconds ?? r.durationSeconds,
            pulseCount: r.pulseCount ?? (r.durationSeconds > 0 ? Math.ceil(r.durationSeconds / 60) : 0),
            dateIst: p.displayDate,
            timeIst: p.displayTime
          };
        }),
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize))
      });
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/imports", async (req, res, next) => {
    try {
      const pageRaw = Number(req.query.page);
      const pageSizeRaw = Number(req.query.pageSize);
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
      const pageSize = Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1 && pageSizeRaw <= 100 ? Math.floor(pageSizeRaw) : 25;
      const result = await getImportBatchesPaginated(page, pageSize);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });
  app.delete("/api/imports/:batchId", writeLimiter, requireAdmin, async (req, res, next) => {
    try {
      const batchId = decodeURIComponent(req.params.batchId ?? "").trim();
      if (!batchId || batchId.length > 120) {
        res.status(400).json({ error: "Invalid import batch ID." });
        return;
      }
      const result = await deleteImportBatch(batchId);
      if (!result.deleted) {
        res.status(404).json({ error: `Import batch "${batchId}" was not found.` });
        return;
      }
      res.json({
        ok: true,
        batchId,
        fileName: result.fileName,
        deletedRecords: result.deletedRecords
      });
    } catch (err) {
      next(err);
    }
  });
  app.post("/api/imports/reprocess", writeLimiter, requireAdmin, async (_req, res, next) => {
    try {
      const snap = await getAllDataSnapshot();
      const { cases } = buildAllMissedCallCases(
        snap.callRecords,
        snap.settings,
        snap.leadOverrides,
        Date.now(),
        snap.agentMappings
      );
      res.json({ ok: true, reprocessedCases: cases.length, totalRecords: snap.callRecords.length });
    } catch (err) {
      next(err);
    }
  });
  app.post("/api/imports/preview", writeLimiter, upload.single("file"), async (req, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Please select a CSV or Excel file to upload." });
        return;
      }
      const fileFingerprint = computeFileFingerprint(req.file.buffer);
      const duplicateBatch = await findBatchByFingerprint(fileFingerprint);
      const sheet = parseUploadedBuffer(req.file.buffer, req.file.originalname);
      const snap = await getAllDataSnapshot();
      const existingUids = new Set(snap.callRecords.map((r) => r.uid));
      const dryRun = buildRecordsFromParsedRows(
        sheet.rows,
        sheet.detectedType,
        sheet.suggestedMapping,
        "preview",
        snap.agentMappings,
        existingUids
      );
      res.json({
        fileName: req.file.originalname,
        format: sheet.format,
        detectedType: sheet.detectedType,
        headers: sheet.headers,
        totalRows: sheet.rows.length,
        fileFingerprint,
        duplicateFileBatch: duplicateBatch ? {
          id: duplicateBatch.id,
          fileName: duplicateBatch.fileName,
          createdAt: duplicateBatch.createdAt,
          importedRows: duplicateBatch.importedRows
        } : null,
        previewRows: sheet.rows.slice(0, 12),
        suggestedMapping: sheet.suggestedMapping,
        validationPreview: {
          validRows: dryRun.records.length,
          duplicateRows: dryRun.duplicateInFileOrDb,
          invalidRows: dryRun.invalidRows,
          rejectedRows: dryRun.invalidRows,
          failedRows: dryRun.failedRows,
          unmappedAgents: dryRun.unmappedAgents,
          validationErrors: dryRun.validationErrors
        }
      });
    } catch (err) {
      next(err);
    }
  });
  app.post(
    "/api/imports/confirm",
    writeLimiter,
    requireAdmin,
    upload.single("file"),
    async (req, res, next) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: "Uploaded file is required to confirm import." });
          return;
        }
        const fileFingerprint = computeFileFingerprint(req.file.buffer);
        const existingBatch = await findBatchByFingerprint(fileFingerprint);
        if (existingBatch) {
          res.status(409).json({
            error: `Duplicate file detected. This exact file was already uploaded as "${existingBatch.fileName}" (Batch ID: ${existingBatch.id}) on ${new Date(existingBatch.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST.`,
            duplicateBatch: {
              id: existingBatch.id,
              fileName: existingBatch.fileName,
              createdAt: existingBatch.createdAt
            }
          });
          return;
        }
        const fileTypeRaw = typeof req.body.fileType === "string" ? req.body.fileType : "";
        const mappingRaw = typeof req.body.mapping === "string" ? req.body.mapping : "{}";
        let mapping = {};
        try {
          const parsed = JSON.parse(mappingRaw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            for (const [k, v] of Object.entries(parsed)) {
              if (typeof v === "string") mapping[k] = v;
            }
          }
        } catch {
          res.status(400).json({ error: "Invalid column mapping format." });
          return;
        }
        const sheet = parseUploadedBuffer(req.file.buffer, req.file.originalname);
        const fileType = fileTypeRaw === "missed_call_details" || fileTypeRaw === "call_records" ? fileTypeRaw : sheet.detectedType;
        const snap = await getAllDataSnapshot();
        const existingUids = new Set(snap.callRecords.map((r) => r.uid));
        const batchId = `IMP-${Date.now()}-${crypto2.randomBytes(3).toString("hex")}`;
        const built = buildRecordsFromParsedRows(
          sheet.rows,
          fileType,
          mapping,
          batchId,
          snap.agentMappings,
          existingUids
        );
        const batch = {
          id: batchId,
          fileName: req.file.originalname.slice(0, 200),
          fileType,
          format: sheet.format,
          totalRows: sheet.rows.length,
          validRows: built.records.length,
          importedRows: 0,
          duplicateRows: built.duplicateInFileOrDb,
          invalidRows: built.invalidRows,
          rejectedRows: built.invalidRows,
          failedRows: built.failedRows,
          status: "completed",
          fileFingerprint,
          unmappedAgents: built.unmappedAgents,
          columnMapping: mapping,
          notes: "",
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        const result = await insertCallRecordsIdempotent(batch, built.records);
        res.status(201).json({
          batch: {
            ...batch,
            importedRows: result.imported,
            duplicateRows: built.duplicateInFileOrDb + result.duplicates
          },
          summary: {
            totalRows: sheet.rows.length,
            validRows: built.records.length,
            importedRows: result.imported,
            duplicateRows: built.duplicateInFileOrDb + result.duplicates,
            invalidRows: built.invalidRows,
            rejectedRows: built.invalidRows,
            failedRows: built.failedRows,
            unmappedAgents: built.unmappedAgents,
            validationErrors: built.validationErrors
          }
        });
      } catch (err) {
        next(err);
      }
    }
  );
  const agentMappingSchema = z.object({
    rawName: z.string().min(1).max(120),
    canonicalAgent: z.enum(APPROVED_AGENTS)
  });
  app.post("/api/mappings", writeLimiter, requireAdmin, async (req, res, next) => {
    try {
      const parsed = agentMappingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Select one of the 21 approved agents to map." });
        return;
      }
      await saveAgentMapping(parsed.data.rawName, parsed.data.canonicalAgent);
      res.json({ ok: true, rawName: parsed.data.rawName, canonicalAgent: parsed.data.canonicalAgent });
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/settings", async (_req, res, next) => {
    try {
      const snap = await getAllDataSnapshot();
      res.json(snap.settings);
    } catch (err) {
      next(err);
    }
  });
  const settingsSchema = z.object({
    slaThresholdMinutes: z.number().int().min(1).max(1440),
    observationWindowHours: z.number().int().min(1).max(720),
    minSampleForRanking: z.number().int().min(1).max(500),
    defaultDateRange: z.string().min(1).max(32).optional(),
    retentionDays: z.number().int().min(30).max(3650).optional(),
    departments: z.array(z.string().min(1).max(40)).min(1).max(30),
    scoreWeights: z.object({
      recoveryRate: z.number().min(0).max(100),
      slaCompliance: z.number().min(0).max(100),
      fastRecovery: z.number().min(0).max(100),
      lowLostRate: z.number().min(0).max(100)
    }).optional()
  });
  app.put("/api/settings", writeLimiter, requireAdmin, async (req, res, next) => {
    try {
      const parsed = settingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid settings values provided." });
        return;
      }
      const updated = await updateSettings(parsed.data);
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });
  app.post("/api/sample-data", writeLimiter, requireAdmin, async (_req, res, next) => {
    try {
      const { batch, records } = generateSampleDataset();
      const result = await insertCallRecordsIdempotent(batch, records);
      res.status(201).json({
        imported: result.imported,
        duplicates: result.duplicates,
        totalRows: records.length
      });
    } catch (err) {
      next(err);
    }
  });
  app.delete("/api/data", writeLimiter, requireAdmin, async (_req, res, next) => {
    try {
      await clearAllData();
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });
  app.get("/api/export/:report", async (req, res, next) => {
    try {
      const report = req.params.report;
      const format = req.query.format === "xlsx" ? "xlsx" : "csv";
      const filters = parseFilters(req.query);
      const snap = await getAllDataSnapshot();
      const dashboard = buildDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters
      );
      const central = buildCentralDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.agentMappings,
        snap.settings,
        filters
      );
      const { cases: allCases } = buildAllMissedCallCases(
        snap.callRecords,
        snap.settings,
        snap.leadOverrides,
        Date.now(),
        snap.agentMappings
      );
      const cases = filterCases(allCases, filters);
      switch (report) {
        case "overall-summary": {
          const rows = [
            ...central.comparisonRows.map((c) => ({
              Section: "Event-wise vs Actual Unique",
              Metric: `${c.metric} (Event-wise / Unique)`,
              Value: `${c.eventWise} / ${c.actualUnique}`
            })),
            {
              Section: "Recovery Analysis",
              Metric: "Recovery %",
              Value: central.recoverySummary.recoveryPct ?? "N/A"
            },
            {
              Section: "Recovery Analysis",
              Metric: "Lost %",
              Value: central.recoverySummary.lostPct ?? "N/A"
            },
            {
              Section: "Recovery Analysis",
              Metric: "Average Recovery Time",
              Value: formatAvgDuration(central.recoverySummary.avgRecoverySeconds)
            },
            {
              Section: "Reconciliation",
              Metric: "All Reconciliation Checks Passed",
              Value: central.reconciliationAllPassed ? "YES" : "NO"
            }
          ];
          sendTabularExport(res, rows, "pulseline_overall_summary", format, "Overall Summary");
          return;
        }
        case "recovery-analysis": {
          const rows = [
            ...central.recoveryAgentRows,
            central.recoveryAgentTotal
          ].map((r) => ({
            "Agent Name": r.agentName,
            "Missed Customers Owned": r.missedCustomersOwned,
            "Recovered (As Missed Owner)": r.recoveredAsMissedOwner,
            "Recovered (As Recovery Agent)": r.recoveredAsRecoveryAgent,
            "Avg Recovery Time (Recovery Agent)": formatAvgDuration(
              r.avgRecoverySecondsAsRecoveryAgent
            ),
            "Within 5 Min": r.rec5,
            "Within 10 Min": r.rec10,
            "Within 15 Min": r.rec15,
            "Within 20 Min": r.rec20,
            "Within 25 Min": r.rec25,
            "Within 30 Min": r.rec30,
            "Within 60 Min": r.rec60,
            "Above 60 Min": r.recAbove60
          }));
          sendTabularExport(res, rows, "pulseline_recovery_analysis", format, "Recovery Analysis");
          return;
        }
        case "data-quality": {
          const rows = [
            ...central.reconciliationChecks.map((c) => ({
              Category: "Reconciliation",
              Check: c.label,
              Expected: c.expected,
              Actual: c.actual,
              Delta: c.delta,
              Status: c.passed ? "PASS" : "MISMATCH",
              Detail: c.detail
            })),
            ...central.dataQualityDiagnostics.map((d) => ({
              Category: "Data Quality",
              Check: d.label,
              Expected: 0,
              Actual: d.count,
              Delta: d.count,
              Status: d.severity.toUpperCase(),
              Detail: d.detail
            }))
          ];
          sendTabularExport(res, rows, "pulseline_data_quality", format, "Data Quality");
          return;
        }
        case "agent-performance": {
          const rows = [...central.agentReconciliationRows, central.agentReconciliationTotal].map((a) => ({
            "Agent Name": a.agentName,
            "Total Call Events": a.totalCallEvents,
            "Total Unique Customers": a.totalUniqueCustomers,
            "Event-wise Missed Calls": a.eventWiseMissedCalls,
            "Actual Unique Missed Customers": a.actualUniqueMissedCustomers,
            "Recovered Unique Customers": a.recoveredUniqueCustomers,
            "Lost Unique Customers": a.lostUniqueCustomers,
            "Recovery Time": formatAvgDuration(a.avgRecoverySeconds)
          }));
          sendTabularExport(res, rows, "pulseline_agent_performance", format, "Agent Performance");
          return;
        }
        case "missed-calls":
        case "lost-leads":
        case "callback-management": {
          const subset = report === "lost-leads" ? cases.filter((c) => c.classification === "Lost") : cases;
          const rows = subset.map((c) => ({
            "Missed Call Date": c.missedCallDate,
            "Missed Call Time": c.missedCallTime,
            "Phone Number": c.phoneDisplay,
            "Lead Owner": c.leadOwner,
            "Missed By": c.missedBy,
            "Connected Status": c.connectedStatus,
            "Connected By": c.connectedBy ?? "",
            "Recovery Time (min)": c.recoveryMinutes ?? "",
            "Recovery Bucket": c.exclusiveBucket,
            "Lead Classification": c.classification,
            Notes: c.notes
          }));
          sendTabularExport(res, rows, `pulseline_${report}`, format, report.replace(/-/g, " "));
          return;
        }
        case "sla-performance": {
          const rows = dashboard.sla.breaches.map((b) => ({
            "Phone Number": b.phoneDisplay,
            "Missed Date": b.missedCallDate,
            "Missed Time": b.missedCallTime,
            "Lead Owner": b.leadOwner,
            "Elapsed / Recovery (min)": b.recoveryMinutes ?? b.elapsedMinutes,
            "SLA Status": b.slaStatus,
            Classification: b.classification
          }));
          sendTabularExport(res, rows, "pulseline_sla_performance", format, "SLA Report");
          return;
        }
        case "repeat-callers": {
          const rows = dashboard.repeatCallers.map((r) => ({
            "Phone Number": r.phoneDisplay,
            "Total Missed Events": r.totalMissedCalls,
            Category: r.category,
            "First Missed": r.firstMissedLabel,
            "Latest Missed": r.lastMissedLabel,
            "Callback Attempts": r.totalCallbackAttempts,
            "Successful Connections": r.successfulConnections,
            "Assigned Agent": r.assignedAgent,
            "Current Status": r.currentStatus
          }));
          sendTabularExport(res, rows, "pulseline_repeat_callers", format, "Repeat Callers");
          return;
        }
        case "daily-historical": {
          const rows = central.overallDay.map((d) => ({
            Date: d.dateLabel,
            "Total Incoming Calls": d.totalIncomingCalls,
            "Total Missed Calls": d.totalMissedCalls,
            "Missed Percentage": d.missedPercentage === null ? "N/A" : `${d.missedPercentage.toFixed(1)}%`,
            "Recovered Unique": d.recoveredCount,
            "Average Recovery Time": formatAvgDuration(d.avgRecoverySeconds)
          }));
          sendTabularExport(res, rows, "pulseline_daily_historical", format, "Daily Report");
          return;
        }
        case "template": {
          const type = req.query.type === "missed_call_details" ? "missed_call_details" : "call_records";
          if (type === "missed_call_details") {
            sendTabularExport(
              res,
              [
                {
                  "Missed Call Date": "31/12/2026 10:15:00",
                  "Phone Number": "9876543210",
                  "Lead Owner": "Alisha",
                  "Missed By": "Alisha",
                  "Connected Date": "31/12/2026 10:19:00",
                  "Connected Status": "Connected",
                  "Connected By": "Alisha"
                }
              ],
              "myoperator_missed_call_details_template",
              "csv"
            );
            return;
          }
          sendTabularExport(
            res,
            [
              {
                UID: "MO-SAMPLE-001",
                Event: "Missed Call",
                Type: "incoming",
                Status: "missed",
                From: "+91 9876543210",
                Name: "Rohan Sharma",
                Country: "India",
                State: "Delhi",
                "Duration (in seconds)": 0,
                Timestamp: "31/12/2026 10:15:00",
                "User detail": "Alisha",
                Department: "OPD",
                "Log source": "MyOperator IVR",
                "Any note": ""
              }
            ],
            "myoperator_call_records_template",
            "csv"
          );
          return;
        }
        default:
          res.status(404).json({ error: "Unknown export report requested." });
      }
    } catch (err) {
      next(err);
    }
  });
  app.use((err, _req, res, _next) => {
    console.error("API Error:", err);
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: `File upload error: ${err.message}` });
      return;
    }
    const message = err instanceof Error && err.message && err.message.length < 240 ? err.message : "An unexpected server error occurred.";
    res.status(500).json({ error: message });
  });
  return app;
}

// server.ts
dotenv.config({ path: ".env.local" });
dotenv.config();
var PORT = Number(process.env.PORT ?? 3e3);
var isProd = process.env.NODE_ENV === "production";
async function bootstrap() {
  const app = createApiApp();
  if (isProd) {
    const distDir = path2.resolve(process.cwd(), "dist");
    if (fs2.existsSync(distDir)) {
      app.use(express2.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path2.join(distDir, "index.html"));
      });
    }
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`PulseLine MIS server listening on http://localhost:${PORT}`);
  });
}
bootstrap();
