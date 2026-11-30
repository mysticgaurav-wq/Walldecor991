import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AdaptivePdfRenderProfile,
  getAdaptivePdfRenderProfile,
} from './pdfProcessingEngine';

export const PDF_WORKER_URL = pdfWorkerUrl;

// Configure PDF.js worker once at module load
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

let cachedWorkerVerified: { ok: boolean; status?: number; contentType?: string; error?: string } | null =
  null;

export function isLikelyMobileBrowser(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const narrowViewport = window.innerWidth <= 820;
  return /Android|iPhone|iPad|iPod|Mobile|webOS/i.test(ua) || (coarsePointer && narrowViewport);
}

export function getBrowserPdfRenderProfile(): AdaptivePdfRenderProfile {
  const isMobile = isLikelyMobileBrowser();
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return getAdaptivePdfRenderProfile(isMobile, dpr);
}

/**
 * Releases HTML5 Canvas backing store memory immediately (critical on iPhone Safari & Android Chrome
 * when stepping through 100-500 page PDF catalogues).
 */
export function releaseCanvasMemory(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignore detached canvas cleanup errors
  }
}

/**
 * Preflights the PDF.js worker asset URL to confirm it returns HTTP 200 with a JavaScript MIME type
 * so broken worker deployments surface an immediate, actionable diagnostic instead of hanging forever.
 */
