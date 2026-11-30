import { Product } from '../types';

/**
 * Documented PDF processing & storage limits for WALLDECOR99.
 * - Local browser PDF.js parsing supports large supplier catalogues up to 150 MB / 500 pages
 *   using lazy page-by-page rendering and windowed thumbnails.
 * - Private Firebase Cloud Storage PDF archiving enforces the 25 MB limit in storage.rules.
 */
export const MAX_LOCAL_PDF_BYTES = 150 * 1024 * 1024; // 150 MB local browser parsing ceiling
export const MAX_CLOUD_STORAGE_PDF_BYTES = 25 * 1024 * 1024; // Matches storage.rules isAllowedPdf()
export const MAX_RECOMMENDED_PDF_PAGES = 500;
export const DEFAULT_DESKTOP_THUMB_WINDOW = 16;
export const DEFAULT_MOBILE_THUMB_WINDOW = 8;

export type PdfPipelineStageKey =
  | 'pdf-loading'
  | 'page-rendering'
  | 'text-extraction'
  | 'gemini-extraction'
  | 'image-cropping'
  | 'cloud-storage-upload'
  | 'firestore-draft-creation';

export type PdfStageStatus = 'idle' | 'active' | 'done' | 'warning' | 'error' | 'cancelled';

export interface PdfPipelineStageState {
  key: PdfPipelineStageKey;
  label: string;
  status: PdfStageStatus;
  detail: string;
  percent?: number;
}

export const PDF_PIPELINE_STAGE_META: Array<{ key: PdfPipelineStageKey; label: string }> = [
  { key: 'pdf-loading', label: 'PDF Loading' },
  { key: 'page-rendering', label: 'Page Rendering' },
  { key: 'text-extraction', label: 'Text Extraction' },
  { key: 'gemini-extraction', label: 'Gemini AI Extraction' },
  { key: 'image-cropping', label: 'Image Cropping' },
  { key: 'cloud-storage-upload', label: 'Cloud Storage Upload' },
  { key: 'firestore-draft-creation', label: 'Firestore Draft Creation' },
];

export function createInitialPipelineState(): Record<PdfPipelineStageKey, PdfPipelineStageState> {
  return {
    'pdf-loading': { key: 'pdf-loading', label: 'PDF Loading', status: 'idle', detail: 'Waiting for PDF' },
    'page-rendering': { key: 'page-rendering', label: 'Page Rendering', status: 'idle', detail: 'Idle' },
    'text-extraction': { key: 'text-extraction', label: 'Text Extraction', status: 'idle', detail: 'Idle' },
    'gemini-extraction': { key: 'gemini-extraction', label: 'Gemini AI Extraction', status: 'idle', detail: 'Ready' },
    'image-cropping': { key: 'image-cropping', label: 'Image Cropping', status: 'idle', detail: 'Ready' },
    'cloud-storage-upload': {
      key: 'cloud-storage-upload',
      label: 'Cloud Storage Upload',
      status: 'idle',
      detail: 'Not uploaded yet',
    },
    'firestore-draft-creation': {
      key: 'firestore-draft-creation',
      label: 'Firestore Draft Creation',
      status: 'idle',
      detail: 'No drafts saved yet',
    },
  };
}

export interface FlexiblePageSelectionResult {
  pages: number[];
  invalidTokens: string[];
  clampedCount: number;
  summary: string;
}

/**
 * Parses flexible page selections across any catalogue size (1..500+ pages, zero 30-page cap).
 * Supports:
 *   - "all" / "*" -> every page 1..totalPages
 *   - single pages: "7", "42"
 *   - ranges: "1-20", "31-120", "15-10" (auto-normalized ascending)
 *   - mixed lists: "1, 4, 31-45, 120"
 */
