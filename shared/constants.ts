export const APPROVED_AGENTS = [
  'Alisha',
  'Arjun Singh',
  'Asif',
  'Damini Kumari',
  'Dhananjay Bhardwaj',
  'Emergency EOK',
  'EOK Emergency',
  'GK Landline 2',
  'Harsh Sharma',
  'Himanshi Saini',
  'Hyderabad',
  'Ikra Siddiqui',
  'Inderjeet',
  'IPD Mobile',
  'Muskan',
  'Naman Kumar',
  'Night Emergency',
  'Patient Care Coordinator',
  'Payal Saini',
  'Vivek Mishra',
  'Vivek Rawat',
] as const;

export type ApprovedAgent = (typeof APPROVED_AGENTS)[number];

export const DEFAULT_DEPARTMENTS = [
  'OPD',
  'Emergency',
  'IPD',
  'Diagnostics',
  'Reception',
  'Hyderabad',
  'Night Shift',
  'General',
] as const;

export const EXCLUSIVE_BUCKETS = [
  '0–5 min',
  'Above 5–10 min',
  'Above 10–15 min',
  'Above 15–20 min',
  'Above 20–25 min',
  'Above 25–30 min',
  'Above 30–60 min',
  'Above 60 min',
  'Lost',
  'Pending',
] as const;

export type ExclusiveBucket = (typeof EXCLUSIVE_BUCKETS)[number];

export const AGEING_CATEGORIES = [
  'Under 5 min',
  '5–15 min',
  '15–30 min',
  '30–60 min',
  '1–4 hours',
  'Above 4 hours',
  'Above 24 hours',
] as const;

export type AgeingCategory = (typeof AGEING_CATEGORIES)[number];

export const FOLLOW_UP_STATUSES = [
  'Open',
  'In Progress',
  'Contacted',
  'Resolved',
  'Escalated',
  'Closed',
] as const;

export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export type LeadClassification = 'Recovered' | 'Lost' | 'Pending';

export type CallbackCategory =
  | 'awaiting_callback'
  | 'attempted_not_connected'
  | 'sla_breached'
  | 'recovered'
  | 'lost'
  | 'repeat_customer';

export interface AppSettings {
  slaThresholdMinutes: number;
  observationWindowHours: number;
  minSampleForRanking: number;
  defaultDateRange: string;
  timezone: string;
  retentionDays: number;
  departments: string[];
  scoreWeights: {
    recoveryRate: number;
    slaCompliance: number;
    fastRecovery: number;
    lowLostRate: number;
  };
  updatedAt: string;
}

export interface CallRecord {
  uid: string;
  importBatchId: string | null;
  event: string;
  callType: string;
  status: string;
  phoneRaw: string;
  phoneNormalized: string;
  contactName: string;
  country: string;
  state: string;
  durationSeconds: number;
  billableSeconds?: number;
  pulseCount?: number;
  timestampIso: string;
  userDetail: string;
  agentRaw: string;
  agentCanonical: string | null;
  agentExtension?: string;
  callGroupId?: string;
  isUnmappedAgent: boolean;
  department: string;
  logSource: string;
  note: string;
  sourceKind: 'call_record' | 'missed_call_detail';
  leadOwnerRaw: string;
  connectedDateIso: string | null;
  connectedStatusRaw: string;
  connectedByRaw: string;
  createdAt: string;
}

export interface ImportBatch {
  id: string;
  fileName: string;
  fileType: 'call_records' | 'missed_call_details' | 'sample_seed';
  format: 'csv' | 'xlsx' | 'seed';
  totalRows: number;
  validRows?: number;
  importedRows: number;
  duplicateRows: number;
  invalidRows: number;
  rejectedRows?: number;
  failedRows: number;
  status?: 'pending' | 'processing' | 'completed' | 'failed';
  fileFingerprint?: string | null;
  linkedRecordCount?: number;
  unmappedAgents: string[];
  columnMapping: Record<string, string>;
  notes: string;
  createdAt: string;
}

export interface LeadOverride {
  caseKey: string;
  followUpStatus: FollowUpStatus;
  notes: string;
  updatedBy: string;
  updatedAt: string;
}

