import { toBlob } from 'html-to-image';

export interface TableCaptureSection {
  id: string;
  title: string;
  subtitle?: string;
  badgeText?: string;
  tableEl: HTMLTableElement;
  minWidth?: number;
}

export interface ReportImageHeaderMeta {
  reportTitle: string;
  subtitle?: string;
  activePeriodLabel?: string;
  activeFiltersText?: string;
  timezoneLabel?: string;
  tableCount?: number;
}

export interface ReportImageResult {
  status: 'copied' | 'fallback' | 'downloaded' | 'error';
  message: string;
  blob?: Blob;
  fileName?: string;
}

const SANS_STACK =
  '"Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

export function formatIstTimestamp(): string {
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

export function slugifyReportName(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'pulseline-report'
  );
}

export function buildReportFileName(title: string, startDate?: string, endDate?: string): string {
  const stamp =
    startDate && endDate
      ? `${startDate}_to_${endDate}`
      : new Date().toISOString().slice(0, 10);
  return `pulseline-${slugifyReportName(title)}_${stamp}.png`;
}

/**
 * Clones a live or offscreen HTMLTableElement and strips interactive chrome
 * (buttons, checkboxes, sort icons, sticky positioning, truncation, scroll caps)
 * while preserving exact typography, alignment, borders, colors, and totals.
 */
export function sanitizeTableForImage(source: HTMLTableElement): HTMLTableElement {
  const clone = source.cloneNode(true) as HTMLTableElement;

  // Remove any explicitly ignored interactive controls (checkboxes, action buttons, sort arrows)
  clone.querySelectorAll('[data-export-ignore="true"], input[type="checkbox"], svg').forEach((el) => {
    // Keep small non-button status SVGs only if marked with data-export-keep
    if (el.tagName.toLowerCase() === 'svg' && el.hasAttribute('data-export-keep')) return;
    el.remove();
  });

  // Unwrap <button> and <a> inside cells so no button styles/focus rings appear in PNG
  clone.querySelectorAll('button, a').forEach((interactive) => {
    if (interactive.getAttribute('data-export-ignore') === 'true') {
      interactive.remove();
      return;
    }
    const span = document.createElement('span');
    // Preserve text-color/font classes while dropping hover/cursor/border button styling
    const rawClasses = interactive.getAttribute('class') ?? '';
    const safeClasses = rawClasses
      .split(/\s+/)
      .filter(
        (c) =>
          c &&
          !c.startsWith('hover:') &&
          !c.startsWith('focus:') &&
          !c.startsWith('active:') &&
          c !== 'cursor-pointer' &&
          c !== 'underline' &&
          !c.startsWith('min-h-') &&
          !c.startsWith('min-w-')
      )
      .join(' ');
    if (safeClasses) span.setAttribute('class', safeClasses);
    while (interactive.firstChild) {
      span.appendChild(interactive.firstChild);
    }
    interactive.parentNode?.replaceChild(span, interactive);
  });

  // Remove sticky positioning, truncation clipping, and fixed scroll sizes on all descendants
  clone.querySelectorAll('*').forEach((node) => {
    const el = node as HTMLElement;
    if (!el.classList) return;
    el.classList.remove(
      'sticky',
      'left-0',
      'top-0',
      'z-10',
      'z-20',
      'truncate',
      'cursor-pointer',
      'select-none',
      'overflow-hidden',
      'overflow-auto',
      'overflow-x-auto',
      'overflow-y-auto'
    );
    // Avoid truncating long filenames/notes/batch IDs inside the exported image
    if (el.style) {
      if (el.style.maxWidth) el.style.maxWidth = 'none';
    }
  });

  // Ensure table expands cleanly to full natural width with crisp collapsed borders
  clone.style.width = '100%';
  clone.style.maxWidth = 'none';
  clone.style.borderCollapse = 'collapse';
  clone.style.backgroundColor = '#ffffff';
  clone.style.margin = '0';

  // Copy opaque computed background for sticky-cleared tbody rows where Tailwind opacity classes could look washed out
  const origRows = source.querySelectorAll('tbody tr, thead tr, tfoot tr');
  const cloneRows = clone.querySelectorAll('tbody tr, thead tr, tfoot tr');
  origRows.forEach((origTr, idx) => {
    const cloneTr = cloneRows[idx] as HTMLElement | undefined;
    if (!cloneTr) return;
    const cs = window.getComputedStyle(origTr);
    if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      cloneTr.style.backgroundColor = cs.backgroundColor;
    }
  });

  // Also ensure thead/tfoot cells retain their explicit header/footer backgrounds
  const origHeadFoot = source.querySelectorAll('thead th, tfoot td, tfoot th');
  const cloneHeadFoot = clone.querySelectorAll('thead th, tfoot td, tfoot th');
  origHeadFoot.forEach((origCell, idx) => {
    const cloneCell = cloneHeadFoot[idx] as HTMLElement | undefined;
    if (!cloneCell) return;
    const cs = window.getComputedStyle(origCell);
    if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      cloneCell.style.backgroundColor = cs.backgroundColor;
    }
    if (cs.color) cloneCell.style.color = cs.color;
  });

  return clone;
}

