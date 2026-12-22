import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db,auth as priceAuth } from './config';
import {
  OperationType,
  clampSingleLine,
  clampString,
  handleFirestoreError,
  sanitizeCropCoordinates,
  sanitizeDocId,
  sanitizeMediaGallery,
  sanitizeSafeUrl,
} from './errorHandler';
import { AuditActor, appendAuditLog, buildFirestoreProductPayload } from './firestoreService';
import {
  STORAGE_PATHS,
  classifyStorageError,
  compressImageAndCreateThumbnail,
  isPrivateDraftImageRef,
  promotePrivateDraftImageToPublicProduct,
  uploadBlobToStorage,
  uploadPrivateBlobToStorage,
  validateUploadFile,
} from './storageService';
import {
  AvailabilityStatus,
  BulkPricePreviewItem,
  CataloguePageRecord,
  ImportErrorRecord,
  ImportJobRecord,
  PriceHistoryRecord,
  Product,
  ProductDraftRecord,
  ProductPrivateDetail,
  SupplierRecord,
} from '../types';
import {
  calculateLandedCost,
  formatSkuCode,
  getSkuPrefixForCategory,
  sanitizePublicProductAttributes,
} from '../utils/catalogueImportEngine';
import { estimateCoverageFromDimensions } from '../utils/materialCalculator';

function toIsoDate(val: unknown): string {
  if (typeof val === 'string' && val.length >= 10) return val.slice(0, 10);
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function toIsoDateTime(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

// =============================================================================
// 1. Append-Only Import Audit Log
// =============================================================================
export async function appendImportAuditLog(
  actor: AuditActor,
  action: string,
  entityType: string,
  entityId: string,
  summary: string
): Promise<void> {
  const id = `imp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  try {
    await setDoc(doc(db, 'importAuditLogs', id), {
      id,
      actorUid: actor.uid,
      actorEmail: clampString(actor.email, 160),
      actorRole: actor.role,
      action: clampString(action, 80),
      entityType: clampString(entityType, 60),
      entityId: clampString(entityId, 128),
      summary: clampString(summary, 400),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('importAuditLogs write skipped:', err);
  }
}

// =============================================================================
// 2. Transactional Collision-Free SKU Allocator (skuRegistry/{prefix})
// =============================================================================
export async function allocateSkuBatchTransactional(
  categoryId: string,
  count: number,
  customPrefix?: string,
  existingMinSequence = 0
): Promise<string[]> {
  const prefix = getSkuPrefixForCategory(categoryId, customPrefix);
  const safeCount = Math.max(1, Math.min(500, Math.floor(count)));
  const registryRef = doc(db, 'skuRegistry', prefix);

  const startSeq = await runTransaction(db, async (tx) => {
    const snap = await tx.get(registryRef);
    const currentLast = snap.exists() ? Number(snap.data().lastSequence || 0) : 0;
    const base = Math.max(currentLast, existingMinSequence);
    const nextLast = base + safeCount;

    if (snap.exists()) {
      tx.update(registryRef, {
        lastSequence: nextLast,
        categoryId: sanitizeDocId(categoryId, 'cat'),
        updatedAt: serverTimestamp(),
      });
    } else {
      tx.set(registryRef, {
        prefix,
        categoryId: sanitizeDocId(categoryId, 'cat'),
        lastSequence: nextLast,
        updatedAt: serverTimestamp(),
      });
    }
    return base + 1;
  });

  const codes: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    codes.push(formatSkuCode(prefix, startSeq + i));
  }
  return codes;
}

// =============================================================================
// 3. Private Supplier Management CRUD (Super Admin ONLY)
// =============================================================================
export async function fetchSuppliersFromFirestore(): Promise<SupplierRecord[]> {
  try {
    const q = query(collection(db, 'suppliers'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        supplierName: String(data.supplierName || ''),
        companyName: String(data.companyName || ''),
        contactPerson: String(data.contactPerson || ''),
        mobileNumber: String(data.mobileNumber || ''),
        whatsappNumber: typeof data.whatsappNumber === 'string' ? data.whatsappNumber : undefined,
        email: typeof data.email === 'string' ? data.email : undefined,
        city: String(data.city || ''),
        state: typeof data.state === 'string' ? data.state : undefined,
        address: typeof data.address === 'string' ? data.address : undefined,
        gstNumber: typeof data.gstNumber === 'string' ? data.gstNumber : undefined,
        productCategories: Array.isArray(data.productCategories) ? data.productCategories.map(String) : [],
        brandsSupplied: Array.isArray(data.brandsSupplied) ? data.brandsSupplied.map(String) : [],
        leadTimeDays: typeof data.leadTimeDays === 'number' ? data.leadTimeDays : undefined,
        paymentTerms: typeof data.paymentTerms === 'string' ? data.paymentTerms : undefined,
        notes: typeof data.notes === 'string' ? data.notes : undefined,
        status: data.status === 'inactive' ? 'inactive' : 'active',
        createdAt: toIsoDate(data.createdAt),
        updatedAt: toIsoDate(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'suppliers');
  }
}

export async function saveSupplierInFirestore(supplier: SupplierRecord, actor: AuditActor): Promise<void> {
  const id = sanitizeDocId(supplier.id || `sup-${Date.now()}`, 'sup');
  const ref = doc(db, 'suppliers', id);
  const common: Record<string, unknown> = {
    supplierName: clampString(supplier.supplierName, 140),
    companyName: clampString(supplier.companyName, 160),
    contactPerson: clampString(supplier.contactPerson, 120),
    mobileNumber: clampString(supplier.mobileNumber, 32),
    city: clampString(supplier.city, 80),
    productCategories: (supplier.productCategories || []).slice(0, 20),
    brandsSupplied: (supplier.brandsSupplied || []).slice(0, 30),
    status: supplier.status === 'inactive' ? 'inactive' : 'active',
    updatedAt: serverTimestamp(),
  };
  if (supplier.whatsappNumber) common.whatsappNumber = clampString(supplier.whatsappNumber, 32);
  if (supplier.email) common.email = clampString(supplier.email, 160);
  if (supplier.state) common.state = clampString(supplier.state, 80);
  if (supplier.address) common.address = clampString(supplier.address, 400);
  if (supplier.gstNumber) common.gstNumber = clampString(supplier.gstNumber, 32);
  if (typeof supplier.leadTimeDays === 'number' && supplier.leadTimeDays >= 0) {
    common.leadTimeDays = Math.min(365, Math.round(supplier.leadTimeDays));
  }
  if (supplier.paymentTerms) common.paymentTerms = clampString(supplier.paymentTerms, 180);
  if (supplier.notes) common.notes = clampString(supplier.notes, 1000);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, common);
    } else {
      await setDoc(ref, { id, ...common, createdAt: serverTimestamp() });
    }
    await appendAuditLog(actor, 'supplier.upsert', 'suppliers', id, `Saved private supplier "${supplier.supplierName}"`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `suppliers/${id}`);
  }
}

export async function deleteSupplierInFirestore(supplierId: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'suppliers', supplierId));
    await appendAuditLog(actor, 'supplier.delete', 'suppliers', supplierId, `Deleted private supplier ${supplierId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `suppliers/${supplierId}`);
  }
}

// =============================================================================
// 4. Confidential Product Private Details (Landed Cost, Margins, Dealer Pricing)
// =============================================================================
export async function fetchAllProductPrivateDetails(): Promise<Record<string, ProductPrivateDetail>> {
  try {
    const snap = await getDocs(query(collection(db, 'productPrivateDetails'), limit(500)));
    const map: Record<string, ProductPrivateDetail> = {};
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      map[d.id] = {
        productId: d.id,
        supplierId: typeof data.supplierId === 'string' ? data.supplierId : undefined,
        supplierName: String(data.supplierName || ''),
        supplierSku: typeof data.supplierSku === 'string' ? data.supplierSku : undefined,
        purchasePrice: Number(data.purchasePrice || 0),
        freightCost: typeof data.freightCost === 'number' ? data.freightCost : undefined,
        handlingCost: typeof data.handlingCost === 'number' ? data.handlingCost : undefined,
        installationLabor: typeof data.installationLabor === 'number' ? data.installationLabor : undefined,
        additionalCost: typeof data.additionalCost === 'number' ? data.additionalCost : undefined,
        landedCost: Number(data.landedCost || 0),
        markupPercent: typeof data.markupPercent === 'number' ? data.markupPercent : undefined,
        grossMarginPercent: typeof data.grossMarginPercent === 'number' ? data.grossMarginPercent : undefined,
        dealerPrice: typeof data.dealerPrice === 'number' ? data.dealerPrice : undefined,
        retailPrice: typeof data.retailPrice === 'number' ? data.retailPrice : undefined,
        internalNotes: typeof data.internalNotes === 'string' ? data.internalNotes : undefined,
        updatedAt: toIsoDate(data.updatedAt),
      };
    }
    return map;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'productPrivateDetails');
  }
}

