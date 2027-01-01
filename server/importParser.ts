import crypto from 'node:crypto';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { AgentMapping, CallRecord } from '../shared/constants.ts';
import { inferDefaultDepartment } from './db.ts';
import { normalizePhone, parseUserDetail, parseUserDetailLegs, resolveCanonicalAgent } from './recoveryEngine.ts';

export type ImportFileType = 'call_records' | 'missed_call_details';
export type ImportFormat = 'csv' | 'xlsx';

export interface ParsedSheet {
  format: ImportFormat;
  detectedType: ImportFileType;
  headers: string[];
  rows: Record<string, string>[];
  suggestedMapping: Record<string, string>;
}

export const CALL_RECORD_FIELDS = [
  'uid',
  'event',
  'type',
  'status',
  'from',
  'name',
  'country',
  'state',
  'duration',
  'timestamp',
  'userDetail',
  'department',
  'logSource',
  'note',
] as const;

export const MISSED_DETAIL_FIELDS = [
  'missedCallDate',
  'phoneNumber',
  'leadOwner',
  'missedBy',
  'connectedDate',
  'connectedStatus',
  'connectedBy',
] as const;

const HEADER_SYNONYMS: Record<string, string[]> = {
  uid: ['uid', 'call id', 'call_id', 'callid', 'id', 'reference id', 'ref id'],
  event: ['event', 'call event', 'action'],
  type: ['type', 'call type', 'direction', 'call direction'],
  status: ['status', 'call status', 'disposition'],
  from: ['from', 'phone', 'phone number', 'caller', 'number', 'mobile', 'contact number', 'customer number'],
  name: ['name', 'caller name', 'contact name', 'customer name', 'client name'],
  country: ['country'],
  state: ['state', 'circle', 'region'],
  duration: ['duration (in seconds)', 'duration', 'duration_seconds', 'call duration', 'talk time', 'sec'],
  timestamp: ['timestamp', 'date', 'time', 'date & time', 'datetime', 'call time', 'created at', 'start time'],
  userDetail: ['user detail', 'user_detail', 'agent', 'agent name', 'user', 'handled by', 'assigned to', 'owner'],
  department: ['department', 'dept', 'team', 'queue', 'group'],
  logSource: ['log source', 'log_source', 'source', 'channel'],
  note: ['any note', 'note', 'notes', 'remarks', 'comment', 'comments'],
  // Missed Call Details fields
  missedCallDate: ['missed call date', 'missed date', 'missed_call_date', 'missed time', 'first missed', 'missed at'],
  phoneNumber: ['phone number', 'phone', 'mobile', 'number', 'from', 'contact number', 'customer number'],
  leadOwner: ['lead owner', 'lead_owner', 'owner', 'assigned agent', 'agent', 'agent name'],
  missedBy: ['missed by', 'missed_by', 'ringing agent', 'user detail'],
  connectedDate: ['connected date', 'connected_date', 'callback date', 'connected time', 'recovered date'],
  connectedStatus: ['connected status', 'connected_status', 'recovery status', 'callback status', 'status'],
  connectedBy: ['connected by', 'connected_by', 'recovered by', 'callback agent'],
};

function sanitizeCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val).trim();
}

export function parseUploadedBuffer(buffer: Buffer, fileName: string): ParsedSheet {
  const lowerName = fileName.toLowerCase();
  const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
  let headers: string[] = [];
  let rows: Record<string, string>[] = [];

  if (isExcel) {
    const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('The uploaded Excel workbook contains no sheets.');
    }
    const sheet = wb.Sheets[firstSheetName];
    const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '',
      raw: false,
    });
    if (jsonRows.length > 0) {
      headers = Object.keys(jsonRows[0]).map((h) => h.trim()).filter(Boolean);
      rows = jsonRows.map((row) => {
        const clean: Record<string, string> = {};
        for (const h of headers) {
          clean[h] = sanitizeCell(row[h]);
        }
        return clean;
      });
    }
  } else {
    const text = buffer.toString('utf-8').replace(/^\uFEFF/, '');
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim(),
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new Error(`Unable to parse CSV file: ${parsed.errors[0].message}`);
    }
    headers = (parsed.meta.fields ?? []).map((h) => h.trim()).filter(Boolean);
    rows = parsed.data.map((row) => {
      const clean: Record<string, string> = {};
      for (const h of headers) {
        clean[h] = sanitizeCell(row[h]);
      }
      return clean;
    });
  }

  // Detect file type
  const headerLowerSet = headers.map((h) => h.toLowerCase());
  const looksLikeMissedDetails =
    headerLowerSet.some((h) => h.includes('missed call date') || h.includes('lead owner') || h.includes('missed by')) ||
    headerLowerSet.some((h) => h.includes('connected status') || h.includes('connected by'));
  const detectedType: ImportFileType = looksLikeMissedDetails ? 'missed_call_details' : 'call_records';

  const suggestedMapping = autoMapHeaders(headers, detectedType);

  return {
    format: isExcel ? 'xlsx' : 'csv',
    detectedType,
    headers,
    rows,
    suggestedMapping,
  };
}

