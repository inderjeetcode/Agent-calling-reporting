import type { FilterParams, OverviewReportPayload } from '../../shared/constants.ts';
import { formatTimeRangeLabel } from './agentMatrixImage.ts';

export type OverallViewMode = 'day' | 'hour';

export function formatAvgRecoverySeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'N/A';
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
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

export async function renderOverviewReportPngBlob(
  report: OverviewReportPayload,
  filters: FilterParams,
  overallMode: OverallViewMode
): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // continue with system fallback fonts
    }
  }

  const sans = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const mono = '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  const padX = 28;
  const padY = 26;
  const tableWidth = 1180;
  const canvasWidth = tableWidth + padX * 2;

  const headerBannerH = 104;
  const sectionGap = 20;
  const sectionBarH = 38;
  const tableHeaderH = 44;
  const rowH = 32;
  const totalRowH = 36;
  const footerH = 34;

  const overallRows =
    overallMode === 'day'
      ? report.overallDay.map((d) => ({
          label: d.dateLabel,
          incoming: d.totalIncomingCalls,
          missed: d.totalMissedCalls,
          pct: d.missedPercentage === null ? 'N/A' : `${d.missedPercentage.toFixed(1)}%`,
          avg: formatAvgRecoverySeconds(d.avgRecoverySeconds),
        }))
      : report.overallHour.map((h) => ({
          label: h.hourRangeLabel,
          incoming: h.totalIncomingCalls,
          missed: h.totalMissedCalls,
          pct: h.missedPercentage === null ? 'N/A' : `${h.missedPercentage.toFixed(1)}%`,
          avg: formatAvgRecoverySeconds(h.avgRecoverySeconds),
        }));

  const t1Count = Math.max(1, overallRows.length);
  const t1Height = sectionBarH + tableHeaderH + t1Count * rowH + totalRowH;
  const t2Height = sectionBarH + tableHeaderH + report.agentRows.length * rowH + totalRowH;

  const canvasHeight =
    padY * 2 + headerBannerH + sectionGap + t1Height + sectionGap + t2Height + footerH;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth * scale;
  canvas.height = canvasHeight * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to create canvas context for PNG export.');
  ctx.scale(scale, scale);

  // Page backdrop
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  const x0 = padX;
  let y = padY;

  // Navy header banner
  drawRoundedRect(ctx, x0, y, tableWidth, headerBannerH, 10);
  ctx.fillStyle = '#0f2744';
  ctx.fill();

  ctx.save();
  drawRoundedRect(ctx, x0, y, tableWidth, headerBannerH, 10);
  ctx.clip();
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(x0, y, 6, headerBannerH);
  ctx.restore();

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#93c5fd';
  ctx.font = `700 11.5px ${sans}`;
  ctx.fillText('MAXPETZ HOSPITALS PVT. LTD.  ·  OPERATIONAL MIS REPORT', x0 + 24, y + 18);

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 21px ${sans}`;
  ctx.fillText('PULSELINE MIS – CALL PERFORMANCE DASHBOARD', x0 + 24, y + 38);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = `500 11.5px ${sans}`;
  ctx.fillText(
    `Overall View: ${overallMode === 'day' ? 'OVERALL DAY' : 'OVERALL HOUR (24 Intervals)'}  ·  21 Fixed Approved Agents`,
    x0 + 24,
    y + 70
  );

  const rightX = x0 + tableWidth - 24;
  ctx.textAlign = 'right';
  const drawMeta = (label: string, val: string, ly: number) => {
    ctx.font = `600 11.5px ${sans}`;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillText(val, rightX, ly);
    const vw = ctx.measureText(val).width;
    ctx.font = `500 11px ${sans}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`${label}:  `, rightX - vw, ly);
  };
  drawMeta('Date Range', report.activePeriodLabel, y + 20);
  drawMeta('Time Range', formatTimeRangeLabel(filters.startTime, filters.endTime), y + 44);
  drawMeta('Generated', formatGeneratedOn(), y + 68);

  y += headerBannerH + sectionGap;

  // -------------------------------------------------------------------
  // TABLE 1: OVERALL CALL PERFORMANCE
  // -------------------------------------------------------------------
  const t1Cols = [
    { label: overallMode === 'day' ? 'Date' : 'Hour', width: 290, align: 'left' as const },
    { label: 'Total Incoming Calls', width: 220, align: 'right' as const },
    { label: 'Total Missed Calls', width: 220, align: 'right' as const },
    { label: 'Missed Percentage', width: 215, align: 'right' as const },
    { label: 'Average Recovery Time', width: 235, align: 'right' as const },
  ];

  ctx.save();
  drawRoundedRect(ctx, x0, y, tableWidth, t1Height, 8);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();

  // Section header bar
  ctx.fillStyle = '#0f2744';
  ctx.fillRect(x0, y, tableWidth, sectionBarH);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 12.5px ${sans}`;
  ctx.fillText('OVERALL CALL PERFORMANCE', x0 + 16, y + sectionBarH / 2);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#93c5fd';
  ctx.font = `700 11px ${sans}`;
  ctx.fillText(
    overallMode === 'day' ? 'VIEW: OVERALL DAY' : 'VIEW: OVERALL HOUR',
    x0 + tableWidth - 16,
    y + sectionBarH / 2
  );
  y += sectionBarH;

  // Table 1 column headers
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(x0, y, tableWidth, tableHeaderH);
  let cx = x0;
  for (let i = 0; i < t1Cols.length; i++) {
    const col = t1Cols[i];
    ctx.fillStyle = '#1e293b';
    ctx.font = `700 11.5px ${sans}`;
    if (col.align === 'left') {
      ctx.textAlign = 'left';
      ctx.fillText(col.label, cx + 16, y + tableHeaderH / 2);
    } else {
      ctx.textAlign = 'right';
      ctx.fillText(col.label, cx + col.width - 16, y + tableHeaderH / 2);
    }
    if (i < t1Cols.length - 1) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(cx + col.width, y);
      ctx.lineTo(cx + col.width, y + tableHeaderH);
      ctx.stroke();
    }
    cx += col.width;
  }
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(x0, y + tableHeaderH);
  ctx.lineTo(x0 + tableWidth, y + tableHeaderH);
  ctx.stroke();
  y += tableHeaderH;

  if (overallRows.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.font = `500 11.5px ${sans}`;
    ctx.fillText('No incoming call records in selected date/time range.', x0 + tableWidth / 2, y + rowH / 2);
    y += rowH;
  } else {
    for (let r = 0; r < overallRows.length; r++) {
      const row = overallRows[r];
      ctx.fillStyle = r % 2 === 1 ? '#f8fafc' : '#ffffff';
      ctx.fillRect(x0, y, tableWidth, rowH);

      cx = x0;
      const vals = [row.label, row.incoming.toLocaleString(), row.missed.toLocaleString(), row.pct, row.avg];
      for (let i = 0; i < t1Cols.length; i++) {
        const col = t1Cols[i];
        if (i === 0) {
          ctx.textAlign = 'left';
          ctx.fillStyle = '#0f172a';
          ctx.font = `600 11.5px ${overallMode === 'hour' ? mono : sans}`;
          ctx.fillText(vals[i], cx + 16, y + rowH / 2);
        } else {
          ctx.textAlign = 'right';
          ctx.font = `600 11.5px ${mono}`;
          ctx.fillStyle =
            i === 1
              ? '#475569'
              : i === 2 || i === 3
              ? row.missed > 0
                ? '#b91c1c'
                : '#64748b'
              : row.avg !== 'N/A'
              ? '#047857'
              : '#94a3b8';
          ctx.fillText(vals[i], cx + col.width - 16, y + rowH / 2);
        }
        if (i < t1Cols.length - 1) {
          ctx.strokeStyle = '#f1f5f9';
          ctx.beginPath();
          ctx.moveTo(cx + col.width, y);
          ctx.lineTo(cx + col.width, y + rowH);
          ctx.stroke();
        }
        cx += col.width;
      }

      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(x0, y + rowH);
      ctx.lineTo(x0 + tableWidth, y + rowH);
      ctx.stroke();
      y += rowH;
    }
  }

  // Table 1 OVERALL TOTAL row
  const ot = report.overallTotal;
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(x0, y, tableWidth, totalRowH);
  cx = x0;
  const t1Totals = [
    'OVERALL TOTAL',
    ot.totalIncomingCalls.toLocaleString(),
    ot.totalMissedCalls.toLocaleString(),
    ot.missedPercentage === null ? 'N/A' : `${ot.missedPercentage.toFixed(1)}%`,
    formatAvgRecoverySeconds(ot.avgRecoverySeconds),
  ];
  for (let i = 0; i < t1Cols.length; i++) {
    const col = t1Cols[i];
    if (i === 0) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0f2744';
      ctx.font = `800 11.5px ${sans}`;
      ctx.fillText(t1Totals[i], cx + 16, y + totalRowH / 2);
    } else {
      ctx.textAlign = 'right';
      ctx.font = `800 11.5px ${mono}`;
      ctx.fillStyle =
        i === 1 ? '#0f172a' : i === 2 || i === 3 ? '#991b1b' : ot.avgRecoverySeconds !== null ? '#065f46' : '#475569';
      ctx.fillText(t1Totals[i], cx + col.width - 16, y + totalRowH / 2);
    }
    cx += col.width;
  }
  ctx.restore();

  y += totalRowH + sectionGap;

  // -------------------------------------------------------------------
  // TABLE 2: AGENT-WISE PERFORMANCE (FIXED 21 AGENTS)
  // -------------------------------------------------------------------
  const t2Cols = [
    { label: 'Agent Name', sub: '', width: 256, align: 'left' as const },
    { label: 'Total Calls', sub: 'Events', width: 96, align: 'right' as const },
    { label: 'Total Missed', sub: 'Calls', width: 108, align: 'right' as const },
    { label: 'Within', sub: '5 Min', width: 102, align: 'right' as const },
    { label: 'Within', sub: '10 Min', width: 102, align: 'right' as const },
    { label: 'Within', sub: '15 Min', width: 102, align: 'right' as const },
    { label: 'Within', sub: '20 Min', width: 102, align: 'right' as const },
    { label: 'Within', sub: '25 Min', width: 102, align: 'right' as const },
    { label: 'Within', sub: '30 Min', width: 102, align: 'right' as const },
    { label: 'Within', sub: '60 Min', width: 108, align: 'right' as const },
  ];

  ctx.save();
  drawRoundedRect(ctx, x0, y, tableWidth, t2Height, 8);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();

  // Section header bar
  ctx.fillStyle = '#0f2744';
  ctx.fillRect(x0, y, tableWidth, sectionBarH);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 12.5px ${sans}`;
  ctx.fillText('AGENT-WISE PERFORMANCE', x0 + 16, y + sectionBarH / 2);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#93c5fd';
  ctx.font = `700 11px ${sans}`;
  ctx.fillText('FIXED 21 APPROVED AGENTS  ·  EXCLUSIVE RECOVERY BUCKETS', x0 + tableWidth - 16, y + sectionBarH / 2);
  y += sectionBarH;

  // Table 2 column headers
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(x0, y, tableWidth, tableHeaderH);
  cx = x0;
  for (let i = 0; i < t2Cols.length; i++) {
    const col = t2Cols[i];
    ctx.fillStyle = '#1e293b';
    if (col.align === 'left') {
      ctx.textAlign = 'left';
      ctx.font = `700 11.5px ${sans}`;
      ctx.fillText(col.label, cx + 16, y + tableHeaderH / 2);
    } else {
      ctx.textAlign = 'right';
      ctx.font = `700 10.5px ${sans}`;
      ctx.fillText(col.label, cx + col.width - 12, y + 16);
      ctx.fillStyle = i >= 3 ? '#047857' : i === 2 ? '#b91c1c' : '#64748b';
      ctx.font = `700 10.5px ${sans}`;
      ctx.fillText(col.sub, cx + col.width - 12, y + 31);
    }
    if (i < t2Cols.length - 1) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(cx + col.width, y);
      ctx.lineTo(cx + col.width, y + tableHeaderH);
      ctx.stroke();
    }
    cx += col.width;
  }
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(x0, y + tableHeaderH);
  ctx.lineTo(x0 + tableWidth, y + tableHeaderH);
  ctx.stroke();
  y += tableHeaderH;

  for (let r = 0; r < report.agentRows.length; r++) {
    const a = report.agentRows[r];
    ctx.fillStyle = r % 2 === 1 ? '#f8fafc' : '#ffffff';
    ctx.fillRect(x0, y, tableWidth, rowH);

    const vals = [
      a.agentName,
      String(a.totalCalls),
      String(a.totalMissedCalls),
      String(a.rec5),
      String(a.rec10),
      String(a.rec15),
      String(a.rec20),
      String(a.rec25),
      String(a.rec30),
      String(a.rec60),
    ];
    cx = x0;
    for (let i = 0; i < t2Cols.length; i++) {
      const col = t2Cols[i];
      if (i === 0) {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#0f172a';
        ctx.font = `600 11.5px ${sans}`;
        ctx.fillText(vals[i], cx + 16, y + rowH / 2);
      } else {
        const num = Number(vals[i]);
        ctx.textAlign = 'right';
        ctx.font = `${num > 0 ? 700 : 500} 11.5px ${mono}`;
        ctx.fillStyle =
          num === 0
            ? '#cbd5e1'
            : i === 1
            ? '#475569'
            : i === 2
            ? '#b91c1c'
            : '#047857';
        ctx.fillText(vals[i], cx + col.width - 12, y + rowH / 2);
      }
      if (i < t2Cols.length - 1) {
        ctx.strokeStyle = '#f1f5f9';
        ctx.beginPath();
        ctx.moveTo(cx + col.width, y);
        ctx.lineTo(cx + col.width, y + rowH);
        ctx.stroke();
      }
      cx += col.width;
    }

    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(x0, y + rowH);
    ctx.lineTo(x0 + tableWidth, y + rowH);
    ctx.stroke();
    y += rowH;
  }

  // TEAM TOTAL row
  const tt = report.teamTotal;
  ctx.fillStyle = '#0f2744';
  ctx.fillRect(x0, y, tableWidth, totalRowH);
  const t2Totals = [
    'TEAM TOTAL (21 Agents)',
    String(tt.totalCalls),
    String(tt.totalMissedCalls),
    String(tt.rec5),
    String(tt.rec10),
    String(tt.rec15),
    String(tt.rec20),
    String(tt.rec25),
    String(tt.rec30),
    String(tt.rec60),
  ];
  cx = x0;
  for (let i = 0; i < t2Cols.length; i++) {
    const col = t2Cols[i];
    if (i === 0) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 11.5px ${sans}`;
      ctx.fillText(t2Totals[i], cx + 16, y + totalRowH / 2);
    } else {
      ctx.textAlign = 'right';
      ctx.font = `800 11.5px ${mono}`;
      ctx.fillStyle = i === 1 ? '#e2e8f0' : i === 2 ? '#fca5a5' : '#6ee7b7';
      ctx.fillText(t2Totals[i], cx + col.width - 12, y + totalRowH / 2);
    }
    cx += col.width;
  }
  ctx.restore();

  // Footer
  y += totalRowH + 14;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = `500 10.5px ${sans}`;
  ctx.fillText(
    'PulseLine MIS · MaxPetZ Hospitals Pvt. Ltd. · Missed calls are event-level (not deduplicated) · Recoveries credited to connecting agent in exclusive buckets.',
    x0 + 4,
    y
  );
  ctx.textAlign = 'right';
  ctx.fillText('Timezone: Asia/Kolkata (IST)', x0 + tableWidth - 4, y);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to generate PNG image.'));
    }, 'image/png');
  });
}

export function triggerOverviewReportDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