export async function saveProductPrivateDetailInFirestore(
  detail: ProductPrivateDetail,
  actor: AuditActor
): Promise<void> {
  const id = sanitizeDocId(detail.productId, 'prod');
  const landedCost = calculateLandedCost({
    purchasePrice: detail.purchasePrice,
    freightCost: detail.freightCost,
    handlingCost: detail.handlingCost,
    additionalCost: detail.additionalCost,
  });
  const payload: Record<string, unknown> = {
    productId: id,
    supplierName: clampString(detail.supplierName, 140) || 'Primary Supplier',
    purchasePrice: Math.max(0, Math.min(10000000, Number(detail.purchasePrice) || 0)),
    landedCost: Math.max(0, Math.min(10000000, landedCost)),
    updatedAt: serverTimestamp(),
  };
  if (detail.supplierId) payload.supplierId = clampString(detail.supplierId, 128);
  if (detail.supplierSku) payload.supplierSku = clampString(detail.supplierSku, 60);
  if (typeof detail.freightCost === 'number') payload.freightCost = Math.max(0, detail.freightCost);
  if (typeof detail.handlingCost === 'number') payload.handlingCost = Math.max(0, detail.handlingCost);
  if (typeof detail.installationLabor === 'number') payload.installationLabor = Math.max(0, detail.installationLabor);
  if (typeof detail.additionalCost === 'number') payload.additionalCost = Math.max(0, detail.additionalCost);
  if (typeof detail.markupPercent === 'number') payload.markupPercent = Math.max(0, Math.min(1000, detail.markupPercent));
  if (typeof detail.grossMarginPercent === 'number') {
    payload.grossMarginPercent = Math.max(-100, Math.min(99.9, detail.grossMarginPercent));
  }
  if (typeof detail.dealerPrice === 'number') payload.dealerPrice = Math.max(0, detail.dealerPrice);
  if (typeof detail.retailPrice === 'number') payload.retailPrice = Math.max(0, detail.retailPrice);
  if (detail.internalNotes) payload.internalNotes = clampString(detail.internalNotes, 1000);

  try {
    await setDoc(doc(db, 'productPrivateDetails', id), payload);
    await appendImportAuditLog(
      actor,
      'private_cost.upsert',
      'productPrivateDetails',
      id,
      `Updated confidential landed cost (${landedCost}) for ${id}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `productPrivateDetails/${id}`);
  }
}

// =============================================================================
// 5. Product Drafts Review Queue (Admin/Staff ONLY)
// =============================================================================
export async function fetchProductDraftsFromFirestore(): Promise<ProductDraftRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'productDrafts'), limit(300)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        importJobId: typeof data.importJobId === 'string' ? data.importJobId : undefined,
        sourceType: (data.sourceType as ProductDraftRecord['sourceType']) || 'manual',
        sourceCatalogueId: typeof data.sourceCatalogueId === 'string' ? data.sourceCatalogueId : undefined,
        sourceCatalogueName: typeof data.sourceCatalogueName === 'string' ? data.sourceCatalogueName : undefined,
        sourcePageNumber: typeof data.sourcePageNumber === 'number' ? data.sourcePageNumber : undefined,
        cropCoordinates: data.cropCoordinates as ProductDraftRecord['cropCoordinates'],
        code: String(data.code || ''),
        supplierSku: typeof data.supplierSku === 'string' ? data.supplierSku : undefined,
        name: String(data.name || ''),
        nameHi: typeof data.nameHi === 'string' ? data.nameHi : undefined,
        categoryId: String(data.categoryId || 'wallpaper'),
        subcategory: typeof data.subcategory === 'string' ? data.subcategory : undefined,
        brand: typeof data.brand === 'string' ? data.brand : undefined,
        collection: typeof data.collection === 'string' ? data.collection : undefined,
        material: typeof data.material === 'string' ? data.material : undefined,
        color: typeof data.color === 'string' ? data.color : undefined,
        design: typeof data.design === 'string' ? data.design : undefined,
        texture: typeof data.texture === 'string' ? data.texture : undefined,
        style: typeof data.style === 'string' ? data.style : undefined,
        dimensions: typeof data.dimensions === 'string' ? data.dimensions : undefined,
        coverageSqFt: typeof data.coverageSqFt === 'number' ? data.coverageSqFt : undefined,
        unit: (data.unit as ProductDraftRecord['unit']) || 'per roll',
        purchasePrice: typeof data.purchasePrice === 'number' ? data.purchasePrice : null,
        sellingPrice: typeof data.sellingPrice === 'number' ? data.sellingPrice : null,
        mrp: typeof data.mrp === 'number' ? data.mrp : null,
        availability: (data.availability as AvailabilityStatus) || 'In Stock',
        mainImage: typeof data.mainImage === 'string' ? data.mainImage : undefined,
        mediaGallery: data.mediaGallery as ProductDraftRecord['mediaGallery'],
        imageFingerprint: typeof data.imageFingerprint === 'string' ? data.imageFingerprint : undefined,
        description: typeof data.description === 'string' ? data.description : undefined,
        rooms: Array.isArray(data.rooms) ? data.rooms.map(String) : undefined,
        styleTags: Array.isArray(data.styleTags) ? data.styleTags.map(String) : undefined,
        attributes: data.attributes as ProductDraftRecord['attributes'],
        validationFlags: Array.isArray(data.validationFlags) ? data.validationFlags.map(String) : [],
        status: (data.status as ProductDraftRecord['status']) || 'draft',
        rightsConfirmed: Boolean(data.rightsConfirmed),
        createdAt: toIsoDateTime(data.createdAt),
        updatedAt: toIsoDateTime(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'productDrafts');
  }
}

export interface BuildDraftPayloadOptions {
  draftId: string;
  isCreate: boolean;
  actorRole: 'super_admin' | 'staff';
  importJobIdOverride?: string;
  sourceTypeFallback?: ProductDraftRecord['sourceType'];
  forceStatus?: ProductDraftRecord['status'];
  forceRightsConfirmed?: boolean;
  defaultNameFallback?: string;
}

/**
 * Pure, role-aware Firestore payload builder for `productDrafts` create & update operations.
 * Enforces every `firestore.rules` `canCreateProductDraft` / `canUpdateProductDraft` invariant:
 * - Never sends `purchasePrice` for non-Super Admin actors (prevents Staff update PERMISSION_DENIED).
 * - Never sends immutable creation keys (`id`, `sourceType`, `importJobId`, `sourceCatalogueId`,
 *   `sourceCatalogueName`, `createdAt`) on `updateDoc`.
 * - Strictly sanitizes `mediaGallery`, `cropCoordinates`, `attributes`, URLs, and single-line text.
 */
export function buildFirestoreProductDraftPayload(
  draft: Omit<ProductDraftRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  options: BuildDraftPayloadOptions
): Record<string, unknown> {
  const safeMain = sanitizeSafeUrl(draft.mainImage, 600);
  const payload: Record<string, unknown> = {
    code: clampSingleLine(draft.code, 40),
    name: clampSingleLine(draft.name, 180) || options.defaultNameFallback || 'Untitled Draft',
    categoryId: sanitizeDocId(draft.categoryId || 'wallpaper', 'cat'),
    unit: draft.unit || 'per roll',
    availability: draft.availability || 'In Stock',
    validationFlags: (draft.validationFlags || [])
      .map((f) => clampSingleLine(f, 160))
      .filter(Boolean)
      .slice(0, 25),
    status: options.forceStatus ?? draft.status ?? 'draft',
    rightsConfirmed:
      typeof options.forceRightsConfirmed === 'boolean'
        ? options.forceRightsConfirmed
        : Boolean(draft.rightsConfirmed),
    updatedAt: serverTimestamp(),
  };

  if (options.isCreate) {
    payload.id = options.draftId;
    payload.sourceType = draft.sourceType || options.sourceTypeFallback || 'manual';
    const resolvedImportJobId = options.importJobIdOverride || draft.importJobId;
    if (resolvedImportJobId) payload.importJobId = clampSingleLine(resolvedImportJobId, 128);
    if (draft.sourceCatalogueId) {
      payload.sourceCatalogueId = clampSingleLine(draft.sourceCatalogueId, 128);
    }
    if (draft.sourceCatalogueName) {
      payload.sourceCatalogueName = clampSingleLine(draft.sourceCatalogueName, 140);
    }
    payload.createdAt = serverTimestamp();
  }

  if (typeof draft.sourcePageNumber === 'number' && Number.isFinite(draft.sourcePageNumber)) {
    payload.sourcePageNumber = Math.max(0, Math.min(5000, Math.round(draft.sourcePageNumber)));
  }
  const cleanCrop = sanitizeCropCoordinates(draft.cropCoordinates);
  if (cleanCrop) payload.cropCoordinates = cleanCrop;
  if (draft.supplierSku) payload.supplierSku = clampSingleLine(draft.supplierSku, 60);
  if (draft.nameHi) payload.nameHi = clampSingleLine(draft.nameHi, 200);
  if (draft.subcategory) payload.subcategory = clampSingleLine(draft.subcategory, 100);
  if (draft.brand) payload.brand = clampSingleLine(draft.brand, 100);
  if (draft.collection) payload.collection = clampSingleLine(draft.collection, 120);
  if (draft.material) payload.material = clampSingleLine(draft.material, 140);
  if (draft.color) payload.color = clampSingleLine(draft.color, 80);
  if (draft.design) payload.design = clampSingleLine(draft.design, 120);
  if (draft.texture) payload.texture = clampSingleLine(draft.texture, 100);
  if (draft.style) payload.style = clampSingleLine(draft.style, 100);
  if (draft.dimensions) payload.dimensions = clampSingleLine(draft.dimensions, 120);
  if (typeof draft.coverageSqFt === 'number' && Number.isFinite(draft.coverageSqFt) && draft.coverageSqFt > 0) {
    payload.coverageSqFt = Math.min(10000, draft.coverageSqFt);
  }
  if (options.actorRole === 'super_admin' && draft.purchasePrice !== undefined) {
    payload.purchasePrice =
      draft.purchasePrice === null
        ? null
        : Math.max(0, Math.min(10000000, Number(draft.purchasePrice)));
  }
  if (draft.sellingPrice !== undefined) {
    payload.sellingPrice =
      draft.sellingPrice === null
        ? null
        : Math.max(0, Math.min(10000000, Number(draft.sellingPrice)));
  }
  if (draft.mrp !== undefined) {
    payload.mrp =
      draft.mrp === null ? null : Math.max(0, Math.min(10000000, Number(draft.mrp)));
  }
  if (safeMain) payload.mainImage = safeMain;
  const cleanGallery = sanitizeMediaGallery(draft.mediaGallery as Record<string, unknown> | undefined);
  if (cleanGallery) payload.mediaGallery = cleanGallery;
  if (draft.imageFingerprint) payload.imageFingerprint = clampSingleLine(draft.imageFingerprint, 120);
  if (draft.description) payload.description = clampString(draft.description, 2000);
  if (draft.rooms?.length) {
    const cleanRooms = draft.rooms.map((r) => clampSingleLine(r, 60)).filter(Boolean).slice(0, 10);
    if (cleanRooms.length > 0) payload.rooms = cleanRooms;
  }
  if (draft.styleTags?.length) {
    const cleanTags = draft.styleTags.map((t) => clampSingleLine(t, 60)).filter(Boolean).slice(0, 12);
    if (cleanTags.length > 0) payload.styleTags = cleanTags;
  }
  const cleanAttributes = sanitizePublicProductAttributes(draft.attributes);
  if (cleanAttributes) payload.attributes = cleanAttributes;

  return payload;
}

export async function saveProductDraftInFirestore(
  draft: ProductDraftRecord,
  actor: AuditActor
): Promise<ProductDraftRecord> {
  const id = sanitizeDocId(draft.id || `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, 'draft');
  const ref = doc(db, 'productDrafts', id);
  const safeMain = sanitizeSafeUrl(draft.mainImage, 600);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const updatePayload = buildFirestoreProductDraftPayload(draft, {
        draftId: id,
        isCreate: false,
        actorRole: actor.role,
      });
      await updateDoc(ref, updatePayload);
    } else {
      const createPayload = buildFirestoreProductDraftPayload(draft, {
        draftId: id,
        isCreate: true,
        actorRole: actor.role,
      });
      await setDoc(ref, createPayload);
    }
    await appendImportAuditLog(actor, 'draft.upsert', 'productDrafts', id, `Saved product draft "${draft.name}" (${draft.code || 'auto-SKU'})`);
    return { ...draft, id, mainImage: safeMain || undefined };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `productDrafts/${id}`);
  }
}

