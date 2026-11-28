import { auth } from '../firebase/config';
import {
  classifyStorageError,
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
  catalogue?: CatalogueDocument;
}): Promise<GeminiPageParseResult> {
  const authHeader = await getBearerAuthHeader();

  const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i.exec(params.imageDataUrl);
  if (!match) {
    throw new Error('Rendered PDF page image could not be encoded for Gemini analysis.');
  }
  const mimeType = match[1].toLowerCase();
  const imageBase64 = match[2];

  const response = await fetch('/api/gemini/parse-pdf-page', {
    method: 'POST',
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
        defaultCategoryId: params.catalogue?.categoryId,
        defaultBrand: params.catalogue?.brand,
        defaultCollection: params.catalogue?.collectionName,
        defaultMaterial: params.catalogue?.defaultMaterial,
        defaultDimensions: params.catalogue?.defaultDimensions,
        defaultUnit: params.catalogue?.defaultUnit,
      },
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as Partial<GeminiPageParseResult> & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(payload.error || `Gemini PDF parser failed (HTTP ${response.status}).`);
  }

  return {
    pageNumber: payload.pageNumber ?? params.pageNumber,
    pageSummary: payload.pageSummary ?? '',
    model: payload.model ?? 'gemini-4-hydrogen',
    products: Array.isArray(payload.products) ? payload.products : [],
  };
}

/**
 * Crops a normalized [0..1000] bounding box from a rendered PDF canvas into a crisp JPEG Blob + dataUrl preview.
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
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas context unavailable for cropping.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, x, y, rawW, rawH, 0, 0, outW, outH);

  const previewDataUrl = outCanvas.toDataURL('image/jpeg', 0.88);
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

/**
 * Persists a cropped PDF asset to Firebase Cloud Storage first.
 * If Cloud Storage bucket is unavailable on Spark/Starter tier, falls back cleanly to the
 * authenticated server asset endpoint (/api/assets/save-extracted-image -> /images/extracted/*)
 * so Firestore documents NEVER receive Base64 data URIs and every product renders reliably.
 */
export async function persistExtractedImageAsset(params: {
  slug: string;
  blob: Blob;
  categoryId?: string;
}): Promise<{ mainImageUrl: string; thumbnailUrl: string; storageMode: 'firebase-storage' | 'server-static' }> {
  const safeSlug = params.slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .slice(0, 64) || `pdf-asset-${Date.now()}`;

  const file = new File([params.blob], `${safeSlug}.jpg`, { type: 'image/jpeg' });

  try {
    const uploaded = await uploadProductImagePair(safeSlug, file);
    return {
      mainImageUrl: uploaded.mainImageUrl,
      thumbnailUrl: uploaded.thumbnailUrl,
      storageMode: 'firebase-storage',
    };
  } catch (err) {
    const classified = classifyStorageError(err);
    if (!classified.requiresBillingApproval) {
      throw err;
    }

    const authHeader = await getBearerAuthHeader();
    const imageBase64 = await blobToBase64(params.blob);
    const res = await fetch('/api/assets/save-extracted-image', {
      method: 'POST',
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
      throw new Error(data.error || 'Failed to save extracted image asset.');
    }

    return {
      mainImageUrl: data.url,
      thumbnailUrl: data.url,
      storageMode: 'server-static',
    };
  }
}

/**
 * Converts an approved Gemini-extracted product + hosted asset URLs into a schema-valid ProductDraftRecord.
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

  const resolvedMrp =
    item.mrp && resolvedPrice && item.mrp >= resolvedPrice
      ? item.mrp
      : resolvedPrice
        ? Math.round(resolvedPrice * 1.18)
        : null;

  const flags: string[] = [];
  if (!item.code.trim()) flags.push('SKU will be auto-allocated on publish');
  if (!resolvedPrice) flags.push('Missing Selling Price — set a price before publishing');
  if (!params.mainImageUrl) flags.push('Missing hosted swatch image URL');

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
    categoryId: item.categoryId,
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
    status: resolvedPrice && params.rightsConfirmed ? 'approved' : 'draft',
    rightsConfirmed: params.rightsConfirmed,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