async function waitForFontsAndImages(root: HTMLElement): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // proceed with loaded fallback fonts
    }
  }

  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(
    images.map(async (img) => {
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        });
      }
      if (typeof img.decode === 'function') {
        try {
          await img.decode();
        } catch {
          // ignore decode error
        }
      }
    })
  );

  // Allow browser layout to settle across two frames
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

/**
 * Computes a high-resolution pixelRatio (default 2x) that stays safely inside
 * browser HTML5 canvas max dimension and area limits so large tables never render blank.
 */
function computeSafePixelRatio(width: number, height: number): number {
  const maxDim = 16000;
  const maxPixels = 120_000_000;
  let ratio = 2;

  if (width * ratio > maxDim) ratio = Math.min(ratio, maxDim / width);
  if (height * ratio > maxDim) ratio = Math.min(ratio, maxDim / height);
  if (width * height * ratio * ratio > maxPixels) {
    ratio = Math.min(ratio, Math.sqrt(maxPixels / (width * height)));
  }

  return Math.max(1, Math.floor(ratio * 100) / 100);
}

/**
 * Renders one or more DOM tables into ONE high-resolution PNG Blob using html-to-image.
 * Automatically expands width so zero columns or rows are cut off.
 */
export async function renderTablesToPngBlob(
  sections: TableCaptureSection[],
  meta: ReportImageHeaderMeta
): Promise<Blob> {
  if (sections.length === 0) {
    throw new Error('Select at least one table to generate a report image.');
  }

  // First measure natural full width of each sanitized table in an unconstrained hidden stage
  const measureHost = document.createElement('div');
  measureHost.style.position = 'fixed';
  measureHost.style.left = '-99999px';
  measureHost.style.top = '0';
  measureHost.style.width = 'max-content';
  measureHost.style.maxWidth = 'none';
  measureHost.style.visibility = 'hidden';
  measureHost.style.pointerEvents = 'none';
  measureHost.style.zIndex = '-1';
  document.body.appendChild(measureHost);

  const sanitizedList: { section: TableCaptureSection; table: HTMLTableElement; naturalWidth: number }[] = [];
  let maxTableWidth = 960;

  try {
    for (const section of sections) {
      const sanitized = sanitizeTableForImage(section.tableEl);
      const wrap = document.createElement('div');
      wrap.style.display = 'inline-block';
      wrap.style.width = 'max-content';
      wrap.appendChild(sanitized);
      measureHost.appendChild(wrap);
      const measured = Math.ceil(
        Math.max(
          sanitized.scrollWidth,
          sanitized.getBoundingClientRect().width,
          section.minWidth ?? 0,
          720
        )
      );
      if (measured > maxTableWidth) maxTableWidth = measured;
      sanitizedList.push({ section, table: sanitized, naturalWidth: measured });
    }
  } finally {
    document.body.removeChild(measureHost);
  }

  const contentWidth = Math.max(960, maxTableWidth);
  const padX = 24;
  const padY = 24;
  const totalWidth = contentWidth + padX * 2;

  // Build final crisp report stage using exact PulseLine MIS navy blue theme
  const stage = document.createElement('div');
  stage.style.position = 'fixed';
  stage.style.left = '-99999px';
  stage.style.top = '0';
  stage.style.width = `${totalWidth}px`;
  stage.style.backgroundColor = '#f8fafc';
  stage.style.fontFamily = SANS_STACK;
  stage.style.color = '#0f172a';
  stage.style.padding = `${padY}px ${padX}px`;
  stage.style.boxSizing = 'border-box';
  stage.style.pointerEvents = 'none';
  stage.style.zIndex = '-1';

  // Report Header Banner
  const banner = document.createElement('div');
  banner.style.backgroundColor = '#0f2744';
  banner.style.borderRadius = '8px';
  banner.style.borderLeft = '6px solid #2563eb';
  banner.style.padding = '16px 22px';
  banner.style.marginBottom = '18px';
  banner.style.display = 'flex';
  banner.style.alignItems = 'center';
  banner.style.justifyContent = 'space-between';
  banner.style.gap = '24px';

  const leftCol = document.createElement('div');
  leftCol.style.minWidth = '0';

  const orgLine = document.createElement('div');
  orgLine.textContent = 'MAXPETZ HOSPITALS PVT. LTD.  ·  PULSELINE MIS REPORT';
  orgLine.style.fontSize = '10.5px';
  orgLine.style.fontWeight = '700';
  orgLine.style.letterSpacing = '0.08em';
  orgLine.style.color = '#93c5fd';
  leftCol.appendChild(orgLine);

  const titleEl = document.createElement('div');
  titleEl.textContent = meta.reportTitle;
  titleEl.style.fontSize = '19px';
  titleEl.style.fontWeight = '800';
  titleEl.style.color = '#ffffff';
  titleEl.style.marginTop = '4px';
  titleEl.style.lineHeight = '1.25';
  leftCol.appendChild(titleEl);

  if (meta.subtitle) {
    const subEl = document.createElement('div');
    subEl.textContent = meta.subtitle;
    subEl.style.fontSize = '11px';
    subEl.style.fontWeight = '500';
    subEl.style.color = '#cbd5e1';
    subEl.style.marginTop = '4px';
    leftCol.appendChild(subEl);
  }

  const rightCol = document.createElement('div');
  rightCol.style.textAlign = 'right';
  rightCol.style.flexShrink = '0';
  rightCol.style.fontSize = '11px';
  rightCol.style.lineHeight = '1.6';

  const addMetaLine = (label: string, value: string) => {
    const line = document.createElement('div');
    const lbl = document.createElement('span');
    lbl.textContent = `${label}: `;
    lbl.style.color = '#94a3b8';
    lbl.style.fontWeight = '500';
    const val = document.createElement('span');
    val.textContent = value;
    val.style.color = '#f8fafc';
    val.style.fontWeight = '600';
    line.appendChild(lbl);
    line.appendChild(val);
    rightCol.appendChild(line);
  };

  if (meta.activePeriodLabel) addMetaLine('Period', meta.activePeriodLabel);
  if (meta.activeFiltersText) addMetaLine('Filters', meta.activeFiltersText);
  if (sections.length > 1) addMetaLine('Tables Included', String(sections.length));
  addMetaLine('Generated', formatIstTimestamp());

  banner.appendChild(leftCol);
  banner.appendChild(rightCol);
  stage.appendChild(banner);

  // Append every selected table in order
  for (let i = 0; i < sanitizedList.length; i++) {
    const { section, table } = sanitizedList[i];
    const card = document.createElement('div');
    card.style.backgroundColor = '#ffffff';
    card.style.border = '1px solid #cbd5e1';
    card.style.borderRadius = '8px';
    card.style.overflow = 'hidden';
    if (i < sanitizedList.length - 1) {
      card.style.marginBottom = '18px';
    }

    const secHeader = document.createElement('div');
    secHeader.style.backgroundColor = '#0f2744';
    secHeader.style.padding = '10px 16px';
    secHeader.style.display = 'flex';
    secHeader.style.alignItems = 'center';
    secHeader.style.justifyContent = 'space-between';
    secHeader.style.gap = '12px';

    const secLeft = document.createElement('div');
    const secTitle = document.createElement('div');
    secTitle.textContent = section.title.toUpperCase();
    secTitle.style.fontSize = '12px';
    secTitle.style.fontWeight = '700';
    secTitle.style.letterSpacing = '0.05em';
    secTitle.style.color = '#ffffff';
    secLeft.appendChild(secTitle);

    if (section.subtitle) {
      const secSub = document.createElement('div');
      secSub.textContent = section.subtitle;
      secSub.style.fontSize = '10.5px';
      secSub.style.color = '#bfdbfe';
      secSub.style.marginTop = '2px';
      secLeft.appendChild(secSub);
    }
    secHeader.appendChild(secLeft);

    if (section.badgeText) {
      const badge = document.createElement('div');
      badge.textContent = section.badgeText;
      badge.style.fontSize = '10.5px';
      badge.style.fontWeight = '700';
      badge.style.color = '#93c5fd';
      badge.style.whiteSpace = 'nowrap';
      secHeader.appendChild(badge);
    }

    card.appendChild(secHeader);

    const tableWrap = document.createElement('div');
    tableWrap.style.width = '100%';
    tableWrap.style.backgroundColor = '#ffffff';
    tableWrap.appendChild(table);
    card.appendChild(tableWrap);

    stage.appendChild(card);
  }

  // Footer
  const footer = document.createElement('div');
  footer.style.marginTop = '12px';
  footer.style.padding = '0 4px';
  footer.style.display = 'flex';
  footer.style.justifyContent = 'space-between';
  footer.style.alignItems = 'center';
  footer.style.fontSize = '10.5px';
  footer.style.color = '#64748b';

  const footerLeft = document.createElement('div');
  footerLeft.textContent =
    'PulseLine MIS · MaxPetZ Hospitals Pvt. Ltd. · High-resolution table export · No interactive controls included.';
  const footerRight = document.createElement('div');
  footerRight.textContent = `Timezone: ${meta.timezoneLabel ?? 'Asia/Kolkata (IST)'}`;
  footer.appendChild(footerLeft);
  footer.appendChild(footerRight);
  stage.appendChild(footer);

  document.body.appendChild(stage);

  try {
    await waitForFontsAndImages(stage);

    const finalWidth = Math.ceil(Math.max(totalWidth, stage.scrollWidth));
    const finalHeight = Math.ceil(stage.scrollHeight);
    const pixelRatio = computeSafePixelRatio(finalWidth, finalHeight);

    const blob = await toBlob(stage, {
      cacheBust: false,
      pixelRatio,
      backgroundColor: '#f8fafc',
      width: finalWidth,
      height: finalHeight,
      skipAutoScale: true,
      style: {
        position: 'static',
        left: '0',
        top: '0',
        transform: 'none',
        margin: '0',
      },
    });

    if (!blob) {
      throw new Error('Image renderer returned an empty PNG. Try selecting fewer rows or tables.');
    }

    return blob;
  } finally {
    document.body.removeChild(stage);
  }
}

export function downloadPngBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function copyPngBlobWithFallback(
  blob: Blob,
  fileName: string,
  label: string
): Promise<ReportImageResult> {
  const canClipboard =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.clipboard?.write) &&
    typeof ClipboardItem !== 'undefined';

  if (canClipboard) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return {
        status: 'copied',
        message: `${label} copied to clipboard as high-resolution PNG — ready to paste into WhatsApp, Teams, or email.`,
        blob,
        fileName,
      };
    } catch {
      // Browser blocked clipboard image write; fall back to download
    }
  }

  downloadPngBlob(blob, fileName);
  return {
    status: 'fallback',
    message: `Clipboard image copy is not supported in this browser. Downloaded "${fileName}" instead.`,
    blob,
    fileName,
  };
}