export async function deleteProductDraftInFirestore(draftId: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'productDrafts', draftId));
    await appendImportAuditLog(actor, 'draft.delete', 'productDrafts', draftId, `Deleted draft ${draftId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `productDrafts/${draftId}`);
  }
}

/**
 * Publishes an approved draft into the public `products` collection (requires explicit selling price & publishing rights confirmation)
 * and persists confidential purchase price into `productPrivateDetails/{productId}` if Super Admin.
 */
export async function publishDraftToProductInFirestore(
  draft: ProductDraftRecord,
  actor: AuditActor,
  existingProducts: Product[],
  rightsConfirmed: boolean
): Promise<Product> {
  if (!rightsConfirmed) {
    throw new Error('Publishing rights confirmation is required before making imported products public.');
  }
  if (!draft.sellingPrice || draft.sellingPrice <= 0) {
    throw new Error(`Draft "${draft.name}" is missing a valid Selling Price. Set a real price before publishing.`);
  }

  // Keep V12 supplier references and original PDF names in the admin draft only.
  const fromUniversal = (draft.sourceType === 'pdf' || draft.sourceType === 'images') && draft.sourceCatalogueName?.startsWith('WD12-');
  let finalCode = draft.code?.trim();
  if (!finalCode) {
    const [allocated] = await allocateSkuBatchTransactional(draft.categoryId, 1);
    finalCode = allocated;
  }

  const productId = sanitizeDocId(`prod-${finalCode}`, 'prod');
  const existing = existingProducts.find((p) => p.id === productId || p.code.toLowerCase() === finalCode!.toLowerCase());
  if (fromUniversal && existing) throw new Error('Store code already exists. Choose another code.');
  const targetId = existing ? existing.id : productId;

  // Promote any private unpublished draft images (/private-drafts/...) into permanent public
  // storefront storage (/products/{targetId}/...) ONLY now that rights & price are confirmed.
  const promotedByPrivateRef = new Map<string, string>();
  let publishedMainImage = draft.mainImage;
  if (publishedMainImage && isPrivateDraftImageRef(publishedMainImage)) {
    const promoted = await promotePrivateDraftImageToPublicProduct(targetId, 'original', publishedMainImage);
    promotedByPrivateRef.set(publishedMainImage, promoted.downloadUrl);
    publishedMainImage = promoted.downloadUrl;
  }

  let publishedMediaGallery = draft.mediaGallery ? { ...draft.mediaGallery } : undefined;
  if (publishedMediaGallery) {
    const galleryPromotionMap: Array<
      [keyof NonNullable<ProductDraftRecord['mediaGallery']>, 'original' | 'thumbnails' | 'textures' | 'preview' | 'lifestyle' | 'closeup' | 'installation']
    > = [
      ['thumbnail', 'thumbnails'],
      ['original', 'original'],
      ['preview', 'preview'],
      ['lifestyle', 'lifestyle'],
      ['texture', 'textures'],
      ['closeup', 'closeup'],
      ['installation', 'installation'],
    ];
    for (const [key, folder] of galleryPromotionMap) {
      const val = publishedMediaGallery[key];
      if (typeof val === 'string' && isPrivateDraftImageRef(val)) {
        const cached = promotedByPrivateRef.get(val);
        if (cached) {
          (publishedMediaGallery as Record<string, string | boolean | undefined>)[key] = cached;
        } else {
          const promoted = await promotePrivateDraftImageToPublicProduct(targetId, folder, val);
          promotedByPrivateRef.set(val, promoted.downloadUrl);
          (publishedMediaGallery as Record<string, string | boolean | undefined>)[key] = promoted.downloadUrl;
        }
      }
    }
  }

  const productPayloadObj: Omit<Product, 'createdAt' | 'updatedAt'> & { id: string } = {
    id: targetId,
    code: finalCode,
    supplierSku: fromUniversal ? undefined : draft.supplierSku,
    sourceCatalogueId: draft.sourceCatalogueId,
    sourcePageNumber: draft.sourcePageNumber,
    cropCoordinates: draft.cropCoordinates,
    name: draft.name,
    nameHi: draft.nameHi || draft.name,
    categoryId: draft.categoryId,
    subcategory: draft.subcategory || 'Curated Collection',
    brand: draft.brand || 'WALLDECOR99 Studio',
    collection: draft.collection || (!fromUniversal && draft.sourceCatalogueName) || 'New Arrivals',
    catalogueName: fromUniversal ? undefined : draft.sourceCatalogueName,
    material: draft.material || 'Architectural Surface',
    color: draft.color || 'Natural Ivory',
    colors: draft.color ? [{ name: draft.color, hex: '#E8E2D8' }] : [{ name: 'Ivory', hex: '#FAF8F2' }],
    design: draft.design || 'Architectural',
    texture: draft.texture || 'Matte',
    style: draft.style || 'Modern Minimal',
    price: draft.sellingPrice,
    mrp: draft.mrp && draft.mrp >= draft.sellingPrice ? draft.mrp : Math.round(draft.sellingPrice * 1.15),
    unit: draft.unit || 'per roll',
    coverageSqFt:
      draft.coverageSqFt && draft.coverageSqFt > 0
        ? draft.coverageSqFt
        : draft.unit === 'per sqft'
          ? 1
          : estimateCoverageFromDimensions(
              draft.dimensions,
              draft.categoryId === 'uv-marble-sheets'
                ? 32
                : draft.categoryId === 'wall-panels'
                  ? 5
                  : draft.categoryId === 'green-walls' || draft.categoryId === 'artificial-plants-green-walls'
                    ? 2.78
                    : 57
            ),
    dimensions: draft.dimensions || 'Standard',
    finish: draft.texture || 'Matte',
    availability: draft.availability || 'In Stock',
    featured: false,
    trending: false,
    isNew: true,
    published: true,
    archived: false,
    rooms: draft.rooms || ['Living Room'],
    styleTags: draft.styleTags || (draft.style ? [draft.style] : []),
    description: draft.description || `${draft.name} curated for WALLDECOR99 interiors.`,
    installationInfo: 'Professional surface preparation and installation recommended.',
    mainImage: publishedMainImage,
    images: [
      ...(publishedMainImage ? [publishedMainImage] : []),
      ...(publishedMediaGallery?.lifestyle && publishedMediaGallery.lifestyle !== publishedMainImage
        ? [publishedMediaGallery.lifestyle]
        : []),
    ],
    thumbnailImage: publishedMediaGallery?.thumbnail || publishedMainImage,
    visualizerTextureImage: publishedMediaGallery?.textureApprovedForVisualizer ? publishedMediaGallery?.texture : undefined,
    mediaGallery: publishedMediaGallery,
    imageFingerprint: draft.imageFingerprint,
    attributes: draft.attributes,
    rightsConfirmed: true,
  };

  const firestorePayload = buildFirestoreProductPayload(productPayloadObj, !existing);
  const productRef = doc(db, 'products', targetId);
  if (fromUniversal) {
    // The dashboard can have an incomplete or stale list of existing products.
    await runTransaction(db, async tx => {
      if ((await tx.get(productRef)).exists()) throw new Error('Store code already exists.');
      tx.set(productRef, firestorePayload);
    });
  } else if (existing) {
    await updateDoc(productRef, firestorePayload);
  } else {
    await setDoc(productRef, firestorePayload);
  }

  // Persist confidential purchase price strictly in Super Admin private collection
  if (actor.role === 'super_admin' && typeof draft.purchasePrice === 'number' && draft.purchasePrice >= 0) {
    await saveProductPrivateDetailInFirestore(
      {
        productId: targetId,
        supplierName: draft.brand || 'Catalogue Supplier',
        supplierSku: draft.supplierSku,
        purchasePrice: draft.purchasePrice,
        landedCost: draft.purchasePrice,
        retailPrice: draft.sellingPrice,
      },
      actor
    );
  }

  // Mark draft as published
  await updateDoc(doc(db, 'productDrafts', draft.id), {
    code: finalCode,
    status: 'published',
    rightsConfirmed: true,
    updatedAt: serverTimestamp(),
  });

  await appendImportAuditLog(
    actor,
    'draft.publish',
    'products',
    targetId,
    `Published draft ${draft.id} as product ${finalCode} (${draft.name})`
  );

  return {
    ...productPayloadObj,
    createdAt: existing?.createdAt || new Date().toISOString().slice(0, 10),
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

// =============================================================================
// 6. Catalogue Pages Metadata Persistence (PDF Page Crops & Detected Codes)
// =============================================================================
export async function saveCataloguePageInFirestore(
  pageRecord: CataloguePageRecord,
  actor: AuditActor
): Promise<void> {
  const id = sanitizeDocId(pageRecord.id || `${pageRecord.catalogueId}-p${pageRecord.pageNumber}`, 'page');
  const ref = doc(db, 'cataloguePages', id);
  const common = {
    catalogueId: sanitizeDocId(pageRecord.catalogueId, 'cat'),
    pageNumber: Math.max(1, Math.min(5000, Math.round(pageRecord.pageNumber))),
    detectedCodes: (pageRecord.detectedCodes || []).slice(0, 40),
    extractedTextSnippet: clampString(pageRecord.extractedTextSnippet, 1000),
    cropRegions: (pageRecord.cropRegions || []).slice(0, 30),
    processed: Boolean(pageRecord.processed),
    updatedAt: serverTimestamp(),
  };
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, common);
    } else {
      await setDoc(ref, { id, ...common, createdAt: serverTimestamp() });
    }
    await appendImportAuditLog(
      actor,
      'catalogue_page.save',
      'cataloguePages',
      id,
      `Saved ${pageRecord.cropRegions.length} crop region(s) for page ${pageRecord.pageNumber}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `cataloguePages/${id}`);
  }
}

