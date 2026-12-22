import {productGallery} from '../utils/productGallery';
import {
  DocumentSnapshot,
  QueryConstraint,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from './config';
import {
  OperationType,
  buildSearchKeywords,
  clampSingleLine,
  clampString,
  handleFirestoreError,
  sanitizeCropCoordinates,
  sanitizeDocId,
  sanitizeMediaGallery,
  sanitizeSafeUrl,
} from './errorHandler';
import { sanitizePublicProductAttributes } from '../utils/catalogueImportEngine';
import {
  AdminRegistryEntry,
  AdminSettings,
  AuditLog,
  Banner,
  Brand,
  CatalogueDocument,
  Category,
  Collection,
  CustomerRecord,
  EnquiryRecord,
  OrderEnquiry,
  Product,
  ProductCommercial,
  Quotation,
  SavedProject,
  StaffRegistryEntry,
  Subcategory,
  UserRole,
} from '../types';

export interface AuditActor {
  uid: string;
  email: string;
  role: 'super_admin' | 'staff';
}

export interface PaginatedProductsResult {
  items: Product[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}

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

export function docToProduct(id: string, data: Record<string, unknown>): Product {
  const images = Array.isArray(data.images) ? data.images.map(String).filter(Boolean) : [];
  const mainImage = typeof data.mainImage === 'string' && data.mainImage ? data.mainImage : images[0];
  return {
    id,
    code: String(data.code || ''),
    skuLower: typeof data.skuLower === 'string' ? data.skuLower : String(data.code || '').toLowerCase(),
    name: String(data.name || ''),
    nameLower: typeof data.nameLower === 'string' ? data.nameLower : String(data.name || '').toLowerCase(),
    nameHi: String(data.nameHi || data.name || ''),
    categoryId: String(data.categoryId || ''),
    subcategoryId: typeof data.subcategoryId === 'string' ? data.subcategoryId : undefined,
    subcategory: String(data.subcategory || ''),
    brand: String(data.brand || ''),
    collection: String(data.collection || ''),
    catalogueName: typeof data.catalogueName === 'string' ? data.catalogueName : undefined,
    material: String(data.material || ''),
    color: typeof data.color === 'string' ? data.color : undefined,
    design: String(data.design || ''),
    texture: typeof data.texture === 'string' ? data.texture : undefined,
    style: typeof data.style === 'string' ? data.style : undefined,
    price: Number(data.price || 0),
    mrp: typeof data.mrp === 'number' ? data.mrp : undefined,
    discountPercent: typeof data.discountPercent === 'number' ? data.discountPercent : undefined,
    unit: (data.unit as Product['unit']) || 'per roll',
    coverageSqFt: Number(data.coverageSqFt || 1),
    width: typeof data.width === 'string' ? data.width : undefined,
    height: typeof data.height === 'string' ? data.height : undefined,
    thickness: typeof data.thickness === 'string' ? data.thickness : undefined,
    dimensions: String(data.dimensions || ''),
    finish: String(data.finish || ''),
    colors: Array.isArray(data.colors) ? (data.colors as Product['colors']) : [],
    availability: (data.availability as Product['availability']) || 'In Stock',
    featured: Boolean(data.featured),
    trending: Boolean(data.trending),
    isNew: Boolean(data.isNew),
    published: data.published !== false,
    archived: Boolean(data.archived),
    isDemoData: Boolean(data.isDemoData),
    rooms: Array.isArray(data.rooms) ? data.rooms.map(String) : [],
    styleTags: Array.isArray(data.styleTags) ? data.styleTags.map(String) : [],
    description: String(data.description || ''),
    installationInfo: String(data.installationInfo || ''),
    mainImage,
    images: productGallery(images.length ? images : mainImage ? [mainImage] : [], data.mediaGallery as Product['mediaGallery']),
    thumbnailImage: typeof data.thumbnailImage === 'string' ? data.thumbnailImage : mainImage,
    visualizerTextureImage:
      typeof data.visualizerTextureImage === 'string' ? data.visualizerTextureImage : mainImage,
    searchKeywords: Array.isArray(data.searchKeywords) ? data.searchKeywords.map(String) : [],
    attributes:
      data.attributes && typeof data.attributes === 'object'
        ? (data.attributes as Record<string, string | number | boolean>)
        : undefined,
    supplierSku: typeof data.supplierSku === 'string' ? data.supplierSku : undefined,
    sourceCatalogueId: typeof data.sourceCatalogueId === 'string' ? data.sourceCatalogueId : undefined,
    sourcePageNumber: typeof data.sourcePageNumber === 'number' ? data.sourcePageNumber : undefined,
    cropCoordinates:
      data.cropCoordinates && typeof data.cropCoordinates === 'object'
        ? (data.cropCoordinates as Product['cropCoordinates'])
        : undefined,
    mediaGallery:
      data.mediaGallery && typeof data.mediaGallery === 'object'
        ? (data.mediaGallery as Product['mediaGallery'])
        : undefined,
    imageFingerprint: typeof data.imageFingerprint === 'string' ? data.imageFingerprint : undefined,
    rightsConfirmed: typeof data.rightsConfirmed === 'boolean' ? data.rightsConfirmed : undefined,
    createdAt: toIsoDate(data.createdAt),
    updatedAt: toIsoDate(data.updatedAt),
  };
}

export function buildFirestoreProductPayload(
  product: Omit<Product, 'createdAt' | 'updatedAt'> & { id: string },
  isCreate: boolean
): Record<string, unknown> {
  const safeImages = (product.images || [])
    .map((u) => sanitizeSafeUrl(u, 600))
    .filter(Boolean)
    .slice(0, 10);
  const safeMain = sanitizeSafeUrl(product.mainImage || safeImages[0], 600);
  const safeThumb = sanitizeSafeUrl(product.thumbnailImage || safeMain, 600);
  const safeViz = sanitizeSafeUrl(product.visualizerTextureImage || safeMain, 600);

  const code = clampSingleLine(product.code, 40) || `WD-${Date.now().toString().slice(-5)}`;
  const name = clampSingleLine(product.name, 180) || 'Untitled Product';
  const primaryColor = product.color || product.colors?.[0]?.name || '';
  const mrp =
    typeof product.mrp === 'number' && product.mrp >= product.price
      ? Math.min(product.mrp, 10000000)
      : Math.round(product.price * 1.15);
  const discountPercent =
    typeof product.discountPercent === 'number'
      ? Math.max(0, Math.min(95, Math.round(product.discountPercent)))
      : mrp > product.price
        ? Math.min(95, Math.round(((mrp - product.price) / mrp) * 100))
        : 0;

  const keywords = buildSearchKeywords([
    code,
    name,
    product.nameHi,
    product.categoryId,
    product.subcategory,
    product.brand,
    product.collection,
    product.catalogueName,
    product.material,
    primaryColor,
    product.design,
    product.texture,
    product.style,
    ...(product.rooms || []),
    ...(product.styleTags || []),
  ]);

  const cleanColors = (product.colors || [])
    .slice(0, 12)
    .map((c) => {
      const cName = clampSingleLine(c?.name, 60);
      if (!cName) return null;
      const rawHex = typeof c?.hex === 'string' ? c.hex.trim() : '';
      const hex = /^#[0-9A-Fa-f]{6}$/.test(rawHex) ? rawHex : '#E8E2D8';
      const safeColorImg = typeof c?.image === 'string' ? sanitizeSafeUrl(c.image, 600) : '';
      return safeColorImg ? { name: cName, hex, image: safeColorImg } : { name: cName, hex };
    })
    .filter((c): c is { name: string; hex: string; image?: string } => c !== null);

  const payload: Record<string, unknown> = {
    id: product.id,
    code,
    skuLower: code.toLowerCase(),
    name,
    nameLower: name.toLowerCase(),
    nameHi: clampSingleLine(product.nameHi || name, 200),
    categoryId: sanitizeDocId(product.categoryId, 'cat'),
    subcategory: clampSingleLine(product.subcategory, 100),
    brand: clampSingleLine(product.brand, 100),
    collection: clampSingleLine(product.collection, 120),
    description: clampString(product.description, 2000),
    material: clampSingleLine(product.material, 140) || 'Architectural Finish',
    color: clampSingleLine(primaryColor, 80),
    colors: cleanColors,
    design: clampSingleLine(product.design, 120),
    texture: clampSingleLine(product.texture || product.finish, 100),
    style: clampSingleLine(product.style || product.styleTags?.[0] || '', 100),
    styleTags: (product.styleTags || []).map((s) => clampSingleLine(s, 60)).filter(Boolean).slice(0, 12),
    rooms: (product.rooms || []).map((r) => clampSingleLine(r, 60)).filter(Boolean).slice(0, 10),
    dimensions: clampSingleLine(product.dimensions, 120),
    finish: clampSingleLine(product.finish, 100),
    coverageSqFt: Math.max(0.1, Math.min(10000, Number(product.coverageSqFt) || 1)),
    unit: product.unit || 'per roll',
    price: Math.max(1, Math.min(10000000, Number(product.price) || 1)),
    mrp,
    discountPercent,
    availability: product.availability || 'In Stock',
    mainImage: safeMain,
    images: safeImages.length > 0 ? safeImages : safeMain ? [safeMain] : [],
    thumbnailImage: safeThumb,
    visualizerTextureImage: safeViz,
    installationInfo: clampString(product.installationInfo, 1500),
    featured: Boolean(product.featured),
    trending: Boolean(product.trending),
    isNew: Boolean(product.isNew),
    published: product.published !== false,
    archived: Boolean(product.archived),
    searchKeywords: keywords,
    updatedAt: serverTimestamp(),
  };

  if (product.subcategoryId) payload.subcategoryId = clampSingleLine(product.subcategoryId, 80);
  if (product.catalogueName) payload.catalogueName = clampSingleLine(product.catalogueName, 120);
  if (product.width) payload.width = clampSingleLine(product.width, 60);
  if (product.height) payload.height = clampSingleLine(product.height, 60);
  if (product.thickness) payload.thickness = clampSingleLine(product.thickness, 60);
  const cleanAttributes = sanitizePublicProductAttributes(product.attributes);
  if (cleanAttributes) {
    payload.attributes = cleanAttributes;
  }
  if (product.supplierSku) payload.supplierSku = clampSingleLine(product.supplierSku, 60);
  if (product.sourceCatalogueId) payload.sourceCatalogueId = clampSingleLine(product.sourceCatalogueId, 80);
  if (typeof product.sourcePageNumber === 'number' && product.sourcePageNumber >= 0) {
    payload.sourcePageNumber = Math.min(5000, Math.round(product.sourcePageNumber));
  }
  const cleanCrop = sanitizeCropCoordinates(product.cropCoordinates);
  if (cleanCrop) payload.cropCoordinates = cleanCrop;
  const cleanGallery = sanitizeMediaGallery(product.mediaGallery as Record<string, unknown> | undefined);
  if (cleanGallery) payload.mediaGallery = cleanGallery;
  if (product.imageFingerprint) payload.imageFingerprint = clampSingleLine(product.imageFingerprint, 120);
  if (typeof product.rightsConfirmed === 'boolean') payload.rightsConfirmed = product.rightsConfirmed;
  if (isCreate) {
    payload.isDemoData = Boolean(product.isDemoData);
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

// ============================================================================
// Audit Logging (Immutable Append-Only)
// ============================================================================
export async function appendAuditLog(
  actor: AuditActor,
  action: string,
  entityType: string,
  entityId: string,
  summary: string
): Promise<void> {
  const id = `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const path = `auditLogs/${id}`;
  try {
    await setDoc(doc(db, 'auditLogs', id), {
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
  } catch (error) {
    // Log audit failures without blocking primary admin UX if non-critical
    console.warn('Audit log write skipped:', path, error);
  }
}

export async function fetchAuditLogs(maxCount = 50): Promise<AuditLog[]> {
  try {
    const q = query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        actorUid: String(data.actorUid || ''),
        actorEmail: String(data.actorEmail || ''),
        actorRole: (data.actorRole as AuditLog['actorRole']) || 'super_admin',
        action: String(data.action || ''),
        entityType: String(data.entityType || ''),
        entityId: String(data.entityId || ''),
        summary: String(data.summary || ''),
        createdAt: toIsoDateTime(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'auditLogs');
  }
}

// ============================================================================
// Public Catalogue Reads (Indexed + Cursor Paginated)
// ============================================================================
export async function fetchPublishedProductsPage(options: {
  categoryId?: string;
  sortBy?: 'newest' | 'price-asc' | 'price-desc' | 'featured';
  pageSize?: number;
  cursor?: DocumentSnapshot | null;
}): Promise<PaginatedProductsResult> {
  const pageSize = Math.min(options.pageSize || 24, 50);
  const constraints: QueryConstraint[] = [
    where('published', '==', true),
    where('archived', '==', false),
  ];

  if (options.categoryId && options.categoryId !== 'all-products') {
    constraints.push(where('categoryId', '==', options.categoryId));
  }

  if (options.sortBy === 'price-asc') {
    constraints.push(orderBy('price', 'asc'));
  } else if (options.sortBy === 'price-desc') {
    constraints.push(orderBy('price', 'desc'));
  } else {
    constraints.push(orderBy('createdAt', 'desc'));
  }

  if (options.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'products'), ...constraints));
    const docs = snap.docs;
    const hasMore = docs.length > pageSize;
    const sliced = hasMore ? docs.slice(0, pageSize) : docs;
    return {
      items: sliced.map((d) => docToProduct(d.id, d.data() as Record<string, unknown>)),
      lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    // Fallback without orderBy if composite index hasn't finished building yet
    try {
      const fallbackConstraints: QueryConstraint[] = [
        where('published', '==', true),
        where('archived', '==', false),
      ];
      if (options.categoryId && options.categoryId !== 'all-products') {
        fallbackConstraints.push(where('categoryId', '==', options.categoryId));
      }
      if (options.cursor) {
        fallbackConstraints.push(startAfter(options.cursor));
      }
      fallbackConstraints.push(limit(pageSize + 1));
      const snap = await getDocs(query(collection(db, 'products'), ...fallbackConstraints));
      const docs = snap.docs;
      const hasMore = docs.length > pageSize;
      const sliced = hasMore ? docs.slice(0, pageSize) : docs;
      return {
        items: sliced.map((d) => docToProduct(d.id, d.data() as Record<string, unknown>)),
        lastDoc: sliced.length > 0 ? sliced[sliced.length - 1] : null,
        hasMore,
      };
    } catch (innerError) {
      handleFirestoreError(innerError, OperationType.LIST, 'products');
    }
  }
}

export async function fetchPublishedProductsByCategory(
  categoryId: string,
  maxCount = 50
): Promise<Product[]> {
  if (!categoryId || categoryId === 'all-products') return [];
  const safeLimit = Math.min(maxCount, 50);
  try {
    const q = query(
      collection(db, 'products'),
      where('published', '==', true),
      where('archived', '==', false),
      where('categoryId', '==', categoryId),
      limit(safeLimit)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => docToProduct(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'products');
  }
}

export async function fetchAllProductsForAdmin(maxCount = 200): Promise<Product[]> {
  try {
    const q = query(collection(db, 'products'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => docToProduct(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'products');
  }
}

export async function fetchCategoriesFromFirestore(): Promise<Category[]> {
  try {
    const q = query(collection(db, 'categories'), where('sortOrder', '>=', 0), orderBy('sortOrder', 'asc'), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        slug: String(data.slug || d.id),
        name: String(data.name || ''),
        nameHi: String(data.nameHi || data.name || ''),
        shortDesc: String(data.shortDesc || ''),
        iconImage: String(data.iconImage || ''),
        sortOrder: Number(data.sortOrder ?? 99),
        isDemoData: Boolean(data.isDemoData),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'categories');
  }
}

export async function fetchSubcategoriesFromFirestore(): Promise<Subcategory[]> {
  try {
    const q = query(collection(db, 'subcategories'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        categoryId: String(data.categoryId || ''),
        name: String(data.name || ''),
        isDemoData: Boolean(data.isDemoData),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subcategories');
  }
}

export async function fetchBrandsFromFirestore(): Promise<Brand[]> {
  try {
    const q = query(collection(db, 'brands'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        name: String(data.name || ''),
        origin: String(data.origin || 'India'),
        specialty: String(data.specialty || ''),
        logoImage: typeof data.logoImage === 'string' ? data.logoImage : undefined,
        isDemoData: Boolean(data.isDemoData),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'brands');
  }
}

export async function fetchCollectionsFromFirestore(): Promise<Collection[]> {
  try {
    const q = query(collection(db, 'collections'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        name: String(data.name || ''),
        season: String(data.season || ''),
        description: String(data.description || ''),
        coverImage: String(data.coverImage || ''),
        isDemoData: Boolean(data.isDemoData),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'collections');
  }
}

export async function fetchBannersFromFirestore(includeInactive = false): Promise<Banner[]> {
  try {
    const q = includeInactive
      ? query(collection(db, 'banners'), limit(30))
      : query(collection(db, 'banners'), where('active', '==', true), limit(20));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          eyebrow: typeof data.eyebrow === 'string' ? data.eyebrow : undefined,
          headline: String(data.headline || ''),
          sub: typeof data.sub === 'string' ? data.sub : undefined,
          image: String(data.image || ''),
          targetCategory: typeof data.targetCategory === 'string' ? data.targetCategory : undefined,
          sortOrder: Number(data.sortOrder ?? 0),
          active: Boolean(data.active),
          isDemoData: Boolean(data.isDemoData),
          createdAt: toIsoDate(data.createdAt),
        };
      })
      .sort((a, b) => a.sortOrder - b.sortOrder);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'banners');
  }
}

export async function fetchCataloguesFromFirestore(includeDrafts = false): Promise<CatalogueDocument[]> {
  try {
    const q = includeDrafts
      ? query(collection(db, 'catalogues'), limit(50))
      : query(collection(db, 'catalogues'), where('published', '==', true), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        title: String(data.title || ''),
        categoryId: typeof data.categoryId === 'string' ? data.categoryId : undefined,
        collectionName: typeof data.collectionName === 'string' ? data.collectionName : undefined,
        brand: typeof data.brand === 'string' ? data.brand : undefined,
        supplierId: typeof data.supplierId === 'string' ? data.supplierId : undefined,
        year: typeof data.year === 'string' ? data.year : undefined,
        skuPrefix: typeof data.skuPrefix === 'string' ? data.skuPrefix : undefined,
        coverImage: typeof data.coverImage === 'string' ? data.coverImage : undefined,
        pdfUrl: typeof data.pdfUrl === 'string' ? data.pdfUrl : undefined,
        sourcePdfStoragePath: typeof data.sourcePdfStoragePath === 'string' ? data.sourcePdfStoragePath : undefined,
        pageCount: typeof data.pageCount === 'number' ? data.pageCount : undefined,
        productCount: typeof data.productCount === 'number' ? data.productCount : undefined,
        published: Boolean(data.published),
        isPublicPdf: Boolean(data.isPublicPdf),
        rightsConfirmed: Boolean(data.rightsConfirmed),
        status: (data.status as CatalogueDocument['status']) || (data.published ? 'active' : 'draft'),
        defaultMaterial: typeof data.defaultMaterial === 'string' ? data.defaultMaterial : undefined,
        defaultDimensions: typeof data.defaultDimensions === 'string' ? data.defaultDimensions : undefined,
        defaultUnit: typeof data.defaultUnit === 'string' ? (data.defaultUnit as CatalogueDocument['defaultUnit']) : undefined,
        defaultSellingPrice: typeof data.defaultSellingPrice === 'number' ? data.defaultSellingPrice : undefined,
        isDemoData: Boolean(data.isDemoData),
        createdAt: toIsoDate(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'catalogues');
  }
}

export async function fetchPublicAppSettings(): Promise<AdminSettings | null> {
  try {
    const snap = await getDoc(doc(db, 'appSettings', 'public'));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      brandName: String(data.brandName || 'WALLDECOR99'),
      tagline: String(data.tagline || 'Style Your Space'),
      whatsappNumber: String(data.whatsappNumber || '919876543210'),
      supportEmail: String(data.supportEmail || 'concierge@walldecor99.com'),
      defaultGstPercent: Number(data.defaultGstPercent ?? 18),
      defaultInstallationPercent: Number(data.defaultInstallationPercent ?? 12),
      currencySymbol: String(data.currencySymbol || '₹'),
      showSampleDataBanner: Boolean(data.showSampleDataBanner),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'appSettings/public');
  }
}

// ============================================================================
// Admin Product, Commercial, Taxonomy, Banner, Catalogue, Settings Writes
// ============================================================================
export async function createProductInFirestore(
  product: Omit<Product, 'id' | 'createdAt'>,
  actor: AuditActor
): Promise<Product> {
  const id = sanitizeDocId(`prod-${product.code || Date.now()}`, 'prod');
  const path = `products/${id}`;
  const payload = buildFirestoreProductPayload({ ...product, id }, true);
  try {
    await setDoc(doc(db, 'products', id), payload);
    await appendAuditLog(actor, 'product.create', 'products', id, `Created product ${product.code} (${product.name})`);
    return docToProduct(id, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProductInFirestore(product: Product, actor: AuditActor): Promise<void> {
  const path = `products/${product.id}`;
  const payload = buildFirestoreProductPayload(product, false);
  // Staff role uses a narrower update field whitelist in firestore.rules
  const updateBody =
    actor.role === 'staff'
      ? {
          name: payload.name,
          nameLower: payload.nameLower,
          nameHi: payload.nameHi,
          description: payload.description,
          availability: payload.availability,
          mainImage: payload.mainImage,
          images: payload.images,
          thumbnailImage: payload.thumbnailImage,
          visualizerTextureImage: payload.visualizerTextureImage,
          installationInfo: payload.installationInfo,
          published: payload.published,
          archived: payload.archived,
          searchKeywords: payload.searchKeywords,
          ...(payload.attributes ? { attributes: payload.attributes } : {}),
          updatedAt: serverTimestamp(),
        }
      : (() => {
          const copy = { ...payload };
          delete copy.id;
          delete copy.createdAt;
          delete copy.isDemoData;
          return copy;
        })();

  try {
    await updateDoc(doc(db, 'products', product.id), updateBody);
    await appendAuditLog(actor, 'product.update', 'products', product.id, `Updated product ${product.code}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function softArchiveProductInFirestore(
  productId: string,
  code: string,
  archived: boolean,
  actor: AuditActor
): Promise<void> {
  const path = `products/${productId}`;
  try {
    await updateDoc(doc(db, 'products', productId), {
      archived,
      published: !archived,
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(
      actor,
      archived ? 'product.archive' : 'product.restore',
      'products',
      productId,
      `${archived ? 'Archived' : 'Restored'} product ${code}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProductPermanentlyInFirestore(
  productId: string,
  code: string,
  actor: AuditActor
): Promise<void> {
  const path = `products/${productId}`;
  try {
    await deleteDoc(doc(db, 'products', productId));
    await appendAuditLog(actor, 'product.delete', 'products', productId, `Permanently deleted product ${code}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function bulkAdjustPricesInFirestore(
  productsToUpdate: Product[],
  percentDelta: number,
  actor: AuditActor
): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const p of productsToUpdate.slice(0, 450)) {
      const adjusted = Math.max(10, Math.round(p.price * (1 + percentDelta / 100)));
      batch.update(doc(db, 'products', p.id), {
        price: adjusted,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    await appendAuditLog(
      actor,
      'product.bulk_price_adjust',
      'products',
      'batch',
      `Adjusted prices by ${percentDelta > 0 ? '+' : ''}${percentDelta}% across ${productsToUpdate.length} SKUs`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'products');
  }
}

// Confidential Product Commercials (Super Admin ONLY)
export async function fetchProductCommercial(productId: string): Promise<ProductCommercial | null> {
  const path = `productCommercials/${productId}`;
  try {
    const snap = await getDoc(doc(db, 'productCommercials', productId));
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    return {
      productId,
      supplierName: String(d.supplierName || ''),
      supplierCode: typeof d.supplierCode === 'string' ? d.supplierCode : undefined,
      supplierContact: typeof d.supplierContact === 'string' ? d.supplierContact : undefined,
      purchasePrice: Number(d.purchasePrice || 0),
      profitMarginPercent: typeof d.profitMarginPercent === 'number' ? d.profitMarginPercent : undefined,
      minOrderQty: typeof d.minOrderQty === 'number' ? d.minOrderQty : undefined,
      internalNotes: typeof d.internalNotes === 'string' ? d.internalNotes : undefined,
      updatedAt: toIsoDate(d.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveProductCommercial(
  commercial: ProductCommercial,
  actor: AuditActor
): Promise<void> {
  const path = `productCommercials/${commercial.productId}`;
  const payload: Record<string, unknown> = {
    productId: commercial.productId,
    supplierName: clampString(commercial.supplierName, 140) || 'Primary Supplier',
    purchasePrice: Math.max(0, Math.min(10000000, Number(commercial.purchasePrice) || 0)),
    updatedAt: serverTimestamp(),
  };
  if (commercial.supplierCode) payload.supplierCode = clampString(commercial.supplierCode, 60);
  if (commercial.supplierContact) payload.supplierContact = clampString(commercial.supplierContact, 120);
  if (typeof commercial.profitMarginPercent === 'number') {
    payload.profitMarginPercent = Math.max(-100, Math.min(1000, commercial.profitMarginPercent));
  }
  if (typeof commercial.minOrderQty === 'number') {
    payload.minOrderQty = Math.max(0, Math.min(100000, commercial.minOrderQty));
  }
  if (commercial.internalNotes) payload.internalNotes = clampString(commercial.internalNotes, 1000);

  try {
    await setDoc(doc(db, 'productCommercials', commercial.productId), payload);
    await appendAuditLog(
      actor,
      'commercial.upsert',
      'productCommercials',
      commercial.productId,
      `Updated confidential supplier/margin record for ${commercial.productId}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Taxonomy & Editorial CRUD
export async function saveCategoryInFirestore(cat: Category, actor: AuditActor): Promise<void> {
  const path = `categories/${cat.id}`;
  try {
    await setDoc(doc(db, 'categories', cat.id), {
      id: cat.id,
      slug: clampString(cat.slug || cat.id, 80),
      name: clampString(cat.name, 80),
      nameHi: clampString(cat.nameHi || cat.name, 100),
      shortDesc: clampString(cat.shortDesc, 240),
      iconImage: sanitizeSafeUrl(cat.iconImage, 600),
      sortOrder: Math.max(0, Math.min(1000, Number(cat.sortOrder) || 0)),
      isDemoData: Boolean(cat.isDemoData),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(actor, 'category.upsert', 'categories', cat.id, `Saved category ${cat.name}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCategoryInFirestore(id: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'categories', id));
    await appendAuditLog(actor, 'category.delete', 'categories', id, `Deleted category ${id}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `categories/${id}`);
  }
}

export async function saveSubcategoryInFirestore(sub: Subcategory, actor: AuditActor): Promise<void> {
  const path = `subcategories/${sub.id}`;
  try {
    await setDoc(doc(db, 'subcategories', sub.id), {
      id: sub.id,
      categoryId: sub.categoryId,
      name: clampString(sub.name, 100),
      isDemoData: Boolean(sub.isDemoData),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(actor, 'subcategory.create', 'subcategories', sub.id, `Saved subcategory ${sub.name}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSubcategoryInFirestore(id: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'subcategories', id));
    await appendAuditLog(actor, 'subcategory.delete', 'subcategories', id, `Deleted subcategory ${id}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `subcategories/${id}`);
  }
}

export async function saveBrandInFirestore(brand: Brand, actor: AuditActor): Promise<void> {
  const path = `brands/${brand.id}`;
  try {
    await setDoc(doc(db, 'brands', brand.id), {
      id: brand.id,
      name: clampString(brand.name, 100),
      origin: clampString(brand.origin, 80) || 'India',
      specialty: clampString(brand.specialty, 180),
      ...(brand.logoImage ? { logoImage: sanitizeSafeUrl(brand.logoImage, 600) } : {}),
      isDemoData: Boolean(brand.isDemoData),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(actor, 'brand.create', 'brands', brand.id, `Saved brand ${brand.name}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteBrandInFirestore(id: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'brands', id));
    await appendAuditLog(actor, 'brand.delete', 'brands', id, `Deleted brand ${id}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `brands/${id}`);
  }
}

export async function saveCollectionInFirestore(col: Collection, actor: AuditActor): Promise<void> {
  const path = `collections/${col.id}`;
  try {
    await setDoc(doc(db, 'collections', col.id), {
      id: col.id,
      name: clampString(col.name, 120),
      season: clampString(col.season, 80) || '2026',
      description: clampString(col.description, 400),
      coverImage: sanitizeSafeUrl(col.coverImage, 600),
      isDemoData: Boolean(col.isDemoData),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(actor, 'collection.create', 'collections', col.id, `Saved collection ${col.name}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCollectionInFirestore(id: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'collections', id));
    await appendAuditLog(actor, 'collection.delete', 'collections', id, `Deleted collection ${id}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `collections/${id}`);
  }
}

export async function saveBannerInFirestore(banner: Banner, actor: AuditActor): Promise<void> {
  const path = `banners/${banner.id}`;
  const ref = doc(db, 'banners', banner.id);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        eyebrow: clampString(banner.eyebrow, 100),
        headline: clampString(banner.headline, 120),
        sub: clampString(banner.sub, 200),
        image: sanitizeSafeUrl(banner.image, 600),
        targetCategory: clampString(banner.targetCategory, 80),
        sortOrder: Math.max(0, Math.min(100, Number(banner.sortOrder) || 0)),
        active: Boolean(banner.active),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: banner.id,
        eyebrow: clampString(banner.eyebrow, 100),
        headline: clampString(banner.headline, 120),
        sub: clampString(banner.sub, 200),
        image: sanitizeSafeUrl(banner.image, 600),
        targetCategory: clampString(banner.targetCategory, 80),
        sortOrder: Math.max(0, Math.min(100, Number(banner.sortOrder) || 0)),
        active: Boolean(banner.active),
        isDemoData: Boolean(banner.isDemoData),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await appendAuditLog(actor, 'banner.upsert', 'banners', banner.id, `Saved banner "${banner.headline}"`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteBannerInFirestore(id: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'banners', id));
    await appendAuditLog(actor, 'banner.delete', 'banners', id, `Deleted banner ${id}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `banners/${id}`);
  }
}

export async function saveCatalogueDocInFirestore(catDoc: CatalogueDocument, actor: AuditActor): Promise<void> {
  const path = `catalogues/${catDoc.id}`;
  const ref = doc(db, 'catalogues', catDoc.id);
  const common: Record<string, unknown> = {
    title: clampString(catDoc.title, 140),
    categoryId: clampString(catDoc.categoryId, 80),
    collectionName: clampString(catDoc.collectionName, 120),
    coverImage: sanitizeSafeUrl(catDoc.coverImage, 600),
    // Only expose public PDF URL if explicitly marked public AND rights are confirmed
    pdfUrl: catDoc.isPublicPdf && catDoc.rightsConfirmed ? sanitizeSafeUrl(catDoc.pdfUrl, 600) : '',
    pageCount: Math.max(0, Math.min(2000, Number(catDoc.pageCount) || 0)),
    published: Boolean(catDoc.published),
    isPublicPdf: Boolean(catDoc.isPublicPdf && catDoc.rightsConfirmed),
    rightsConfirmed: Boolean(catDoc.rightsConfirmed),
    status: catDoc.status || (catDoc.published ? 'active' : 'draft'),
    updatedAt: serverTimestamp(),
  };
  if (catDoc.brand) common.brand = clampString(catDoc.brand, 100);
  if (catDoc.supplierId) common.supplierId = clampString(catDoc.supplierId, 128);
  if (catDoc.year) common.year = clampString(catDoc.year, 20);
  if (catDoc.skuPrefix) common.skuPrefix = clampString(catDoc.skuPrefix, 12);
  if (catDoc.sourcePdfStoragePath) common.sourcePdfStoragePath = clampString(catDoc.sourcePdfStoragePath, 400);
  if (typeof catDoc.productCount === 'number') common.productCount = Math.max(0, Math.min(50000, Math.round(catDoc.productCount)));
  if (catDoc.defaultMaterial) common.defaultMaterial = clampString(catDoc.defaultMaterial, 120);
  if (catDoc.defaultDimensions) common.defaultDimensions = clampString(catDoc.defaultDimensions, 120);
  if (catDoc.defaultUnit) common.defaultUnit = catDoc.defaultUnit;
  if (typeof catDoc.defaultSellingPrice === 'number' && catDoc.defaultSellingPrice >= 0) {
    common.defaultSellingPrice = Math.min(10000000, catDoc.defaultSellingPrice);
  }

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, common);
    } else {
      await setDoc(ref, {
        id: catDoc.id,
        ...common,
        isDemoData: Boolean(catDoc.isDemoData),
        createdAt: serverTimestamp(),
      });
    }
    await appendAuditLog(actor, 'catalogue.upsert', 'catalogues', catDoc.id, `Saved catalogue "${catDoc.title}"`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCatalogueDocInFirestore(id: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'catalogues', id));
    await appendAuditLog(actor, 'catalogue.delete', 'catalogues', id, `Deleted catalogue ${id}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `catalogues/${id}`);
  }
}

export async function savePublicAppSettings(settings: AdminSettings, actor: AuditActor): Promise<void> {
  const path = 'appSettings/public';
  try {
    await setDoc(doc(db, 'appSettings', 'public'), {
      brandName: clampString(settings.brandName, 80) || 'WALLDECOR99',
      tagline: clampString(settings.tagline, 120),
      whatsappNumber: clampString(settings.whatsappNumber, 24) || '919876543210',
      supportEmail: clampString(settings.supportEmail, 160),
      defaultGstPercent: Math.max(0, Math.min(50, Number(settings.defaultGstPercent) || 0)),
      defaultInstallationPercent: Math.max(0, Math.min(50, Number(settings.defaultInstallationPercent) || 0)),
      currencySymbol: clampString(settings.currencySymbol, 8) || '₹',
      showSampleDataBanner: Boolean(settings.showSampleDataBanner),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(actor, 'settings.update', 'appSettings', 'public', 'Updated global application settings');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// Customer Private Subcollections (Wishlist, Recently Viewed, Personal Projects)
// ============================================================================
export async function fetchUserWishlist(uid: string): Promise<string[]> {
  const path = `users/${uid}/wishlist`;
  try {
    const q = query(collection(db, 'users', uid, 'wishlist'), where('userId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => String(d.data().productId || d.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function setUserWishlistItem(uid: string, productId: string, saved: boolean): Promise<void> {
  const path = `users/${uid}/wishlist/${productId}`;
  const ref = doc(db, 'users', uid, 'wishlist', productId);
  try {
    if (saved) {
      // Firestore rules enforce allow update: if false on wishlist items; skip if already exists
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          productId,
          userId: uid,
          createdAt: serverTimestamp(),
        });
      }
    } else {
      await deleteDoc(ref);
    }
  } catch (error) {
    handleFirestoreError(error, saved ? OperationType.CREATE : OperationType.DELETE, path);
  }
}

export async function fetchUserRecentlyViewed(uid: string): Promise<string[]> {
  const path = `users/${uid}/recentlyViewed`;
  try {
    const q = query(collection(db, 'users', uid, 'recentlyViewed'), where('userId', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        productId: String(d.data().productId || d.id),
        viewedAt: toIsoDateTime(d.data().viewedAt),
      }))
      .sort((a, b) => b.viewedAt.localeCompare(a.viewedAt))
      .map((item) => item.productId)
      .slice(0, 12);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordUserRecentlyViewed(uid: string, productId: string): Promise<void> {
  const path = `users/${uid}/recentlyViewed/${productId}`;
  const ref = doc(db, 'users', uid, 'recentlyViewed', productId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { viewedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        productId,
        userId: uid,
        viewedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// Customer & Operations Collections (Projects, Quotations, Orders, Enquiries)
// ============================================================================
function docToProject(id: string, data: Record<string, unknown>): SavedProject {
  return {
    id,
    userId: typeof data.userId === 'string' ? data.userId : undefined,
    title: String(data.title || ''),
    roomType: String(data.roomType || 'Living Room'),
    productId: typeof data.productId === 'string' ? data.productId : undefined,
    productName: typeof data.productName === 'string' ? data.productName : undefined,
    selectedWallpaperId: typeof data.selectedWallpaperId === 'string' ? data.selectedWallpaperId : undefined,
    selectedWallPanelId: typeof data.selectedWallPanelId === 'string' ? data.selectedWallPanelId : undefined,
    selectedFlooringId: typeof data.selectedFlooringId === 'string' ? data.selectedFlooringId : undefined,
    combinationId: typeof data.combinationId === 'string' ? data.combinationId : undefined,
    roomPhotoUrl: typeof data.roomPhotoUrl === 'string' ? data.roomPhotoUrl : undefined,
    aiPreviewStatus: (data.aiPreviewStatus as SavedProject['aiPreviewStatus']) || 'none',
    widthFt: Number(data.widthFt || 10),
    heightFt: Number(data.heightFt || 10),
    deductionsSqFt: Number(data.deductionsSqFt || 0),
    wastagePercent: Number(data.wastagePercent || 10),
    netAreaSqFt: Number(data.netAreaSqFt || 100),
    unitsRequired: Number(data.unitsRequired || 1),
    unitLabel: (data.unitLabel as SavedProject['unitLabel']) || 'per roll',
    estimatedMaterialCost: Number(data.estimatedMaterialCost || 0),
    notes: String(data.notes || ''),
    createdAt: toIsoDate(data.createdAt),
    updatedAt: toIsoDate(data.updatedAt),
  };
}

export async function fetchUserProjects(uid: string): Promise<SavedProject[]> {
  const path = `users/${uid}/projects`;
  try {
    const q = query(collection(db, 'users', uid, 'projects'), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => docToProject(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveProjectInFirestore(uid: string, project: SavedProject): Promise<void> {
  const id = sanitizeDocId(project.id, 'proj');
  const payload: Record<string, unknown> = {
    id,
    userId: uid,
    title: clampString(project.title, 140) || 'Untitled Room Project',
    roomType: clampString(project.roomType, 60) || 'Living Room',
    widthFt: Math.max(0.1, Math.min(1000, Number(project.widthFt) || 10)),
    heightFt: Math.max(0.1, Math.min(1000, Number(project.heightFt) || 10)),
    deductionsSqFt: Math.max(0, Math.min(50000, Number(project.deductionsSqFt) || 0)),
    wastagePercent: Math.max(0, Math.min(100, Number(project.wastagePercent) || 0)),
    netAreaSqFt: Math.max(0, Math.min(1000000, Number(project.netAreaSqFt) || 0)),
    unitsRequired: Math.max(0, Math.min(100000, Number(project.unitsRequired) || 0)),
    unitLabel: project.unitLabel || 'per roll',
    estimatedMaterialCost: Math.max(0, Math.min(100000000, Number(project.estimatedMaterialCost) || 0)),
    notes: clampString(project.notes, 1000),
    aiPreviewStatus: project.aiPreviewStatus || 'none',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (project.productId) payload.productId = clampString(project.productId, 128);
  if (project.productName) payload.productName = clampString(project.productName, 180);
  if (project.selectedWallpaperId) payload.selectedWallpaperId = clampString(project.selectedWallpaperId, 128);
  if (project.selectedWallPanelId) payload.selectedWallPanelId = clampString(project.selectedWallPanelId, 128);
  if (project.selectedFlooringId) payload.selectedFlooringId = clampString(project.selectedFlooringId, 128);
  if (project.combinationId) payload.combinationId = clampString(project.combinationId, 128);
  const safePhoto = sanitizeSafeUrl(project.roomPhotoUrl, 600);
  if (safePhoto) payload.roomPhotoUrl = safePhoto;

  const userPath = `users/${uid}/projects/${id}`;
  const userProjRef = doc(db, 'users', uid, 'projects', id);
  const rootProjRef = doc(db, 'projects', id);
  const updatePayload = { ...payload };
  delete updatePayload.createdAt;
  try {
    const existingUserProj = await getDoc(userProjRef);
    if (existingUserProj.exists()) {
      await updateDoc(userProjRef, updatePayload);
    } else {
      await setDoc(userProjRef, payload);
    }
    // Mirror into top-level projects collection for customer/admin reporting
    const existingRootProj = await getDoc(rootProjRef);
    if (existingRootProj.exists()) {
      await updateDoc(rootProjRef, updatePayload);
    } else {
      await setDoc(rootProjRef, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function deleteProjectInFirestore(uid: string, projectId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', projectId));
    await deleteDoc(doc(db, 'projects', projectId)).catch(() => {
      // Top-level mirror may not exist for older projects
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/projects/${projectId}`);
  }
}

export async function fetchQuotationsFromFirestore(uid: string, role: UserRole): Promise<Quotation[]> {
  try {
    const q =
      role === 'super_admin' || role === 'staff'
        ? query(collection(db, 'quotations'), limit(100))
        : query(collection(db, 'quotations'), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        userId: typeof data.userId === 'string' ? data.userId : undefined,
        quoteNumber: String(data.quoteNumber || d.id),
        customerName: String(data.customerName || ''),
        customerPhone: String(data.customerPhone || ''),
        projectTitle: String(data.projectTitle || ''),
        projectAddress: String(data.projectAddress || ''),
        items: Array.isArray(data.items) ? (data.items as Quotation['items']) : [],
        includeInstallation: Boolean(data.includeInstallation),
        installationRatePercent: Number(data.installationRatePercent || 0),
        gstPercent: Number(data.gstPercent ?? 18),
        discountPercent: Number(data.discountPercent || 0),
        subtotal: Number(data.subtotal || 0),
        installationCost: Number(data.installationCost || 0),
        gstAmount: Number(data.gstAmount || 0),
        grandTotal: Number(data.grandTotal || 0),
        status: (data.status as Quotation['status']) || 'Draft',
        createdAt: toIsoDate(data.createdAt),
        updatedAt: toIsoDate(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'quotations');
  }
}

export async function createQuotationInFirestore(uid: string, quotation: Quotation): Promise<void> {
  const id = sanitizeDocId(quotation.id, 'qt');
  const path = `quotations/${id}`;
  try {
    await setDoc(doc(db, 'quotations', id), {
      id,
      userId: uid,
      quoteNumber: clampString(quotation.quoteNumber, 40),
      customerName: clampString(quotation.customerName, 120) || 'Customer',
      customerPhone: clampString(quotation.customerPhone, 32) || '0000000000',
      projectTitle: clampString(quotation.projectTitle, 160) || 'Interior Quotation',
      projectAddress: clampString(quotation.projectAddress, 240),
      items: quotation.items.slice(0, 30),
      includeInstallation: Boolean(quotation.includeInstallation),
      installationRatePercent: Math.max(0, Math.min(100, Number(quotation.installationRatePercent) || 0)),
      gstPercent: Math.max(0, Math.min(50, Number(quotation.gstPercent) || 0)),
      discountPercent: Math.max(0, Math.min(60, Number(quotation.discountPercent) || 0)),
      subtotal: Math.max(0, Number(quotation.subtotal) || 0),
      installationCost: Math.max(0, Number(quotation.installationCost) || 0),
      gstAmount: Math.max(0, Number(quotation.gstAmount) || 0),
      grandTotal: Math.max(0, Number(quotation.grandTotal) || 0),
      status: 'Draft',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateQuotationStatusInFirestore(
  id: string,
  status: Quotation['status'],
  actor: AuditActor
): Promise<void> {
  try {
    await updateDoc(doc(db, 'quotations', id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(actor, 'quotation.status', 'quotations', id, `Updated quotation ${id} status to ${status}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `quotations/${id}`);
  }
}

export async function fetchOrdersFromFirestore(uid: string, role: UserRole): Promise<OrderEnquiry[]> {
  try {
    const q =
      role === 'super_admin' || role === 'staff'
        ? query(collection(db, 'orders'), limit(100))
        : query(collection(db, 'orders'), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        userId: typeof data.userId === 'string' ? data.userId : undefined,
        assignedStaffId: typeof data.assignedStaffId === 'string' ? data.assignedStaffId : undefined,
        reference: String(data.reference || d.id),
        customerName: String(data.customerName || ''),
        customerPhone: String(data.customerPhone || ''),
        channel: (data.channel as OrderEnquiry['channel']) || 'Web Bag',
        itemsSummary: String(data.itemsSummary || ''),
        totalValue: Number(data.totalValue || 0),
        status: (data.status as OrderEnquiry['status']) || 'New Enquiry',
        createdAt: toIsoDate(data.createdAt),
        updatedAt: toIsoDate(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'orders');
  }
}

export async function createOrderInFirestore(uid: string, order: OrderEnquiry): Promise<void> {
  const id = sanitizeDocId(order.id, 'ord');
  const path = `orders/${id}`;
  try {
    await setDoc(doc(db, 'orders', id), {
      id,
      userId: uid,
      reference: clampString(order.reference, 40),
      customerName: clampString(order.customerName, 120) || 'Customer',
      customerPhone: clampString(order.customerPhone, 32) || '0000000000',
      channel: order.channel,
      itemsSummary: clampString(order.itemsSummary, 1000) || 'Catalogue Order',
      totalValue: Math.max(0, Number(order.totalValue) || 0),
      status: 'New Enquiry',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateOrderStatusInFirestore(
  id: string,
  status: OrderEnquiry['status'],
  actor: AuditActor
): Promise<void> {
  try {
    await updateDoc(doc(db, 'orders', id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(actor, 'order.status', 'orders', id, `Updated order ${id} status to ${status}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${id}`);
  }
}

export async function fetchEnquiriesFromFirestore(uid: string, role: UserRole): Promise<EnquiryRecord[]> {
  try {
    const q =
      role === 'super_admin' || role === 'staff'
        ? query(collection(db, 'enquiries'), limit(100))
        : query(collection(db, 'enquiries'), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        userId: String(data.userId || ''),
        customerName: String(data.customerName || ''),
        customerPhone: String(data.customerPhone || ''),
        city: typeof data.city === 'string' ? data.city : undefined,
        productId: typeof data.productId === 'string' ? data.productId : undefined,
        productName: typeof data.productName === 'string' ? data.productName : undefined,
        message: String(data.message || ''),
        status: (data.status as EnquiryRecord['status']) || 'New',
        createdAt: toIsoDate(data.createdAt),
        updatedAt: toIsoDate(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'enquiries');
  }
}

export async function createEnquiryInFirestore(
  uid: string,
  enquiry: Omit<EnquiryRecord, 'id' | 'userId' | 'status' | 'createdAt' | 'updatedAt'>
): Promise<EnquiryRecord> {
  const id = `enq-${Date.now()}`;
  const path = `enquiries/${id}`;
  const payload: Record<string, unknown> = {
    id,
    userId: uid,
    customerName: clampString(enquiry.customerName, 120) || 'Customer',
    customerPhone: clampString(enquiry.customerPhone, 32) || '0000000000',
    message: clampString(enquiry.message, 1000) || 'Product enquiry',
    status: 'New',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (enquiry.city) payload.city = clampString(enquiry.city, 80);
  if (enquiry.productId) payload.productId = clampString(enquiry.productId, 128);
  if (enquiry.productName) payload.productName = clampString(enquiry.productName, 180);

  try {
    await setDoc(doc(db, 'enquiries', id), payload);
    return {
      id,
      userId: uid,
      customerName: String(payload.customerName),
      customerPhone: String(payload.customerPhone),
      city: enquiry.city,
      productId: enquiry.productId,
      productName: enquiry.productName,
      message: String(payload.message),
      status: 'New',
      createdAt: new Date().toISOString().slice(0, 10),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateEnquiryStatusInFirestore(
  id: string,
  status: EnquiryRecord['status'],
  actor: AuditActor
): Promise<void> {
  try {
    await updateDoc(doc(db, 'enquiries', id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(actor, 'enquiry.status', 'enquiries', id, `Updated enquiry ${id} to ${status}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `enquiries/${id}`);
  }
}

// ============================================================================
// Super Admin Role & User Management (/users, /admins, /staff)
// ============================================================================
export async function fetchAllUsersForAdmin(): Promise<CustomerRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(100)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        name: String(data.displayName || 'Customer'),
        phone: String(data.phone || '—'),
        email: String(data.email || ''),
        city: String(data.city || 'India'),
        type: (data.customerType as CustomerRecord['type']) || 'Homeowner',
        role: (data.role as UserRole) || 'customer',
        projectsCount: 0,
        lastActive: toIsoDate(data.updatedAt || data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function fetchRoleRegistries(): Promise<{
  admins: AdminRegistryEntry[];
  staff: StaffRegistryEntry[];
}> {
  try {
    const [adminSnap, staffSnap] = await Promise.all([
      getDocs(query(collection(db, 'admins'), limit(50))),
      getDocs(query(collection(db, 'staff'), limit(100))),
    ]);
    return {
      admins: adminSnap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          uid: d.id,
          email: String(data.email || ''),
          displayName: typeof data.displayName === 'string' ? data.displayName : undefined,
          grantedBy: String(data.grantedBy || ''),
          createdAt: toIsoDate(data.createdAt),
        };
      }),
      staff: staffSnap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          uid: d.id,
          email: String(data.email || ''),
          displayName: typeof data.displayName === 'string' ? data.displayName : undefined,
          assignedCategories: Array.isArray(data.assignedCategories)
            ? data.assignedCategories.map(String)
            : [],
          active: Boolean(data.active),
          grantedBy: String(data.grantedBy || ''),
          createdAt: toIsoDate(data.createdAt),
          updatedAt: toIsoDate(data.updatedAt),
        };
      }),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admins|staff');
  }
}

export async function grantStaffRole(
  target: { uid: string; email: string; displayName?: string; assignedCategories: string[] },
  actor: AuditActor
): Promise<void> {
  const path = `staff/${target.uid}`;
  try {
    await setDoc(doc(db, 'staff', target.uid), {
      uid: target.uid,
      email: clampString(target.email, 160),
      displayName: clampString(target.displayName || target.email, 120),
      assignedCategories: target.assignedCategories.slice(0, 20),
      active: true,
      grantedBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(
      actor,
      'role.grant_staff',
      'staff',
      target.uid,
      `Granted Staff role to ${target.email}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeStaffRole(uid: string, email: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'staff', uid));
    await appendAuditLog(actor, 'role.revoke_staff', 'staff', uid, `Revoked Staff role from ${email}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `staff/${uid}`);
  }
}

export async function grantSuperAdminRole(
  target: { uid: string; email: string; displayName?: string },
  actor: AuditActor
): Promise<void> {
  const path = `admins/${target.uid}`;
  try {
    await setDoc(doc(db, 'admins', target.uid), {
      uid: target.uid,
      email: clampString(target.email, 160),
      displayName: clampString(target.displayName || target.email, 120),
      grantedBy: actor.uid,
      createdAt: serverTimestamp(),
    });
    await appendAuditLog(
      actor,
      'role.grant_super_admin',
      'admins',
      target.uid,
      `Granted Super Admin role to ${target.email}`
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function revokeSuperAdminRole(uid: string, email: string, actor: AuditActor): Promise<void> {
  try {
    await deleteDoc(doc(db, 'admins', uid));
    await appendAuditLog(actor, 'role.revoke_super_admin', 'admins', uid, `Revoked Super Admin role from ${email}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `admins/${uid}`);
  }
}

export interface BulkUpsertProductsResult {
  createdCount: number;
  updatedCount: number;
  savedProducts: Product[];
}

/**
 * Bulk-creates or bulk-updates mapped products in Firestore using chunked writeBatch commits.
 * Checks doc existence before choosing set() vs update() so Firestore security rules
 * (strict create vs update affectedKeys allowlists) are honored on every document.
 */
export async function bulkUpsertProductsInFirestore(
  items: Array<Omit<Product, 'createdAt' | 'updatedAt'> & { id: string }>,
  actor: AuditActor,
  options?: {
    catalogueDoc?: CatalogueDocument;
    onProgress?: (completed: number, total: number) => void;
  }
): Promise<BulkUpsertProductsResult> {
  if (items.length === 0) {
    return { createdCount: 0, updatedCount: 0, savedProducts: [] };
  }

  let createdCount = 0;
  let updatedCount = 0;
  const savedProducts: Product[] = [];
  const todayIso = new Date().toISOString().slice(0, 10);
  const CHUNK_SIZE = 20;

  for (let start = 0; start < items.length; start += CHUNK_SIZE) {
    const slice = items.slice(start, start + CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const item of slice) {
      const path = `products/${item.id}`;
      const ref = doc(db, 'products', item.id);
      let exists = false;
      try {
        const snap = await getDoc(ref);
        exists = snap.exists();
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, path);
      }

      if (exists) {
        const updatePayload = buildFirestoreProductPayload(item, false);
        delete updatePayload.id;
        delete updatePayload.createdAt;
        delete updatePayload.isDemoData;
        batch.update(ref, updatePayload);
        updatedCount += 1;
      } else {
        const createPayload = buildFirestoreProductPayload(item, true);
        batch.set(ref, createPayload);
        createdCount += 1;
      }

      savedProducts.push({
        ...item,
        createdAt: todayIso,
        updatedAt: todayIso,
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `products/bulk-batch-${Math.floor(start / CHUNK_SIZE) + 1}`
      );
    }

    options?.onProgress?.(Math.min(start + slice.length, items.length), items.length);
  }

  if (options?.catalogueDoc && actor.role === 'super_admin') {
    await saveCatalogueDocInFirestore(options.catalogueDoc, actor);
  }

  await appendAuditLog(
    actor,
    'products.bulk_pdf_upsert',
    'products',
    options?.catalogueDoc?.id || 'pdf-bulk-import',
    `Bulk PDF import synced ${savedProducts.length} product(s) (${createdCount} created, ${updatedCount} updated).`
  );

  return {
    createdCount,
    updatedCount,
    savedProducts,
  };
}

