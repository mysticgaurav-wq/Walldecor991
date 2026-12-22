import {reviewCategory} from '../utils/reviewCategories';
import { auth } from '../firebase/config';
import {
  classifyStorageError,
  uploadPrivateDraftImagePair,
  uploadProductImagePair,
} from '../firebase/storageService';
import {
  CatalogueDocument,
  PriceUnit,
  ProductDraftRecord,
} from '../types';

export interface NormalizedBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface GeminiExtractedProductItem {
  code: string;
  supplierSku: string;
  name: string;
  nameHi: string;
  categoryId: string;
  subcategory: string;
  brand: string;
  collection: string;
  material: string;
  color: string;
  colorHex: string;
  design: string;
  texture: string;
  style: string;
  dimensions: string;
  coverageSqFt: number;
  unit: PriceUnit;
  sellingPrice: number | null;
  mrp: number | null;
  description: string;
  rooms: string[];
  styleTags: string[];
  swatchBox: NormalizedBox | null;
  roomPreviewBox: NormalizedBox | null;
  confidence: number;
}

export interface GeminiPageParseResult {
  usage?: { input: number; output: number };
  pageNumber: number;
  pageSummary: string;
  model: string;
  products: GeminiExtractedProductItem[];
}

export interface GeminiApiHealth {
  ok: boolean;
  geminiConfigured: boolean;
  model: string;
}

async function getBearerAuthHeader(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with your authorized admin account before running Gemini PDF extraction.');
  }
  const token = await user.getIdToken();
  return `Bearer ${token}`;
}

export async function checkGeminiParserHealth(): Promise<GeminiApiHealth> {
  const res = await fetch('/api/health');
  if (!res.ok) {
    throw new Error(`API health check failed (HTTP ${res.status})`);
  }
  return (await res.json()) as GeminiApiHealth;
}

/**
 * Calls the server-side Gemini PDF page parsing endpoint (/api/gemini/parse-pdf-page).
 * The client never touches GEMINI_API_KEY or @google/genai directly.
 */
export async function parsePdfPageViaServer(params: {
  pageNumber: number;
  imageDataUrl: string;
  pageText: string;
  hybridCategory?: string;
  catalogue?: CatalogueDocument;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<GeminiPageParseResult> {
  if (params.signal?.aborted) {
    throw new DOMException('Gemini extraction cancelled.', 'AbortError');
  }
  if (params.hybridCategory !== undefined && !reviewCategory(params.hybridCategory)) {
    throw new Error('Unsupported Smart Review category. Use local review for this page.');
  }
  const authHeader = await getBearerAuthHeader();
  params.signal?.throwIfAborted();

  const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i.exec(params.imageDataUrl);
  if (!match) {
    throw new Error('Rendered PDF page image could not be encoded for Gemini analysis.');
  }
  const mimeType = match[1].toLowerCase();
  const imageBase64 = match[2];

  const timeoutMs = params.timeoutMs ?? 45_000;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let response: Response;
  try {
    response = await fetch('/api/gemini/parse-pdf-page', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify({
        pageNumber: params.pageNumber,
        mimeType,
        imageBase64,
        pageText: params.pageText,
        context: {
          catalogueTitle: params.catalogue?.title,
          defaultCategoryId: params.hybridCategory || params.catalogue?.categoryId,
          mode: params.hybridCategory ? 'v12-review' : undefined,
          defaultBrand: params.catalogue?.brand,
          defaultCollection: params.catalogue?.collectionName,
          defaultMaterial: params.catalogue?.defaultMaterial,
          defaultDimensions: params.catalogue?.defaultDimensions,
          defaultUnit: params.catalogue?.defaultUnit,
        },
      }),
    });
  } catch (err) {
    if (timedOut) {
      throw new Error(
        `Gemini extraction on Page ${params.pageNumber} timed out after ${Math.round(timeoutMs / 1000)}s. Retry this page.`
      );
    }
    if (params.signal?.aborted) {
      throw new DOMException('Gemini extraction cancelled.', 'AbortError');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }

  const payload = (await response.json().catch(() => ({}))) as Partial<GeminiPageParseResult> & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(payload.error || `Gemini PDF parser failed (HTTP ${response.status}).`);
  }

  return {
    pageNumber: payload.pageNumber ?? params.pageNumber,
    usage: payload.usage,
    pageSummary: payload.pageSummary ?? '',
    model: payload.model ?? 'gemini-4-hydrogen',
    products: Array.isArray(payload.products) ? payload.products : [],
  };
}

/**
 * Crops a normalized [0..1000] bounding box from a rendered PDF canvas into a crisp JPEG Blob + dataUrl preview,
 * immediately releasing the temporary offscreen canvas backing store for mobile memory safety.
 */
export async function cropNormalizedRegionFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  box: NormalizedBox,
  maxDimension = 960
): Promise<{ blob: Blob; previewDataUrl: string; pixelRect: { x: number; y: number; width: number; height: number } }> {
  const x = Math.max(0, Math.round((box.xmin / 1000) * sourceCanvas.width));
  const y = Math.max(0, Math.round((box.ymin / 1000) * sourceCanvas.height));
  const right = Math.min(sourceCanvas.width, Math.round((box.xmax / 1000) * sourceCanvas.width));
  const bottom = Math.min(sourceCanvas.height, Math.round((box.ymax / 1000) * sourceCanvas.height));
  const rawW = Math.max(24, right - x);
  const rawH = Math.max(24, bottom - y);

  const scale = Math.min(1, maxDimension / Math.max(rawW, rawH));
  const outW = Math.max(24, Math.round(rawW * scale));
  const outH = Math.max(24, Math.round(rawH * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  try {
    const ctx = outCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas context unavailable for cropping.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, x, y, rawW, rawH, 0, 0, outW, outH);

    const previewDataUrl = outCanvas.toDataURL('image/jpeg', 0.86);
    const blob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode cropped JPEG asset.'))),
        'image/jpeg',
        0.9
      );
    });

    return {
      blob,
      previewDataUrl,
      pixelRect: { x, y, width: rawW, height: rawH },
    };
  } finally {
    outCanvas.width = 0;
    outCanvas.height = 0;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read cropped image blob.'));
    reader.readAsDataURL(blob);
  });
}