export async function verifyPdfWorkerAsset(
  timeoutMs = 8_000
): Promise<{ ok: boolean; status?: number; contentType?: string; error?: string }> {
  if (cachedWorkerVerified?.ok) return cachedWorkerVerified;
  if (typeof fetch !== 'function') {
    return { ok: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(PDF_WORKER_URL, { method: 'HEAD', signal: controller.signal });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      const result = {
        ok: false,
        status: res.status,
        contentType,
        error: `PDF worker asset (${PDF_WORKER_URL}) returned HTTP ${res.status}.`,
      };
      return result;
    }
    if (contentType && !/javascript|ecmascript|octet-stream/i.test(contentType)) {
      return {
        ok: false,
        status: res.status,
        contentType,
        error: `PDF worker asset returned invalid MIME type "${contentType}" instead of application/javascript.`,
      };
    }
    cachedWorkerVerified = { ok: true, status: res.status, contentType };
    return cachedWorkerVerified;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: `Unable to reach PDF.js worker (${PDF_WORKER_URL}): ${msg}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function classifyPdfError(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name);
    if (name === 'AbortError' || name === 'RenderingCancelledException') {
      return 'PDF operation was cancelled.';
    }
    if (name === 'PasswordException') {
      return 'This PDF is password-protected. Please unlock or export an unprotected copy first.';
    }
    if (name === 'InvalidPDFException') {
      return 'This file is not a valid or complete PDF document. Re-export the PDF and try again.';
    }
    if (name === 'MissingPDFException') {
      return 'PDF file could not be read from disk or network.';
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/worker/i.test(msg)) {
    return `PDF.js worker failed to initialize (${msg}). Refresh the page or check /assets/pdf.worker.min.mjs.`;
  }
  if (/timed out/i.test(msg)) {
    return msg;
  }
  return msg || 'Failed to process PDF document.';
}

export function destroyPdfDocumentSafe(doc: pdfjsLib.PDFDocumentProxy | null | undefined): void {
  if (!doc) return;
  const maybeDestroy = (doc as unknown as { destroy?: () => Promise<void> }).destroy;
  if (typeof maybeDestroy === 'function') {
    void maybeDestroy.call(doc).catch(() => {});
    return;
  }
  const maybeCleanup = (doc as unknown as { cleanup?: () => Promise<void> }).cleanup;
  if (typeof maybeCleanup === 'function') {
    void maybeCleanup.call(doc).catch(() => {});
  }
}

export async function openPdfDocumentSafely(
  bytes: Uint8Array,
  options: {
    timeoutMs?: number;
    signal?: AbortSignal;
    onProgress?: (loaded: number, total: number) => void;
  } = {}
): Promise<pdfjsLib.PDFDocumentProxy> {
  const timeoutMs = options.timeoutMs ?? 25_000;
  if (options.signal?.aborted) {
    throw new DOMException('PDF loading cancelled.', 'AbortError');
  }

  // Ensure workerSrc is bound and check worker availability before parsing
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
  const workerCheck = await verifyPdfWorkerAsset(6_000);
  if (!workerCheck.ok) {
    throw new Error(workerCheck.error || 'PDF worker failed preflight check.');
  }

  // Clone buffer so PDF.js worker transfer does not detach the caller's Uint8Array (preserves Retry!)
  const cloned = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({
    data: cloned,
    disableAutoFetch: true,
    disableStream: false,
  });

  if (options.onProgress) {
    loadingTask.onProgress = (progress: { loaded: number; total: number }) => {
      options.onProgress?.(progress.loaded, progress.total);
    };
  }

  return new Promise<pdfjsLib.PDFDocumentProxy>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      void loadingTask.destroy().catch(() => {});
      reject(error);
    };

    const onAbort = () => {
      fail(new DOMException('PDF loading was cancelled by user.', 'AbortError'));
    };

    const timer = setTimeout(() => {
      fail(
        new Error(
          `PDF loading timed out after ${Math.round(timeoutMs / 1000)}s. Verify the file is not corrupted and click Retry.`
        )
      );
    }, timeoutMs);

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    loadingTask.promise.then(
      (doc) => {
        if (settled) {
          destroyPdfDocumentSafe(doc);
          return;
        }
        settled = true;
        cleanup();
        resolve(doc);
      },
      (err) => {
        fail(err);
      }
    );
  });
}

export interface SafeRenderPageOptions {
  scale?: number;
  maxDimension?: number;
  maxPixels?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  fillWhiteBackground?: boolean;
  /** Optional target canvas (e.g. visible main preview canvas). If omitted, creates an offscreen canvas. */
  targetCanvas?: HTMLCanvasElement;
}

export interface SafeRenderPageResult {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  effectiveScale: number;
}

/**
 * Renders a single PDF page with automatic pixel-budget clamping (prevents iOS/Android OOM),
 * AbortSignal cancellation (cancels in-flight RenderTask cleanly), timeout protection,
 * and immediate `page.cleanup()` to free PDF.js operator caches.
 */
export async function renderPdfPageToCanvasSafe(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  options: SafeRenderPageOptions = {}
): Promise<SafeRenderPageResult> {
  if (options.signal?.aborted) {
    throw new DOMException('Page render cancelled.', 'AbortError');
  }

  const profile = getBrowserPdfRenderProfile();
  const maxDimension = options.maxDimension ?? profile.maxPreviewCanvasDimension;
  const maxPixels = options.maxPixels ?? profile.maxPreviewCanvasPixels;
  const timeoutMs = options.timeoutMs ?? 20_000;

  const page = await pdfDoc.getPage(pageNumber);
  if (options.signal?.aborted) {
    try {
      page.cleanup();
    } catch {
      // ignore
    }
    throw new DOMException('Page render cancelled.', 'AbortError');
  }

  const baseVp = page.getViewport({ scale: 1 });
  let scale = options.scale ?? profile.defaultPreviewZoom;

  // Clamp against maxDimension and maxPixels so mobile Safari/Chrome never exceed canvas limits
  const longestSide = Math.max(1, baseVp.width, baseVp.height);
  if (longestSide * scale > maxDimension) {
    scale = maxDimension / longestSide;
  }
  const pixelArea = baseVp.width * scale * (baseVp.height * scale);
  if (pixelArea > maxPixels) {
    scale = scale * Math.sqrt(maxPixels / pixelArea);
  }
  scale = Math.max(0.15, scale);

  const viewport = page.getViewport({ scale });
  const canvas = options.targetCanvas || document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    try {
      page.cleanup();
    } catch {
      // ignore
    }
    throw new Error('Browser 2D canvas context unavailable for PDF rendering.');
  }

  if (options.fillWhiteBackground !== false) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  const renderTask = page.render({ canvasContext: ctx, viewport, canvas });

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
        reject(new DOMException('Page render cancelled.', 'AbortError'));
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
        reject(new Error(`Page ${pageNumber} rendering timed out after ${Math.round(timeoutMs / 1000)}s.`));
      }, timeoutMs);

      options.signal?.addEventListener('abort', onAbort, { once: true });

      renderTask.promise.then(
        () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        }
      );
    });

    return {
      canvas,
      width: canvas.width,
      height: canvas.height,
      effectiveScale: scale,
    };
  } finally {
    try {
      page.cleanup();
    } catch {
      // ignore
    }
  }
}

export async function extractPdfPageTextSafe(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<{ text: string; itemCount: number }> {
  if (options.signal?.aborted) {
    throw new DOMException('Text extraction cancelled.', 'AbortError');
  }
  const timeoutMs = options.timeoutMs ?? 10_000;
  const page = await pdfDoc.getPage(pageNumber);

  try {
    const textContent = await new Promise<Awaited<ReturnType<typeof page.getTextContent>>>(
      (resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          clearTimeout(timer);
          options.signal?.removeEventListener('abort', onAbort);
        };
        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new DOMException('Text extraction cancelled.', 'AbortError'));
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(`Text extraction on Page ${pageNumber} timed out.`));
        }, timeoutMs);

        options.signal?.addEventListener('abort', onAbort, { once: true });

        page.getTextContent().then(
          (res) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(res);
          },
          (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
          }
        );
      }
    );

    const strings = textContent.items
      .map((entry) => ('str' in entry ? entry.str : ''))
      .filter((s) => s && s.trim().length > 0);
    const text = strings.join(' ').replace(/\s+/g, ' ').trim();
    return { text, itemCount: strings.length };
  } finally {
    try {
      page.cleanup();
    } catch {
      // ignore
    }
  }
}