// =============================================================================
// 7. Chunked Resumable Bulk Import Jobs, Errors & Controlled Rollback
// =============================================================================
export async function fetchImportJobsFromFirestore(): Promise<ImportJobRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'importJobs'), orderBy('createdAt', 'desc'), limit(60)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        jobType: (data.jobType as ImportJobRecord['jobType']) || 'excel',
        fileName: String(data.fileName || ''),
        catalogueId: typeof data.catalogueId === 'string' ? data.catalogueId : undefined,
        supplierId: typeof data.supplierId === 'string' ? data.supplierId : undefined,
        status: (data.status as ImportJobRecord['status']) || 'completed',
        totalItems: Number(data.totalItems || 0),
        processedItems: Number(data.processedItems || 0),
        createdCount: Number(data.createdCount || 0),
        updatedCount: Number(data.updatedCount || 0),
        failedCount: Number(data.failedCount || 0),
        skippedCount: Number(data.skippedCount || 0),
        checkpointIndex: Number(data.checkpointIndex || 0),
        createdProductIds: Array.isArray(data.createdProductIds) ? data.createdProductIds.map(String) : [],
        actorUid: String(data.actorUid || ''),
        actorEmail: String(data.actorEmail || ''),
        dryRun: Boolean(data.dryRun),
        summary: typeof data.summary === 'string' ? data.summary : undefined,
        createdAt: toIsoDateTime(data.createdAt),
        updatedAt: toIsoDateTime(data.updatedAt),
      };
    });
  } catch {
    // Fallback without orderBy if index is building
    const snap = await getDocs(query(collection(db, 'importJobs'), limit(60)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        jobType: (data.jobType as ImportJobRecord['jobType']) || 'excel',
        fileName: String(data.fileName || ''),
        status: (data.status as ImportJobRecord['status']) || 'completed',
        totalItems: Number(data.totalItems || 0),
        processedItems: Number(data.processedItems || 0),
        createdCount: Number(data.createdCount || 0),
        updatedCount: Number(data.updatedCount || 0),
        failedCount: Number(data.failedCount || 0),
        skippedCount: Number(data.skippedCount || 0),
        checkpointIndex: Number(data.checkpointIndex || 0),
        createdProductIds: Array.isArray(data.createdProductIds) ? data.createdProductIds.map(String) : [],
        actorUid: String(data.actorUid || ''),
        actorEmail: String(data.actorEmail || ''),
        dryRun: Boolean(data.dryRun),
        summary: typeof data.summary === 'string' ? data.summary : undefined,
        createdAt: toIsoDateTime(data.createdAt),
        updatedAt: toIsoDateTime(data.updatedAt),
      };
    });
  }
}

