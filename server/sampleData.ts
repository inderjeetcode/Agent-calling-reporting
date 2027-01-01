import { APPROVED_AGENTS, type CallRecord, type ImportBatch } from '../shared/constants.ts';
import { inferDefaultDepartment } from './db.ts';
import { normalizePhone } from './recoveryEngine.ts';

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const CONTACT_NAMES = [
  'Rohan Sharma',
  'Priya Nair',
  'Amit Verma',
  'Neha Kapoor',
  'Siddharth Malhotra',
  'Ananya Iyer',
  'Karan Mehta',
  'Divya Joshi',
  'Rajesh Khanna',
  'Sneha Gupta',
  'Vikram Desai',
  'Meera Krishnan',
  'Arvind Patel',
  'Pooja Bhatia',
  'Suresh Reddy',
  'Kavita Menon',
  'Manish Tiwari',
  'Ritu Chauhan',
  'Gaurav Arora',
  'Nisha Agarwal',
];

const UNMAPPED_RAW_AGENTS = ['Front Desk Temp', 'Ext-209 Overflow'];

export function generateSampleDataset(nowMs: number = Date.now()): {
  batch: ImportBatch;
  records: CallRecord[];
} {
  const rand = seededRandom(20261231);
  const batchId = 'batch-sample-maxpetz-001';
  const records: CallRecord[] = [];
  const createdAt = new Date(nowMs).toISOString();

  // Create a pool of realistic Indian pet-parent numbers (with repeat callers)
  const phones: { phone: string; name: string; state: string }[] = [];
  for (let i = 0; i < 165; i++) {
    const prefix = ['98', '99', '97', '96', '95', '93', '88', '70', '81'][Math.floor(rand() * 9)];
    const tail = String(10000000 + Math.floor(rand() * 89999999));
    const phone = `${prefix}${tail}`;
    const stateList = ['Delhi', 'Haryana', 'Uttar Pradesh', 'Telangana', 'Maharashtra'];
    phones.push({
      phone,
      name: CONTACT_NAMES[i % CONTACT_NAMES.length],
      state: stateList[i % stateList.length],
    });
  }

  let uidCounter = 1;
  const nextUid = () => `MO-${batchId}-${String(uidCounter++).padStart(5, '0')}`;

  // Generate 28 days of calling activity ending at nowMs (so recent hours create real Pending cases!)
  const totalDays = 28;

  for (let d = 0; d < totalDays; d++) {
    const dayBaseMs = nowMs - d * 24 * 60 * 60 * 1000;
    const missedPerDay = d === 0 ? 18 : d < 7 ? 16 : 12;

    // Regular answered incoming calls for call-volume context
    const answeredPerDay = d < 7 ? 24 : 18;
    for (let a = 0; a < answeredPerDay; a++) {
      const agent = APPROVED_AGENTS[Math.floor(rand() * APPROVED_AGENTS.length)];
      const contact = phones[Math.floor(rand() * phones.length)];
      const hourOffset = Math.floor(rand() * 20) + 1;
      const tsMs = Math.min(nowMs - 60_000, dayBaseMs - hourOffset * 3600_000 + Math.floor(rand() * 3500_000));
      records.push({
        uid: nextUid(),
        importBatchId: batchId,
        event: 'Incoming Call',
        callType: 'incoming',
        status: 'connected',
        phoneRaw: `+91 ${contact.phone}`,
        phoneNormalized: normalizePhone(contact.phone),
        contactName: contact.name,
        country: 'India',
        state: contact.state,
        durationSeconds: 45 + Math.floor(rand() * 260),
        timestampIso: new Date(tsMs).toISOString(),
        userDetail: agent,
        agentRaw: agent,
        agentCanonical: agent,
        isUnmappedAgent: false,
        department: inferDefaultDepartment(agent),
        logSource: 'MyOperator IVR',
        note: 'Routine veterinary inquiry answered.',
        sourceKind: 'call_record',
        leadOwnerRaw: agent,
        connectedDateIso: null,
        connectedStatusRaw: '',
        connectedByRaw: '',
        createdAt,
      });
    }

    // Missed calls with realistic recovery timelines across all exclusive buckets
    for (let m = 0; m < missedPerDay; m++) {
      // Bias slightly toward repeat callers (first 25 numbers get extra hits)
      const isRepeat = rand() < 0.28;
      const contact = isRepeat
        ? phones[Math.floor(rand() * 22)]
        : phones[22 + Math.floor(rand() * (phones.length - 22))];

      const useUnmapped = rand() < 0.035;
      const agentRaw = useUnmapped
        ? UNMAPPED_RAW_AGENTS[Math.floor(rand() * UNMAPPED_RAW_AGENTS.length)]
        : APPROVED_AGENTS[Math.floor(rand() * APPROVED_AGENTS.length)];
      const agentCanonical = useUnmapped ? null : agentRaw;
      const dept = useUnmapped ? 'General' : inferDefaultDepartment(agentRaw);

      // Distribute across hospital operating hours (heavier 09:00-21:00, some night emergency)
      const maxHoursBack = d === 0 ? 18 : 23;
      const minsBack = Math.floor(rand() * maxHoursBack * 60) + (d === 0 ? 3 : 10);
      const missedMs = Math.max(nowMs - totalDays * 86400_000, dayBaseMs - minsBack * 60_000);

      records.push({
        uid: nextUid(),
        importBatchId: batchId,
        event: 'Missed Call',
        callType: 'incoming',
        status: rand() < 0.7 ? 'missed' : 'no answer',
        phoneRaw: `+91 ${contact.phone}`,
        phoneNormalized: normalizePhone(contact.phone),
        contactName: contact.name,
        country: 'India',
        state: contact.state,
        durationSeconds: 0,
        timestampIso: new Date(missedMs).toISOString(),
        userDetail: agentRaw,
        agentRaw,
        agentCanonical,
        isUnmappedAgent: useUnmapped,
        department: dept,
        logSource: 'MyOperator IVR',
        note: dept === 'Emergency' ? 'Urgent triage line miss.' : '',
        sourceKind: 'call_record',
        leadOwnerRaw: agentRaw,
        connectedDateIso: null,
        connectedStatusRaw: '',
        connectedByRaw: '',
        createdAt,
      });

      // Occasional second missed call from same caller within 10 minutes
      if (isRepeat && rand() < 0.55) {
        const repeatMs = Math.min(nowMs - 30_000, missedMs + (2 + Math.floor(rand() * 7)) * 60_000);
        records.push({
          uid: nextUid(),
          importBatchId: batchId,
          event: 'Missed Call',
          callType: 'incoming',
          status: 'missed',
          phoneRaw: `+91 ${contact.phone}`,
          phoneNormalized: normalizePhone(contact.phone),
          contactName: contact.name,
          country: 'India',
          state: contact.state,
          durationSeconds: 0,
          timestampIso: new Date(repeatMs).toISOString(),
          userDetail: agentRaw,
          agentRaw,
          agentCanonical,
          isUnmappedAgent: useUnmapped,
          department: dept,
          logSource: 'MyOperator IVR',
          note: 'Caller retried before callback.',
          sourceKind: 'call_record',
          leadOwnerRaw: agentRaw,
          connectedDateIso: null,
          connectedStatusRaw: '',
          connectedByRaw: '',
          createdAt,
        });
      }

      // Decide outcome: Pending (only for recent day 0-1), Lost, or Recovered across buckets
      const roll = rand();
      const ageHours = (nowMs - missedMs) / 3600_000;

      if (ageHours < 22 && roll < 0.34) {
        // Still pending within 24h observation window (some already breaching 5-min SLA)
        if (rand() < 0.45 && missedMs + 8 * 60_000 < nowMs) {
          records.push({
            uid: nextUid(),
            importBatchId: batchId,
            event: 'Outgoing Call',
            callType: 'outgoing',
            status: 'no answer',
            phoneRaw: `+91 ${contact.phone}`,
            phoneNormalized: normalizePhone(contact.phone),
            contactName: contact.name,
            country: 'India',
            state: contact.state,
            durationSeconds: 0,
            timestampIso: new Date(missedMs + 8 * 60_000).toISOString(),
            userDetail: agentRaw,
            agentRaw,
            agentCanonical,
            isUnmappedAgent: useUnmapped,
            department: dept,
            logSource: 'MyOperator Dialer',
            note: 'Callback attempted, pet parent did not pick up.',
            sourceKind: 'call_record',
            leadOwnerRaw: agentRaw,
            connectedDateIso: null,
            connectedStatusRaw: '',
            connectedByRaw: '',
            createdAt,
          });
        }
        continue;
      }

      if (roll < 0.17) {
        // Lost lead (failed callback attempt, never connected)
        if (rand() < 0.65 && missedMs + 40 * 60_000 < nowMs) {
          records.push({
            uid: nextUid(),
            importBatchId: batchId,
            event: 'Outgoing Call',
            callType: 'outgoing',
            status: 'unanswered',
            phoneRaw: `+91 ${contact.phone}`,
            phoneNormalized: normalizePhone(contact.phone),
            contactName: contact.name,
            country: 'India',
            state: contact.state,
            durationSeconds: 0,
            timestampIso: new Date(missedMs + (12 + Math.floor(rand() * 35)) * 60_000).toISOString(),
            userDetail: agentRaw,
            agentRaw,
            agentCanonical: agentCanonical,
            isUnmappedAgent: useUnmapped,
            department: dept,
            logSource: 'MyOperator Dialer',
            note: 'No answer on follow-up attempt.',
            sourceKind: 'call_record',
            leadOwnerRaw: agentRaw,
            connectedDateIso: null,
            connectedStatusRaw: '',
            connectedByRaw: '',
            createdAt,
          });
        }
        continue;
      }

      // Recovered across all 8 exclusive recovery buckets
      let recMins: number;
      const bRoll = rand();
      if (bRoll < 0.34) recMins = 0.8 + rand() * 4.0; // 0-5 min
      else if (bRoll < 0.50) recMins = 5.2 + rand() * 4.6; // 5-10 min
      else if (bRoll < 0.62) recMins = 10.2 + rand() * 4.6; // 10-15 min
      else if (bRoll < 0.71) recMins = 15.2 + rand() * 4.6; // 15-20 min
      else if (bRoll < 0.78) recMins = 20.2 + rand() * 4.6; // 20-25 min
      else if (bRoll < 0.84) recMins = 25.2 + rand() * 4.6; // 25-30 min
      else if (bRoll < 0.93) recMins = 30.5 + rand() * 28.0; // 30-60 min
      else recMins = 65 + rand() * 140; // >60 min

      const connMs = missedMs + Math.round(recMins * 60_000);
      if (connMs > nowMs - 10_000) continue;

      // Optional failed attempt before successful connection
      if (recMins > 10 && rand() < 0.45) {
        const failMs = missedMs + Math.round(recMins * 0.45 * 60_000);
        records.push({
          uid: nextUid(),
          importBatchId: batchId,
          event: 'Outgoing Call',
          callType: 'outgoing',
          status: 'no answer',
          phoneRaw: `+91 ${contact.phone}`,
          phoneNormalized: normalizePhone(contact.phone),
          contactName: contact.name,
          country: 'India',
          state: contact.state,
          durationSeconds: 0,
          timestampIso: new Date(failMs).toISOString(),
          userDetail: agentRaw,
          agentRaw,
          agentCanonical,
          isUnmappedAgent: useUnmapped,
          department: dept,
          logSource: 'MyOperator Dialer',
          note: 'First callback went unanswered.',
          sourceKind: 'call_record',
          leadOwnerRaw: agentRaw,
          connectedDateIso: null,
          connectedStatusRaw: '',
          connectedByRaw: '',
          createdAt,
        });
      }

      // Occasionally another agent covers the callback
      const connAgent =
        !useUnmapped && rand() < 0.82
          ? agentRaw
          : APPROVED_AGENTS[Math.floor(rand() * APPROVED_AGENTS.length)];

      records.push({
        uid: nextUid(),
        importBatchId: batchId,
        event: 'Outgoing Call',
        callType: 'outgoing',
        status: 'connected',
        phoneRaw: `+91 ${contact.phone}`,
        phoneNormalized: normalizePhone(contact.phone),
        contactName: contact.name,
        country: 'India',
        state: contact.state,
        durationSeconds: 55 + Math.floor(rand() * 240),
        timestampIso: new Date(connMs).toISOString(),
        userDetail: connAgent,
        agentRaw: connAgent,
        agentCanonical: connAgent,
        isUnmappedAgent: false,
        department: dept,
        logSource: 'MyOperator Dialer',
        note: 'Recovered missed call — appointment booked / triaged.',
        sourceKind: 'call_record',
        leadOwnerRaw: agentRaw,
        connectedDateIso: null,
        connectedStatusRaw: '',
        connectedByRaw: '',
        createdAt,
      });
    }
  }

  const batch: ImportBatch = {
    id: batchId,
    fileName: 'maxpetz_myoperator_28day_sample.csv',
    fileType: 'sample_seed',
    format: 'seed',
    totalRows: records.length,
    importedRows: records.length,
    duplicateRows: 0,
    invalidRows: 0,
    failedRows: 0,
    unmappedAgents: [...UNMAPPED_RAW_AGENTS],
    columnMapping: {},
    notes: 'MaxPetZ 28-day sample calling dataset loaded automatically for instant exploration. Clear or import real MyOperator exports anytime.',
    createdAt,
  };

  return { batch, records };
}