export interface PersistedImageAssetResult {
  mainImageUrl: string;
  thumbnailUrl: string;
  storageMode: 'firebase-storage' | 'ephemeral-server-fs';
  visibility: 'private-draft' | 'public-product';
  /** True ONLY when the asset was permanently written to Firebase Cloud Storage. */
  isPermanentCloudStorage: boolean;
  warning?: string;
}

/**
 * Persists a cropped PDF asset permanently to Firebase Cloud Storage.
 * - Defaults to `visibility: 'private-draft'` (`private-drafts/{slug}/...`) with NO persistent
 *   public download URLs so unpublished supplier images remain private until explicitly published.
 * - Uses `visibility: 'public-product'` (`products/{slug}/...`) only when publishing live.
 * - By default (`requirePermanentCloudStorage = true`), throws an actionable Cloud Storage error
 *   if Firebase Storage is unavailable rather than silently saving to ephemeral Cloud Run disk.
 */
export async function persistExtractedImageAsset(params: {
  slug: string;
  blob: Blob;
  categoryId?: string;
  visibility?: 'private-draft' | 'public-product';
  requirePermanentCloudStorage?: boolean;
  onProgress?: (percent: number) => void;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<PersistedImageAssetResult> {
  const safeSlug = params.slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .slice(0, 64) || `pdf-asset-${Date.now()}`;

  const file = new File([params.blob], `${safeSlug}.jpg`, { type: 'image/jpeg' });
  const requirePermanent = params.requirePermanentCloudStorage ?? true;
  const visibility = params.visibility ?? 'private-draft';

  try {
    if (visibility === 'private-draft') {
      const uploaded = await uploadPrivateDraftImagePair(safeSlug, file, params.onProgress, {
        timeoutMs: params.timeoutMs ?? 25_000,
        signal: params.signal,
      });
      return {
        mainImageUrl: uploaded.mainImageRef,
        thumbnailUrl: uploaded.thumbnailRef,
        storageMode: 'firebase-storage',
        visibility: 'private-draft',
        isPermanentCloudStorage: true,
      };
    }

    const uploaded = await uploadProductImagePair(safeSlug, file, params.onProgress, {
      timeoutMs: params.timeoutMs ?? 25_000,
      signal: params.signal,
    });
    return {
      mainImageUrl: uploaded.mainImageUrl,
      thumbnailUrl: uploaded.thumbnailUrl,
      storageMode: 'firebase-storage',
      visibility: 'public-product',
      isPermanentCloudStorage: true,
    };
  } catch (err) {
    const classified = classifyStorageError(err);
    if (requirePermanent || !classified.requiresBillingApproval) {
      throw new Error(
        `Permanent Firebase Cloud Storage upload failed: ${classified.message} (Approved product images are not saved to ephemeral server storage.)`
      );
    }

    const authHeader = await getBearerAuthHeader();
    const imageBase64 = await blobToBase64(params.blob);
    const res = await fetch('/api/assets/save-extracted-image', {
      method: 'POST',
      signal: params.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: authHeader,
      },
      body: JSON.stringify({
        slug: safeSlug,
        mimeType: 'image/jpeg',
        imageBase64,
        ...(params.categoryId ? { categoryId: params.categoryId } : {}),
      }),
    });

    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok || !data.url) {
      throw new Error(data.error || 'Failed to save temporary preview image asset.');
    }

    return {
      mainImageUrl: data.url,
      thumbnailUrl: data.url,
      storageMode: 'ephemeral-server-fs',
      visibility,
      isPermanentCloudStorage: false,
      warning:
        'Saved ONLY to ephemeral server disk (NOT Firebase Cloud Storage). File will be lost on container restart/redeploy.',
    };
  }
}