export interface LeadAuditEntry {
  id: string;
  caseKey: string;
  phoneNormalized: string;
  action: string;
  previousStatus: string | null;
  newStatus: string | null;
  previousNotes: string | null;
  newNotes: string | null;
  updatedBy: string;
  createdAt: string;
}

export interface AgentMapping {
  rawName: string;
  canonicalAgent: string;
  createdAt: string;
}

export interface TimelineEvent {
  uid: string;
  kind: 'first_missed' | 'repeat_missed' | 'callback_attempt' | 'connected';
  event: string;
  status: string;
  callType: string;
  agent: string;
  durationSeconds: number;
  timestampIso: string;
  dateIst: string;
  timeIst: string;
  note: string;
}

export interface MissedCallCase {
  caseKey: string;
  phoneNormalized: string;
  phoneDisplay: string;
  contactName: string;
  leadOwner: string;
  isUnmappedOwner: boolean;
  missedBy: string;
  department: string;
  missedCallIso: string;
  missedCallDate: string;
  missedCallTime: string;
  lastMissedCallIso: string;
  lastMissedCallDate: string;
  lastMissedCallTime: string;
  firstCallbackIso: string | null;
  firstCallbackDate: string | null;
  firstCallbackTime: string | null;
  lastCallbackIso: string | null;
  lastCallbackDate: string | null;
  lastCallbackTime: string | null;
  connectedIso: string | null;
  connectedDate: string | null;
  connectedTime: string | null;
  connectedStatus: 'Connected' | 'Not Connected';
  connectedBy: string | null;
  recoverySource: 'outgoing_callback' | 'incoming_received' | 'import_metadata' | null;
  recoveredByDifferentAgent: boolean;
  recoverySeconds: number | null;
  recoveryMinutes: number | null;
  elapsedMinutes: number;
  ageingCategory: AgeingCategory;
  exclusiveBucket: ExclusiveBucket;
  callbackAttempts: number;
  repeatMissedCalls: number;
  classification: LeadClassification;
  withinSla: boolean;
  slaBreached: boolean;
  slaStatus: 'Within SLA' | 'SLA Breached' | 'Lost Lead' | 'Pending';
  followUpStatus: FollowUpStatus;
  notes: string;
  overrideUpdatedAt: string | null;
  timeline: TimelineEvent[];
}

export interface AgentPerformanceRow {
  agentName: string;
  extension: string;
  isApprovedRoster: boolean;
  // A. Event-level Call Activity (attributed to User Detail agent for every call event)
  totalCalls: number;
  incomingMissedEvents: number;
  incomingReceivedEvents: number;
  outgoingConnectedEvents: number;
  outgoingUnsuccessfulEvents: number;
  // B. Customer-level Unique Missed Call Recovery
  totalMissedCalls: number; // Unique Missed Cases Assigned
  uniqueCasesRecovered: number; // Unique cases actually connected/recovered by THIS agent
  assignedCasesRecovered: number; // Cases assigned to this agent recovered by self or peer
  // Cumulative counts (retained for secondary analytics & rankings)
  within5: number;
  within10: number;
  within15: number;
  within20: number;
  within25: number;
  within30: number;
  within60: number;
  after60: number;
  // Exclusive buckets (timing breakdown for assigned cases)
  ex5: number;
  ex10: number;
  ex15: number;
  ex20: number;
  ex25: number;
  ex30: number;
  ex60: number;
  exAfter60: number;
  lostLeads: number;
  pendingRecovery: number;
  balanceRecovered: number;
  recoveryRate: number;
  slaAchievementRate: number;
  slaBreachedCount: number;
  recoveredByOthersCount: number;
  recoveredForOthersCount: number;
  avgRecoveryMinutes: number | null;
  lostLeadRate: number;
  overallScore: number | null;
  sufficientData: boolean;
}

export interface HistoricalPeriodRow {
  key: string;
  label: string;
  totalCalls: number;
  totalMissedCalls: number;
  successfullyConnected: number;
  lostLeads: number;
  pendingVerification: number;
  recoveryRate: number;
  avgRecoveryMinutes: number | null;
  slaCompliancePct: number;
}