export async function fetchImportErrorsFromFirestore(): Promise<ImportErrorRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'importErrors'), limit(150)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        importJobId: String(data.importJobId || ''),
        rowNumber: Number(data.rowNumber || 0),
        sku: typeof data.sku === 'string' ? data.sku : undefined,
        field: typeof data.field === 'string' ? data.field : undefined,
        message: String(data.message || ''),
        rawRowJson: typeof data.rawRowJson === 'string' ? data.rawRowJson : undefined,
        resolved: Boolean(data.resolved),
        createdAt: toIsoDateTime(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'importErrors');
  }
}

export interface ChunkedImportProgress {
  processed: number;
  total: number;
  created: number;
  updated: number;
  failed: number;
  jobId: string;
}

/**
 * Runs a chunked, resumable, idempotent import into `productDrafts` (all imports stay unpublished drafts
 * until explicitly reviewed and approved!). Supports dry-run, cancellation, error logging, and rollback.
 */
export async function runChunkedDraftImport(options: {
  jobType: ImportJobRecord['jobType'];
  fileName: string;
  catalogueId?: string;
  supplierId?: string;
  drafts: Array<Omit<ProductDraftRecord, 'id' | 'createdAt' | 'updatedAt'>>;
  invalidRows?: Array<{ rowNumber: number; sku?: string; message: string; rawRow?: Record<string, string> }>;
  actor: AuditActor;
  dryRun?: boolean;
  shouldCancel?: () => boolean;
  onProgress?: (progress: ChunkedImportProgress) => void;
}): Promise<{ job: ImportJobRecord; savedDrafts: ProductDraftRecord[]; errors: ImportErrorRecord[] }> {
  const jobId = sanitizeDocId(`job-${options.jobType}-${Date.now()}`, 'job');
  const totalItems = options.drafts.length + (options.invalidRows?.length || 0);
  const createdIds: string[] = [];
  const savedDrafts: ProductDraftRecord[] = [];
  const loggedErrors: ImportErrorRecord[] = [];

  const jobRef = doc(db, 'importJobs', jobId);
  await setDoc(jobRef, {
    id: jobId,
    jobType: options.jobType,
    fileName: clampString(options.fileName, 200),
    ...(options.catalogueId ? { catalogueId: clampString(options.catalogueId, 128) } : {}),
    ...(options.supplierId ? { supplierId: clampString(options.supplierId, 128) } : {}),
    status: 'processing',
    totalItems,
    processedItems: 0,
    createdCount: 0,
    updatedCount: 0,
    failedCount: options.invalidRows?.length || 0,
    skippedCount: 0,
    checkpointIndex: 0,
    createdProductIds: [],
    actorUid: options.actor.uid,
    actorEmail: clampString(options.actor.email, 160),
    dryRun: Boolean(options.dryRun),
    summary: options.dryRun ? 'Dry-run validation in progress' : 'Chunked draft import in progress',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Record validation errors into importErrors
  if (options.invalidRows && options.invalidRows.length > 0 && !options.dryRun) {
    const errBatch = writeBatch(db);
    for (const inv of options.invalidRows.slice(0, 100)) {
      const errId = sanitizeDocId(`err-${jobId}-r${inv.rowNumber}`, 'err');
      errBatch.set(doc(db, 'importErrors', errId), {
        id: errId,
        importJobId: jobId,
        rowNumber: inv.rowNumber,
        ...(inv.sku ? { sku: clampString(inv.sku, 60) } : {}),
        message: clampString(inv.message, 500),
        ...(inv.rawRow ? { rawRowJson: clampString(JSON.stringify(inv.rawRow), 2400) } : {}),
        resolved: false,
        createdAt: serverTimestamp(),
      });
      loggedErrors.push({
        id: errId,
        importJobId: jobId,
        rowNumber: inv.rowNumber,
        sku: inv.sku,
        message: inv.message,
        rawRowJson: inv.rawRow ? JSON.stringify(inv.rawRow) : undefined,
        resolved: false,
        createdAt: new Date().toISOString(),
      });
    }
    await errBatch.commit();
  }

  let createdCount = 0;
  let failedCount = options.invalidRows?.length || 0;
  let processed = options.invalidRows?.length || 0;
  let cancelled = false;
  const CHUNK_SIZE = 20;

  for (let i = 0; i < options.drafts.length; i += CHUNK_SIZE) {
    if (options.shouldCancel?.()) {
      cancelled = true;
      break;
    }

    const chunk = options.drafts.slice(i, i + CHUNK_SIZE);
    if (!options.dryRun) {
      const batch = writeBatch(db);
      for (let j = 0; j < chunk.length; j++) {
        const d = chunk[j];
        const idx = i + j + 1;
        const draftId = sanitizeDocId(`draft-${jobId}-${idx}`, 'draft');
        const safeMain = sanitizeSafeUrl(d.mainImage, 600);
        const docPayload = buildFirestoreProductDraftPayload(d, {
          draftId,
          isCreate: true,
          actorRole: options.actor.role,
          importJobIdOverride: jobId,
          sourceTypeFallback: options.jobType,
          forceStatus: 'draft',
          forceRightsConfirmed: false,
          defaultNameFallback: `Imported Item ${idx}`,
        });

        batch.set(doc(db, 'productDrafts', draftId), docPayload);
        createdIds.push(draftId);
        savedDrafts.push({
          ...d,
          id: draftId,
          importJobId: jobId,
          mainImage: safeMain || undefined,
          mediaGallery: docPayload.mediaGallery as ProductDraftRecord['mediaGallery'],
          status: 'draft',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      await batch.commit();
    }

    createdCount += chunk.length;
    processed += chunk.length;

    await updateDoc(jobRef, {
      processedItems: processed,
      createdCount: options.dryRun ? 0 : createdCount,
      checkpointIndex: i + chunk.length,
      createdProductIds: createdIds.slice(0, 500),
      updatedAt: serverTimestamp(),
    });

    options.onProgress?.({
      processed,
      total: totalItems,
      created: options.dryRun ? 0 : createdCount,
      updated: 0,
      failed: failedCount,
      jobId,
    });
  }

  const finalStatus: ImportJobRecord['status'] = cancelled
    ? 'cancelled'
    : failedCount > 0 && createdCount > 0
      ? 'partial'
      : failedCount > 0 && createdCount === 0
        ? 'failed'
        : 'completed';

  const summary = options.dryRun
    ? `Dry-run completed: ${options.drafts.length} valid row(s), ${failedCount} invalid row(s). No records written.`
    : `Imported ${createdCount} unpublished draft(s) (${failedCount} failed row(s)).`;

  await updateDoc(jobRef, {
    status: finalStatus,
    processedItems: processed,
    createdCount: options.dryRun ? 0 : createdCount,
    failedCount,
    createdProductIds: createdIds.slice(0, 500),
    summary,
    updatedAt: serverTimestamp(),
  });

  await appendImportAuditLog(options.actor, `import.${options.jobType}`, 'importJobs', jobId, summary);

  return {
    job: {
      id: jobId,
      jobType: options.jobType,
      fileName: options.fileName,
      catalogueId: options.catalogueId,
      supplierId: options.supplierId,
      status: finalStatus,
      totalItems,
      processedItems: processed,
      createdCount: options.dryRun ? 0 : createdCount,
      updatedCount: 0,
      failedCount,
      skippedCount: 0,
      checkpointIndex: processed,
      createdProductIds: createdIds,
      actorUid: options.actor.uid,
      actorEmail: options.actor.email,
      dryRun: Boolean(options.dryRun),
      summary,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    savedDrafts,
    errors: loggedErrors,
  };
}

/**
 * Controlled rollback of an import batch: deletes unpublished drafts created by the job
 * and records the rollback in `importJobs` and `importAuditLogs`.
 */
export async function rollbackImportJobInFirestore(
  job: ImportJobRecord,
  actor: AuditActor
): Promise<number> {
  const ids = job.createdProductIds || [];
  let removed = 0;
  for (let i = 0; i < ids.length; i += 25) {
    const batch = writeBatch(db);
    const slice = ids.slice(i, i + 25);
    for (const draftId of slice) {
      batch.delete(doc(db, 'productDrafts', draftId));
      removed += 1;
    }
    await batch.commit();
  }

  await updateDoc(doc(db, 'importJobs', job.id), {
    status: 'rolled_back',
    summary: `Rolled back ${removed} draft(s) by ${actor.email}`,
    updatedAt: serverTimestamp(),
  });

  await appendImportAuditLog(
    actor,
    'import.rollback',
    'importJobs',
    job.id,
    `Rolled back import job ${job.id} (${removed} draft records removed)`
  );

  return removed;
}

// =============================================================================
// 8. Bulk Product Actions (Publish, Unpublish, Archive, Category, Brand, Stock, Flags)
// =============================================================================
export async function bulkUpdateProductsInFirestore(
  productIds: string[],
  patch: Partial<{
    published: boolean;
    archived: boolean;
    categoryId: string;
    brand: string;
    collection: string;
    availability: AvailabilityStatus;
    featured: boolean;
    trending: boolean;
    styleTags: string[];
  }>,
  actor: AuditActor
): Promise<number> {
  let updated = 0;
  const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof patch.published === 'boolean') cleanPatch.published = patch.published;
  if (typeof patch.archived === 'boolean') cleanPatch.archived = patch.archived;
  if (patch.categoryId) cleanPatch.categoryId = sanitizeDocId(patch.categoryId, 'cat');
  if (patch.brand) cleanPatch.brand = clampString(patch.brand, 100);
  if (patch.collection) cleanPatch.collection = clampString(patch.collection, 120);
  if (patch.availability) cleanPatch.availability = patch.availability;
  if (typeof patch.featured === 'boolean') cleanPatch.featured = patch.featured;
  if (typeof patch.trending === 'boolean') cleanPatch.trending = patch.trending;
  if (patch.styleTags) cleanPatch.styleTags = patch.styleTags.slice(0, 12);

  for (let i = 0; i < productIds.length; i += 25) {
    const batch = writeBatch(db);
    const slice = productIds.slice(i, i + 25);
    for (const id of slice) {
      batch.update(doc(db, 'products', id), cleanPatch);
      updated += 1;
    }
    await batch.commit();
  }

  await appendImportAuditLog(
    actor,
    'products.bulk_update',
    'products',
    `batch-${productIds.length}`,
    `Bulk updated ${updated} products (${Object.keys(patch).join(', ')})`
  );
  return updated;
}

// =============================================================================
// 9. Bulk Price Update + PriceHistory Audit + 1-Click Rollback (Super Admin ONLY)
// =============================================================================
export async function fetchPriceHistoryFromFirestore(): Promise<PriceHistoryRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'priceHistory'), limit(150)));
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          batchId: String(data.batchId || ''),
          productId: String(data.productId || ''),
          productCode: String(data.productCode || ''),
          productName: String(data.productName || ''),
          oldPrice: Number(data.oldPrice || 0),
          newPrice: Number(data.newPrice || 0),
          oldMrp: typeof data.oldMrp === 'number' ? data.oldMrp : undefined,
          newMrp: typeof data.newMrp === 'number' ? data.newMrp : undefined,
          ruleSummary: String(data.ruleSummary || ''),
          actorUid: String(data.actorUid || ''),
          actorEmail: String(data.actorEmail || ''),
          rolledBack: Boolean(data.rolledBack),
          createdAt: toIsoDateTime(data.createdAt),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'priceHistory');
  }
}