export function parseFlexiblePageSelection(
  rawInput: string,
  totalPages: number
): FlexiblePageSelectionResult {
  const safeTotal = Math.max(0, Math.floor(totalPages));
  if (safeTotal === 0) {
    return { pages: [], invalidTokens: [], clampedCount: 0, summary: 'No pages available' };
  }

  const trimmed = (rawInput || '').trim().toLowerCase();
  if (!trimmed || trimmed === 'all' || trimmed === '*') {
    const pages = Array.from({ length: safeTotal }, (_, i) => i + 1);
    return {
      pages,
      invalidTokens: [],
      clampedCount: 0,
      summary: safeTotal === 1 ? 'Page 1' : `All ${safeTotal} pages (1-${safeTotal})`,
    };
  }

  const selected = new Set<number>();
  const invalidTokens: string[] = [];
  let clampedCount = 0;

  const tokens = trimmed
    .split(/[,\s;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    if (token === 'all' || token === '*') {
      for (let p = 1; p <= safeTotal; p++) selected.add(p);
      continue;
    }

    const rangeMatch = /^(\d+)-(\d+)$/.exec(token);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a < 1 || b < 1) {
        invalidTokens.push(token);
        continue;
      }
      const rawStart = Math.min(a, b);
      const rawEnd = Math.max(a, b);
      if (rawEnd > safeTotal) clampedCount += rawEnd - safeTotal;
      const start = Math.max(1, Math.min(rawStart, safeTotal));
      const end = Math.max(1, Math.min(rawEnd, safeTotal));
      for (let p = start; p <= end; p++) selected.add(p);
      continue;
    }

    if (/^\d+$/.test(token)) {
      const num = Number(token);
      if (num < 1 || num > safeTotal) {
        clampedCount += 1;
        invalidTokens.push(token);
        continue;
      }
      selected.add(num);
      continue;
    }

    invalidTokens.push(token);
  }

  const pages = Array.from(selected).sort((a, b) => a - b);
  const summary =
    pages.length === 0
      ? 'No valid pages selected'
      : pages.length === 1
        ? `Page ${pages[0]}`
        : `${pages.length} pages (${pages[0]}-${pages[pages.length - 1]})`;

  return { pages, invalidTokens, clampedCount, summary };
}

export interface ThumbnailWindow {
  startPage: number;
  endPage: number;
  pages: number[];
  windowIndex: number;
  totalWindows: number;
  hasPrev: boolean;
  hasNext: boolean;
}

/**
 * Computes the paginated thumbnail window containing `activePage` so 100-500 page catalogues
 * never render hundreds of canvases simultaneously.
 */
export function computeThumbnailWindow(
  activePage: number,
  totalPages: number,
  windowSize = DEFAULT_DESKTOP_THUMB_WINDOW
): ThumbnailWindow {
  const safeTotal = Math.max(0, Math.floor(totalPages));
  const safeSize = Math.max(1, Math.floor(windowSize));
  if (safeTotal === 0) {
    return {
      startPage: 0,
      endPage: 0,
      pages: [],
      windowIndex: 0,
      totalWindows: 0,
      hasPrev: false,
      hasNext: false,
    };
  }

  const clampedPage = Math.max(1, Math.min(safeTotal, Math.floor(activePage)));
  const windowIndex = Math.floor((clampedPage - 1) / safeSize);
  const totalWindows = Math.ceil(safeTotal / safeSize);
  const startPage = windowIndex * safeSize + 1;
  const endPage = Math.min(safeTotal, startPage + safeSize - 1);
  const pages: number[] = [];
  for (let p = startPage; p <= endPage; p++) pages.push(p);

  return {
    startPage,
    endPage,
    pages,
    windowIndex,
    totalWindows,
    hasPrev: windowIndex > 0,
    hasNext: windowIndex < totalWindows - 1,
  };
}

export type PdfPageContentKind = 'selectable-text' | 'sparse-text' | 'scanned-image';

export interface PdfPageContentClassification {
  kind: PdfPageContentKind;
  label: string;
  charCount: number;
  itemCount: number;
  requiresVision: boolean;
}

/**
 * Distinguishes selectable-text PDFs from scanned/image-only PDF pages so the workspace
 * can inform admins honestly and route scanned pages seamlessly to Gemini Vision or manual crop.
 */
