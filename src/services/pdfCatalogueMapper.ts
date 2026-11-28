import {
  CatalogueDocument,
  PriceUnit,
  Product,
} from '../types';
import {
  buildFirestoreProductPayload,
} from '../firebase/firestoreService';
import {
  clampString,
  isValidDocId,
  sanitizeDocId,
  sanitizeSafeUrl,
} from '../firebase/errorHandler';
import { estimateCoverageFromDimensions } from '../utils/materialCalculator';
import { GeminiExtractedProductItem } from './geminiPdfClient';

const VALID_CATEGORY_IDS = new Set([
  'wallpaper',
  'wall-panels',
  'flooring',
  'blinds',
  'glass-film',
  'uv-marble-sheets',
  'artificial-grass',
  'artificial-plants-green-walls',
  'artificial-plants',
  'ceiling-mouldings',
  'customized-wallpaper',
  'interior-combinations',
]);

const VALID_UNITS: ReadonlySet<PriceUnit> = new Set([
  'per roll',
  'per panel',
  'per sqft',
  'per piece',
]);

const VALID_AVAILABILITY: ReadonlySet<Product['availability']> = new Set([
  'In Stock',
  'Low Stock',
  'Made to Order',
  'Out of Stock',
]);

const ALLOWED_PRODUCT_KEYS = new Set([
  'id', 'code', 'skuLower', 'name', 'nameLower', 'nameHi',
  'categoryId', 'subcategoryId', 'subcategory', 'brand', 'collection',
  'catalogueName', 'description', 'material', 'color', 'colors',
  'design', 'texture', 'style', 'styleTags', 'rooms',
  'width', 'height', 'thickness', 'dimensions', 'finish',
  'coverageSqFt', 'unit', 'price', 'mrp', 'discountPercent',
  'availability', 'mainImage', 'images', 'thumbnailImage',
  'visualizerTextureImage', 'installationInfo', 'featured',
  'trending', 'isNew', 'published', 'archived', 'isDemoData',
  'searchKeywords', 'attributes', 'supplierSku', 'sourceCatalogueId',
  'sourcePageNumber', 'cropCoordinates', 'mediaGallery',
  'imageFingerprint', 'rightsConfirmed', 'createdAt', 'updatedAt',
]);

const REQUIRED_CREATE_KEYS = [
  'id', 'code', 'skuLower', 'name', 'nameLower', 'categoryId',
  'material', 'price', 'unit', 'coverageSqFt', 'availability',
  'published', 'archived', 'featured', 'createdAt', 'updatedAt',
];

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

/**
 * Normalizes Gemini/supplier category aliases to canonical WALLDECOR99 Firestore category IDs.
 */
export function normalizeToStoreCategoryId(raw: string | undefined, fallback = 'wallpaper'): string {
  const s = (raw || '').trim().toLowerCase();
  if (VALID_CATEGORY_IDS.has(s)) return s;
  if (s === 'green-walls' || s.includes('green wall') || s.includes('vertical garden')) {
    return 'artificial-plants-green-walls';
  }
  if (s === 'ceiling' || s.includes('ceiling') || s.includes('moulding') || s.includes('cornice')) {
    return 'ceiling-mouldings';
  }
  if (s.includes('marble') || s.includes('uv')) return 'uv-marble-sheets';
  if (s.includes('panel') || s.includes('wpc') || s.includes('flut') || s.includes('pvc')) {
    return 'wall-panels';
  }
  if (s.includes('floor') || s.includes('spc') || s.includes('wooden') || s.includes('laminate')) {
    return 'flooring';
  }
  if (s.includes('blind') || s.includes('zebra') || s.includes('roller')) return 'blinds';
  if (s.includes('glass') || s.includes('film') || s.includes('frost')) return 'glass-film';
  if (s.includes('grass') || s.includes('turf')) return 'artificial-grass';
  if (s.includes('plant') || s.includes('tree')) return 'artificial-plants';
  if (s.includes('custom') || s.includes('mural')) return 'customized-wallpaper';
  if (s.includes('combo') || s.includes('combination')) return 'interior-combinations';
  if (s.includes('wallpaper')) return 'wallpaper';
  return VALID_CATEGORY_IDS.has(fallback) ? fallback : 'wallpaper';
}

/**
 * Parses a human page selection string (e.g. "1-3", "1, 4, 6-8", "all") into sorted unique 1-based page numbers.
 */
