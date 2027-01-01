import type {
  AgentPerformanceRow,
  DashboardPayload,
  FilterParams,
} from '../../shared/constants.ts';

export type MatrixViewMode = 'activity' | 'buckets';

interface ColumnDef {
  key: string;
  label: string;
  subLabel?: string;
  width: number;
  align: 'left' | 'right';
}

const ACTIVITY_COLUMNS: ColumnDef[] = [
  { key: 'agentName', label: 'Agent Name', subLabel: 'Name · Ext.', width: 230, align: 'left' },
  { key: 'totalCalls', label: 'Total Call', subLabel: 'Events', width: 86, align: 'right' },
  { key: 'incomingMissedEvents', label: 'Incoming', subLabel: 'Missed Ev.', width: 92, align: 'right' },
  { key: 'incomingReceivedEvents', label: 'Incoming', subLabel: 'Received Ev.', width: 96, align: 'right' },
  { key: 'outgoingConnectedEvents', label: 'Outgoing', subLabel: 'Connected Ev.', width: 98, align: 'right' },
  { key: 'outgoingUnsuccessfulEvents', label: 'Outgoing', subLabel: 'Unsucc. Ev.', width: 96, align: 'right' },
  { key: 'totalMissedCalls', label: 'Unique Missed', subLabel: 'Assigned', width: 102, align: 'right' },
  { key: 'uniqueCasesRecovered', label: 'Unique Rec.', subLabel: 'By Agent', width: 98, align: 'right' },
  { key: 'recoveryRate', label: 'Recovery', subLabel: 'Rate (%)', width: 88, align: 'right' },
  { key: 'lostLeads', label: 'Lost', subLabel: 'Leads', width: 78, align: 'right' },
  { key: 'pendingRecovery', label: 'Pending', subLabel: 'Verif.', width: 78, align: 'right' },
  { key: 'slaBreachedCount', label: 'SLA', subLabel: 'Breached', width: 84, align: 'right' },
];

const BUCKET_COLUMNS: ColumnDef[] = [
  { key: 'agentName', label: 'Agent Name', width: 225, align: 'left' },
  { key: 'totalCalls', label: 'Total Events', width: 84, align: 'right' },
  { key: 'totalMissedCalls', label: 'Assigned Cases', width: 94, align: 'right' },
  { key: 'ex5', label: '5 Min', subLabel: '0–5m', width: 68, align: 'right' },
  { key: 'ex10', label: '10 Min', subLabel: '>5–10m', width: 68, align: 'right' },
  { key: 'ex15', label: '15 Min', subLabel: '>10–15m', width: 70, align: 'right' },
  { key: 'ex20', label: '20 Min', subLabel: '>15–20m', width: 70, align: 'right' },
  { key: 'ex25', label: '25 Min', subLabel: '>20–25m', width: 70, align: 'right' },
  { key: 'ex30', label: '30 Min', subLabel: '>25–30m', width: 70, align: 'right' },
  { key: 'ex60', label: '60 Min', subLabel: '>30–60m', width: 70, align: 'right' },
  { key: 'exAfter60', label: '>60 Min', subLabel: 'After 1h', width: 72, align: 'right' },
  { key: 'lostLeads', label: 'Lost Leads', width: 82, align: 'right' },
  { key: 'uniqueCasesRecovered', label: 'Credited Rec.', width: 92, align: 'right' },
  { key: 'recoveryRate', label: 'Recovery %', width: 88, align: 'right' },
  { key: 'slaBreachedCount', label: 'SLA Breached', width: 90, align: 'right' },
];

function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function formatTimeRangeLabel(startTime?: string, endTime?: string): string {
  if (startTime && endTime) {
    return `${formatTime12h(startTime)} – ${formatTime12h(endTime)} (IST)`;
  }
  if (startTime) return `From ${formatTime12h(startTime)} (IST)`;
  if (endTime) return `Until ${formatTime12h(endTime)} (IST)`;
  return 'All Day (12:00 AM – 11:59 PM IST)';
}

function formatDateRangeLabel(data: DashboardPayload, filters: FilterParams): string {
  if (data.activePeriodLabel) return data.activePeriodLabel;
  if (filters.startDate && filters.endDate) {
    return `${filters.startDate} – ${filters.endDate} (IST)`;
  }
  return 'All Dates (IST)';
}

function formatGeneratedOn(): string {
  return `${new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })} IST`;
}