export function classifyPdfPageContent(
  extractedText: string,
  textItemCount = 0
): PdfPageContentClassification {
  const normalized = (extractedText || '').replace(/\s+/g, ' ').trim();
  const charCount = normalized.length;

  if (charCount === 0) {
    return {
      kind: 'scanned-image',
      label: 'Scanned / Image-Only Page',
      charCount: 0,
      itemCount: textItemCount,
      requiresVision: true,
    };
  }

  if (charCount < 24 && textItemCount <= 3) {
    return {
      kind: 'sparse-text',
      label: 'Minimal Text (Hybrid / Scanned)',
      charCount,
      itemCount: textItemCount,
      requiresVision: true,
    };
  }

  return {
    kind: 'selectable-text',
    label: 'Selectable Text',
    charCount,
    itemCount: textItemCount,
    requiresVision: false,
  };
}

export interface AdaptivePdfRenderProfile {
  isMobile: boolean;
  defaultPreviewZoom: number;
  maxPreviewZoom: number;
  thumbnailScale: number;
  thumbnailWindowSize: number;
  maxPreviewCanvasDimension: number;
  maxPreviewCanvasPixels: number;
  geminiMaxDimension: number;
  geminiJpegQuality: number;
  effectiveDpr: number;
}

/**
 * Adaptive rendering budgets optimized for iOS Safari / Android Chrome memory limits
 * (iOS Safari limits total canvas memory tightly and fails canvases above ~16 MP).
 */
export function getAdaptivePdfRenderProfile(
  isMobile: boolean,
  devicePixelRatio = 1
): AdaptivePdfRenderProfile {
  const safeDpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  if (isMobile) {
    return {
      isMobile: true,
      defaultPreviewZoom: 0.95,
      maxPreviewZoom: 1.8,
      thumbnailScale: 0.2,
      thumbnailWindowSize: DEFAULT_MOBILE_THUMB_WINDOW,
      maxPreviewCanvasDimension: 1400,
      maxPreviewCanvasPixels: 2_200_000, // ~1480x1480 max (~8.8 MB RGBA)
      geminiMaxDimension: 1280,
      geminiJpegQuality: 0.84,
      effectiveDpr: Math.min(safeDpr, 1.5),
    };
  }

  return {
    isMobile: false,
    defaultPreviewZoom: 1.15,
    maxPreviewZoom: 2.4,
    thumbnailScale: 0.26,
    thumbnailWindowSize: DEFAULT_DESKTOP_THUMB_WINDOW,
    maxPreviewCanvasDimension: 2200,
    maxPreviewCanvasPixels: 5_200_000, // ~2280x2280 max (~20.8 MB RGBA)
    geminiMaxDimension: 1550,
    geminiJpegQuality: 0.88,
    effectiveDpr: Math.min(safeDpr, 2),
  };
}

export interface StagedProductDuplicateCandidate {
  localId: string;
  code?: string;
  supplierSku?: string;
  name?: string;
  collection?: string;
  imageFingerprint?: string;
}

export interface DuplicateMatchInfo {
  isDuplicate: boolean;
  reasons: string[];
  matchedExistingProductId?: string;
  matchedExistingCode?: string;
  matchedBatchLocalId?: string;
}