export async function applyBulkPriceUpdatesInFirestore(
  items: BulkPricePreviewItem[],
  ruleSummary: string,
  actor: AuditActor
): Promise<{ batchId: string; updatedCount: number; historyRecords: PriceHistoryRecord[] }> {
  const actionable = items.filter((it) => it.newPrice !== it.oldPrice && it.newPrice > 0);
  const batchId = sanitizeDocId(`pbatch-${Date.now()}`, 'pbatch');
  const historyRecords: PriceHistoryRecord[] = [];

  for (let i = 0; i < actionable.length; i += 20) {
    const batch = writeBatch(db);
    const slice = actionable.slice(i, i + 20);
    for (const item of slice) {
      const mrp = item.newMrp && item.newMrp >= item.newPrice ? item.newMrp : Math.round(item.newPrice * 1.15);
      const discountPercent = mrp > item.newPrice ? Math.min(95, Math.round(((mrp - item.newPrice) / mrp) * 100)) : 0;

      batch.update(doc(db, 'products', item.productId), {
        price: item.newPrice,
        mrp,
        discountPercent,
        updatedAt: serverTimestamp(),
      });

      const histId = sanitizeDocId(`ph-${batchId}-${item.productId}`, 'ph');
      batch.set(doc(db, 'priceHistory', histId), {
        id: histId,
        batchId,
        productId: item.productId,
        productCode: clampString(item.code, 60),
        productName: clampString(item.name, 180),
        oldPrice: item.oldPrice,
        newPrice: item.newPrice,
        ...(typeof item.oldMrp === 'number' ? { oldMrp: item.oldMrp } : {}),
        newMrp: mrp,
        ruleSummary: clampString(ruleSummary, 240),
        actorUid: actor.uid,
        actorEmail: clampString(actor.email, 160),
        rolledBack: false,
        createdAt: serverTimestamp(),
      });

      historyRecords.push({
        id: histId,
        batchId,
        productId: item.productId,
        productCode: item.code,
        productName: item.name,
        oldPrice: item.oldPrice,
        newPrice: item.newPrice,
        oldMrp: item.oldMrp,
        newMrp: mrp,
        ruleSummary,
        actorUid: actor.uid,
        actorEmail: actor.email,
        rolledBack: false,
        createdAt: new Date().toISOString(),
      });
    }
    await batch.commit();
  }

  await appendImportAuditLog(
    actor,
    'pricing.bulk_apply',
    'priceHistory',
    batchId,
    `Applied bulk pricing "${ruleSummary}" to ${actionable.length} product(s)`
  );

  return { batchId, updatedCount: actionable.length, historyRecords };
}