function buildActiveFilterNote(filters: FilterParams): string {
  const parts: string[] = [];
  if (filters.department && filters.department !== 'ALL') parts.push(`Dept: ${filters.department}`);
  if (filters.status && filters.status !== 'ALL') parts.push(`Status: ${filters.status}`);
  if (filters.classification && filters.classification !== 'ALL') parts.push(`Class: ${filters.classification}`);
  if (filters.bucket && filters.bucket !== 'ALL') parts.push(`Bucket: ${filters.bucket}`);
  if (filters.phone && filters.phone.trim()) parts.push(`Phone: ${filters.phone.trim()}`);
  return parts.join(' · ');
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function renderAgentMatrixPngBlob(
  data: DashboardPayload,
  orderedAgents: AgentPerformanceRow[],
  filters: FilterParams,
  viewMode: MatrixViewMode = 'activity'
): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // proceed with fallback fonts
    }
  }

  const columns = viewMode === 'buckets' ? BUCKET_COLUMNS : ACTIVITY_COLUMNS;
  const sans = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const mono = '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  const padX = 28;
  const padY = 26;
  const tableWidth = columns.reduce((sum, c) => sum + c.width, 0);
  const canvasWidth = tableWidth + padX * 2;
  const extraFilterNote = buildActiveFilterNote(filters);

  const headerBannerH = extraFilterNote ? 128 : 112;
  const gapAfterBanner = 16;
  const tableHeaderH = 48;
  const rowH = 38;
  const bodyH = orderedAgents.length * rowH;
  const totalRowH = 42;
  const reconFooterH = 54;

  const canvasHeight =
    padY * 2 + headerBannerH + gapAfterBanner + tableHeaderH + bodyH + totalRowH + reconFooterH;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth * scale;
  canvas.height = canvasHeight * scale;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to create canvas rendering context.');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  const x0 = padX;
  let y = padY;

  // Report Header Banner
  drawRoundedRect(ctx, x0, y, tableWidth, headerBannerH, 10);
  ctx.fillStyle = '#0f172a';
  ctx.fill();

  ctx.save();
  drawRoundedRect(ctx, x0, y, tableWidth, headerBannerH, 10);
  ctx.clip();
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(x0, y, 6, headerBannerH);
  ctx.restore();

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#60a5fa';
  ctx.font = `700 13px ${sans}`;
  ctx.fillText('PULSELINE MIS', x0 + 24, y + 20);

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 22px ${sans}`;
  ctx.fillText('Agent-Wise Performance Report', x0 + 24, y + 40);

  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 11.5px ${sans}`;
  ctx.fillText(
    viewMode === 'buckets'
      ? 'MaxPetZ Hospitals Pvt. Ltd. · Exclusive Recovery Time Buckets · All Attributed Agents'
      : 'MaxPetZ Hospitals Pvt. Ltd. · Event-Level Call Activity & Customer-Level Recovery Cases',
    x0 + 24,
    y + 72
  );

  if (extraFilterNote) {
    ctx.fillStyle = '#93c5fd';
    ctx.font = `500 11px ${sans}`;
    ctx.fillText(`Active Filters: ${extraFilterNote}`, x0 + 24, y + 95);
  }

  const metaRightX = x0 + tableWidth - 24;
  ctx.textAlign = 'right';
  const drawMetaLine = (label: string, value: string, lineY: number) => {
    ctx.font = `600 11.5px ${sans}`;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(value, metaRightX, lineY);
    const valW = ctx.measureText(value).width;
    ctx.font = `500 11.5px ${sans}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`${label}:  `, metaRightX - valW, lineY);
  };

  drawMetaLine('Date Range', formatDateRangeLabel(data, filters), y + 22);
  drawMetaLine('Time Range', formatTimeRangeLabel(filters.startTime, filters.endTime), y + 46);
  drawMetaLine('Generated On', formatGeneratedOn(), y + 70);

  y += headerBannerH + gapAfterBanner;

  // Table Container
  const tableTotalH = tableHeaderH + bodyH + totalRowH + reconFooterH;
  ctx.save();
  drawRoundedRect(ctx, x0, y, tableWidth, tableTotalH, 8);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();

  // Header Row
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(x0, y, tableWidth, tableHeaderH);

  let cx = x0;
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    ctx.textBaseline = 'middle';
    if (col.align === 'left') {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#334155';
      ctx.font = `700 11.5px ${sans}`;
      ctx.fillText(col.label, cx + 14, col.subLabel ? y + 17 : y + tableHeaderH / 2);
      if (col.subLabel) {
        ctx.fillStyle = '#64748b';
        ctx.font = `500 9.5px ${sans}`;
        ctx.fillText(col.subLabel, cx + 14, y + 33);
      }
    } else {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = `700 11px ${sans}`;
      if (col.subLabel) {
        ctx.fillText(col.label, cx + col.width - 10, y + 17);
        ctx.fillStyle = '#64748b';
        ctx.font = `500 9.5px ${sans}`;
        ctx.fillText(col.subLabel, cx + col.width - 10, y + 33);
      } else {
        ctx.fillText(col.label, cx + col.width - 10, y + tableHeaderH / 2);
      }
    }

    if (i === 0) {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + col.width, y);
      ctx.lineTo(cx + col.width, y + tableHeaderH);
      ctx.stroke();
    }
    cx += col.width;
  }

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y + tableHeaderH);
  ctx.lineTo(x0 + tableWidth, y + tableHeaderH);
  ctx.stroke();
  y += tableHeaderH;

  const getCellText = (row: AgentPerformanceRow, key: string): string => {
    switch (key) {
      case 'agentName':
        return row.agentName;
      case 'totalCalls':
        return String(row.totalCalls);
      case 'incomingMissedEvents':
        return String(row.incomingMissedEvents);
      case 'incomingReceivedEvents':
        return String(row.incomingReceivedEvents);
      case 'outgoingConnectedEvents':
        return String(row.outgoingConnectedEvents);
      case 'outgoingUnsuccessfulEvents':
        return String(row.outgoingUnsuccessfulEvents);
      case 'totalMissedCalls':
        return String(row.totalMissedCalls);
      case 'uniqueCasesRecovered':
        return String(row.uniqueCasesRecovered);
      case 'pendingRecovery':
        return String(row.pendingRecovery);
      case 'ex5':
        return String(row.ex5);
      case 'ex10':
        return String(row.ex10);
      case 'ex15':
        return String(row.ex15);
      case 'ex20':
        return String(row.ex20);
      case 'ex25':
        return String(row.ex25);
      case 'ex30':
        return String(row.ex30);
      case 'ex60':
        return String(row.ex60);
      case 'exAfter60':
        return String(row.exAfter60);
      case 'lostLeads':
        return String(row.lostLeads);
      case 'balanceRecovered':
        return String(row.balanceRecovered);
      case 'recoveryRate':
        return row.totalMissedCalls > 0 ? `${row.recoveryRate.toFixed(1)}%` : '—';
      case 'slaBreachedCount':
        return String(row.slaBreachedCount);
      default:
        return '';
    }
  };

  for (let rIdx = 0; rIdx < orderedAgents.length; rIdx++) {
    const row = orderedAgents[rIdx];
    ctx.fillStyle = rIdx % 2 === 1 ? '#f8fafc' : '#ffffff';
    ctx.fillRect(x0, y, tableWidth, rowH);

    cx = x0;
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      const text = getCellText(row, col.key);

      if (col.key === 'agentName') {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0f172a';
        ctx.font = `600 11.5px ${sans}`;
        const subParts: string[] = [];
        if (row.extension) subParts.push(`ext. ${row.extension}`);
        if (!row.isApprovedRoster) subParts.push('Non-roster');
        if (subParts.length > 0) {
          ctx.fillText(text, cx + 14, y + 13);
          ctx.fillStyle = row.isApprovedRoster ? '#64748b' : '#c2410c';
          ctx.font = `500 9.5px ${sans}`;
          ctx.fillText(subParts.join(' · '), cx + 14, y + 27);
        } else {
          ctx.fillText(text, cx + 14, y + rowH / 2);
        }

        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx + col.width, y);
        ctx.lineTo(cx + col.width, y + rowH);
        ctx.stroke();
      } else {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';

        let color = '#334155';
        let weight = 500;
        if (col.key === 'incomingMissedEvents') {
          color = '#b91c1c';
          weight = 600;
        } else if (col.key === 'incomingReceivedEvents' || col.key === 'outgoingConnectedEvents' || col.key === 'ex5') {
          color = '#047857';
          weight = 600;
        } else if (col.key === 'outgoingUnsuccessfulEvents') {
          color = '#c2410c';
        } else if (col.key === 'totalMissedCalls') {
          color = '#0f172a';
          weight = 700;
        } else if (col.key === 'uniqueCasesRecovered') {
          color = '#047857';
          weight = 700;
        } else if (col.key === 'lostLeads') {
          color = '#b91c1c';
          weight = 600;
        } else if (col.key === 'pendingRecovery' || col.key === 'slaBreachedCount') {
          color = '#c2410c';
          weight = 600;
        } else if (col.key === 'recoveryRate') {
          weight = 700;
          if (row.totalMissedCalls === 0) color = '#94a3b8';
          else if (row.recoveryRate >= 75) color = '#047857';
          else if (row.recoveryRate >= 50) color = '#c2410c';
          else color = '#b91c1c';
        }

        ctx.fillStyle = color;
        ctx.font = `${weight} 11.5px ${mono}`;
        ctx.fillText(text, cx + col.width - 10, y + rowH / 2);
      }

      cx += col.width;
    }

    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, y + rowH);
    ctx.lineTo(x0 + tableWidth, y + rowH);
    ctx.stroke();

    y += rowH;
  }

  // TEAM TOTAL Row (all attributed agents)
  const t = data.teamTotal;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(x0, y, tableWidth, totalRowH);

  cx = x0;
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    ctx.textBaseline = 'middle';
    if (col.key === 'agentName') {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 11.5px ${sans}`;
      ctx.fillText(`TEAM TOTAL (${orderedAgents.length} Agents)`, cx + 14, y + totalRowH / 2);

      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + col.width, y);
      ctx.lineTo(cx + col.width, y + totalRowH);
      ctx.stroke();
    } else {
      ctx.textAlign = 'right';
      let color = '#ffffff';
      if (
        col.key === 'incomingReceivedEvents' ||
        col.key === 'outgoingConnectedEvents' ||
        col.key === 'uniqueCasesRecovered' ||
        col.key === 'recoveryRate' ||
        col.key === 'ex5'
      ) {
        color = '#6ee7b7';
      } else if (col.key === 'incomingMissedEvents' || col.key === 'lostLeads') {
        color = '#fca5a5';
      } else if (
        col.key === 'outgoingUnsuccessfulEvents' ||
        col.key === 'pendingRecovery' ||
        col.key === 'slaBreachedCount'
      ) {
        color = '#fdba74';
      }
      ctx.fillStyle = color;
      ctx.font = `700 11.5px ${mono}`;
      const val =
        col.key === 'recoveryRate' ? `${t.recoveryRate.toFixed(1)}%` : getCellText(t, col.key);
      ctx.fillText(val, cx + col.width - 10, y + totalRowH / 2);
    }
    cx += col.width;
  }
  y += totalRowH;

  // Dual Reconciliation Footer Bar
  const er = data.dataQuality.eventReconciliation;
  const rr = data.dataQuality.recoveryReconciliation;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(x0, y, tableWidth, reconFooterH);
  ctx.textBaseline = 'middle';

  ctx.textAlign = 'left';
  ctx.fillStyle = '#334155';
  ctx.font = `600 10.5px ${sans}`;
  ctx.fillText(
    `EVENT RECONCILIATION: Total Missed Events (${er.totalMissedEvents}) = Sum Across Agents (${er.sumAgentMissedEvents}) [${er.passed ? 'PASS' : 'CHECK'}]`,
    x0 + 14,
    y + 18
  );
  ctx.fillText(
    `RECOVERY RECONCILIATION: Unique Missed Cases (${rr.uniqueMissedCases}) = Recovered (${rr.uniqueRecoveredCases}) + Lost (${rr.uniqueLostCases}) + Pending (${rr.pendingVerificationCases}) [${rr.passed ? 'PASS' : 'CHECK'}]`,
    x0 + 14,
    y + 37
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748b';
  ctx.font = `500 10px ${sans}`;
  ctx.fillText('Actual connecting agent credited for recovery', x0 + tableWidth - 14, y + 18);
  ctx.fillText('Timezone: Asia/Kolkata (IST)', x0 + tableWidth - 14, y + 37);

  ctx.restore();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode high-resolution PNG image.'));
    }, 'image/png');
  });
}