export function autoMapHeaders(
  headers: string[],
  fileType: ImportFileType
): Record<string, string> {
  const fields = fileType === 'missed_call_details' ? MISSED_DETAIL_FIELDS : CALL_RECORD_FIELDS;
  const mapping: Record<string, string> = {};
  const lowerHeaders = headers.map((h) => ({ raw: h, lower: h.toLowerCase().trim() }));

  for (const field of fields) {
    const syns = HEADER_SYNONYMS[field] ?? [field.toLowerCase()];
    // Exact match pass first
    let found = lowerHeaders.find((h) => syns.includes(h.lower));
    // Partial match pass second
    if (!found) {
      found = lowerHeaders.find((h) => syns.some((s) => h.lower.includes(s)));
    }
    if (found) {
      mapping[field] = found.raw;
    }
  }
  return mapping;
}

export function parseFlexibleTimestamp(raw: string): string | null {
  const str = (raw ?? '').trim();
  if (!str) return null;

  // Already ISO or standard YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(str);
    const candidate = hasTz ? str : `${str.replace(' ', 'T')}+05:30`;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }

  // DD/MM/YYYY or DD-MM-YYYY (with optional HH:mm[:ss] [AM/PM])
  const dmy = str.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:[,\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i
  );
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    let hour = Number(dmy[4] ?? 0);
    const min = Number(dmy[5] ?? 0);
    const sec = Number(dmy[6] ?? 0);
    const ampm = dmy[7]?.toUpperCase();
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const isoIst = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}+05:30`;
      const ms = Date.parse(isoIst);
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
  }

  // Fallback native Date parse
  const fallbackMs = Date.parse(str);
  if (Number.isFinite(fallbackMs)) return new Date(fallbackMs).toISOString();

  return null;
}

export function buildRecordsFromParsedRows(
  rows: Record<string, string>[],
  fileType: ImportFileType,
  mapping: Record<string, string>,
  batchId: string,
  existingMappings: AgentMapping[],
  existingUids: Set<string>
): {
  records: CallRecord[];
  invalidRows: number;
  duplicateInFileOrDb: number;
  failedRows: number;
  unmappedAgents: string[];
  validationErrors: { rowNumber: number; reason: string }[];
} {
  const records: CallRecord[] = [];
  const seenUids = new Set<string>(existingUids);
  const unmappedSet = new Set<string>();
  const validationErrors: { rowNumber: number; reason: string }[] = [];

  let invalidRows = 0;
  let duplicateInFileOrDb = 0;
  let failedRows = 0;
  const createdAt = new Date().toISOString();

  const pick = (row: Record<string, string>, field: string): string => {
    const col = mapping[field];
    if (!col) return '';
    return (row[col] ?? '').trim();
  };

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      if (fileType === 'missed_call_details') {
        const phoneRaw = pick(row, 'phoneNumber');
        const phoneNormalized = normalizePhone(phoneRaw);
        const missedIso = parseFlexibleTimestamp(pick(row, 'missedCallDate'));
        if (!phoneNormalized || phoneNormalized.length < 7) {
          invalidRows++;
          if (validationErrors.length < 25) {
            validationErrors.push({ rowNumber: i + 2, reason: 'Invalid or missing phone number' });
          }
          continue;
        }
        if (!missedIso) {
          invalidRows++;
          if (validationErrors.length < 25) {
            validationErrors.push({ rowNumber: i + 2, reason: 'Invalid or missing Missed Call Date' });
          }
          continue;
        }

        const leadOwnerRaw = pick(row, 'leadOwner') || pick(row, 'missedBy');
        const missedBy = pick(row, 'missedBy') || leadOwnerRaw;
        const connectedDateIso = parseFlexibleTimestamp(pick(row, 'connectedDate'));
        const connectedStatusRaw = pick(row, 'connectedStatus') || (connectedDateIso ? 'Connected' : 'Not Connected');
        const connectedByRaw = pick(row, 'connectedBy');

        const deterministicUid = `MCD-${crypto
          .createHash('sha1')
          .update(`${phoneNormalized}|${missedIso}|${leadOwnerRaw.toLowerCase()}`)
          .digest('hex')
          .slice(0, 18)}`;

        if (seenUids.has(deterministicUid)) {
          duplicateInFileOrDb++;
          continue;
        }
        seenUids.add(deterministicUid);

        const resolved = resolveCanonicalAgent(leadOwnerRaw, existingMappings);
        const parsedDetail = parseUserDetail(missedBy || leadOwnerRaw);
        for (const leg of parseUserDetailLegs(missedBy || leadOwnerRaw)) {
          if (leg.agentName !== 'Unassigned' && resolveCanonicalAgent(leg.rawSegment, existingMappings).isUnmapped) {
            unmappedSet.add(leg.agentName);
          }
        }

        records.push({
          uid: deterministicUid,
          importBatchId: batchId,
          event: 'Missed Call',
          callType: 'incoming',
          status: 'missed',
          phoneRaw: phoneRaw || phoneNormalized,
          phoneNormalized,
          contactName: '',
          country: 'India',
          state: '',
          durationSeconds: 0,
          timestampIso: missedIso,
          userDetail: missedBy,
          agentRaw: leadOwnerRaw,
          agentCanonical: resolved.canonical,
          agentExtension: parsedDetail.extension,
          isUnmappedAgent: resolved.isUnmapped,
          department: resolved.canonical ? inferDefaultDepartment(resolved.canonical) : 'General',
          logSource: 'Missed Call Details Import',
          note: '',
          sourceKind: 'missed_call_detail',
          leadOwnerRaw,
          connectedDateIso,
          connectedStatusRaw,
          connectedByRaw,
          createdAt,
        });
      } else {
        const phoneRaw = pick(row, 'from');
        const phoneNormalized = normalizePhone(phoneRaw);
        const timestampIso = parseFlexibleTimestamp(pick(row, 'timestamp'));
        if (!phoneNormalized || phoneNormalized.length < 7) {
          invalidRows++;
          if (validationErrors.length < 25) {
            validationErrors.push({ rowNumber: i + 2, reason: 'Invalid or missing phone number' });
          }
          continue;
        }
        if (!timestampIso) {
          invalidRows++;
          if (validationErrors.length < 25) {
            validationErrors.push({ rowNumber: i + 2, reason: 'Invalid or missing timestamp' });
          }
          continue;
        }

        const rawUid = pick(row, 'uid');
        const event = pick(row, 'event') || 'Call';
        const callType = pick(row, 'type') || 'incoming';
        const status = pick(row, 'status') || 'connected';
        const agentRaw = pick(row, 'userDetail');

        const uid =
          rawUid ||
          `MO-${crypto
            .createHash('sha1')
            .update(`${phoneNormalized}|${timestampIso}|${event}|${callType}|${status}|${agentRaw}`)
            .digest('hex')
            .slice(0, 18)}`;

        if (seenUids.has(uid)) {
          duplicateInFileOrDb++;
          continue;
        }
        seenUids.add(uid);

        const resolved = resolveCanonicalAgent(agentRaw, existingMappings);
        const parsedDetail = parseUserDetail(agentRaw);
        for (const leg of parseUserDetailLegs(agentRaw)) {
          if (leg.agentName !== 'Unassigned' && resolveCanonicalAgent(leg.rawSegment, existingMappings).isUnmapped) {
            unmappedSet.add(leg.agentName);
          }
        }

        const durParsed = Number.parseFloat(pick(row, 'duration').replace(/[^\d.]/g, ''));
        const durationSeconds = Number.isFinite(durParsed) && durParsed >= 0 ? Math.round(durParsed) : 0;
        const deptRaw = pick(row, 'department');
        const department =
          deptRaw || (resolved.canonical ? inferDefaultDepartment(resolved.canonical) : 'General');

        records.push({
          uid,
          importBatchId: batchId,
          event,
          callType,
          status,
          phoneRaw: phoneRaw || phoneNormalized,
          phoneNormalized,
          contactName: pick(row, 'name'),
          country: pick(row, 'country') || 'India',
          state: pick(row, 'state'),
          durationSeconds,
          timestampIso,
          userDetail: agentRaw,
          agentRaw,
          agentCanonical: resolved.canonical,
          agentExtension: parsedDetail.extension,
          isUnmappedAgent: resolved.isUnmapped,
          department,
          logSource: pick(row, 'logSource') || 'MyOperator',
          note: pick(row, 'note'),
          sourceKind: 'call_record',
          leadOwnerRaw: agentRaw,
          connectedDateIso: null,
          connectedStatusRaw: '',
          connectedByRaw: '',
          createdAt,
        });
      }
    } catch {
      failedRows++;
      if (validationErrors.length < 25) {
        validationErrors.push({ rowNumber: i + 2, reason: 'Unexpected error while parsing row' });
      }
    }
  }

  return {
    records,
    invalidRows,
    duplicateInFileOrDb,
    failedRows,
    unmappedAgents: Array.from(unmappedSet).sort(),
    validationErrors,
  };
}
