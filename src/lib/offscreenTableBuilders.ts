import type { CentralDashboardPayload, ImportBatch } from '../../shared/constants.ts';
import { formatAvgRecoverySeconds, formatTotalDuration, type OverallViewMode } from './overviewReportImage.ts';
import type { TableCaptureSection } from './tableImageExport.ts';

function formatIst(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function createStyledTable(
  headers: { label: string; align?: 'left' | 'right' | 'center'; color?: string }[],
  rows: { cells: { text: string; align?: 'left' | 'right' | 'center'; color?: string; bold?: boolean; mono?: boolean }[]; bg?: string }[],
  totalRow?: { cells: { text: string; align?: 'left' | 'right' | 'center'; color?: string; mono?: boolean }[]; bg?: string; textColor?: string },
  minWidth = 720
): HTMLTableElement {
  const table = document.createElement('table');
  table.style.width = '100%';
  table.style.minWidth = `${minWidth}px`;
  table.style.borderCollapse = 'collapse';
  table.style.fontSize = '12px';
  table.style.backgroundColor = '#ffffff';
  table.style.fontFamily = '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';

  const thead = document.createElement('thead');
  const hTr = document.createElement('tr');
  hTr.style.backgroundColor = '#f1f5f9';
  hTr.style.borderBottom = '1px solid #cbd5e1';

  headers.forEach((h, i) => {
    const th = document.createElement('th');
    th.textContent = h.label;
    th.style.padding = '10px 12px';
    th.style.textAlign = h.align ?? 'left';
    th.style.fontSize = '10.5px';
    th.style.fontWeight = '700';
    th.style.textTransform = 'uppercase';
    th.style.letterSpacing = '0.04em';
    th.style.color = h.color ?? '#334155';
    th.style.whiteSpace = 'nowrap';
    th.style.backgroundColor = '#f1f5f9';
    if (i < headers.length - 1) th.style.borderRight = '1px solid #e2e8f0';
    hTr.appendChild(th);
  });
  thead.appendChild(hTr);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  if (rows.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = headers.length;
    td.textContent = 'No matching records found.';
    td.style.padding = '22px 16px';
    td.style.textAlign = 'center';
    td.style.color = '#64748b';
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    rows.forEach((row, rIdx) => {
      const tr = document.createElement('tr');
      const bg = row.bg ?? (rIdx % 2 === 1 ? '#f8fafc' : '#ffffff');
      tr.style.backgroundColor = bg;
      tr.style.borderBottom = '1px solid #e2e8f0';

      row.cells.forEach((cell, cIdx) => {
        const td = document.createElement('td');
        td.textContent = cell.text;
        td.style.padding = '8px 12px';
        td.style.textAlign = cell.align ?? 'left';
        td.style.color = cell.color ?? '#1e293b';
        td.style.fontWeight = cell.bold ? '700' : '500';
        td.style.whiteSpace = 'nowrap';
        if (cell.mono) {
          td.style.fontFamily = '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace';
          td.style.fontVariantNumeric = 'tabular-nums';
        }
        if (cIdx < row.cells.length - 1) td.style.borderRight = '1px solid #f1f5f9';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }
  table.appendChild(tbody);

  if (totalRow) {
    const tfoot = document.createElement('tfoot');
    const fTr = document.createElement('tr');
    const bg = totalRow.bg ?? '#0f2744';
    const tc = totalRow.textColor ?? '#ffffff';
    fTr.style.backgroundColor = bg;
    fTr.style.borderTop = '2px solid #94a3b8';
    totalRow.cells.forEach((cell, cIdx) => {
      const td = document.createElement('td');
      td.textContent = cell.text;
      td.style.padding = '10px 12px';
      td.style.textAlign = cell.align ?? 'left';
      td.style.color = cell.color ?? tc;
      td.style.fontWeight = '800';
      td.style.whiteSpace = 'nowrap';
      td.style.backgroundColor = bg;
      if (cell.mono) {
        td.style.fontFamily = '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace';
        td.style.fontVariantNumeric = 'tabular-nums';
      }
      if (cIdx < totalRow.cells.length - 1) {
        td.style.borderRight = bg === '#0f2744' ? '1px solid #334155' : '1px solid #cbd5e1';
      }
      fTr.appendChild(td);
    });
    tfoot.appendChild(fTr);
    table.appendChild(tfoot);
  }

  return table;
}

export function buildComparisonSection(report: CentralDashboardPayload): TableCaptureSection {
  const tableEl = createStyledTable(
    [
      { label: 'Metric' },
      { label: 'Event-Wise', align: 'right' },
      { label: 'Actual Unique', align: 'right' },
      { label: 'Calculation Rule' },
    ],
    report.comparisonRows.map((row) => {
      const valColor =
        row.metric === 'Missed Calls' || row.metric === 'Lost'
          ? '#b91c1c'
          : row.metric === 'Recovered'
          ? '#047857'
          : '#1e293b';
      return {
        cells: [
          { text: row.metric, bold: true, color: '#0f172a' },
          { text: row.eventWise.toLocaleString(), align: 'right', bold: true, mono: true, color: valColor },
          { text: row.actualUnique.toLocaleString(), align: 'right', bold: true, mono: true, color: valColor },
          { text: row.note, color: '#475569' },
        ],
      };
    }),
    undefined,
    760
  );

  return {
    id: 'comparison',
    title: 'Event-Wise vs Actual Unique Comparison',
    subtitle: `${report.comparisonRows.length} summary metrics`,
    badgeText: 'DUAL-COUNTING ENGINE',
    tableEl,
    minWidth: 760,
  };
}

export function buildOverallPerformanceSection(
  report: CentralDashboardPayload,
  overallMode: OverallViewMode
): TableCaptureSection {
  const isHour = overallMode === 'hour';
  const rows = isHour
    ? report.overallHour.map((h) => ({
        cells: [
          { text: h.hourRangeLabel, bold: true, mono: true, color: '#0f172a' },
          { text: h.totalIncomingCalls.toLocaleString(), align: 'right' as const, mono: true, color: '#334155' },
          { text: h.totalMissedCalls.toLocaleString(), align: 'right' as const, bold: true, mono: true, color: h.totalMissedCalls > 0 ? '#b91c1c' : '#94a3b8' },
          { text: h.missedPercentage === null ? 'N/A' : `${h.missedPercentage.toFixed(1)}%`, align: 'right' as const, bold: true, mono: true, color: h.missedPercentage === null ? '#94a3b8' : h.missedPercentage > 0 ? '#b91c1c' : '#047857' },
          { text: formatAvgRecoverySeconds(h.avgRecoverySeconds), align: 'right' as const, bold: true, mono: true, color: h.avgRecoverySeconds !== null ? '#047857' : '#94a3b8' },
        ],
      }))
    : report.overallDay.map((d) => ({
        cells: [
          { text: d.dateLabel, bold: true, color: '#0f172a' },
          { text: d.totalIncomingCalls.toLocaleString(), align: 'right' as const, mono: true, color: '#334155' },
          { text: d.totalMissedCalls.toLocaleString(), align: 'right' as const, bold: true, mono: true, color: d.totalMissedCalls > 0 ? '#b91c1c' : '#94a3b8' },
          { text: d.missedPercentage === null ? 'N/A' : `${d.missedPercentage.toFixed(1)}%`, align: 'right' as const, bold: true, mono: true, color: d.missedPercentage === null ? '#94a3b8' : d.missedPercentage > 0 ? '#b91c1c' : '#047857' },
          { text: formatAvgRecoverySeconds(d.avgRecoverySeconds), align: 'right' as const, bold: true, mono: true, color: d.avgRecoverySeconds !== null ? '#047857' : '#94a3b8' },
        ],
      }));

  const ot = report.overallTotal;
  const tableEl = createStyledTable(
    [
      { label: isHour ? 'Hour' : 'Date' },
      { label: 'Total Incoming Calls', align: 'right' },
      { label: 'Total Missed Calls', align: 'right', color: '#991b1b' },
      { label: 'Missed Percentage', align: 'right' },
      { label: 'Average Recovery Time', align: 'right', color: '#065f46' },
    ],
    rows,
    {
      bg: '#e2e8f0',
      textColor: '#0f2744',
      cells: [
        { text: 'OVERALL TOTAL', color: '#0f2744' },
        { text: ot.totalIncomingCalls.toLocaleString(), align: 'right', mono: true, color: '#0f172a' },
        { text: ot.totalMissedCalls.toLocaleString(), align: 'right', mono: true, color: '#991b1b' },
        { text: ot.missedPercentage === null ? 'N/A' : `${ot.missedPercentage.toFixed(1)}%`, align: 'right', mono: true, color: '#991b1b' },
        { text: formatAvgRecoverySeconds(ot.avgRecoverySeconds), align: 'right', mono: true, color: '#065f46' },
      ],
    },
    760
  );

  return {
    id: 'overall-performance',
    title: 'Overall Call Performance',
    subtitle: `${rows.length} ${isHour ? 'hourly intervals' : 'days'} · ${isHour ? 'OVERALL HOUR' : 'OVERALL DAY'}`,
    badgeText: isHour ? 'OVERALL HOUR' : 'OVERALL DAY',
    tableEl,
    minWidth: 760,
  };
}

export function buildAgentReconciliationSection(report: CentralDashboardPayload): TableCaptureSection {
  const tt = report.agentReconciliationTotal;
  const tableEl = createStyledTable(
    [
      { label: 'Agent Name' },
      { label: 'Total Call Events', align: 'right' },
      { label: 'Total Unique Customers', align: 'right' },
      { label: 'Event-wise Missed Calls', align: 'right', color: '#991b1b' },
      { label: 'Actual Unique Missed', align: 'right', color: '#991b1b' },
      { label: 'Recovered Unique', align: 'right', color: '#065f46' },
      { label: 'Lost Unique', align: 'right', color: '#991b1b' },
      { label: 'Recovery Time', align: 'right', color: '#065f46' },
    ],
    report.agentReconciliationRows.map((a, idx) => ({
      bg: a.isUnassignedRow ? '#fff7ed' : idx % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { text: a.extension ? `${a.agentName} (ext. ${a.extension})` : a.agentName, bold: true, color: a.isUnassignedRow ? '#9a3412' : '#0f172a' },
        { text: a.totalCallEvents.toLocaleString(), align: 'right', mono: true, color: a.totalCallEvents > 0 ? '#334155' : '#cbd5e1' },
        { text: a.totalUniqueCustomers.toLocaleString(), align: 'right', mono: true, color: a.totalUniqueCustomers > 0 ? '#334155' : '#cbd5e1' },
        { text: a.eventWiseMissedCalls.toLocaleString(), align: 'right', bold: a.eventWiseMissedCalls > 0, mono: true, color: a.eventWiseMissedCalls > 0 ? '#b91c1c' : '#cbd5e1' },
        { text: a.actualUniqueMissedCustomers.toLocaleString(), align: 'right', bold: a.actualUniqueMissedCustomers > 0, mono: true, color: a.actualUniqueMissedCustomers > 0 ? '#b91c1c' : '#cbd5e1' },
        { text: a.recoveredUniqueCustomers.toLocaleString(), align: 'right', bold: a.recoveredUniqueCustomers > 0, mono: true, color: a.recoveredUniqueCustomers > 0 ? '#047857' : '#cbd5e1' },
        { text: a.lostUniqueCustomers.toLocaleString(), align: 'right', bold: a.lostUniqueCustomers > 0, mono: true, color: a.lostUniqueCustomers > 0 ? '#b91c1c' : '#cbd5e1' },
        { text: formatAvgRecoverySeconds(a.avgRecoverySeconds), align: 'right', bold: a.avgRecoverySeconds !== null, mono: true, color: a.avgRecoverySeconds !== null ? '#047857' : '#94a3b8' },
      ],
    })),
    {
      bg: '#0f2744',
      textColor: '#ffffff',
      cells: [
        { text: 'TEAM TOTAL' },
        { text: tt.totalCallEvents.toLocaleString(), align: 'right', mono: true },
        { text: tt.totalUniqueCustomers.toLocaleString(), align: 'right', mono: true },
        { text: tt.eventWiseMissedCalls.toLocaleString(), align: 'right', mono: true, color: '#fca5a5' },
        { text: tt.actualUniqueMissedCustomers.toLocaleString(), align: 'right', mono: true, color: '#fca5a5' },
        { text: tt.recoveredUniqueCustomers.toLocaleString(), align: 'right', mono: true, color: '#6ee7b7' },
        { text: tt.lostUniqueCustomers.toLocaleString(), align: 'right', mono: true, color: '#fca5a5' },
        { text: formatAvgRecoverySeconds(tt.avgRecoverySeconds), align: 'right', mono: true, color: '#6ee7b7' },
      ],
    },
    1040
  );

  return {
    id: 'agent-reconciliation',
    title: 'Agent-Wise Reconciliation',
    subtitle: `${report.agentReconciliationRows.length} rows (21 Approved Agents + Unassigned)`,
    badgeText: report.reconciliationAllPassed ? 'RECONCILED' : 'CHECK DELTAS',
    tableEl,
    minWidth: 1040,
  };
}

export function buildRecoveryBucketsSection(report: CentralDashboardPayload): TableCaptureSection {
  const rs = report.recoverySummary;
  const headers = [
    ...rs.cumulativeBuckets.map((b) => ({ label: b.label, align: 'right' as const })),
    { label: 'Above 60 Min', align: 'right' as const },
  ];
  const cells = [
    ...rs.cumulativeBuckets.map((b) => ({
      text: `${b.count} (${b.pct === null ? 'N/A' : `${b.pct.toFixed(1)}%`})`,
      align: 'right' as const,
      bold: true,
      mono: true,
      color: '#047857',
    })),
    {
      text: `${rs.above60Count} (${rs.above60Pct === null ? 'N/A' : `${rs.above60Pct.toFixed(1)}%`})`,
      align: 'right' as const,
      bold: true,
      mono: true,
      color: '#334155',
    },
  ];

  const tableEl = createStyledTable(headers, [{ cells }], undefined, 780);
  return {
    id: 'recovery-buckets',
    title: 'Cumulative Recovery Buckets (First Connected − First Missed)',
    subtitle: `Recovered (${rs.recoveredUnique}) + Lost (${rs.lostUnique}) = ${rs.actualUniqueMissed}`,
    badgeText: `WINDOW: ${report.recoveryWindowHours}H`,
    tableEl,
    minWidth: 780,
  };
}

export function buildRecoveryAgentsSection(report: CentralDashboardPayload): TableCaptureSection {
  const rt = report.recoveryAgentTotal;
  const tableEl = createStyledTable(
    [
      { label: 'Agent Name' },
      { label: 'Missed Events', align: 'right' },
      { label: 'Missed Owner', align: 'right' },
      { label: 'Received (Inbound)', align: 'right', color: '#1e40af' },
      { label: 'Recovered (Callback)', align: 'right', color: '#065f46' },
      { label: 'Unique Recovered', align: 'right', color: '#065f46' },
      { label: 'Owner Recovered', align: 'right' },
      { label: 'Still Lost', align: 'right', color: '#991b1b' },
      { label: 'Avg Time', align: 'right', color: '#065f46' },
      { label: '5m', align: 'right' },
      { label: '10m', align: 'right' },
      { label: '15m', align: 'right' },
      { label: '20m', align: 'right' },
      { label: '25m', align: 'right' },
      { label: '30m', align: 'right' },
      { label: '60m', align: 'right' },
      { label: '>60m', align: 'right' },
    ],
    report.recoveryAgentRows.map((r, idx) => ({
      bg: r.isUnassignedRow ? '#fff7ed' : idx % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { text: r.agentName, bold: true, color: r.isUnassignedRow ? '#9a3412' : '#0f172a' },
        { text: String(r.missedCallsHandled), align: 'right', mono: true, color: '#b91c1c' },
        { text: String(r.missedCustomersOwned), align: 'right', mono: true, color: '#b91c1c' },
        { text: String(r.customersSubsequentlyReceived), align: 'right', bold: true, mono: true, color: '#1d4ed8' },
        { text: String(r.customersRecoveredViaCallback), align: 'right', bold: true, mono: true, color: '#047857' },
        { text: String(r.recoveredAsRecoveryAgent), align: 'right', bold: true, mono: true, color: '#047857' },
        { text: String(r.recoveredAsMissedOwner), align: 'right', mono: true, color: '#334155' },
        { text: String(r.lostCustomersOwned), align: 'right', bold: true, mono: true, color: '#b91c1c' },
        { text: formatAvgRecoverySeconds(r.avgRecoverySecondsAsRecoveryAgent), align: 'right', mono: true, color: '#047857' },
        { text: String(r.rec5), align: 'right', mono: true },
        { text: String(r.rec10), align: 'right', mono: true },
        { text: String(r.rec15), align: 'right', mono: true },
        { text: String(r.rec20), align: 'right', mono: true },
        { text: String(r.rec25), align: 'right', mono: true },
        { text: String(r.rec30), align: 'right', mono: true },
        { text: String(r.rec60), align: 'right', mono: true },
        { text: String(r.recAbove60), align: 'right', mono: true, color: '#475569' },
      ],
    })),
    {
      bg: '#0f2744',
      textColor: '#ffffff',
      cells: [
        { text: 'TEAM TOTAL' },
        { text: String(rt.missedCallsHandled), align: 'right', mono: true, color: '#fca5a5' },
        { text: String(rt.missedCustomersOwned), align: 'right', mono: true, color: '#fca5a5' },
        { text: String(rt.customersSubsequentlyReceived), align: 'right', mono: true, color: '#93c5fd' },
        { text: String(rt.customersRecoveredViaCallback), align: 'right', mono: true, color: '#6ee7b7' },
        { text: String(rt.recoveredAsRecoveryAgent), align: 'right', mono: true, color: '#6ee7b7' },
        { text: String(rt.recoveredAsMissedOwner), align: 'right', mono: true },
        { text: String(rt.lostCustomersOwned), align: 'right', mono: true, color: '#fca5a5' },
        { text: formatAvgRecoverySeconds(rt.avgRecoverySecondsAsRecoveryAgent), align: 'right', mono: true, color: '#6ee7b7' },
        { text: String(rt.rec5), align: 'right', mono: true },
        { text: String(rt.rec10), align: 'right', mono: true },
        { text: String(rt.rec15), align: 'right', mono: true },
        { text: String(rt.rec20), align: 'right', mono: true },
        { text: String(rt.rec25), align: 'right', mono: true },
        { text: String(rt.rec30), align: 'right', mono: true },
        { text: String(rt.rec60), align: 'right', mono: true },
        { text: String(rt.recAbove60), align: 'right', mono: true },
      ],
    },
    1280
  );

  return {
    id: 'recovery-agents',
    title: 'Agent Recovery Performance (Missed vs Inbound Received vs Callback Recovery)',
    subtitle: `${report.recoveryAgentRows.length} rows · Original Missed Call Agent preserved`,
    badgeText: 'RECOVERY ANALYSIS',
    tableEl,
    minWidth: 1280,
  };
}

export function buildCustomerAttributionSection(report: CentralDashboardPayload): TableCaptureSection {
  const tableEl = createStyledTable(
    [
      { label: 'Customer Number' },
      { label: 'First Missed Call Date/Time' },
      { label: 'Missed Call Agent' },
      { label: 'Total Missed Events', align: 'right' },
      { label: 'Receiving Agent', color: '#1e40af' },
      { label: 'Receiving Call Date/Time', color: '#1e40af' },
      { label: 'Recovery Agent', color: '#065f46' },
      { label: 'Recovery Date/Time', color: '#065f46' },
      { label: 'Recovery Status' },
      { label: 'Recovery Time', align: 'right' },
    ],
    report.customerOutcomes.map((c) => ({
      cells: [
        { text: c.phoneDisplay, bold: true, mono: true, color: '#0f172a' },
        { text: c.firstMissedLabel, mono: true, color: '#334155' },
        { text: c.missedCallAgent, bold: true, color: '#b91c1c' },
        { text: String(c.missedEventsCount), align: 'right', bold: true, mono: true, color: '#1e293b' },
        { text: c.receivingAgent ?? '—', bold: Boolean(c.receivingAgent), color: c.receivingAgent ? '#1d4ed8' : '#cbd5e1' },
        { text: c.receivingCallLabel ?? '—', mono: true, color: c.receivingCallLabel ? '#475569' : '#cbd5e1' },
        { text: c.recoveryAgent ?? '—', bold: Boolean(c.recoveryAgent), color: c.recoveryAgent ? '#047857' : '#cbd5e1' },
        { text: c.recoveryCallLabel ?? '—', mono: true, color: c.recoveryCallLabel ? '#475569' : '#cbd5e1' },
        { text: c.status.toUpperCase(), bold: true, color: c.status === 'Recovered' ? '#047857' : '#b91c1c' },
        { text: c.recoverySeconds !== null ? formatAvgRecoverySeconds(c.recoverySeconds) : 'N/A', align: 'right', bold: c.recoverySeconds !== null, mono: true, color: c.recoverySeconds !== null ? '#047857' : '#94a3b8' },
      ],
    })),
    undefined,
    1260
  );

  return {
    id: 'customer-attribution',
    title: 'Customer-Level Attribution (Missed Call → Inbound Receiving → Outbound Callback)',
    subtitle: `${report.customerOutcomes.length} unique missed customer(s)`,
    badgeText: 'CUSTOMER-WISE',
    tableEl,
    minWidth: 1260,
  };
}

export function buildCrossAgentPairsSection(report: CentralDashboardPayload): TableCaptureSection {
  const tableEl = createStyledTable(
    [
      { label: 'Missed Call Agent' },
      { label: 'Recovery Agent' },
      { label: 'Customers Recovered', align: 'right' },
      { label: 'Avg Recovery Time', align: 'right' },
    ],
    report.crossAgentPairs.map((p) => ({
      cells: [
        { text: p.missedCallAgent, color: '#1e293b' },
        { text: p.recoveryAgent, bold: true, color: '#047857' },
        { text: String(p.count), align: 'right', bold: true, mono: true, color: '#0f172a' },
        { text: formatAvgRecoverySeconds(p.avgRecoverySeconds), align: 'right', mono: true, color: '#475569' },
      ],
    })),
    undefined,
    680
  );

  return {
    id: 'cross-agent-pairs',
    title: 'Missed Call Agent → Recovery Agent Pairs',
    subtitle: `Top ${report.crossAgentPairs.length} recovery pair(s)`,
    badgeText: 'CROSS-AGENT',
    tableEl,
    minWidth: 680,
  };
}

export function buildImportHistorySection(batches: ImportBatch[]): TableCaptureSection {
  const totalRowsSum = batches.reduce((acc, b) => acc + b.totalRows, 0);
  const importedSum = batches.reduce((acc, b) => acc + b.importedRows, 0);
  const dupSum = batches.reduce((acc, b) => acc + b.duplicateRows, 0);
  const failSum = batches.reduce((acc, b) => acc + b.failedRows, 0);

  const tableEl = createStyledTable(
    [
      { label: 'Upload Date (IST)' },
      { label: 'File Name' },
      { label: 'Batch ID' },
      { label: 'Total Rows', align: 'right' },
      { label: 'Imported Rows', align: 'right', color: '#065f46' },
      { label: 'Duplicate Rows', align: 'right' },
      { label: 'Failed Rows', align: 'right', color: '#991b1b' },
      { label: 'Status' },
    ],
    batches.map((b) => ({
      cells: [
        { text: formatIst(b.createdAt), mono: true, color: '#475569' },
        { text: b.fileName, bold: true, color: '#0f172a' },
        { text: b.id, mono: true, color: '#475569' },
        { text: b.totalRows.toLocaleString(), align: 'right', mono: true },
        { text: b.importedRows.toLocaleString(), align: 'right', bold: true, mono: true, color: '#047857' },
        { text: b.duplicateRows.toLocaleString(), align: 'right', mono: true, color: '#475569' },
        { text: b.failedRows.toLocaleString(), align: 'right', mono: true, color: '#b91c1c' },
        {
          text: (b.status ?? 'completed').toUpperCase(),
          bold: true,
          color: b.status === 'failed' ? '#b91c1c' : b.status === 'processing' ? '#b45309' : '#047857',
        },
      ],
    })),
    batches.length > 0
      ? {
          bg: '#0f2744',
          textColor: '#ffffff',
          cells: [
            { text: `TOTAL (${batches.length} BATCHES)` },
            { text: '' },
            { text: '' },
            { text: totalRowsSum.toLocaleString(), align: 'right', mono: true },
            { text: importedSum.toLocaleString(), align: 'right', mono: true, color: '#6ee7b7' },
            { text: dupSum.toLocaleString(), align: 'right', mono: true },
            { text: failSum.toLocaleString(), align: 'right', mono: true, color: '#fca5a5' },
            { text: '' },
          ],
        }
      : undefined,
    1020
  );

  return {
    id: 'import-history',
    title: 'Import History & Batch Management',
    subtitle: `${batches.length} batch(es) included`,
    badgeText: 'UPLOAD AUDIT',
    tableEl,
    minWidth: 1020,
  };
}

export function buildFrtAcdAgentsSection(report: CentralDashboardPayload): TableCaptureSection {
  const tt = report.frtAcd.teamTotal;
  const tableEl = createStyledTable(
    [
      { label: 'Agent Name' },
      { label: 'Enquiries Handled', align: 'right', color: '#1e40af' },
      { label: 'Unanswered', align: 'right', color: '#991b1b' },
      { label: 'Avg FRT', align: 'right', color: '#1e40af' },
      { label: 'Connected Calls', align: 'right', color: '#065f46' },
      { label: 'Total Connected Duration', align: 'right', color: '#065f46' },
      { label: 'Avg ACD', align: 'right', color: '#065f46' },
    ],
    report.frtAcd.agentRows.map((a, idx) => ({
      bg: a.isUnassignedRow ? '#fff7ed' : idx % 2 === 1 ? '#f8fafc' : '#ffffff',
      cells: [
        { text: a.extension ? `${a.agentName} (ext. ${a.extension})` : a.agentName, bold: true, color: a.isUnassignedRow ? '#9a3412' : '#0f172a' },
        { text: a.enquiriesHandled.toLocaleString(), align: 'right', bold: a.enquiriesHandled > 0, mono: true, color: a.enquiriesHandled > 0 ? '#1d4ed8' : '#cbd5e1' },
        { text: a.unansweredEnquiries.toLocaleString(), align: 'right', bold: a.unansweredEnquiries > 0, mono: true, color: a.unansweredEnquiries > 0 ? '#b91c1c' : '#cbd5e1' },
        { text: a.avgFrtSeconds !== null ? formatAvgRecoverySeconds(a.avgFrtSeconds) : 'Data Not Available', align: 'right', bold: a.avgFrtSeconds !== null, mono: true, color: a.avgFrtSeconds !== null ? '#1d4ed8' : '#94a3b8' },
        { text: a.connectedCalls.toLocaleString(), align: 'right', bold: a.connectedCalls > 0, mono: true, color: a.connectedCalls > 0 ? '#047857' : '#cbd5e1' },
        { text: a.connectedCalls > 0 ? formatTotalDuration(a.totalConnectedDurationSeconds) : '—', align: 'right', mono: true, color: a.connectedCalls > 0 ? '#334155' : '#cbd5e1' },
        { text: a.avgAcdSeconds !== null ? formatAvgRecoverySeconds(a.avgAcdSeconds) : 'Data Not Available', align: 'right', bold: a.avgAcdSeconds !== null, mono: true, color: a.avgAcdSeconds !== null ? '#047857' : '#94a3b8' },
      ],
    })),
    {
      bg: '#0f2744',
      textColor: '#ffffff',
      cells: [
        { text: 'TEAM TOTAL' },
        { text: tt.enquiriesHandled.toLocaleString(), align: 'right', mono: true, color: '#93c5fd' },
        { text: tt.unansweredEnquiries.toLocaleString(), align: 'right', mono: true, color: '#fca5a5' },
        { text: tt.avgFrtSeconds !== null ? formatAvgRecoverySeconds(tt.avgFrtSeconds) : 'Data Not Available', align: 'right', mono: true, color: '#93c5fd' },
        { text: tt.connectedCalls.toLocaleString(), align: 'right', mono: true, color: '#6ee7b7' },
        { text: tt.connectedCalls > 0 ? formatTotalDuration(tt.totalConnectedDurationSeconds) : '—', align: 'right', mono: true, color: '#e2e8f0' },
        { text: tt.avgAcdSeconds !== null ? formatAvgRecoverySeconds(tt.avgAcdSeconds) : 'Data Not Available', align: 'right', mono: true, color: '#6ee7b7' },
      ],
    },
    980
  );

  return {
    id: 'frt-acd-agents',
    title: 'Agent-Wise FRT & ACD Performance',
    subtitle: `${report.frtAcd.agentRows.length} rows (21 Approved Agents + Unassigned)`,
    badgeText: report.frtAcd.reconciliationAllPassed ? 'RECONCILED' : 'CHECK DELTAS',
    tableEl,
    minWidth: 980,
  };
}