export function parsePageRangeInput(
  input: string,
  totalPages: number,
  maxPagesPerRun = 15
): number[] {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const cleaned = input.trim().toLowerCase();

  if (!cleaned) {
    return Array.from({ length: Math.min(safeTotal, 3) }, (_, i) => i + 1);
  }

  if (cleaned === 'all') {
    const cap = Math.min(safeTotal, maxPagesPerRun);
    return Array.from({ length: cap }, (_, i) => i + 1);
  }

  const picked = new Set<number>();
  const parts = cleaned.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (rangeMatch) {
      let start = Number(rangeMatch[1]);
      let end = Number(rangeMatch[2]);
      if (start > end) [start, end] = [end, start];
      const clampedStart = Math.max(1, Math.min(safeTotal, start));
      const clampedEnd = Math.max(1, Math.min(safeTotal, end));
      for (let p = clampedStart; p <= clampedEnd && picked.size < maxPagesPerRun; p++) {
        picked.add(p);
      }
      continue;
    }
    const single = Number(part);
    if (Number.isInteger(single) && single >= 1 && single <= safeTotal && picked.size < maxPagesPerRun) {
      picked.add(single);
    }
  }

  if (picked.size === 0) {
    return [1];
  }
  return Array.from(picked).sort((a, b) => a - b);
}

/**
 * Matches an extracted item against existing Firestore products by code or supplier SKU
 * so re-parsing a catalogue performs an idempotent update rather than duplicating SKUs.
 */
export function findMatchingExistingProduct(
  item: Pick<GeminiExtractedProductItem, 'code' | 'supplierSku'>,
  existingProducts: Product[]
): Product | undefined {
  const codeNorm = item.code.trim().toLowerCase();
  const supNorm = item.supplierSku.trim().toLowerCase();
  if (!codeNorm && !supNorm) return undefined;

  return existingProducts.find((p) => {
    const pCode = (p.code || '').trim().toLowerCase();
    const pSup = (p.supplierSku || '').trim().toLowerCase();
    if (codeNorm && pCode && pCode === codeNorm) return true;
    if (supNorm && pSup && pSup === supNorm) return true;
    if (codeNorm && pSup && pSup === codeNorm) return true;
    return false;
  });
}

export interface MappedProductForBulkUpsert {
  product: Omit<Product, 'createdAt' | 'updatedAt'> & { id: string };
  isUpdate: boolean;
  matchedExistingId?: string;
}

/**
 * Maps a Gemini-extracted PDF product item into the canonical WALLDECOR99 Product schema
 * ready for Firestore bulk create/update via buildFirestoreProductPayload().
 */