export function triggerPngDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function buildFileName(filters: FilterParams, viewMode: MatrixViewMode): string {
  const stamp =
    filters.startDate && filters.endDate
      ? `${filters.startDate}_to_${filters.endDate}`
      : new Date().toISOString().slice(0, 10);
  return `pulseline-agent-${viewMode}_${stamp}.png`;
}

export async function copyAgentMatrixAsImage(
  data: DashboardPayload,
  orderedAgents: AgentPerformanceRow[],
  filters: FilterParams,
  viewMode: MatrixViewMode = 'activity'
): Promise<{ status: 'copied' | 'downloaded'; fileName: string; message: string; blob: Blob }> {
  const fileName = buildFileName(filters, viewMode);
  const canTryClipboard =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.clipboard?.write) &&
    typeof ClipboardItem !== 'undefined';

  const blobPromise = renderAgentMatrixPngBlob(data, orderedAgents, filters, viewMode);

  if (canTryClipboard) {
    try {
      const item = new ClipboardItem({ 'image/png': blobPromise });
      await navigator.clipboard.write([item]);
      const blob = await blobPromise;
      return {
        status: 'copied',
        fileName,
        blob,
        message:
          'Report image copied to clipboard — ready to paste into WhatsApp, Telegram, or Microsoft Teams.',
      };
    } catch {
      // Automatic PNG download fallback
    }
  }

  const blob = await blobPromise;
  triggerPngDownload(blob, fileName);
  return {
    status: 'downloaded',
    fileName,
    blob,
    message:
      'Clipboard image copy is unavailable or blocked in this browser. High-resolution PNG downloaded instead.',
  };
}