export async function rollbackPriceBatchInFirestore(
  batchId: string,
  records: PriceHistoryRecord[],
  actor: AuditActor
): Promise<number> {
  const targets = records.filter((r) => r.batchId === batchId && !r.rolledBack);
  let restored = 0;

  for (let i = 0; i < targets.length; i += 20) {
    const batch = writeBatch(db);
    const slice = targets.slice(i, i + 20);
    for (const r of slice) {
      const restoredMrp = r.oldMrp && r.oldMrp >= r.oldPrice ? r.oldMrp : Math.round(r.oldPrice * 1.15);
      batch.update(doc(db, 'products', r.productId), {
        price: r.oldPrice,
        mrp: restoredMrp,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'priceHistory', r.id), {
        rolledBack: true,
      });
      restored += 1;
    }
    await batch.commit();
  }

  await appendImportAuditLog(
    actor,
    'pricing.rollback',
    'priceHistory',
    batchId,
    `Rolled back price batch ${batchId} (${restored} product prices restored)`
  );

  return restored;
}

// =============================================================================
// 10. Honest Cloud Storage Upload Helpers (Private PDFs & Multi-Role Images)
// =============================================================================
export interface MediaUploadOutcome {
  status: 'uploaded-cloud' | 'staging-local';
  /** True ONLY when the file is permanently persisted in Firebase Cloud Storage. */
  isPermanentCloudStorage: boolean;
  downloadUrl?: string;
  storagePath?: string;
  localPreviewUrl?: string;
  message: string;
}

/**
 * Attempts to upload a private supplier PDF to `private-catalogues/{catalogueId}/`.
 * Runs with timeout & cancellation support and NEVER claims Cloud Storage success
 * when the file exceeds the 25 MB storage.rules cap or stays in local browser staging.
 */
export async function uploadPrivateSupplierPdf(
  catalogueId: string,
  file: File,
  onProgress?: (percent: number) => void,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<MediaUploadOutcome> {
  const valid = validateUploadFile(file, 'pdf');
  if (!valid.valid) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      status: 'staging-local',
      isPermanentCloudStorage: false,
      message:
        file.size > 25 * 1024 * 1024
          ? `PDF (${sizeMb} MB) exceeds the 25 MB Firebase Storage rule limit. Loaded locally in browser for full multi-page extraction — NOT archived in Cloud Storage.`
          : valid.error || 'Invalid PDF file (not uploaded to Cloud Storage).',
    };
  }
  const path = STORAGE_PATHS.privateCataloguePdf(
    sanitizeDocId(catalogueId, 'cat'),
    `${Date.now()}-${file.name}`
  );
  try {
    const res = await uploadPrivateBlobToStorage(path, file, 'application/pdf', onProgress, {
      timeoutMs: options.timeoutMs ?? 20_000,
      signal: options.signal,
    });
    return {
      status: 'uploaded-cloud',
      isPermanentCloudStorage: true,
      storagePath: res.storagePath,
      message:
        'Private supplier PDF permanently archived in Firebase Cloud Storage (strictly private path — no persistent public download URL generated).',
    };
  } catch (err) {
    const info = classifyStorageError(err);
    return {
      status: 'staging-local',
      isPermanentCloudStorage: false,
      message: `Not stored in Firebase Cloud Storage (${info.message}). PDF remains open locally in browser for extraction & cropping.`,
    };
  }
}