function normalizeDraftCategoryId(raw: string | undefined): string {
  const s = (raw || '').trim().toLowerCase();
  if (s === 'green-walls' || s.includes('green wall') || s.includes('vertical garden')) {
    return 'artificial-plants-green-walls';
  }
  if (s === 'ceiling' || s.includes('ceiling') || s.includes('moulding') || s.includes('cornice')) {
    return 'ceiling-mouldings';
  }
  return s || 'wallpaper';
}

/**
 * Converts an approved Gemini-extracted product + hosted asset URLs into a schema-valid ProductDraftRecord.
 * Preserves extracted facts honestly without inventing missing prices, MRP, SKUs, or specifications.
 */
export function buildDraftRecordFromGeminiExtraction(params: {
  item: GeminiExtractedProductItem;
  pageNumber: number;
  catalogueId: string;
  catalogueName: string;
  importJobId: string;
  mainImageUrl?: string;
  thumbnailUrl?: string;
  roomPreviewUrl?: string;
  fallbackSellingPrice: number | null;
  pixelCropRect?: { x: number; y: number; width: number; height: number };
  rightsConfirmed: boolean;
}): ProductDraftRecord {
  const { item, fallbackSellingPrice } = params;
  const resolvedPrice =
    item.sellingPrice && item.sellingPrice > 0
      ? item.sellingPrice
      : fallbackSellingPrice && fallbackSellingPrice > 0
        ? fallbackSellingPrice
        : null;

  // Never fabricate MRP when unprinted in the PDF catalogue
  const resolvedMrp =
    item.mrp && item.mrp > 0 && (!resolvedPrice || item.mrp >= resolvedPrice)
      ? item.mrp
      : null;

  const flags: string[] = [];
  if (!item.code.trim()) flags.push('Missing SKU — enter or allocate before publishing');
  if (!resolvedPrice) flags.push('Missing Selling Price — stays in draft until priced');
  if (!params.mainImageUrl) flags.push('Missing permanent Firebase Storage image URL');
  if (!item.dimensions.trim()) flags.push('Dimensions not printed in PDF');

  const nowIso = new Date().toISOString();

  return {
    id: `draft-gemini-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    importJobId: params.importJobId,
    sourceType: 'pdf',
    sourceCatalogueId: params.catalogueId,
    sourceCatalogueName: params.catalogueName,
    sourcePageNumber: params.pageNumber,
    cropCoordinates: params.pixelCropRect,
    code: item.code.trim().toUpperCase(),
    supplierSku: item.supplierSku.trim().toUpperCase() || undefined,
    name: item.name.trim(),
    nameHi: item.nameHi.trim() || item.name.trim(),
    categoryId: normalizeDraftCategoryId(item.categoryId),
    subcategory: item.subcategory,
    brand: item.brand,
    collection: item.collection,
    material: item.material,
    color: item.color,
    design: item.design,
    texture: item.texture,
    style: item.style,
    dimensions: item.dimensions,
    coverageSqFt: item.coverageSqFt,
    unit: item.unit,
    purchasePrice: null,
    sellingPrice: resolvedPrice,
    mrp: resolvedMrp,
    availability: 'In Stock',
    mainImage: params.mainImageUrl,
    mediaGallery: params.mainImageUrl
      ? {
          original: params.mainImageUrl,
          thumbnail: params.thumbnailUrl || params.mainImageUrl,
          ...(params.roomPreviewUrl ? { lifestyle: params.roomPreviewUrl } : {}),
        }
      : undefined,
    description: item.description,
    rooms: item.rooms,
    styleTags: item.styleTags,
    validationFlags: flags,
    status: resolvedPrice && params.mainImageUrl && params.rightsConfirmed ? 'approved' : 'draft',
    rightsConfirmed: params.rightsConfirmed,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