export function mapGeminiItemToProductInput(params: {
  item: GeminiExtractedProductItem;
  pageNumber: number;
  catalogueId?: string;
  catalogueName: string;
  defaultCategoryId?: string;
  defaultBrand?: string;
  defaultCollection?: string;
  fallbackSellingPrice: number | null;
  mainImageUrl?: string;
  thumbnailUrl?: string;
  roomPreviewUrl?: string;
  pixelCropRect?: { x: number; y: number; width: number; height: number };
  existingProducts: Product[];
  rightsConfirmed: boolean;
  indexOnPage?: number;
}): MappedProductForBulkUpsert {
  const { item } = params;
  const matched = findMatchingExistingProduct(item, params.existingProducts);
  const categoryId = normalizeToStoreCategoryId(item.categoryId, params.defaultCategoryId || 'wallpaper');

  const rawCode = clampString(item.code || item.supplierSku, 40).toUpperCase();
  const safeCode =
    rawCode.length >= 2
      ? rawCode
      : `PDF-P${params.pageNumber}-${(params.indexOnPage ?? 0) + 1}`;

  const brand = clampString(item.brand || params.defaultBrand || 'WALLDECOR99 Studio', 100);
  const collection = clampString(
    item.collection || params.defaultCollection || params.catalogueName || 'PDF Catalogue Edition',
    120
  );
  const name = clampString(item.name || `${brand} ${safeCode} Design`, 180);
  const nameHi = clampString(item.nameHi || name, 200);

  const unit: PriceUnit = VALID_UNITS.has(item.unit) ? item.unit : 'per roll';
  const rawPrice =
    typeof item.sellingPrice === 'number' && Number.isFinite(item.sellingPrice) && item.sellingPrice > 0
      ? item.sellingPrice
      : typeof params.fallbackSellingPrice === 'number' &&
          Number.isFinite(params.fallbackSellingPrice) &&
          params.fallbackSellingPrice > 0
        ? params.fallbackSellingPrice
        : matched?.price || 0;

  const price = Math.round(rawPrice);
  const mrp =
    typeof item.mrp === 'number' && Number.isFinite(item.mrp) && item.mrp >= price && price > 0
      ? Math.min(10000000, Math.round(item.mrp))
      : price > 0
        ? Math.min(10000000, Math.round(price * 1.15))
        : 0;
  const discountPercent =
    mrp > price && price > 0 ? Math.min(95, Math.round(((mrp - price) / mrp) * 100)) : 0;

  const defaultCoverage =
    unit === 'per sqft'
      ? 1
      : categoryId === 'uv-marble-sheets'
        ? 32
        : categoryId === 'wall-panels'
          ? 5
          : categoryId === 'artificial-plants-green-walls'
            ? 2.78
            : 57;

  const coverageSqFt =
    typeof item.coverageSqFt === 'number' && Number.isFinite(item.coverageSqFt) && item.coverageSqFt > 0
      ? Math.min(10000, Number(item.coverageSqFt.toFixed(2)))
      : estimateCoverageFromDimensions(item.dimensions, defaultCoverage);

  const colorName = clampString(item.color || 'Natural Ivory', 80);
  const colorHex = HEX_COLOR_RE.test(item.colorHex || '') ? item.colorHex : '#E8E2D8';

  const safeMain = sanitizeSafeUrl(params.mainImageUrl || matched?.mainImage || matched?.images?.[0], 600);
  const safeThumb = sanitizeSafeUrl(params.thumbnailUrl || safeMain, 600);
  const safeRoom = sanitizeSafeUrl(params.roomPreviewUrl, 600);

  const images: string[] = [];
  if (safeMain) images.push(safeMain);
  if (safeRoom && safeRoom !== safeMain) images.push(safeRoom);
  if (images.length === 0 && matched?.images?.length) {
    for (const img of matched.images) {
      const cleaned = sanitizeSafeUrl(img, 600);
      if (cleaned && !images.includes(cleaned)) images.push(cleaned);
    }
  }

  const targetId = matched
    ? matched.id
    : sanitizeDocId(`prod-pdf-${brand}-${safeCode}`, 'prod-pdf');

  const product: Omit<Product, 'createdAt' | 'updatedAt'> & { id: string } = {
    id: targetId,
    code: safeCode,
    skuLower: safeCode.toLowerCase(),
    supplierSku: clampString(item.supplierSku || safeCode, 60).toUpperCase(),
    sourceCatalogueId: params.catalogueId ? clampString(params.catalogueId, 80) : undefined,
    sourcePageNumber: Math.max(0, Math.min(5000, Math.round(params.pageNumber))),
    cropCoordinates: params.pixelCropRect,
    name,
    nameLower: name.toLowerCase(),
    nameHi,
    categoryId,
    subcategory: clampString(item.subcategory || 'Curated Collection', 100),
    brand,
    collection,
    catalogueName: clampString(params.catalogueName, 120),
    material: clampString(item.material || 'Architectural Surface', 140),
    color: colorName,
    colors: [{ name: colorName, hex: colorHex }],
    design: clampString(item.design || 'Architectural', 120),
    texture: clampString(item.texture || 'Textured Matte', 100),
    style: clampString(item.style || 'Modern Minimal', 100),
    dimensions: clampString(item.dimensions || 'Standard Roll / Panel', 120),
    finish: clampString(item.texture || 'Matte', 100),
    coverageSqFt,
    unit,
    price,
    mrp,
    discountPercent,
    availability: matched?.availability && VALID_AVAILABILITY.has(matched.availability)
      ? matched.availability
      : 'In Stock',
    featured: matched?.featured ?? false,
    trending: matched?.trending ?? false,
    isNew: true,
    published: true,
    archived: false,
    isDemoData: false,
    rooms: (item.rooms && item.rooms.length > 0 ? item.rooms : ['Living Room'])
      .map((r) => clampString(r, 60))
      .filter(Boolean)
      .slice(0, 10),
    styleTags: (item.styleTags && item.styleTags.length > 0 ? item.styleTags : [item.style || 'Modern'])
      .map((s) => clampString(s, 60))
      .filter(Boolean)
      .slice(0, 12),
    description: clampString(
      item.description || `${name} (${safeCode}) extracted from ${params.catalogueName}.`,
      2000
    ),
    installationInfo:
      matched?.installationInfo ||
      'Professional surface preparation and adhesive installation recommended.',
    mainImage: safeMain || undefined,
    images: images.slice(0, 10),
    thumbnailImage: safeThumb || undefined,
    visualizerTextureImage: safeMain || undefined,
    mediaGallery: safeMain
      ? {
          original: safeMain,
          thumbnail: safeThumb || safeMain,
          ...(safeRoom ? { lifestyle: safeRoom } : {}),
        }
      : undefined,
    rightsConfirmed: params.rightsConfirmed,
  };

  return {
    product,
    isUpdate: Boolean(matched),
    matchedExistingId: matched?.id,
  };
}