export async function uploadTypedProductMedia(
  productId: string,
  role: 'original' | 'thumbnails' | 'preview' | 'lifestyle' | 'textures' | 'closeup' | 'installation',
  file: File,
  onProgress?: (percent: number) => void
): Promise<MediaUploadOutcome> {
  const valid = validateUploadFile(file, 'image');
  if (!valid.valid) {
    return {
      status: 'staging-local',
      isPermanentCloudStorage: false,
      message: valid.error || 'Invalid image file',
    };
  }
  try {
    const { optimized, contentType, ext } = await compressImageAndCreateThumbnail(file, role === 'thumbnails' ? 420 : 1400, 420);
    const path = `products/${sanitizeDocId(productId, 'prod')}/${role}/${Date.now()}.${ext}`;
    const res = await uploadBlobToStorage(path, optimized, contentType, onProgress);
    return {
      status: 'uploaded-cloud',
      isPermanentCloudStorage: true,
      downloadUrl: res.downloadUrl,
      storagePath: res.storagePath,
      message: `Uploaded ${role} media to Firebase Cloud Storage.`,
    };
  } catch (err) {
    const info = classifyStorageError(err);
    return {
      status: 'staging-local',
      isPermanentCloudStorage: false,
      localPreviewUrl: URL.createObjectURL(file),
      message: info.message,
    };
  }
}

/**
 * Generates a lightweight deterministic fingerprint for an image File (name-independent: size + first/last byte sample)
 * to detect duplicate image uploads within a batch or catalogue.
 */
export async function computeFileFingerprint(file: File | Blob): Promise<string> {
  const size = file.size;
  const headBuf = await file.slice(0, 2048).arrayBuffer();
  const tailBuf = await file.slice(Math.max(0, size - 2048), size).arrayBuffer();
  const head = new Uint8Array(headBuf);
  const tail = new Uint8Array(tailBuf);
  let hash = 2166136261;
  for (let i = 0; i < head.length; i++) {
    hash ^= head[i];
    hash = Math.imul(hash, 16777619);
  }
  for (let i = 0; i < tail.length; i++) {
    hash ^= tail[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fp-${size}-${(hash >>> 0).toString(16)}`;
}

// =============================================================================
// 11. Real Firestore Aggregate Statistics for Catalogue Management Dashboard
// =============================================================================
export interface CatalogueDashboardStats {
  totalCatalogues: number;
  publishedCatalogues: number;
  totalProducts: number;
  publishedProducts: number;
  draftProducts: number;
  totalBrands: number;
  totalSuppliers: number | null;
  totalImportJobs: number;
  pendingImports: number;
  unresolvedImportErrors: number;
  syncedAt: string;
}

async function safeCount(q: ReturnType<typeof query> | ReturnType<typeof collection>): Promise<number> {
  const snap = await getCountFromServer(q);
  return snap.data().count;
}

/**
 * Fetches live database-backed catalogue & product counts directly from Cloud Firestore
 * using server-side aggregation (`getCountFromServer`) so KPIs scale accurately past 10,000+ SKUs.
 */
export async function fetchCatalogueDashboardStatsFromFirestore(
  isSuperAdmin: boolean
): Promise<CatalogueDashboardStats> {
  try {
    const [
      totalCatalogues,
      publishedCatalogues,
      totalProducts,
      publishedProducts,
      draftProducts,
      totalBrands,
      totalSuppliers,
      totalImportJobs,
      pendingImports,
      unresolvedImportErrors,
    ] = await Promise.all([
      safeCount(collection(db, 'catalogues')),
      safeCount(query(collection(db, 'catalogues'), where('published', '==', true))),
      safeCount(query(collection(db, 'products'), where('archived', '==', false))),
      safeCount(query(collection(db, 'products'), where('published', '==', true), where('archived', '==', false))),
      safeCount(query(collection(db, 'productDrafts'), where('status', 'in', ['draft', 'approved']))),
      safeCount(query(collection(db, 'brands'), limit(100))),
      isSuperAdmin ? safeCount(collection(db, 'suppliers')) : Promise.resolve(null),
      safeCount(collection(db, 'importJobs')),
      safeCount(query(collection(db, 'importJobs'), where('status', 'in', ['pending', 'processing']))),
      safeCount(query(collection(db, 'importErrors'), where('resolved', '==', false))),
    ]);

    return {
      totalCatalogues,
      publishedCatalogues,
      totalProducts,
      publishedProducts,
      draftProducts,
      totalBrands,
      totalSuppliers,
      totalImportJobs,
      pendingImports,
      unresolvedImportErrors,
      syncedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'catalogues,products,importJobs');
  }
}


import {pricePatch} from '../utils/pricing134';
export async function fillMissingRate(d:ProductDraftRecord,price:number){
 if(!d.id||sanitizeDocId(d.id,'draft')!==d.id)throw Error('Invalid draft ID');
 const ref=doc(db,'productDrafts',d.id);
 return runTransaction(db,async tx=>{
   const snapshot=await tx.get(ref);
   if(!snapshot.exists())throw Error('Draft removed. Check All drafts.');
   const patch=pricePatch(d,snapshot.data() as ProductDraftRecord,price);
   tx.update(ref,{...patch,updatedAt:serverTimestamp()});
   return {...d,...patch};
 });
}

import {checkCurrent,priceChange} from '../utils/compare136';
export async function updateMatchedPrices(items:Product[],next:number,actor:AuditActor){
 if(priceAuth.currentUser?.uid!==actor.uid||actor.role!=='super_admin'||!items.length||items.length>20||new Set(items.map(p=>p.id)).size!==items.length||
   items.some(p=>!p.id||p.id.includes('/')||p.categoryId!==items[0].categoryId||p.unit!==items[0].unit||!priceChange(p,next)))throw Error('Check category, price, MRP and selection.');
 await runTransaction(db,async tx=>{
   const refs=items.map(p=>doc(db,'products',p.id));
   const snaps=await Promise.all(refs.map(r=>tx.get(r)));
   snaps.forEach((s,i)=>{
     if(!s.exists()||!checkCurrent(items[i],s.data() as Product))throw Error('Catalogue changed. Refresh before updating.');
     tx.update(refs[i],{...priceChange(items[i],next)!,updatedAt:serverTimestamp()});
   });
 });
 try{
   await appendAuditLog(actor,'product.bulk_price_adjust','products','batch',
    'Importer '+items.map(p=>p.code+' '+p.price).join(', ')+' to '+next);
   return true;
 }catch{return false}
}
