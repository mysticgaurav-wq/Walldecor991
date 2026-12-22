export type Language = 'en' | 'hi';

export type UserRole = 'customer' | 'staff' | 'super_admin';

export type PriceUnit = 'per roll' | 'per panel' | 'per sqft' | 'per piece';

export type AvailabilityStatus = 'In Stock' | 'Low Stock' | 'Made to Order' | 'Out of Stock';

export interface ProductColor {
  name: string;
  hex: string;
  image?: string;
}

export interface Product {
  id: string;
  code: string;
  skuLower?: string;
  name: string;
  nameLower?: string;
  nameHi: string;
  categoryId: string;
  subcategoryId?: string;
  subcategory: string;
  brand: string;
  collection: string;
  catalogueName?: string;
  material: string;
  color?: string;
  design: string;
  texture?: string;
  style?: string;
  price: number;
  mrp?: number;
  discountPercent?: number;
  unit: PriceUnit;
  coverageSqFt: number; // Area covered by 1 unit (for Material Calculator)
  width?: string;
  height?: string;
  thickness?: string;
  dimensions: string;
  finish: string;
  colors: ProductColor[];
  availability: AvailabilityStatus;
  featured: boolean;
  trending?: boolean;
  isNew?: boolean;
  published?: boolean;
  archived?: boolean;
  isDemoData?: boolean;
  rooms?: string[];
  styleTags?: string[];
  description: string;
  installationInfo: string;
  mainImage?: string;
  images: string[];
  thumbnailImage?: string;
  visualizerTextureImage?: string;
  searchKeywords?: string[];
  attributes?: Record<string, string | number | boolean>;
  supplierSku?: string;
  sourceCatalogueId?: string;
  sourcePageNumber?: number;
  cropCoordinates?: PdfCropRegion;
  mediaGallery?: ProductMediaGallery;
  imageFingerprint?: string;
  rightsConfirmed?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface PdfCropRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProductMediaGallery {
  original?: string;
  thumbnail?: string;
  preview?: string;
  lifestyle?: string;
  texture?: string;
  closeup?: string;
  installation?: string;
  textureApprovedForVisualizer?: boolean;
}

/** Confidential commercial data — stored in productCommercials/{productId} (Super Admin ONLY). */
export interface ProductCommercial {
  productId: string;
  supplierName: string;
  supplierCode?: string;
  supplierContact?: string;
  purchasePrice: number;
  profitMarginPercent?: number;
  minOrderQty?: number;
  internalNotes?: string;
  updatedAt?: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  city?: string;
  customerType?: 'Homeowner' | 'Interior Designer' | 'Architect' | 'Contractor';
  role: UserRole;
  photoURL?: string;
  preferredLanguage?: Language;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminRegistryEntry {
  uid: string;
  email: string;
  displayName?: string;
  grantedBy: string;
  createdAt?: string;
}

export interface StaffRegistryEntry {
  uid: string;
  email: string;
  displayName?: string;
  assignedCategories: string[];
  active: boolean;
  grantedBy: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RoomCollectionItem {
  id: string;
  name: string;
  nameHi: string;
  subtitle: string;
  image: string;
}

export interface MaterialStyleItem {
  id: string;
  name: string;
  nameHi: string;
  group: 'Material' | 'Style';
  image: string;
}

export type CalculatorMode =
  | 'wallpaper'
  | 'custom-wallpaper'
  | 'pvc-panels'
  | 'wpc-panels'
  | 'uv-marble'
  | 'flooring'
  | 'blinds'
  | 'glass-film'
  | 'ceiling-panels'
  | 'artificial-grass'
  | 'green-wall'
  | 'wallpaper-panel-combo'
  | 'quick-area'
  | 'unit-converter'
  | 'wall-panels';

export interface Category {
  id: string;
  slug: string;
  name: string;
  nameHi: string;
  shortDesc: string;
  iconImage: string;
  sortOrder: number;
  isDemoData?: boolean;
}

export interface Subcategory {
  id: string;
  categoryId: string;
  name: string;
  isDemoData?: boolean;
}

export interface Brand {
  id: string;
  name: string;
  origin: string;
  specialty: string;
  logoImage?: string;
  isDemoData?: boolean;
}

export interface Collection {
  id: string;
  name: string;
  season: string;
  description: string;
  coverImage: string;
  isDemoData?: boolean;
}

export interface CatalogueDocument {
  id: string;
  title: string;
  categoryId?: string;
  collectionName?: string;
  brand?: string;
  supplierId?: string;
  year?: string;
  skuPrefix?: string;
  coverImage?: string;
  pdfUrl?: string;
  sourcePdfStoragePath?: string;
  pageCount?: number;
  productCount?: number;
  published: boolean;
  isPublicPdf?: boolean;
  rightsConfirmed?: boolean;
  status?: 'draft' | 'active' | 'archived';
  defaultMaterial?: string;
  defaultDimensions?: string;
  defaultUnit?: PriceUnit;
  defaultPurchasePrice?: number;
  defaultSellingPrice?: number;
  isDemoData?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/** Private supplier master record — stored in suppliers/{supplierId} (Super Admin ONLY). */
export interface SupplierRecord {
  id: string;
  supplierName: string;
  companyName: string;
  contactPerson: string;
  mobileNumber: string;
  whatsappNumber?: string;
  email?: string;
  city: string;
  state?: string;
  address?: string;
  gstNumber?: string;
  productCategories: string[];
  brandsSupplied: string[];
  leadTimeDays?: number;
  paymentTerms?: string;
  notes?: string;
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt?: string;
}

/** Confidential product cost, margin, and dealer pricing — stored in productPrivateDetails/{productId} (Super Admin ONLY). */
export interface ProductPrivateDetail {
  productId: string;
  supplierId?: string;
  supplierName: string;
  supplierSku?: string;
  purchasePrice: number;
  freightCost?: number;
  handlingCost?: number;
  installationLabor?: number;
  additionalCost?: number;
  landedCost: number;
  markupPercent?: number;
  grossMarginPercent?: number;
  dealerPrice?: number;
  retailPrice?: number;
  internalNotes?: string;
  updatedAt?: string;
}

export type ImageRole = 'product' | 'texture' | 'lifestyle' | 'closeup' | 'installation';

export interface CataloguePageRecord {
  id: string;
  catalogueId: string;
  pageNumber: number;
  detectedCodes: string[];
  extractedTextSnippet?: string;
  cropRegions: Array<PdfCropRegion & { id: string; label?: string; role: ImageRole }>;
  processed: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ProductDraftRecord {
  id: string;
  importJobId?: string;
  sourceType: 'pdf' | 'excel' | 'csv' | 'images' | 'zip' | 'manual';
  sourceCatalogueId?: string;
  sourceCatalogueName?: string;
  sourcePageNumber?: number;
  cropCoordinates?: PdfCropRegion;
  code: string;
  supplierSku?: string;
  name: string;
  nameHi?: string;
  categoryId: string;
  subcategory?: string;
  brand?: string;
  collection?: string;
  material?: string;
  color?: string;
  design?: string;
  texture?: string;
  style?: string;
  dimensions?: string;
  coverageSqFt?: number;
  unit: PriceUnit;
  purchasePrice?: number | null;
  sellingPrice?: number | null;
  mrp?: number | null;
  availability: AvailabilityStatus;
  mainImage?: string;
  previewBlobUrl?: string;
  mediaGallery?: ProductMediaGallery;
  imageFingerprint?: string;
  description?: string;
  rooms?: string[];
  styleTags?: string[];
  attributes?: Record<string, string | number | boolean>;
  validationFlags: string[];
  status: 'draft' | 'approved' | 'rejected' | 'published';
  rightsConfirmed?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ImportJobRecord {
  id: string;
  jobType: 'pdf' | 'excel' | 'csv' | 'images' | 'zip';
  fileName: string;
  catalogueId?: string;
  supplierId?: string;
  status: 'pending' | 'processing' | 'completed' | 'partial' | 'failed' | 'rolled_back' | 'cancelled';
  totalItems: number;
  processedItems: number;
  createdCount: number;
  updatedCount: number;
  failedCount: number;
  skippedCount: number;
  checkpointIndex: number;
  createdProductIds: string[];
  actorUid: string;
  actorEmail: string;
  dryRun?: boolean;
  summary?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ImportErrorRecord {
  id: string;
  importJobId: string;
  rowNumber: number;
  sku?: string;
  field?: string;
  message: string;
  rawRowJson?: string;
  resolved: boolean;
  createdAt: string;
}

export interface PriceHistoryRecord {
  id: string;
  batchId: string;
  productId: string;
  productCode: string;
  productName: string;
  oldPrice: number;
  newPrice: number;
  oldMrp?: number;
  newMrp?: number;
  ruleSummary: string;
  actorUid: string;
  actorEmail: string;
  rolledBack?: boolean;
  createdAt: string;
}

export interface SkuRegistryCounter {
  prefix: string;
  categoryId: string;
  lastSequence: number;
  updatedAt: string;
}

export type BulkPriceRuleType =
  | 'fixed_price'
  | 'increase_amount'
  | 'decrease_amount'
  | 'increase_percent'
  | 'decrease_percent'
  | 'markup_on_landed'
  | 'target_gross_margin'
  | 'discount_percent';

export type PriceRoundingInterval = 1 | 10 | 50 | 99 | 100;

export interface BulkPriceRule {
  ruleType: BulkPriceRuleType;
  value: number;
  rounding: PriceRoundingInterval;
  scopeType: 'all' | 'category' | 'brand' | 'catalogue' | 'collection' | 'selected';
  scopeValue?: string;
  selectedProductIds?: string[];
  updateMrpByPercent?: number;
}

export interface BulkPricePreviewItem {
  productId: string;
  code: string;
  name: string;
  categoryId: string;
  brand: string;
  landedCost?: number;
  oldPrice: number;
  newPrice: number;
  oldMrp?: number;
  newMrp?: number;
  deltaAmount: number;
  deltaPercent: number;
  projectedMarginPercent?: number;
  warning?: string;
}

export interface CategoryAttributeField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'boolean';
  options?: string[];
  placeholder?: string;
  unit?: string;
}

export type CatalogueSubTab =
  | 'all-catalogues'
  | 'upload-catalogue'
  | 'pdf-import'
  | 'excel-csv'
  | 'bulk-images'
  | 'zip-import'
  | 'draft-products'
  | 'published-products'
  | 'import-history'
  | 'failed-imports'
  | 'duplicates'
  | 'brands'
  | 'suppliers'
  | 'collections'
  | 'bulk-pricing';

export interface Banner {
  id: string;
  eyebrow?: string;
  headline: string;
  sub?: string;
  image: string;
  targetCategory?: string;
  sortOrder: number;
  active: boolean;
  isDemoData?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface DesignCombination {
  id: string;
  title: string;
  roomType: string;
  style: string;
  heroImage: string;
  description: string;
  productIds: string[];
  estimatedSqFt: number;
}

export interface CartItem {
  productId: string;
  quantity: number;
  selectedColor: string;
}

export interface QuotationItem {
  productId: string;
  productCode: string;
  productName: string;
  unit: PriceUnit;
  unitPrice: number;
  quantity: number;
  selectedColor?: string;
}

export interface Quotation {
  id: string;
  userId?: string;
  quoteNumber: string;
  customerName: string;
  customerPhone: string;
  projectTitle: string;
  projectAddress: string;
  items: QuotationItem[];
  includeInstallation: boolean;
  installationRatePercent: number;
  gstPercent: number;
  discountPercent: number;
  subtotal: number;
  installationCost: number;
  gstAmount: number;
  grandTotal: number;
  status: 'Draft' | 'Sent' | 'Approved' | 'Archived';
  createdAt: string;
  updatedAt?: string;
}

export interface SavedProject {
  id: string;
  userId?: string;
  title: string;
  roomType: string;
  productId?: string;
  productName?: string;
  selectedWallpaperId?: string;
  selectedWallPanelId?: string;
  selectedFlooringId?: string;
  combinationId?: string;
  roomPhotoUrl?: string;
  aiPreviewStatus?: 'none' | 'queued' | 'ready';
  widthFt: number;
  heightFt: number;
  deductionsSqFt: number;
  wastagePercent: number;
  netAreaSqFt: number;
  unitsRequired: number;
  unitLabel: PriceUnit;
  estimatedMaterialCost: number;
  notes: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  type: 'Homeowner' | 'Interior Designer' | 'Architect' | 'Contractor';
  role?: UserRole;
  projectsCount: number;
  lastActive: string;
}

export interface OrderEnquiry {
  id: string;
  userId?: string;
  assignedStaffId?: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  channel: 'Web Bag' | 'WhatsApp' | 'Quotation';
  itemsSummary: string;
  totalValue: number;
  status: 'New Enquiry' | 'In Review' | 'Confirmed' | 'Dispatched' | 'Delivered' | 'Cancelled';
  createdAt: string;
  updatedAt?: string;
}

export interface EnquiryRecord {
  id: string;
  userId: string;
  customerName: string;
  customerPhone: string;
  city?: string;
  productId?: string;
  productName?: string;
  message: string;
  status: 'New' | 'Contacted' | 'Quoted' | 'Closed';
  createdAt: string;
  updatedAt?: string;
}

export interface AdminSettings {
  brandName: string;
  tagline: string;
  whatsappNumber: string;
  supportEmail: string;
  defaultGstPercent: number;
  defaultInstallationPercent: number;
  currencySymbol: string;
  showSampleDataBanner: boolean;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: 'super_admin' | 'staff';
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface MigrationResult {
  categoriesSeeded: number;
  subcategoriesSeeded: number;
  brandsSeeded: number;
  collectionsSeeded: number;
  productsSeeded: number;
  bannersSeeded: number;
  cataloguesSeeded: number;
  settingsSeeded: boolean;
  skippedExisting: number;
  completedAt: string;
}

export type AppPage =
  | 'home'
  | 'products'
  | 'product-detail'
  | 'wishlist'
  | 'calculator'
  | 'catalogue-pdf'
  | 'quotation'
  | 'combinations'
  | 'projects'
  | 'profile'
  | 'admin';

export type AdminSection =
  | 'universal-import'
  | 'overview'
  | 'catalogue-hub'
  | 'suppliers'
  | 'products'
  | 'categories'
  | 'subcategories'
  | 'brands'
  | 'collections'
  | 'banners'
  | 'catalogues'
  | 'images'
  | 'bulk-upload'
  | 'pdf-import'
  | 'pricing'
  | 'customers'
  | 'quotations'
  | 'orders'
  | 'enquiries'
  | 'staff'
  | 'audit-logs'
  | 'firebase-ops'
  | 'settings';
