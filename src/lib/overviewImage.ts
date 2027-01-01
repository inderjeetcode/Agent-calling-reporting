import type { DashboardPayload, FilterParams } from '../../shared/constants.ts';
import { formatTimeRangeLabel } from './agentMatrixImage.ts';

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

function drawCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: {
    label: string;
    value: string;
    subText: string;
    accentColor: string;
    valueColor: string;
    bgColor?: string;
    borderColor?: string;
    valueFontSize?: number;
    labelFontSize?: number;
    topStripe?: boolean;
  }
) {
  drawRoundedRect(ctx, x, y, w, h, 10);
  ctx.fillStyle = opts.bgColor ?? '#ffffff';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = opts.borderColor ?? '#e2e8f0';
  ctx.stroke();

  if (opts.topStripe !== false) {
    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, 10);
    ctx.clip();
    ctx.fillStyle = opts.accentColor;
    ctx.fillRect(x, y, w, 4);
    ctx.restore();
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#475569';
  ctx.font = `600 ${opts.labelFontSize ?? 12}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillText(opts.label, x + 18, y + 18);

  ctx.fillStyle = opts.valueColor;
  ctx.font = `700 ${opts.valueFontSize ?? 36}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.fillText(opts.value, x + 18, y + (opts.valueFontSize && opts.valueFontSize >= 40 ? 44 : 40));

  ctx.fillStyle = '#64748b';
  ctx.font = `500 11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillText(opts.subText, x + 18, y + h - 28);
}

export async function renderOverviewPngBlob(
  data: DashboardPayload,
  filters: FilterParams
): Promise<{ blob: Blob; filename: string }> {
  const cm = data.coreMetrics;
  const recovery7 = data.cumulativeRecovery.filter((item) => item.minutes !== null).slice(0, 7);

  const width = 1240;
  const padX = 40;
  const contentW = width - padX * 2;
  const headerH = 148;
  const sec1H = 138;
  const sec2H = 118;
  const sec3H = 108;
  const sec4H = 108;
  const sectionTitleH = 38;
  const sectionGap = 24;
  const footerH = 48;

  const height =
    headerH +
    28 +
    sec1H +
    sectionGap +
    sectionTitleH +
    sec2H +
    sectionGap +
    sectionTitleH +
    sec3H +
    sectionGap +
    sectionTitleH +
    sec4H +
    28 +
    footerH;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering context is unavailable.');

  ctx.scale(dpr, dpr);

  // Canvas background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, width, height);

  // Navy header banner
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, headerH);

  // Brand + title
  ctx.fillStyle = '#60a5fa';
  ctx.font = '700 12px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('PULSELINE MIS  ·  MAXPETZ HOSPITALS PVT. LTD.', padX, 24);

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 30px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('Missed Call Overview', padX, 46);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '400 13px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('Missed Call Management & Recovery Dashboard', padX, 84);

  // Metadata strip inside header
  const dateLabel = data.activePeriodLabel || `${filters.startDate ?? ''} – ${filters.endDate ?? ''} (IST)`;
  const timeLabel = formatTimeRangeLabel(filters.startTime, filters.endTime);
  const generatedLabel = formatGeneratedOn();

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(padX, 110, contentW, 26);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '500 11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`Date Range: ${dateLabel}`, padX + 12, 123);
  ctx.textAlign = 'center';
  ctx.fillText(`Time Range: ${timeLabel}`, width / 2, 123);
  ctx.textAlign = 'right';
  ctx.fillText(`Generated: ${generatedLabel}`, width - padX - 12, 123);

  let y = headerH + 28;

  // SECTION 1: 3 Primary KPI Cards
  const gap1 = 18;
  const w1 = (contentW - gap1 * 2) / 3;
  drawCard(ctx, padX, y, w1, sec1H, {
    label: 'TOTAL MISSED CALLS',
    value: cm.totalIncomingMissedEvents.toLocaleString(),
    subText: 'All incoming missed call events (never deduplicated)',
    accentColor: '#dc2626',
    valueColor: '#b91c1c',
    valueFontSize: 48,
    labelFontSize: 12,
  });
  drawCard(ctx, padX + w1 + gap1, y, w1, sec1H, {
    label: 'SUCCESSFULLY RECOVERED',
    value: cm.successfullyConnectedUniqueCustomers.toLocaleString(),
    subText: `${cm.uniqueCustomerRecoveryRate.toFixed(1)}% of unique missed customers recovered`,
    accentColor: '#16a34a',
    valueColor: '#15803d',
    valueFontSize: 48,
    labelFontSize: 12,
  });
  drawCard(ctx, padX + (w1 + gap1) * 2, y, w1, sec1H, {
    label: 'LOST CUSTOMERS',
    value: cm.lostUniqueCustomers.toLocaleString(),
    subText: `${cm.pendingVerificationCustomers} pending verification · past ${data.settings.observationWindowHours}h window`,
    accentColor: '#ea580c',
    valueColor: '#c2410c',
    valueFontSize: 48,
    labelFontSize: 12,
  });

  y += sec1H + sectionGap;

  // SECTION 2: UNIQUE CUSTOMER CALL SUMMARY
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 13px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('UNIQUE CUSTOMER CALL SUMMARY', padX, y);
  ctx.fillStyle = '#64748b';
  ctx.font = '400 11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('Unique customer phone numbers after removing duplicate phone numbers.', padX, y + 18);
  y += sectionTitleH;

  const gap2 = 16;
  const w2 = (contentW - gap2 * 3) / 4;
  drawCard(ctx, padX, y, w2, sec2H, {
    label: 'TOTAL UNIQUE CALLS',
    value: cm.totalUniqueCalls.toLocaleString(),
    subText: 'Distinct customer phone numbers',
    accentColor: '#2563eb',
    valueColor: '#1d4ed8',
    valueFontSize: 38,
    labelFontSize: 11,
  });
  drawCard(ctx, padX + w2 + gap2, y, w2, sec2H, {
    label: 'UNIQUE MISSED',
    value: cm.uniqueMissedCustomers.toLocaleString(),
    subText: 'Distinct phones w/ missed incoming',
    accentColor: '#dc2626',
    valueColor: '#b91c1c',
    valueFontSize: 38,
    labelFontSize: 11,
  });
  drawCard(ctx, padX + (w2 + gap2) * 2, y, w2, sec2H, {
    label: 'UNIQUE CONNECTED',
    value: cm.uniqueConnectedCalls.toLocaleString(),
    subText: 'Distinct phones connected',
    accentColor: '#16a34a',
    valueColor: '#15803d',
    valueFontSize: 38,
    labelFontSize: 11,
  });
  drawCard(ctx, padX + (w2 + gap2) * 3, y, w2, sec2H, {
    label: 'UNIQUE LOST',
    value: cm.lostUniqueCustomers.toLocaleString(),
    subText: 'Excludes pending verification',
    accentColor: '#ea580c',
    valueColor: '#c2410c',
    valueFontSize: 38,
    labelFontSize: 11,
  });

  y += sec2H + sectionGap;

  // SECTION 3: MISSED CALL BREAKDOWN
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 13px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('MISSED CALL BREAKDOWN', padX, y);
  ctx.fillStyle = '#64748b';
  ctx.font = '400 11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('Separate incoming missed events, outgoing failed attempts, and unassigned Support Department calls.', padX, y + 18);
  y += sectionTitleH;

  const gap3 = 18;
  const w3 = (contentW - gap3 * 2) / 3;
  drawCard(ctx, padX, y, w3, sec3H, {
    label: 'INCOMING MISSED',
    value: cm.totalIncomingMissedEvents.toLocaleString(),
    subText: 'Event = Incoming · Status = Missed',
    accentColor: '#dc2626',
    valueColor: '#b91c1c',
    valueFontSize: 34,
    labelFontSize: 11,
  });
  drawCard(ctx, padX + w3 + gap3, y, w3, sec3H, {
    label: 'OUTGOING MISSED',
    value: cm.totalOutgoingFailedAttempts.toLocaleString(),
    subText: 'Outgoing unsuccessful call attempts',
    accentColor: '#ea580c',
    valueColor: '#c2410c',
    valueFontSize: 34,
    labelFontSize: 11,
  });
  drawCard(ctx, padX + (w3 + gap3) * 2, y, w3, sec3H, {
    label: 'UNASSIGNED (SUPPORT DEPT)',
    value: cm.unassignedSupportMissedEvents.toLocaleString(),
    subText: 'Support Dept missed w/ no agent',
    accentColor: '#d97706',
    valueColor: '#b45309',
    valueFontSize: 34,
    labelFontSize: 11,
  });

  y += sec3H + sectionGap;

  // SECTION 4: CUSTOMER RECOVERY TIME ANALYSIS (7 Cumulative Cards)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 13px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('CUSTOMER RECOVERY TIME ANALYSIS', padX, y);
  ctx.fillStyle = '#64748b';
  ctx.font = '400 11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('Cumulative unique customers recovered from first incoming missed call to first valid connection.', padX, y + 18);
  y += sectionTitleH;

  const gap4 = 12;
  const w4 = (contentW - gap4 * 6) / 7;
  recovery7.forEach((item, idx) => {
    const cx = padX + idx * (w4 + gap4);
    drawCard(ctx, cx, y, w4, sec4H, {
      label: `WITHIN ${item.minutes} MIN`,
      value: item.count.toLocaleString(),
      subText: `${item.percentage.toFixed(1)}% · ${item.associatedMissedEvents} ev.`,
      accentColor: idx === 0 ? '#16a34a' : idx <= 2 ? '#22c55e' : '#2563eb',
      valueColor: idx <= 2 ? '#15803d' : '#1d4ed8',
      valueFontSize: 32,
      labelFontSize: 10.5,
    });
  });

  // Footer
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(padX, height - footerH, contentW, 1);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = '500 11px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(
    'MaxPetZ Hospitals Pvt. Ltd.  ·  PulseLine MIS  ·  All figures dynamically sourced from active filters',
    padX,
    height - footerH / 2
  );
  ctx.textAlign = 'right';
  ctx.fillText('Timezone: Asia/Kolkata (IST)', width - padX, height - footerH / 2);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to generate PNG image.'));
    }, 'image/png');
  });

  const dateSlug = (filters.startDate || new Date().toISOString().slice(0, 10)).replace(/[^\d-]/g, '');
  return {
    blob,
    filename: `pulseline_missed_call_overview_${dateSlug}.png`,
  };
}

export function downloadPngBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