function normKey(value: string | undefined): string {
  return (value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
}

function normNameKey(name: string | undefined, collection: string | undefined): string {
  const n = (name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (n.length < 4) return '';
  const c = (collection || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `${n}::${c}`;
}

/**
 * Detects duplicate products against BOTH existing Firestore products AND earlier rows in the
 * current extraction batch by SKU, Supplier SKU, Name+Collection, or cropped image fingerprint.
 */
export function detectStagedProductDuplicates(
  stagedItems: StagedProductDuplicateCandidate[],
  existingProducts: Pick<Product, 'id' | 'code' | 'supplierSku' | 'name' | 'collection'>[]
): Record<string, DuplicateMatchInfo> {
  const existingByCode = new Map<string, { id: string; code: string }>();
  const existingBySupplierSku = new Map<string, { id: string; code: string }>();
  const existingByNameCol = new Map<string, { id: string; code: string }>();

  for (const prod of existingProducts) {
    const cKey = normKey(prod.code);
    if (cKey) existingByCode.set(cKey, { id: prod.id, code: prod.code });
    const sKey = normKey(prod.supplierSku);
    if (sKey) existingBySupplierSku.set(sKey, { id: prod.id, code: prod.code });
    const ncKey = normNameKey(prod.name, prod.collection);
    if (ncKey) existingByNameCol.set(ncKey, { id: prod.id, code: prod.code });
  }

  const seenBatchCode = new Map<string, string>();
  const seenBatchSupplierSku = new Map<string, string>();
  const seenBatchFingerprint = new Map<string, string>();
  const seenBatchNameCol = new Map<string, string>();

  const result: Record<string, DuplicateMatchInfo> = {};

  for (const item of stagedItems) {
    const reasons: string[] = [];
    let matchedExistingProductId: string | undefined;
    let matchedExistingCode: string | undefined;
    let matchedBatchLocalId: string | undefined;

    const cKey = normKey(item.code);
    const sKey = normKey(item.supplierSku);
    const ncKey = normNameKey(item.name, item.collection);
    const fpKey = (item.imageFingerprint || '').trim();

    if (cKey && existingByCode.has(cKey)) {
      const match = existingByCode.get(cKey)!;
      matchedExistingProductId = match.id;
      matchedExistingCode = match.code;
      reasons.push(`Matches existing Firestore SKU (${match.code})`);
    }
    if (sKey && existingBySupplierSku.has(sKey)) {
      const match = existingBySupplierSku.get(sKey)!;
      if (!matchedExistingProductId) {
        matchedExistingProductId = match.id;
        matchedExistingCode = match.code;
      }
      reasons.push(`Matches existing supplier code on ${match.code}`);
    }
    if (!matchedExistingProductId && ncKey && existingByNameCol.has(ncKey)) {
      const match = existingByNameCol.get(ncKey)!;
      matchedExistingProductId = match.id;
      matchedExistingCode = match.code;
      reasons.push(`Matches existing product name & collection (${match.code})`);
    }

    if (cKey && seenBatchCode.has(cKey)) {
      matchedBatchLocalId = seenBatchCode.get(cKey);
      reasons.push(`Duplicate SKU (${item.code?.trim().toUpperCase()}) in current batch`);
    } else if (cKey) {
      seenBatchCode.set(cKey, item.localId);
    }

    if (sKey && seenBatchSupplierSku.has(sKey)) {
      if (!matchedBatchLocalId) matchedBatchLocalId = seenBatchSupplierSku.get(sKey);
      reasons.push(`Duplicate supplier code (${item.supplierSku?.trim().toUpperCase()}) in batch`);
    } else if (sKey) {
      seenBatchSupplierSku.set(sKey, item.localId);
    }

    if (fpKey && seenBatchFingerprint.has(fpKey)) {
      if (!matchedBatchLocalId) matchedBatchLocalId = seenBatchFingerprint.get(fpKey);
      reasons.push('Identical cropped swatch image in current batch');
    } else if (fpKey) {
      seenBatchFingerprint.set(fpKey, item.localId);
    }

    if (!matchedBatchLocalId && ncKey && seenBatchNameCol.has(ncKey)) {
      matchedBatchLocalId = seenBatchNameCol.get(ncKey);
      reasons.push('Duplicate product name & collection in current batch');
    } else if (ncKey) {
      seenBatchNameCol.set(ncKey, item.localId);
    }

    result[item.localId] = {
      isDuplicate: reasons.length > 0,
      reasons,
      matchedExistingProductId,
      matchedExistingCode,
      matchedBatchLocalId,
    };
  }

  return result;
}

export interface MultiPageTestPdfOptions {
  /** 1-indexed page numbers rendered as scanned/image-only (zero selectable text operators) */
  scannedPageNumbers?: number[];
  /** Prefix for generated supplier design codes */
  codePrefix?: string;
  /** Catalogue title shown on text pages */
  title?: string;
}

function escapePdfString(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Generates a valid, standards-compliant multi-page PDF document (supporting 1..500+ pages)
 * with optional scanned/image-only pages (zero text streams) and multi-design wallpaper swatches.
 * Used for both deterministic unit tests and browser end-to-end verification.
 */
export function buildMultiPageTestPdfBytes(
  pageCount: number,
  options: MultiPageTestPdfOptions = {}
): Uint8Array {
  const safeCount = Math.max(1, Math.min(600, Math.floor(pageCount)));
  const scannedSet = new Set(options.scannedPageNumbers || []);
  const prefix = (options.codePrefix || 'WD').toUpperCase();
  const title = options.title || 'WALLDECOR99 SUPPLIER CATALOGUE 2026';

  // Object layout:
  // 1: Catalog
  // 2: Pages
  // 3: Font Helvetica
  // For page i (0-indexed):
  //   pageObjId = 4 + i * 2
  //   contentObjId = 5 + i * 2
  const objects: string[] = [];
  const kidsRefs: string[] = [];

  for (let i = 0; i < safeCount; i++) {
    const pageObjId = 4 + i * 2;
    kidsRefs.push(`${pageObjId} 0 R`);
  }

  objects.push(`1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj`);
  objects.push(`2 0 obj << /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${safeCount} >> endobj`);
  objects.push(`3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj`);

  for (let i = 0; i < safeCount; i++) {
    const pageNum = i + 1;
    const pageObjId = 4 + i * 2;
    const contentObjId = 5 + i * 2;
    const isScanned = scannedSet.has(pageNum);

    const r1 = ((pageNum * 37) % 100) / 255 + 0.55;
    const g1 = ((pageNum * 53) % 100) / 255 + 0.52;
    const b1 = ((pageNum * 71) % 100) / 255 + 0.45;
    const r2 = ((pageNum * 29) % 100) / 255 + 0.38;
    const g2 = ((pageNum * 61) % 100) / 255 + 0.42;
    const b2 = ((pageNum * 83) % 100) / 255 + 0.48;

    let stream = '';
    if (isScanned) {
      // Pure visual swatch artwork with ZERO selectable text operators (simulates scanned/image-only PDF)
      stream = [
        '0.98 0.97 0.94 rg 0 0 595 842 re f',
        `${r1.toFixed(2)} ${g1.toFixed(2)} ${b1.toFixed(2)} rg 48 450 230 310 re f`,
        `${r2.toFixed(2)} ${g2.toFixed(2)} ${b2.toFixed(2)} rg 316 450 230 310 re f`,
        '0.77 0.65 0.45 rg 48 160 498 220 re f',
        '0.22 0.20 0.18 RG 2 w 48 450 230 310 re S 316 450 230 310 re S',
      ].join('\n');
    } else {
      const codeA = `${prefix}-${String(pageNum * 2 - 1).padStart(4, '0')}`;
      const codeB = `${prefix}-${String(pageNum * 2).padStart(4, '0')}`;
      stream = [
        '0.98 0.97 0.94 rg 0 0 595 842 re f',
        `${r1.toFixed(2)} ${g1.toFixed(2)} ${b1.toFixed(2)} rg 48 470 230 270 re f`,
        `${r2.toFixed(2)} ${g2.toFixed(2)} ${b2.toFixed(2)} rg 316 470 230 270 re f`,
        'BT /F1 15 Tf 0.16 0.16 0.16 rg 48 790 Td',
        `(${escapePdfString(`${title} - Page ${pageNum} of ${safeCount}`)}) Tj`,
        '/F1 11 Tf 0 -350 Td',
        `(${escapePdfString(`${codeA} | Warm Linen Weave Wallpaper | 21 in x 33 ft | Non-Woven Vinyl`)}) Tj`,
        '0 -28 Td',
        `(${escapePdfString(`${codeB} | Champagne Botanical Silk | 21 in x 33 ft | Matte Textured`)}) Tj`,
        'ET',
      ].join('\n');
    }

    objects.push(
      `${pageObjId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >> endobj`
    );
    objects.push(
      `${contentObjId} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += `${obj}\n`;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}