export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
  payload: Record<string, unknown>;
}

/**
 * Validates a mapped product against every constraint in firestore.rules (isValidProduct)
 * before attempting a bulk Firestore writeBatch commit.
 */
export function validateMappedProductForFirestore(
  product: Omit<Product, 'createdAt' | 'updatedAt'> & { id: string },
  isCreate: boolean
): SchemaValidationResult {
  const errors: string[] = [];

  if (!isValidDocId(product.id)) {
    errors.push(`Invalid document ID "${product.id}" (must match ^[a-zA-Z0-9_-]+$).`);
  }
  if (!product.code || product.code.trim().length < 2 || product.code.trim().length > 40) {
    errors.push('Product code / SKU must be 2–40 characters.');
  }
  if (!product.name || product.name.trim().length < 2 || product.name.trim().length > 180) {
    errors.push('Product name must be 2–180 characters.');
  }
  if (!isValidDocId(product.categoryId)) {
    errors.push(`Invalid categoryId "${product.categoryId}".`);
  }
  if (!Number.isFinite(product.price) || product.price <= 0 || product.price > 10000000) {
    errors.push('Selling price must be greater than ₹0.');
  }
  if (!Number.isFinite(product.coverageSqFt) || product.coverageSqFt <= 0 || product.coverageSqFt > 10000) {
    errors.push('Coverage sq.ft must be between 0.1 and 10,000.');
  }
  if (!VALID_UNITS.has(product.unit)) {
    errors.push(`Unsupported price unit "${product.unit}".`);
  }
  if (!VALID_AVAILABILITY.has(product.availability)) {
    errors.push(`Unsupported availability "${product.availability}".`);
  }
  if (product.mainImage && product.mainImage.startsWith('data:')) {
    errors.push('Base64 data URIs are blocked by Firestore rules — upload image first.');
  }

  const payload = buildFirestoreProductPayload(product, isCreate);

  for (const key of Object.keys(payload)) {
    if (!ALLOWED_PRODUCT_KEYS.has(key)) {
      errors.push(`Unexpected Firestore field "${key}".`);
    }
    if (payload[key] === undefined) {
      errors.push(`Field "${key}" cannot be undefined.`);
    }
  }

  if (isCreate) {
    for (const reqKey of REQUIRED_CREATE_KEYS) {
      if (!(reqKey in payload)) {
        errors.push(`Missing required Firestore field "${reqKey}".`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    payload,
  };
}

/**
 * Builds a schema-valid CatalogueDocument record for a newly parsed PDF file.
 */
export function buildCatalogueDocFromPdfUpload(params: {
  fileName: string;
  title: string;
  categoryId: string;
  brand: string;
  collectionName: string;
  pageCount: number;
  productCount: number;
  coverImage?: string;
  rightsConfirmed: boolean;
}): CatalogueDocument {
  const safeBase = params.fileName.replace(/\.pdf$/i, '');
  const id = sanitizeDocId(`catdoc-pdf-${safeBase}`, 'catdoc-pdf');
  const nowIso = new Date().toISOString().slice(0, 10);
  return {
    id,
    title: clampString(params.title || safeBase || 'Uploaded PDF Catalogue', 140),
    categoryId: normalizeToStoreCategoryId(params.categoryId),
    brand: clampString(params.brand || 'WALLDECOR99 Studio', 100),
    collectionName: clampString(params.collectionName || params.title || 'New Arrivals', 120),
    coverImage: sanitizeSafeUrl(params.coverImage, 600),
    pageCount: Math.max(1, Math.min(2000, Math.round(params.pageCount))),
    productCount: Math.max(0, Math.min(50000, Math.round(params.productCount))),
    published: true,
    isPublicPdf: false,
    rightsConfirmed: params.rightsConfirmed,
    status: 'active',
    isDemoData: false,
    createdAt: nowIso,
  };
}