export interface FilterParams {
  startDate?: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  agent?: string;
  status?: string;
  classification?: string;
  bucket?: string;
  department?: string;
  phone?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface KpiMetric {
  value: number;
  previousValue: number;
  deltaPercent: number | null;
  rate?: number;
  previousRate?: number;
  tooltip: string;
}

export interface DashboardPayload {
  activePeriodLabel: string;
  previousPeriodLabel: string;
  observationWindowNote: string;
  timezone: string;
  hasSampleData: boolean;
  totalStoredRecords: number;
  settings: AppSettings;
  kpis: {
    totalCalls: KpiMetric;
    totalMissedCalls: KpiMetric;
    successfullyConnected: KpiMetric;
    lostLeads: KpiMetric;
    pendingRecovery: KpiMetric;
    balanceRecovered: KpiMetric;
    recoveryRate: KpiMetric;
    lostLeadRate: KpiMetric;
    avgRecoveryTime: KpiMetric;
    medianRecoveryTime: KpiMetric;
    slaAchievement: KpiMetric;
  };
  exclusiveBuckets: { bucket: ExclusiveBucket; count: number; percentage: number }[];
  cumulativeRecovery: {
    label: string;
    minutes: number | null; // null represents "Above 60 min"
    count: number; // unique customer cases recovered in this threshold
    percentage: number;
    associatedMissedEvents: number; // total missed incoming events belonging to those recovered cases
  }[];
  secondaryRecovery: {
    above60Count: number;
    above60Pct: number;
    above60AssociatedMissedEvents: number;
    neverConnectedCount: number;
    neverConnectedPct: number;
    neverConnectedAssociatedMissedEvents: number;
    averageMinutes: number;
    medianMinutes: number;
  };
  coreMetrics: {
    totalIncomingMissedEvents: number;
    totalOutgoingFailedAttempts: number;
    uniqueMissedCustomers: number;
    successfullyConnectedUniqueCustomers: number;
    lostUniqueCustomers: number;
    pendingVerificationCustomers: number;
    totalCallbackAttempts: number;
    totalMissedEventsBeforeRecovery: number;
    uniqueCustomerRecoveryRate: number;
    uniqueCustomerLostRate: number;
    uniqueCustomersFormulaPassed: boolean;
    uniqueMissedCases: number;
    totalUniqueCalls: number;
    uniqueConnectedCalls: number;
    unassignedSupportMissedEvents: number;
  };
  agentPerformance: AgentPerformanceRow[];
  teamTotal: AgentPerformanceRow;
  unassignedSummary: AgentPerformanceRow;
  charts: {
    overallRecovery: { name: string; connected: number; lost: number; pending: number }[];
    recoveryDistribution: { bucket: string; count: number; associatedMissedEvents: number }[];
    agentMissedCalls: { agent: string; fullName: string; missed: number }[];
    agentRecoveryComparison: {
      agent: string;
      fullName: string;
      totalMissed: number;
      recovered: number;
      lost: number;
      pending: number;
    }[];
    hourlyTrend: {
      hourIndex: number;
      hour: string;
      rangeLabel: string;
      missed: number;
      recovered: number;
      totalCalls: number;
    }[];
    recoveryRateByAgent: { agent: string; fullName: string; rate: number; slaRate: number; missed: number }[];
    dailyTrend: { date: string; label: string; missed: number; recovered: number; lost: number; pending: number; slaPct: number }[];
    slaSplit: { name: string; value: number; fill: string }[];
    repeatSummary: {
      uniqueNumbers: number;
      repeatCallers: number;
      totalRepeatEvents: number;
      categories: { label: string; count: number }[];
      topNumbers: {
        phoneDisplay: string;
        phoneNormalized: string;
        totalMissedCalls: number;
        callbackAttempts: number;
        connected: boolean;
        assignedAgent: string;
        status: LeadClassification;
      }[];
    };
  };
  sla: {
    thresholdMinutes: number;
    recoveredWithinSla: number;
    recoveredAfterSla: number;
    currentlyBreaching: number;
    stillPendingWithinSla: number;
    slaAchievementPct: number;
    breaches: MissedCallCase[];
  };
  callbackSummary: {
    awaitingCallback: number;
    attemptedNotConnected: number;
    slaBreached: number;
    recovered: number;
    lost: number;
    repeatCustomer: number;
    ageingBreakdown: { category: AgeingCategory; count: number }[];
  };
  historical: {
    daily: HistoricalPeriodRow[];
    weekly: HistoricalPeriodRow[];
    monthly: HistoricalPeriodRow[];
  };
  repeatCallers: {
    phoneNormalized: string;
    phoneDisplay: string;
    contactName: string;
    totalMissedCalls: number;
    firstMissedIso: string;
    firstMissedLabel: string;
    lastMissedIso: string;
    lastMissedLabel: string;
    totalCallbackAttempts: number;
    successfulConnections: number;
    successfullyConnected: boolean;
    assignedAgent: string;
    currentStatus: LeadClassification;
    category: string;
  }[];
  dataQuality: {
    totalCallRecords: number;
    totalMissedCases: number;
    totalMissedEvents: number;
    totalCallbackAttempts: number;
    totalSuccessfulRecoveries: number;
    unmatchedCallbacks: number;
    balanceCheckPassed: boolean;
    expectedBalance: number;
    actualConnected: number;
    discrepancy: number;
    exclusiveSumPassed: boolean;
    exclusiveSum: number;
    eventReconciliation: {
      totalCallEvents: number;
      sumAgentCallEvents: number;
      totalMissedEvents: number;
      sumAgentMissedEvents: number;
      incomingReceivedEvents: number;
      outgoingConnectedEvents: number;
      outgoingUnsuccessfulEvents: number;
      passed: boolean;
    };
    recoveryReconciliation: {
      uniqueMissedCases: number;
      uniqueRecoveredCases: number;
      uniqueLostCases: number;
      pendingVerificationCases: number;
      sumOutcomeCases: number;
      sumAgentAssignedCases: number;
      sumAgentCreditedRecoveries: number;
      passed: boolean;
    };
    unmappedAgents: { rawName: string; count: number; lastSeenIso: string }[];
    unassignedMissedCount: number;
    invalidPhoneCount: number;
    missingTimestampCount: number;
    duplicatePreventedTotal: number;
    activeMappings: AgentMapping[];
  };
}

export type DrilldownKind =
  | 'missed_events'
  | 'outgoing_failed'
  | 'unique_customers'
  | 'connected_customers'
  | 'lost_customers'
  | 'pending_customers'
  | 'callback_attempts'
  | 'missed_before_recovery'
  | 'recovery_bucket'
  | 'never_connected'
  | 'hourly_missed'
  | 'total_unique_calls'
  | 'unique_connected_calls'
  | 'unassigned_support_missed';

export interface MissedEventLegRow {
  uid: string;
  timestampIso: string;
  dateIst: string;
  timeIst: string;
  hourIndex: number;
  hourRangeLabel: string;
  phoneNormalized: string;
  phoneDisplay: string;
  contactName: string;
  agentName: string;
  extension: string;
  isApprovedRoster: boolean;
  department: string;
  callEvent: string;
  rowStatus: string;
  legStatus: string;
  durationSeconds: number;
  note: string;
  isMultiLegRollover: boolean;
}

export interface UniqueCustomerSummaryRow {
  phoneNormalized: string;
  phoneDisplay: string;
  contactName: string;
  totalMissedEvents: number;
  totalConnectedEvents: number;
  missedEventsBeforeRecovery: number;
  callbackAttempts: number;
  totalCases: number;
  recoveredCases: number;
  status: LeadClassification;
  firstMissedIso: string;
  firstMissedLabel: string;
  lastMissedIso: string;
  lastMissedLabel: string;
  firstConnectedIso: string | null;
  firstConnectedLabel: string | null;
  recoveryMinutes: number | null;
  connectedBy: string | null;
  assignedAgent: string;
  latestCaseKey: string;
}

export interface OutgoingAttemptRow {
  uid: string;
  timestampIso: string;
  dateIst: string;
  timeIst: string;
  phoneNormalized: string;
  phoneDisplay: string;
  contactName: string;
  agentName: string;
  extension: string;
  department: string;
  event: string;
  status: string;
  durationSeconds: number;
  matchedToMissedCase: boolean;
  note: string;
}

export interface DrilldownResponse {
  kind: DrilldownKind;
  title: string;
  subtitle: string;
  rowType: 'missed_events' | 'customers' | 'cases' | 'outgoing_attempts';
  totalCount: number;
  totalAssociatedMissedEvents?: number;
  missedEvents: MissedEventLegRow[];
  customers: UniqueCustomerSummaryRow[];
  cases: MissedCallCase[];
  outgoingAttempts: OutgoingAttemptRow[];
}

export interface OverviewDayRow {
  dateKey: string;
  dateLabel: string;
  totalIncomingCalls: number;
  totalMissedCalls: number;
  missedPercentage: number | null;
  recoveredCount: number;
  avgRecoverySeconds: number | null;
}

export interface OverviewHourRow {
  hourIndex: number;
  hourRangeLabel: string;
  totalIncomingCalls: number;
  totalMissedCalls: number;
  missedPercentage: number | null;
  recoveredCount: number;
  avgRecoverySeconds: number | null;
}

export interface OverviewTotalRow {
  label: string;
  totalIncomingCalls: number;
  totalMissedCalls: number;
  missedPercentage: number | null;
  recoveredCount: number;
  avgRecoverySeconds: number | null;
}

export interface OverviewAgentRow {
  agentName: string;
  extension: string;
  totalCalls: number;
  totalMissedCalls: number;
  rec5: number;
  rec10: number;
  rec15: number;
  rec20: number;
  rec25: number;
  rec30: number;
  rec60: number;
}

export interface OverviewReportPayload {
  activePeriodLabel: string;
  timezone: string;
  overallDay: OverviewDayRow[];
  overallHour: OverviewHourRow[];
  overallTotal: OverviewTotalRow;
  agentRows: OverviewAgentRow[];
  teamTotal: OverviewAgentRow;
}

export type OverviewDrilldownScope =
  | 'day_missed'
  | 'hour_calls'
  | 'hour_missed'
  | 'agent_missed'
  | 'agent_recovered_bucket'
  | 'day_recovered'
  | 'hour_recovered'
  | 'total_missed'
  | 'total_recovered';

export interface OverviewDrilldownResponse {
  scope: OverviewDrilldownScope;
  title: string;
  subtitle: string;
  rowType: 'call_legs' | 'cases';
  totalCount: number;
  callLegs: MissedEventLegRow[];
  cases: MissedCallCase[];
}

export interface ComparisonMetricRow {
  metric: 'Total Calls' | 'Missed Calls' | 'Recovered' | 'Lost';
  eventWise: number;
  actualUnique: number;
  note: string;
}

export interface AgentReconciliationRow {
  agentName: string;
  extension: string;
  isUnassignedRow: boolean;
  totalCallEvents: number;
  totalUniqueCustomers: number;
  eventWiseMissedCalls: number;
  actualUniqueMissedCustomers: number;
  recoveredUniqueCustomers: number;
  lostUniqueCustomers: number;
  pendingWithinWindow: number;
  avgRecoverySeconds: number | null;
  recoveryRatePct: number | null;
}

export interface RecoveryAgentPerformanceRow {
  agentName: string;
  extension: string;
  isUnassignedRow: boolean;
  missedCallsHandled: number; // Event-wise incoming missed events handled by this agent
  missedCustomersOwned: number; // Unique missed customers whose earliest missed event belongs to this agent
  customersSubsequentlyReceived: number; // Unique missed customers with a subsequent inbound received call by this agent
  customersRecoveredViaCallback: number; // Unique missed customers with a subsequent outbound connected callback by this agent
  recoveredAsMissedOwner: number;
  lostCustomersOwned: number; // Unique missed customers owned by this agent still lost
  recoveredAsRecoveryAgent: number; // Unique missed customers credited to this agent as first successful connection
  avgRecoverySecondsAsRecoveryAgent: number | null;
  rec5: number;
  rec10: number;
  rec15: number;
  rec20: number;
  rec25: number;
  rec30: number;
  rec60: number;
  recAbove60: number;
}

export interface ReconciliationCheckItem {
  id: string;
  label: string;
  expected: number;
  actual: number;
  delta: number;
  passed: boolean;
  detail: string;
}

export interface DataQualityDiagnosticItem {
  id: string;
  label: string;
  count: number;
  severity: 'ok' | 'warning' | 'error';
  detail: string;
  samples: string[];
}

export interface CrossAgentRecoveryPair {
  missedCallAgent: string;
  recoveryAgent: string;
  count: number;
  avgRecoverySeconds: number | null;
}

export interface CustomerAttributionRow {
  phoneNormalized: string;
  phoneDisplay: string;
  primaryAgent: string;
  missedCallAgent: string;
  receivingAgent: string | null;
  receivingCallIso: string | null;
  receivingCallLabel: string | null;
  recoveryAgent: string | null; // Outbound callback recovery agent (null if no outbound connected callback)
  recoveryCallIso: string | null;
  recoveryCallLabel: string | null;
  overallRecoveryAgent: string | null; // Agent who made the earliest subsequent successful connection (inbound or outbound)
  recoveryChannel: 'inbound_received' | 'outbound_callback' | null;
  firstMissedIso: string;
  firstMissedLabel: string;
  missedEventsCount: number;
  firstConnectedIso: string | null;
  firstConnectedLabel: string | null;
  recoverySeconds: number | null;
  status: 'Recovered' | 'Lost';
  withinOpenWindow: boolean;
  recoveredAfterPeriod: boolean;
}

export interface CentralDashboardPayload {
  activePeriodLabel: string;
  timezone: string;
  recoveryWindowHours: number;
  totalStoredRecords: number;
  comparisonRows: ComparisonMetricRow[];
  overallDay: OverviewDayRow[];
  overallHour: OverviewHourRow[];
  overallTotal: OverviewTotalRow;
  agentReconciliationRows: AgentReconciliationRow[];
  agentReconciliationTotal: AgentReconciliationRow;
  recoverySummary: {
    actualUniqueMissed: number;
    recoveredUnique: number;
    inboundRecoveredCount: number;
    outboundCallbackRecoveredCount: number;
    lostUnique: number;
    pendingWithinWindow: number;
    recoveryPct: number | null;
    lostPct: number | null;
    avgRecoverySeconds: number | null;
    postPeriodRecoveredCount: number;
    cumulativeBuckets: {
      label: string;
      minutes: number;
      count: number;
      pct: number | null;
    }[];
    above60Count: number;
    above60Pct: number | null;
  };
  recoveryAgentRows: RecoveryAgentPerformanceRow[];
  recoveryAgentTotal: RecoveryAgentPerformanceRow;
  crossAgentPairs: CrossAgentRecoveryPair[];
  reconciliationChecks: ReconciliationCheckItem[];
  reconciliationAllPassed: boolean;
  dataQualityDiagnostics: DataQualityDiagnosticItem[];
  dailyTotalsMatchHourly: boolean;
  nonRosterAgentNames: { name: string; count: number }[];
  customerOutcomes: CustomerAttributionRow[];
  hasSampleData: boolean;
  frtAcd: FrtAcdPayload;
}

// ---------------------------------------------------------------------------
// FRT (FIRST RESPONSE TIME) & ACD (AVERAGE CALL DURATION) TYPES
// ---------------------------------------------------------------------------
export type FrtResponseStatus = 'Responded' | 'Unanswered';
export type FrtResponseChannel = 'inbound_received' | 'outbound_callback' | null;
export type AcdCallDirection = 'incoming' | 'outgoing';

export interface FrtAcdSummary {
  // FRT metrics
  totalEnquiries: number;
  eligibleRespondedEnquiries: number;
  inboundRespondedEnquiries: number;
  callbackRespondedEnquiries: number;
  unansweredEnquiries: number;
  totalFrtSeconds: number;
  avgFrtSeconds: number | null;
  avgFrtMinutes: number | null;
  frtAvailable: boolean;
  frtUnavailableReason: string | null;
  // ACD metrics
  totalConnectedCalls: number;
  incomingConnectedCalls: number;
  outgoingConnectedCalls: number;
  totalConnectedDurationSeconds: number;
  avgAcdSeconds: number | null;
  avgAcdMinutes: number | null;
  connectedCallsMissingDuration: number;
  excludedNonConnectedCalls: number;
  acdAvailable: boolean;
  acdUnavailableReason: string | null;
}

export interface FrtAcdAgentRow {
  agentName: string;
  extension: string;
  isUnassignedRow: boolean;
  enquiriesHandled: number; // Responded enquiries attributed to firstResponseAgent
  unansweredEnquiries: number; // Unanswered enquiries attributed to original missedCallAgent
  totalEnquiriesForAgent: number; // enquiriesHandled + unansweredEnquiries
  totalFrtSeconds: number;
  avgFrtSeconds: number | null;
  connectedCalls: number;
  incomingConnectedCalls: number;
  outgoingConnectedCalls: number;
  totalConnectedDurationSeconds: number;
  avgAcdSeconds: number | null;
}

export interface FrtAcdPeriodRow {
  key: string; // dateKey (YYYY-MM-DD) or hourIndex string
  label: string;
  hourIndex?: number;
  totalEnquiries: number;
  respondedEnquiries: number;
  unansweredEnquiries: number;
  totalFrtSeconds: number;
  avgFrtSeconds: number | null;
  connectedCalls: number;
  totalConnectedDurationSeconds: number;
  avgAcdSeconds: number | null;
}

export interface FrtEnquiryRow {
  id: string;
  phoneNormalized: string;
  phoneDisplay: string;
  contactName: string;
  enquiryReceivedIso: string;
  enquiryReceivedDate: string;
  enquiryReceivedTime: string;
  enquiryReceivedLabel: string;
  dateKey: string;
  hourIndex: number;
  hourRangeLabel: string;
  enquiryReceivedAgent: string; // Original missed call agent
  firstResponseIso: string | null;
  firstResponseDate: string | null;
  firstResponseTime: string | null;
  firstResponseLabel: string | null;
  firstResponseAgent: string | null;
  responseChannel: FrtResponseChannel;
  responseStatus: FrtResponseStatus;
  frtSeconds: number | null;
  frtMinutes: number | null;
  missedEventsCount: number;
}

export interface AcdCallRow {
  id: string;
  uid: string;
  phoneNormalized: string;
  phoneDisplay: string;
  contactName: string;
  callTimestampIso: string;
  callDate: string;
  callTime: string;
  callLabel: string;
  dateKey: string;
  hourIndex: number;
  hourRangeLabel: string;
  agentName: string;
  originalAgentName: string;
  extension: string;
  direction: AcdCallDirection;
  callStatus: 'Received (Incoming)' | 'Connected (Outgoing)';
  callEvent: string;
  durationSeconds: number;
  durationMinutes: number;
  department: string;
  note: string;
}

export interface FrtAcdPayload {
  summary: FrtAcdSummary;
  agentRows: FrtAcdAgentRow[];
  teamTotal: FrtAcdAgentRow;
  dailyRows: FrtAcdPeriodRow[];
  hourlyRows: FrtAcdPeriodRow[];
  dailyTotalsMatchHourly: boolean;
  reconciliationChecks: ReconciliationCheckItem[];
  reconciliationAllPassed: boolean;
  dataAvailabilityNotes: string[];
}

export interface FrtAcdDrilldownResponse {
  metric: 'frt' | 'acd';
  title: string;
  subtitle: string;
  activePeriodLabel: string;
  selectedAgent: string;
  mode: 'day' | 'hour';
  dateKey?: string;
  hour?: number;
  summary: FrtAcdSummary;
  metricTotalCount: number;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  availableDates: { dateKey: string; label: string }[];
  frtRows: FrtEnquiryRow[];
  acdRows: AcdCallRow[];
  reconciliation: {
    expectedCount: number;
    actualCount: number;
    passed: boolean;
  };
}

export interface PaginatedImportsResponse {
  items: ImportBatch[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminStatusResponse {
  configured: boolean;
  source: 'env' | 'db' | 'none';
}

// ---------------------------------------------------------------------------
// AGENT-WISE & OVERALL DRILL-DOWN SYSTEM TYPES
// ---------------------------------------------------------------------------
export type AgentDrilldownMetric =
  | 'agent_directory'
  | 'all_call_events'
  | 'unique_customers'
  | 'missed_events'
  | 'unique_missed_customers'
  | 'recovered_customers'
  | 'lost_customers'
  | 'received_calls'
  | 'recovery_time'
  | 'overall_incoming'
  | 'overall_missed'
  | 'overall_recovery_time'
  | 'unassigned_records';

export type UnassignedReason = 'Agent Name Missing' | 'Unmapped Agent';

export interface AgentDrilldownSummary {
  agentName: string;
  extension: string;
  isUnassigned: boolean;
  isTeamTotal: boolean;
  totalUniqueCustomers: number;
  totalCallEvents: number;
  eventWiseMissedCalls: number;
  actualUniqueMissedCustomers: number;
  recoveredUniqueCustomers: number;
  lostUniqueCustomers: number;
  receivedCalls: number;
  recoveryPercentage: number | null;
  avgRecoverySeconds: number | null;
  // Unassigned-only breakdown
  missingAgentCount?: number;
  unmappedAgentCount?: number;
}

export interface DrilldownEventRow {
  id: string; // uid + legIndex
  uid: string;
  phoneNormalized: string;
  phoneDisplay: string;
  contactName: string;
  callDate: string;
  callTime: string;
  timestampIso: string;
  hourIndex: number;
  hourRangeLabel: string;
  direction: 'incoming' | 'outgoing';
  callEvent: string;
  callStatus: string; // Missed | Received | Connected | Unsuccessful | Other
  rowStatus: string;
  durationSeconds: number;
  agentName: string; // Canonical slot (approved agent or 'Unassigned')
  originalAgentName: string; // Raw name from source record
  unassignedReason: UnassignedReason | null;
  missedCallAgent: string;
  receivingAgent: string | null;
  recoveryAgent: string | null;
  receivingCallLabel: string | null;
  recoveryCallLabel: string | null;
  recoveryStatus: 'Recovered' | 'Lost' | '—';
  recoverySeconds: number | null;
  department: string;
  importBatchId: string;
  note: string;
}

export interface DrilldownCustomerRow {
  phoneNormalized: string;
  phoneDisplay: string;
  contactName: string;
  callDate: string;
  callTime: string;
  timestampIso: string;
  hourIndex: number;
  hourRangeLabel: string;
  totalCallEvents: number;
  missedEventsCount: number;
  missedCallAgent: string;
  receivingAgent: string | null;
  recoveryAgent: string | null; // Outbound callback recovery agent
  overallRecoveryAgent: string | null; // Earliest subsequent connected agent (inbound or outbound)
  recoveryChannel: 'inbound_received' | 'outbound_callback' | null;
  receivingCallIso: string | null;
  receivingCallLabel: string | null;
  recoveryCallIso: string | null;
  recoveryCallLabel: string | null;
  firstConnectedLabel: string | null;
  recoveryStatus: 'Recovered' | 'Lost' | 'No Missed Call';
  recoverySeconds: number | null;
  withinOpenWindow: boolean;
  recoveredAfterPeriod: boolean;
  importBatchId: string;
  callStatus: string;
}

export interface AgentDirectoryRow {
  agentName: string;
  extension: string;
  isUnassignedRow: boolean;
  totalCallEvents: number;
  totalUniqueCustomers: number;
  eventWiseMissedCalls: number;
  actualUniqueMissedCustomers: number;
  recoveredUniqueCustomers: number;
  lostUniqueCustomers: number;
  receivedCalls: number;
  recoveryPercentage: number | null;
  avgRecoverySeconds: number | null;
}

export interface AgentDrilldownResponse {
  metric: AgentDrilldownMetric;
  rowType: 'events' | 'customers' | 'agents';
  title: string;
  subtitle: string;
  activePeriodLabel: string;
  mode: 'day' | 'hour';
  dateKey?: string;
  hour?: number;
  selectedAgent: string; // 'ALL' | 'TEAM TOTAL' | 'Unassigned' | approved agent
  summary: AgentDrilldownSummary;
  // Exact unfiltered metric total before drawer search/status/date refinement
  metricTotalCount: number;
  // Filtered total matching active drawer controls
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  availableDates: { dateKey: string; label: string }[];
  events: DrilldownEventRow[];
  customers: DrilldownCustomerRow[];
  agents: AgentDirectoryRow[];
  unassignedBreakdown?: {
    missingAgentEvents: number;
    unmappedAgentEvents: number;
    unmappedNames: { name: string; count: number }[];
  };
  reconciliation: {
    expectedMetricCount: number;
    actualMetricCount: number;
    passed: boolean;
  };
}
