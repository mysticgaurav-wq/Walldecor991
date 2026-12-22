import {confirmedValue} from '../utils/unified14';
import {Sales138} from '../components/admin/Sales138';
import {Supplier137} from '../components/admin/Supplier137';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BadgeIndianRupee,
  BookOpen,
  Boxes,
  Building2,
  CheckCircle2,
  ClipboardList,
  Database,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  FolderTree,
  History,
  Image as ImageIcon,
  ImagePlus,
  LayoutDashboard,
  Layers,
  Loader2,
  Lock,
  LogIn,
  Menu,
  MessageSquare,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { useApp } from '../context/AppContext';
import { ASSETS } from '../data/assets';
import { FIREBASE_META } from '../firebase/config';
import { extractFriendlyErrorMessage } from '../firebase/errorHandler';
import {
  AdminStorageDiagnosticResult,
  classifyStorageError,
  runAdminStorageDiagnostic,
  uploadProductImagePair,
} from '../firebase/storageService';
import {
  AdminSection,
  EnquiryRecord,
  ImportErrorRecord,
  ImportJobRecord,
  MigrationResult,
  OrderEnquiry,
  PriceHistoryRecord,
  Product,
  ProductDraftRecord,
  ProductPrivateDetail,
  Quotation,
  SupplierRecord,
} from '../types';
import { formatCurrency } from '../utils/materialCalculator';
import { ProductFormModal } from '../components/admin/ProductFormModal';
import { UniversalImporter } from '../components/admin/UniversalImporter';
import { CatalogueManagementHub } from '../components/admin/CatalogueManagementHub';
import { PdfExtractionWorkspace } from '../components/admin/PdfExtractionWorkspace';
import { SupplierManager } from '../components/admin/SupplierManager';
import {
  CatalogueDashboardStats,
  fetchAllProductPrivateDetails,
  fetchCatalogueDashboardStatsFromFirestore,
  fetchImportErrorsFromFirestore,
  fetchImportJobsFromFirestore,
  fetchPriceHistoryFromFirestore,
  fetchProductDraftsFromFirestore,
  fetchSuppliersFromFirestore,
} from '../firebase/catalogueImportService';

interface AdminNavItem {
  id: AdminSection;
  label: string;
  icon: React.ElementType;
  superAdminOnly?: boolean;
}

const ADMIN_NAV: AdminNavItem[] = [
  { id: 'overview', label: 'Dashboard Overview', icon: LayoutDashboard },
  { id: 'universal-import', label: 'Universal Importer V14', icon: Upload },
  { id: 'catalogue-hub', label: 'Catalogue Management', icon: Upload },
  { id: 'suppliers', label: 'Private Suppliers', icon: Lock, superAdminOnly: true },
  { id: 'products', label: 'Product Management', icon: Package },
  { id: 'categories', label: 'Category Management', icon: Boxes, superAdminOnly: true },
  { id: 'subcategories', label: 'Subcategory Management', icon: FolderTree, superAdminOnly: true },
  { id: 'brands', label: 'Brand Management', icon: Building2, superAdminOnly: true },
  { id: 'collections', label: 'Collection Management', icon: Layers, superAdminOnly: true },
  { id: 'banners', label: 'Homepage Banners', icon: ImageIcon, superAdminOnly: true },
  { id: 'catalogues', label: 'Digital Catalogues', icon: BookOpen, superAdminOnly: true },
  { id: 'images', label: 'Image Storage Uploader', icon: ImagePlus },
  { id: 'bulk-upload', label: 'Bulk CSV Importer', icon: FileSpreadsheet },
  { id: 'pricing', label: 'Price Management', icon: BadgeIndianRupee, superAdminOnly: true },
  { id: 'customers', label: 'Customers & Users', icon: Users, superAdminOnly: true },
  { id: 'quotations', label: 'Quotations', icon: FileText },
  { id: 'orders', label: 'Orders', icon: ClipboardList },
  { id: 'enquiries', label: 'Product Enquiries', icon: MessageSquare },
  { id: 'staff', label: 'Roles & Staff RBAC', icon: UserCog, superAdminOnly: true },
  { id: 'audit-logs', label: 'Audit Logs', icon: History, superAdminOnly: true },
  { id: 'firebase-ops', label: 'Firebase & Migration', icon: Database, superAdminOnly: true },
  { id: 'settings', label: 'App Settings', icon: Settings, superAdminOnly: true },
];

export function AdminDashboardPage() {
  const {
    authUser,
    userRole,
    authLoading,
    setAuthModalOpen,
    connectionHealth,
    catalogueSource,
    adminSection,
    setAdminSection,
    navigate,
    products,
    categories,
    subcategories,
    brands,
    collections,
    banners,
    catalogues,
    customers,
    quotations,syncQuote138,syncOrder14,
    orders,
    enquiries,
    adminRegistry,
    staffRegistry,
    auditLogs,
    settings,
    archiveProduct,
    deleteProduct,
    upsertProductInState,
    updateProduct,
    bulkAddProducts,
    bulkAdjustPrices,
    addCategory,
    deleteCategory,
    addSubcategory,
    deleteSubcategory,
    addBrand,
    deleteBrand,
    addCollection,
    deleteCollection,
    saveBanner,
    deleteBanner,
    saveCatalogueDoc,
    deleteCatalogueDoc,
    updateQuotationStatus,
    updateOrderStatus,
    updateEnquiryStatus,
    updateSettings,
    addStaffMember,
    removeStaffMember,
    addSuperAdmin,
    removeSuperAdmin,
    runSampleCatalogueMigration,
    refreshAdminOps,
    showToast,
  } = useApp();

  const isSuperAdmin = userRole === 'super_admin';
  const isStaff = userRole === 'staff';
  const hasAdminAccess = Boolean(authUser && authUser.emailVerified && (isSuperAdmin || isStaff));

  const visibleNav = useMemo(
    () =>
      ADMIN_NAV.filter((item) => {
        if (!isSuperAdmin && item.superAdminOnly) return false;
        // Customers stays behind the existing superAdminOnly check.
        if (item.id === 'quotations' && !isSuperAdmin && !FEATURE_FLAGS.advancedBilling) return false;
        if (item.id === 'orders' && !isSuperAdmin && !FEATURE_FLAGS.onlinePayments) return false;
        return true;
      }),
    [isSuperAdmin]
  );

  // If Staff lands on a Super Admin-only section, redirect cleanly to overview
  useEffect(() => {
    if (!hasAdminAccess) return;
    const allowed = visibleNav.some((n) => n.id === adminSection);
    if (!allowed) setAdminSection('overview');
  }, [hasAdminAccess, adminSection, visibleNav, setAdminSection]);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [customerQuery,setCustomerQuery]=useState('');
  const foundCustomers=customers.filter(c=>[c.name,c.phone,c.city,c.email].some(v=>v?.toLowerCase().includes(customerQuery.trim().toLowerCase())));
  const [productSearch, setProductSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Quick-add states
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newSubCatId, setNewSubCatId] = useState('wallpaper');
  const [newSubName, setNewSubName] = useState('');
  const [newBrandName, setNewBrandName] = useState('');
  const [newBrandOrigin, setNewBrandOrigin] = useState('India');
  const [newBrandSpec, setNewBrandSpec] = useState('');
  const [newColName, setNewColName] = useState('');
  const [newColSeason, setNewColSeason] = useState('2026 Edition');
  const [newColDesc, setNewColDesc] = useState('');

  // Banners & Catalogues form states
  const [bannerHeadline, setBannerHeadline] = useState('');
  const [bannerEyebrow, setBannerEyebrow] = useState('2026 COLLECTION');
  const [bannerSub, setBannerSub] = useState('');
  const [bannerImage, setBannerImage] = useState<string>(ASSETS.hero.livingRoom);
  const [bannerCat, setBannerCat] = useState('all-products');

  const [catDocTitle, setCatDocTitle] = useState('');
  const [catDocCollection, setCatDocCollection] = useState('Ivory Heritage 2026');
  const [catDocPages, setCatDocPages] = useState(32);

  // Role management states
  const [roleUid, setRoleUid] = useState('');
  const [roleEmail, setRoleEmail] = useState('');
  const [roleName, setRoleName] = useState('');
  const [roleTarget, setRoleTarget] = useState<'staff' | 'super_admin'>('staff');
  const [roleCategories, setRoleCategories] = useState('');

  // Upload, Pricing & Migration states
  const [uploadTargetSku, setUploadTargetSku] = useState(products[0]?.id || 'prod-101');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [storageFeedback, setStorageFeedback] = useState('');
  const [storageDiagRunning, setStorageDiagRunning] = useState(false);
  const [storageDiagResult, setStorageDiagResult] = useState<AdminStorageDiagnosticResult | null>(null);
  const [uploadedAssets, setUploadedAssets] = useState<{ main: string; thumb: string; name: string }[]>([]);
  const [bulkCsvText, setBulkCsvText] = useState(
    'WD-WP-910,Toscana Linen Gold Wallpaper,wallpaper,Textured Linen,Atelier Milano,Heritage Botanicals 2026,Non-Woven Vinyl,3400,per roll,57\nWD-PN-911,Milano Teak Deep Flute Panel,wall-panels,WPC Fluted Louvers,Nordik Timber,Architectural Flutes,WPC Composite,1350,per panel,5'
  );
  const [priceAdjustCat, setPriceAdjustCat] = useState('all-products');
  const [priceAdjustPct, setPriceAdjustPct] = useState(5);
  const [settingsDraft, setSettingsDraft] = useState(settings);
  const [migrating, setMigrating] = useState(false);
  const [migrationStatus, setMigrationStatus] = useState('');
  const [migrationResult, setMigrationResult] = useState<MigrationResult | null>(null);

  // Phase 3 Catalogue Management & Bulk Import live Firestore state
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [catalogueTab, setCatalogueTab] = useState<'all-catalogues'|'draft-products'|'import-history'|'excel-csv'>('all-catalogues');
  const [productDrafts, setProductDrafts] = useState<ProductDraftRecord[]>([]);
  const [importJobs, setImportJobs] = useState<ImportJobRecord[]>([]);
  const [importErrors, setImportErrors] = useState<ImportErrorRecord[]>([]);
  const [priceHistory, setPriceHistory] = useState<PriceHistoryRecord[]>([]);
  const [privateDetailsMap, setPrivateDetailsMap] = useState<Record<string, ProductPrivateDetail>>({});
  const [catalogueStats, setCatalogueStats] = useState<CatalogueDashboardStats | null>(null);
  const [catalogueStatsLoading, setCatalogueStatsLoading] = useState(false);
  const [catalogueStatsError, setCatalogueStatsError] = useState<string | null>(null);

  const loadCatalogueModuleData = useCallback(async () => {
    if (!hasAdminAccess) return;
    setCatalogueStatsLoading(true);
    setCatalogueStatsError(null);
    try {
      const results = await Promise.allSettled([
        fetchCatalogueDashboardStatsFromFirestore(isSuperAdmin),
        fetchProductDraftsFromFirestore(),
        fetchImportJobsFromFirestore(),
        fetchImportErrorsFromFirestore(),
        isSuperAdmin ? fetchSuppliersFromFirestore() : Promise.resolve([] as SupplierRecord[]),
        isSuperAdmin ? fetchPriceHistoryFromFirestore() : Promise.resolve([] as PriceHistoryRecord[]),
        isSuperAdmin
          ? fetchAllProductPrivateDetails()
          : Promise.resolve({} as Record<string, ProductPrivateDetail>),
      ]);

      const [statsRes, draftsRes, jobsRes, errorsRes, suppliersRes, historyRes, privateRes] = results;

      if (statsRes.status === 'fulfilled') setCatalogueStats(statsRes.value);
      if (draftsRes.status === 'fulfilled') setProductDrafts(draftsRes.value);
      if (jobsRes.status === 'fulfilled') setImportJobs(jobsRes.value);
      if (errorsRes.status === 'fulfilled') setImportErrors(errorsRes.value);
      if (suppliersRes.status === 'fulfilled') setSuppliers(suppliersRes.value);
      if (historyRes.status === 'fulfilled') setPriceHistory(historyRes.value);
      if (privateRes.status === 'fulfilled') setPrivateDetailsMap(privateRes.value);

      const firstRejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (firstRejected) {
        setCatalogueStatsError(extractFriendlyErrorMessage(firstRejected.reason));
      }
    } finally {
      setCatalogueStatsLoading(false);
    }
  }, [hasAdminAccess, isSuperAdmin]);

  useEffect(() => {
    void loadCatalogueModuleData();
  }, [loadCatalogueModuleData]);

  useEffect(() => {
    setSettingsDraft(settings);
  }, [settings]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.categoryId.toLowerCase().includes(q)
    );
  }, [products, productSearch]);

  const confirmedOrders = useMemo(() => confirmedValue(orders), [orders]);

  // ============================================================================
  // RBAC ACCESS GATE — Unauthorized Customers & Guests cannot enter Admin Studio
  // ============================================================================
  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#FAF8F2] flex items-center justify-center p-6">
        <div className="inline-flex items-center gap-2.5 text-sm text-[#292929]/70">
          <Loader2 className="w-5 h-5 animate-spin text-[#8C6D3F]" />
          Verifying Firebase Authentication &amp; Role Permissions...
        </div>
      </div>
    );
  }

  if (!hasAdminAccess) {
    return (
      <div className="min-h-screen bg-[#FAF8F2] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white rounded-3xl border border-[#E8E2D8] p-7 sm:p-8 space-y-5 shadow-[0_12px_32px_rgba(41,41,41,0.06)]">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6 text-[#8C6D3F]" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
                Firebase RBAC Protected
              </p>
              <h1 className="font-display text-xl font-semibold text-[#292929]">
                Admin Studio Access Required
              </h1>
            </div>
          </div>

          <p className="text-xs sm:text-sm text-[#292929]/75 leading-relaxed">
            {authUser
              ? `Signed in as ${authUser.email} (${
                  authUser.emailVerified ? 'Role: Customer' : 'Email not yet verified'
                }). Admin mutations are restricted by deployed Firestore Security Rules to verified Super Admin and Staff accounts.`
              : 'WALLDECOR99 Admin Dashboard is secured by Firebase Authentication and Firestore Security Rules. Please sign in with your authorized Super Admin or Staff account.'}
          </p>

          <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-4 text-xs text-[#292929]/75 space-y-1.5">
            <p className="font-semibold text-[#292929]">Authorized Bootstrap Super Admin:</p>
            <p>
              Sign in via Google with <strong className="text-[#292929]">{FIREBASE_META.bootstrapSuperAdminEmail}</strong>{' '}
              (or an account promoted inside <code className="bg-white px-1 rounded">admins/&#123;uid&#125;</code> or{' '}
              <code className="bg-white px-1 rounded">staff/&#123;uid&#125;</code>).
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-1">
            {!authUser && (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="flex-1 h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogIn className="w-4 h-4 text-[#C5A574]" />
                Sign In to Admin Studio
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('home')}
              className="flex-1 h-11 px-5 rounded-xl border border-[#E8E2D8] hover:border-[#292929] text-xs font-semibold text-[#292929] inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Return to Storefront
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Handlers for authorized Admin / Staff
  const handleStorageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStorageFeedback('');
    setUploadPct(5);
    try {
      const res = await uploadProductImagePair(uploadTargetSku || 'general', file, (p) => setUploadPct(p));
      setUploadedAssets((prev) => [{ main: res.mainImageUrl, thumb: res.thumbnailUrl, name: file.name }, ...prev]);
      setUploadPct(null);
      showToast(`Uploaded compressed WebP & thumbnail for ${uploadTargetSku}`);
    } catch (err) {
      setUploadPct(null);
      const info = classifyStorageError(err);
      setStorageFeedback(info.message);
    }
  };

  const handleRunStorageDiagnostic = async () => {
    if (!isSuperAdmin || !authUser?.uid || storageDiagRunning) return;
    setStorageDiagRunning(true);
    try {
      const result = await runAdminStorageDiagnostic(authUser.uid);
      setStorageDiagResult(result);
      showToast(
        result.overallOk
          ? `Firebase Storage diagnostic passed (${result.totalLatencyMs} ms)`
          : 'Firebase Storage diagnostic detected an access or configuration issue'
      );
    } finally {
      setStorageDiagRunning(false);
    }
  };

  const handleBulkImportCsv = () => {
    const rows = bulkCsvText
      .split('\n')
      .map((r) => r.trim())
      .filter(Boolean);

    const parsed: Omit<Product, 'id' | 'createdAt'>[] = [];
    for (const row of rows) {
      const cols = row.split(',').map((c) => c.trim());
      if (cols.length < 9) continue;
      const [code, name, categoryId, subcategory, brand, collection, material, priceStr, unitRaw, covStr] = cols;
      const priceNum = Number(priceStr);
      if (!code || !name || !Number.isFinite(priceNum) || priceNum <= 0) continue;
      const validUnit =
        unitRaw === 'per roll' ||
        unitRaw === 'per panel' ||
        unitRaw === 'per sqft' ||
        unitRaw === 'per piece'
          ? unitRaw
          : 'per piece';
      parsed.push({
        code: code.toUpperCase(),
        name,
        nameHi: name,
        categoryId: categoryId || 'wallpaper',
        subcategory: subcategory || 'General',
        brand: brand || 'WALLDECOR99 Signature',
        collection: collection || 'Heritage Botanicals 2026',
        material: material || 'Architectural Composite',
        design: 'Bulk Imported Design',
        price: priceNum,
        unit: validUnit,
        coverageSqFt: Number(covStr) || 1,
        dimensions: 'Standard Architectural Specification',
        finish: 'Studio Matte',
        colors: [{ name: 'Warm Ivory', hex: '#EDE6DB' }],
        availability: 'In Stock',
        featured: false,
        published: true,
        archived: false,
        description: 'Imported via WALLDECOR99 Admin Bulk CSV Uploader.',
        installationInfo: 'Standard dry-surface adhesive installation.',
        images: [ASSETS.studio.wallpaper],
      });
    }

    if (parsed.length === 0) {
      showToast('No valid CSV rows found. Check column format.');
      return;
    }
    bulkAddProducts(parsed);
  };

  const handleRunMigration = async () => {
    setMigrating(true);
    setMigrationStatus('Starting idempotent Firestore migration...');
    try {
      const result = await runSampleCatalogueMigration((msg) => setMigrationStatus(msg));
      setMigrationResult(result);
      setMigrationStatus('Migration completed safely.');
    } catch (err) {
      setMigrationStatus(extractFriendlyErrorMessage(err));
    } finally {
      setMigrating(false);
    }
  };

  const renderNavList = () => (
    <nav className="space-y-1">
      {visibleNav.map((item) => {
        const Icon = item.icon;
        const active = adminSection === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              if (item.id === 'catalogue-hub') setCatalogueTab('all-catalogues');
              setAdminSection(item.id);
              setMobileNavOpen(false);
            }}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-colors text-left cursor-pointer ${
              active
                ? 'bg-[#292929] text-white'
                : 'text-[#292929]/72 hover:bg-[#FAF8F2] hover:text-[#292929]'
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#C5A574]' : 'text-[#8C6D3F]'}`} />
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[#FAF8F2]">
      {/* Desktop Admin Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-68 lg:fixed lg:inset-y-0 lg:left-0 bg-white border-r border-[#292929]/8 z-30">
        <div className="h-16 px-5 flex items-center justify-between border-b border-[#EDE6DB]">
          <span className="font-display text-base font-bold text-[#292929]">
            WALLDECOR<span className="text-[#8C6D3F]">99</span>{' '}
            <span className="text-xs font-normal text-[#292929]/55">
              {isSuperAdmin ? 'Super Admin' : 'Staff'}
            </span>
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5">{renderNavList()}</div>

        <div className="p-3.5 border-t border-[#EDE6DB] space-y-2">
          <div className="px-2 text-[11px] text-[#292929]/60 truncate">
            {authUser?.email}
          </div>
          <button
            type="button"
            onClick={() => navigate('home')}
            className="w-full h-10 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] text-xs font-semibold text-[#292929] inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Return to Storefront
          </button>
        </div>
      </aside>

      {/* Main Admin Workspace */}
      <div className="flex-1 lg:pl-68 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 bg-white/95 backdrop-blur-md border-b border-[#292929]/8 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open admin navigation"
              className="lg:hidden w-10 h-10 rounded-xl flex items-center justify-center hover:bg-[#FAF8F2]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-semibold text-[#292929] truncate">
                {ADMIN_NAV.find((n) => n.id === adminSection)?.label}
              </h1>
              <p className="text-[11px] text-[#292929]/55 truncate">
                Firestore Project: {FIREBASE_META.projectId} · Source:{' '}
                {catalogueSource === 'firestore' ? 'Live Cloud Firestore' : 'Unseeded Preview'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void refreshAdminOps();
                void loadCatalogueModuleData();
              }}
              aria-label="Refresh Firestore data"
              className="h-10 w-10 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] flex items-center justify-center text-[#292929] cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${catalogueStatsLoading ? 'animate-spin text-[#8C6D3F]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setAdminSection('universal-import')}
              className="h-10 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#C5A574] hover:bg-[#EDE6DB] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4 text-[#8C6D3F]" />
              <span className="hidden sm:inline">Universal Importer</span>
              <span className="sm:hidden">Import</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingProduct(null);
                setProductModalOpen(true);
              }}
              className="h-10 px-3.5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-[#C5A574]" />
              Add Product
            </button>
          </div>
        </header>

        <div className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto space-y-6">
          {adminSection === 'universal-import' && authUser && hasAdminAccess && (
            <UniversalImporter
              categories={categories.filter(c => c.id !== 'all-products')}
              key={authUser.uid}
              directory={isSuperAdmin?suppliers:[]}
              products={products}
              drafts={productDrafts}
              onPublished={upsertProductInState}
              codes={[...products, ...productDrafts].map(p => p.code || '')}
              actor={{uid:authUser.uid,email:authUser.email || '',role:isSuperAdmin ? 'super_admin' : 'staff'}}
              refresh={loadCatalogueModuleData}
              open={tab => { setCatalogueTab(tab); setAdminSection('catalogue-hub'); }}
            />
          )}
          {/* 0A. DEDICATED AI PDF PRODUCT UPLOADER (Storage + Gemini AI + Instant Web App Sync) */}
          {adminSection === 'pdf-import' && authUser && (
            <PdfExtractionWorkspace
              catalogues={catalogues}
              categories={categories}
              existingProducts={products}
              actor={{
                uid: authUser.uid,
                email: authUser.email || 'admin@walldecor99.com',
                role: isSuperAdmin ? 'super_admin' : 'staff',
              }}
              isSuperAdmin={isSuperAdmin}
              onSaveCatalogue={async (catDoc) => {
                await saveCatalogueDoc(catDoc);
                await loadCatalogueModuleData();
              }}
              onDraftSaved={(draft) => setProductDrafts((prev) => [draft, ...prev])}
              onBatchSyncComplete={({ publishedProducts, savedDrafts, importJob }) => {
                if (importJob) setImportJobs((prev) => [importJob, ...prev]);
                if (savedDrafts.length > 0) setProductDrafts((prev) => [...savedDrafts, ...prev]);
                if (publishedProducts.length > 0) {
                  publishedProducts.forEach((p) => upsertProductInState(p));
                  void refreshAdminOps();
                  void loadCatalogueModuleData();
                }
              }}
              onOpenProducts={() => setAdminSection('products')}
              onOpenStorefront={() => navigate('products')}
              onToast={showToast}
            />
          )}

          {/* 0. ADVANCED CATALOGUE MANAGEMENT & BULK IMPORT HUB */}
          {adminSection === 'catalogue-hub' && authUser && (
            <CatalogueManagementHub
              initialTab={catalogueTab}
              catalogues={catalogues}
              products={products}
              categories={categories}
              brands={brands}
              collections={collections}
              suppliers={suppliers}
              drafts={productDrafts}
              importJobs={importJobs}
              importErrors={importErrors}
              priceHistory={priceHistory}
              privateDetailsMap={privateDetailsMap}
              firestoreStats={catalogueStats}
              statsLoading={catalogueStatsLoading}
              statsError={catalogueStatsError}
              catalogueSource={catalogueSource}
              currencySymbol={settings.currencySymbol}
              actor={{
                uid: authUser.uid,
                email: authUser.email || 'admin@walldecor99.com',
                role: isSuperAdmin ? 'super_admin' : 'staff',
              }}
              isSuperAdmin={isSuperAdmin}
              onSaveCatalogue={async (catDoc) => {
                await saveCatalogueDoc(catDoc);
                await loadCatalogueModuleData();
              }}
              onDeleteCatalogue={async (id) => {
                await deleteCatalogueDoc(id);
                await loadCatalogueModuleData();
              }}
              onSuppliersChange={setSuppliers}
              onDraftsChange={setProductDrafts}
              onImportJobsChange={setImportJobs}
              onImportErrorsChange={setImportErrors}
              onPriceHistoryChange={setPriceHistory}
              onPrivateDetailsChange={setPrivateDetailsMap}
              onProductPublished={(prod) => {
                upsertProductInState(prod);
                void refreshAdminOps();
                void loadCatalogueModuleData();
              }}
              onRefreshProducts={() => {
                void refreshAdminOps();
                void loadCatalogueModuleData();
              }}
              onRefreshCatalogueData={async () => {
                await Promise.all([refreshAdminOps(), loadCatalogueModuleData()]);
              }}
              onJumpToAdminSection={(sec) => setAdminSection(sec)}
              onToast={showToast}
            />
          )}

          {/* 0B. PRIVATE SUPPLIER DIRECTORY */}
          {adminSection === 'suppliers' && authUser && hasAdminAccess && isSuperAdmin && (
            <>
            {isSuperAdmin&&<Supplier137 key={authUser.uid} actor={{uid:authUser.uid,email:authUser.email||'',role:'super_admin'}}
              suppliers={suppliers} products={products} jobs={importJobs} drafts={productDrafts}
              history={priceHistory} details={privateDetailsMap} sync={upsertProductInState} refresh={loadCatalogueModuleData}
              saved={rows=>setPrivateDetailsMap(prev=>({...prev,...Object.fromEntries(rows.map(r=>[r.productId,r]))}))}/>}
            <SupplierManager
              suppliers={suppliers}
              categories={categories}
              actor={{
                uid: authUser.uid,
                email: authUser.email || 'admin@walldecor99.com',
                role: isSuperAdmin ? 'super_admin' : 'staff',
              }}
              isSuperAdmin={isSuperAdmin}
              onSuppliersChange={setSuppliers}
              onToast={showToast}
            />
            </>
          )}

          {/* 1. OVERVIEW */}
          {adminSection === 'overview' && (
            <div className="space-y-6">
              {catalogueSource !== 'firestore' && isSuperAdmin && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                      First-Time Cloud Database Seed
                    </p>
                    <p className="text-xs sm:text-sm text-amber-950/80">
                      Your live Firestore database is connected and empty. Run the idempotent sample
                      migration once to populate all 12 categories (with 3D icons), products,
                      banners, and public settings.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={migrating}
                    onClick={() => void handleRunMigration()}
                    className="h-10 px-4 rounded-xl bg-[#292929] text-white text-xs font-semibold whitespace-nowrap inline-flex items-center gap-2 cursor-pointer shrink-0 disabled:opacity-60"
                  >
                    {migrating ? <Loader2 className="w-4 h-4 animate-spin text-[#C5A574]" /> : <Database className="w-4 h-4 text-[#C5A574]" />}
                    {migrating ? 'Migrating...' : 'Migrate Sample Catalogue'}
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
                <div className="bg-white rounded-2xl p-5 border border-[#E8E2D8]">
                  <p className="text-xs text-[#292929]/55">Loaded SKUs</p>
                  <p className="font-display text-2xl sm:text-3xl font-semibold text-[#292929] mt-1 tabular-nums">
                    {products.length}
                  </p>
                  <p className="text-[11px] text-[#8C6D3F] mt-1">
                    {products.filter((p) => p.published !== false && !p.archived).length} published
                  </p>
                </div>
                <div className="bg-white rounded-2xl p-5 border border-[#E8E2D8]">
                  <p className="text-xs text-[#292929]/55">Categories</p>
                  <p className="font-display text-2xl sm:text-3xl font-semibold text-[#292929] mt-1 tabular-nums">
                    {categories.length}
                  </p>
                  <p className="text-[11px] text-[#292929]/55 mt-1">
                    {subcategories.length} subcategories · {brands.length} brands
                  </p>
                </div>
                <div className="bg-white rounded-2xl p-5 border border-[#E8E2D8]">
                  <p className="text-xs text-[#292929]/55">Quotes, Orders &amp; Enquiries</p>
                  <p className="font-display text-2xl sm:text-3xl font-semibold text-[#292929] mt-1 tabular-nums">
                    {quotations.length + orders.length + enquiries.length}
                  </p>
                  <p className="text-[11px] text-[#292929]/55 mt-1">{customers.length} users</p>
                </div>
                <div className="bg-white rounded-2xl p-5 border border-[#E8E2D8]">
                  <p className="text-xs text-[#292929]/55">Confirmed order value</p>
                  <p className="font-display text-2xl sm:text-3xl font-semibold text-[#8C6D3F] mt-1 tabular-nums">
                    {formatCurrency(confirmedOrders, settings.currencySymbol)}
                  </p>
                  <p className="text-[11px] text-[#292929]/55 mt-1">Loaded orders · includes dispatched and delivered</p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <section className="bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-semibold text-[#292929]">
                      Recent Orders
                    </h2>
                    <button
                      type="button"
                      onClick={() => setAdminSection('orders')}
                      className="text-xs font-medium text-[#8C6D3F] cursor-pointer"
                    >
                      Manage →
                    </button>
                  </div>
                  <div className="divide-y divide-[#EDE6DB]">
                    {orders.slice(0, 4).map((ord) => (
                      <div key={ord.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#292929] tabular-nums">
                            {ord.reference} · {ord.customerName}
                          </p>
                          <p className="text-xs text-[#292929]/60 truncate">{ord.itemsSummary}</p>
                        </div>
                        <span className="text-xs font-semibold text-[#8C6D3F] tabular-nums shrink-0">
                          {formatCurrency(ord.totalValue, settings.currencySymbol)}
                        </span>
                      </div>
                    ))}
                    {orders.length === 0 && (
                      <p className="py-4 text-xs text-[#292929]/55">No orders recorded yet.</p>
                    )}
                  </div>
                </section>

                <section className="bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3">
                  <h2 className="font-display text-sm font-semibold text-[#292929]">
                    Live Firebase Backend Status
                  </h2>
                  <ul className="space-y-2 text-xs text-[#292929]/75">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      Firestore Database: <strong className="text-[#292929]">{connectionHealth?.reachable ? 'Reachable' : 'Checking...'}</strong>
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      Security Rules: Deployed (Default-Deny, RBAC, Commercial Isolation)
                    </li>
                    <li className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#8C6D3F] shrink-0" />
                      Authenticated as: <strong className="text-[#292929]">{userRole}</strong> ({authUser?.email})
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      Cloud Storage: Provisioned (<strong className="text-[#292929]">{FIREBASE_META.storageBucket}</strong>)
                    </li>
                  </ul>
                  <div className="pt-2 border-t border-[#EDE6DB]">
                    <button
                      type="button"
                      onClick={() => setAdminSection('universal-import')}
                      className="w-full h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 text-[#C5A574]" />
                      Open importer · Upload → Review → Publish
                    </button>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* 2. PRODUCT MANAGEMENT */}
          {adminSection === 'products' && (
            <div className="bg-white rounded-3xl border border-[#E8E2D8] overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-[#EDE6DB] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <input
                  type="search"
                  aria-label="Filter admin product list"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Search SKU code, name, brand, or category..."
                  className="w-full sm:w-80 h-10 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs sm:text-sm focus:outline-none focus:border-[#C5A574]"
                />
                <p className="text-xs text-[#292929]/55 tabular-nums">
                  {filteredProducts.length} of {products.length} products
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#EDE6DB] bg-[#FAF8F2]/70 text-[11px] font-semibold text-[#292929]/60">
                      <th className="py-3 px-4">Product</th>
                      <th className="py-3 px-4">SKU</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Price</th>
                      <th className="py-3 px-4">Visibility</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDE6DB] text-xs sm:text-sm">
                    {filteredProducts.map((p) => (
                      <tr key={p.id} className={`hover:bg-[#FAF8F2]/50 ${p.archived ? 'opacity-60' : ''}`}>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <img
                              src={p.thumbnailImage || p.images[0]}
                              alt=""
                              className="w-10 h-10 rounded-xl object-cover bg-[#FAF8F2] shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="font-semibold text-[#292929] truncate max-w-[220px]">
                                {p.name}
                              </p>
                              <p className="text-[11px] text-[#292929]/55 truncate max-w-[220px]">
                                {p.brand} · {p.availability}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-[#8C6D3F] tabular-nums whitespace-nowrap">
                          {p.code}
                        </td>
                        <td className="py-3 px-4 text-[#292929]/75 whitespace-nowrap">
                          {categories.find((c) => c.id === p.categoryId)?.name ?? p.categoryId}
                        </td>
                        <td className="py-3 px-4 font-semibold tabular-nums whitespace-nowrap">
                          {formatCurrency(p.price, settings.currencySymbol)}{' '}
                          <span className="text-[11px] font-normal text-[#292929]/55">{p.unit}</span>
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          {p.archived ? (
                            <span className="text-red-700 font-medium">Archived</span>
                          ) : p.published === false ? (
                            <span className="text-amber-700 font-medium">Draft</span>
                          ) : (
                            <span className="text-emerald-700 font-medium">Published</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => updateProduct({ ...p, published: p.published === false })}
                            title={p.published === false ? 'Publish product' : 'Unpublish to draft'}
                            aria-label={`Toggle publish for ${p.name}`}
                            className="p-2 rounded-lg text-[#292929]/65 hover:bg-[#EDE6DB] cursor-pointer"
                          >
                            {p.published === false ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => archiveProduct(p.id, !p.archived)}
                            title={p.archived ? 'Restore product' : 'Soft archive product'}
                            aria-label={`Archive or restore ${p.name}`}
                            className="p-2 rounded-lg text-[#292929]/65 hover:bg-[#EDE6DB] cursor-pointer ml-0.5"
                          >
                            {p.archived ? <RotateCcw className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(p);
                              setProductModalOpen(true);
                            }}
                            aria-label={`Edit ${p.name}`}
                            className="p-2 rounded-lg text-[#292929]/70 hover:bg-[#EDE6DB] cursor-pointer ml-0.5"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {isSuperAdmin &&
                            (confirmDeleteId === p.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  deleteProduct(p.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="px-2 py-1 ml-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Confirm
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(p.id)}
                                aria-label={`Delete ${p.name}`}
                                className="p-2 rounded-lg text-[#292929]/55 hover:text-red-600 hover:bg-red-50 cursor-pointer ml-0.5"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. CATEGORY MANAGEMENT */}
          {adminSection === 'categories' && isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newCatName.trim()) return;
                  addCategory({
                    slug: newCatName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                    name: newCatName.trim(),
                    nameHi: newCatName.trim(),
                    shortDesc: newCatDesc.trim() || 'Custom interior category',
                    iconImage: ASSETS.categories.allProducts,
                    sortOrder: categories.length + 1,
                  });
                  setNewCatName('');
                  setNewCatDesc('');
                }}
                className="lg:col-span-4 bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3 h-fit"
              >
                <h2 className="font-display text-sm font-semibold text-[#292929]">Add Category</h2>
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Category Name"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={newCatDesc}
                  onChange={(e) => setNewCatDesc(e.target.value)}
                  placeholder="Short description"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <button
                  type="submit"
                  className="w-full h-10 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
                >
                  Save to Firestore
                </button>
              </form>

              <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
                {categories.map((cat) => (
                  <div key={cat.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={cat.iconImage}
                        alt=""
                        className="w-11 h-11 rounded-xl object-cover bg-[#FAF8F2] shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#292929] truncate">{cat.name}</p>
                        <p className="text-xs text-[#292929]/55 truncate">{cat.shortDesc}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteCategory(cat.id)}
                      aria-label={`Delete category ${cat.name}`}
                      className="p-2 text-[#292929]/45 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. SUBCATEGORY MANAGEMENT */}
          {adminSection === 'subcategories' && isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newSubName.trim()) return;
                  addSubcategory(newSubCatId, newSubName.trim());
                  setNewSubName('');
                }}
                className="lg:col-span-4 bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3 h-fit"
              >
                <h2 className="font-display text-sm font-semibold text-[#292929]">Add Subcategory</h2>
                <select
                  value={newSubCatId}
                  onChange={(e) => setNewSubCatId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm bg-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  placeholder="Subcategory Name"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <button
                  type="submit"
                  className="w-full h-10 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
                >
                  Save Subcategory
                </button>
              </form>

              <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
                {subcategories.map((sub) => (
                  <div key={sub.id} className="px-4 py-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-[#292929]">{sub.name}</p>
                      <p className="text-xs text-[#8C6D3F]">
                        {categories.find((c) => c.id === sub.categoryId)?.name ?? sub.categoryId}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteSubcategory(sub.id)}
                      aria-label={`Delete subcategory ${sub.name}`}
                      className="p-2 text-[#292929]/45 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. BRAND MANAGEMENT */}
          {adminSection === 'brands' && isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newBrandName.trim()) return;
                  addBrand({
                    name: newBrandName.trim(),
                    origin: newBrandOrigin.trim() || 'India',
                    specialty: newBrandSpec.trim() || 'Interior surfaces',
                  });
                  setNewBrandName('');
                  setNewBrandSpec('');
                }}
                className="lg:col-span-4 bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3 h-fit"
              >
                <h2 className="font-display text-sm font-semibold text-[#292929]">Add Brand</h2>
                <input
                  type="text"
                  value={newBrandName}
                  onChange={(e) => setNewBrandName(e.target.value)}
                  placeholder="Brand Name"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={newBrandOrigin}
                  onChange={(e) => setNewBrandOrigin(e.target.value)}
                  placeholder="Origin"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={newBrandSpec}
                  onChange={(e) => setNewBrandSpec(e.target.value)}
                  placeholder="Specialty"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <button
                  type="submit"
                  className="w-full h-10 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
                >
                  Save Brand
                </button>
              </form>

              <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
                {brands.map((b) => (
                  <div key={b.id} className="p-4 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[#292929]">
                        {b.name} <span className="text-xs font-normal text-[#8C6D3F]">· {b.origin}</span>
                      </p>
                      <p className="text-xs text-[#292929]/60">{b.specialty}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteBrand(b.id)}
                      aria-label={`Delete brand ${b.name}`}
                      className="p-2 text-[#292929]/45 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. COLLECTION MANAGEMENT */}
          {adminSection === 'collections' && isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newColName.trim()) return;
                  addCollection({
                    name: newColName.trim(),
                    season: newColSeason.trim() || '2026',
                    description: newColDesc.trim() || 'Curated architectural interior series',
                    coverImage: ASSETS.hero.livingRoom,
                  });
                  setNewColName('');
                  setNewColDesc('');
                }}
                className="lg:col-span-4 bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3 h-fit"
              >
                <h2 className="font-display text-sm font-semibold text-[#292929]">Add Collection</h2>
                <input
                  type="text"
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  placeholder="Collection Title"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={newColSeason}
                  onChange={(e) => setNewColSeason(e.target.value)}
                  placeholder="Season / Edition"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={newColDesc}
                  onChange={(e) => setNewColDesc(e.target.value)}
                  placeholder="Description"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <button
                  type="submit"
                  className="w-full h-10 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
                >
                  Save Collection
                </button>
              </form>

              <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {collections.map((col) => (
                  <div key={col.id} className="bg-white rounded-2xl border border-[#E8E2D8] overflow-hidden">
                    <img src={col.coverImage} alt={col.name} className="w-full h-32 object-cover" />
                    <div className="p-4 flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium text-[#8C6D3F]">{col.season}</p>
                        <p className="font-display text-sm font-semibold text-[#292929]">{col.name}</p>
                        <p className="text-xs text-[#292929]/60 mt-1">{col.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteCollection(col.id)}
                        aria-label={`Delete collection ${col.name}`}
                        className="p-1.5 text-[#292929]/45 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 7. HOMEPAGE BANNERS */}
          {adminSection === 'banners' && isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!bannerHeadline.trim()) return;
                  await saveBanner({
                    id: `banner-${Date.now()}`,
                    eyebrow: bannerEyebrow.trim(),
                    headline: bannerHeadline.trim(),
                    sub: bannerSub.trim(),
                    image: bannerImage,
                    targetCategory: bannerCat,
                    sortOrder: banners.length + 1,
                    active: true,
                  });
                  setBannerHeadline('');
                  setBannerSub('');
                }}
                className="lg:col-span-4 bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3 h-fit"
              >
                <h2 className="font-display text-sm font-semibold text-[#292929]">Add Hero Banner</h2>
                <input
                  type="text"
                  value={bannerEyebrow}
                  onChange={(e) => setBannerEyebrow(e.target.value)}
                  placeholder="Eyebrow Label"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={bannerHeadline}
                  onChange={(e) => setBannerHeadline(e.target.value)}
                  placeholder="Headline *"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={bannerSub}
                  onChange={(e) => setBannerSub(e.target.value)}
                  placeholder="Subtitle"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <select
                  value={bannerImage}
                  onChange={(e) => setBannerImage(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm bg-white"
                >
                  <option value={ASSETS.hero.livingRoom}>Living Room Hero</option>
                  <option value={ASSETS.hero.diningMarble}>Dining Marble Hero</option>
                  <option value={ASSETS.hero.bedroomMural}>Bedroom Mural Hero</option>
                </select>
                <select
                  value={bannerCat}
                  onChange={(e) => setBannerCat(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm bg-white"
                >
                  <option value="all-products">All Products</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="w-full h-10 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
                >
                  Save Banner to Firestore
                </button>
              </form>

              <div className="lg:col-span-8 space-y-3">
                {banners.map((b) => (
                  <div
                    key={b.id}
                    className="bg-white rounded-2xl border border-[#E8E2D8] p-4 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img src={b.image} alt={b.headline} className="w-20 h-14 rounded-xl object-cover shrink-0" />
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-[#8C6D3F]">{b.eyebrow}</p>
                        <p className="text-sm font-semibold text-[#292929] truncate">{b.headline}</p>
                        <p className="text-xs text-[#292929]/60 truncate">{b.sub}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void saveBanner({ ...b, active: !b.active })}
                        className="h-8 px-3 rounded-lg bg-[#FAF8F2] border border-[#E8E2D8] text-xs font-medium cursor-pointer"
                      >
                        {b.active ? 'Active' : 'Hidden'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteBanner(b.id)}
                        className="p-2 text-[#292929]/45 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 8. DIGITAL CATALOGUES */}
          {adminSection === 'catalogues' && isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!catDocTitle.trim()) return;
                  await saveCatalogueDoc({
                    id: `catdoc-${Date.now()}`,
                    title: catDocTitle.trim(),
                    collectionName: catDocCollection.trim(),
                    coverImage: ASSETS.studio.wallpaper,
                    pageCount: catDocPages,
                    published: true,
                  });
                  setCatDocTitle('');
                }}
                className="lg:col-span-4 bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3 h-fit"
              >
                <h2 className="font-display text-sm font-semibold text-[#292929]">Register Digital Lookbook</h2>
                <input
                  type="text"
                  value={catDocTitle}
                  onChange={(e) => setCatDocTitle(e.target.value)}
                  placeholder="Catalogue Title *"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={catDocCollection}
                  onChange={(e) => setCatDocCollection(e.target.value)}
                  placeholder="Collection Name"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="number"
                  min={1}
                  value={catDocPages}
                  onChange={(e) => setCatDocPages(Number(e.target.value))}
                  placeholder="Page Count"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm tabular-nums"
                />
                <button
                  type="submit"
                  className="w-full h-10 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
                >
                  Save Catalogue to Firestore
                </button>
              </form>

              <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
                {catalogues.map((c) => (
                  <div key={c.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#292929]">{c.title}</p>
                      <p className="text-xs text-[#292929]/60">
                        {c.collectionName} · {c.pageCount || 24} pages · {c.published ? 'Published' : 'Draft'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteCatalogueDoc(c.id)}
                      className="p-2 text-[#292929]/45 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 9. CLOUD STORAGE IMAGE UPLOADER */}
          {adminSection === 'images' && (
            <div className="bg-white rounded-3xl p-6 border border-[#E8E2D8] space-y-5">
              <div>
                <h2 className="font-display text-base font-semibold text-[#292929]">
                  Firebase Cloud Storage Media Uploader
                </h2>
                <p className="text-xs text-[#292929]/65 mt-1">
                  Validates JPG/PNG/WebP/AVIF, compresses via client-side Canvas, generates a 420px
                  thumbnail, and uploads to <code className="bg-[#FAF8F2] px-1 rounded">products/&#123;productId&#125;/original|thumbnails/</code>.
                  Never saves raw Base64 strings inside Firestore documents.
                </p>
              </div>

              <div className="max-w-sm">
                <label htmlFor="up-sku" className="block text-xs text-[#292929]/65 mb-1">
                  Target Product Document ID
                </label>
                <select
                  id="up-sku"
                  value={uploadTargetSku}
                  onChange={(e) => setUploadTargetSku(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm bg-white"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex flex-col items-center justify-center border-2 border-dashed border-[#C5A574]/60 rounded-2xl p-8 bg-[#FAF8F2] hover:bg-[#EDE6DB]/50 transition-colors cursor-pointer text-center">
                <Upload className="w-7 h-7 text-[#8C6D3F] mb-2" />
                <span className="text-sm font-semibold text-[#292929]">
                  {uploadPct !== null ? `Compressing & Uploading (${uploadPct}%)...` : 'Select Product Image (JPG, PNG, WebP, AVIF)'}
                </span>
                <span className="text-xs text-[#292929]/55 mt-1">
                  Max 10 MB · Auto-compressed WebP + 420px thumbnail · Bucket: {FIREBASE_META.storageBucket}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  onChange={handleStorageUpload}
                  className="hidden"
                />
              </label>

              {storageFeedback && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 leading-relaxed">
                  <strong>Storage Billing / Activation Notice:</strong> {storageFeedback}
                </div>
              )}

              {uploadedAssets.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {uploadedAssets.map((a, idx) => (
                    <div key={`${a.name}-${idx}`} className="rounded-2xl overflow-hidden border border-[#EDE6DB]">
                      <img src={a.thumb} alt={a.name} className="w-full aspect-[4/3] object-cover" />
                      <p className="p-2 text-[11px] text-[#292929]/70 truncate">{a.name}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 10. BULK CSV UPLOAD */}
          {adminSection === 'bulk-upload' && (
            <div className="bg-white rounded-3xl p-6 border border-[#E8E2D8] space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#292929]">
                  Bulk CSV Firestore Importer
                </h2>
                <p className="text-xs text-[#292929]/60 mt-1">
                  Format:{' '}
                  <code className="bg-[#FAF8F2] px-1.5 py-0.5 rounded">
                    code,name,categoryId,subcategory,brand,collection,material,price,unit,coverageSqFt
                  </code>
                </p>
              </div>
              <textarea
                rows={6}
                aria-label="Bulk CSV product rows"
                value={bulkCsvText}
                onChange={(e) => setBulkCsvText(e.target.value)}
                className="w-full p-4 rounded-2xl border border-[#E8E2D8] font-mono text-xs bg-[#FAF8F2]"
              />
              <button
                type="button"
                onClick={handleBulkImportCsv}
                className="h-11 px-6 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold cursor-pointer"
              >
                Import CSV Rows to Cloud Firestore
              </button>
            </div>
          )}

          {/* 11. PRICE MANAGEMENT */}
          {adminSection === 'pricing' && isSuperAdmin && (
            <div className="space-y-5">
              <div className="bg-white rounded-2xl p-5 border border-[#E8E2D8] flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[180px]">
                  <label htmlFor="pm-cat" className="block text-xs text-[#292929]/65 mb-1">
                    Target Category
                  </label>
                  <select
                    id="pm-cat"
                    value={priceAdjustCat}
                    onChange={(e) => setPriceAdjustCat(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm bg-white"
                  >
                    <option value="all-products">All Products</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="w-32">
                  <label htmlFor="pm-pct" className="block text-xs text-[#292929]/65 mb-1">
                    Adjustment (%)
                  </label>
                  <input
                    id="pm-pct"
                    type="number"
                    value={priceAdjustPct}
                    onChange={(e) => setPriceAdjustPct(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm tabular-nums"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => bulkAdjustPrices(priceAdjustCat, priceAdjustPct)}
                  className="h-10 px-5 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
                >
                  Apply Batch Update in Firestore
                </button>
              </div>

              <div className="bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
                {products.map((p) => (
                  <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-[#8C6D3F] tabular-nums">{p.code}</p>
                      <p className="text-sm font-semibold text-[#292929]">{p.name}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[#292929]/55">{settings.currencySymbol}</span>
                      <input
                        type="number"
                        min={1}
                        aria-label={`Price for ${p.name}`}
                        defaultValue={p.price}
                        onBlur={(e) => {
                          const nextVal = Math.max(1, Number(e.target.value));
                          if (nextVal !== p.price) updateProduct({ ...p, price: nextVal });
                        }}
                        className="w-28 h-9 px-3 rounded-xl border border-[#E8E2D8] text-sm font-semibold tabular-nums"
                      />
                      <span className="text-xs text-[#292929]/55 w-16">{p.unit}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 12. CUSTOMERS */}
          {adminSection === 'customers' && isSuperAdmin && (
            <div className="bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
              <div className="p-4">
                <input value={customerQuery} onChange={e=>setCustomerQuery(e.target.value)} className="rounded-xl p-3 border w-full" placeholder="Find customer by phone, name, email or city"/>
                <p className="text-xs mt-2">{foundCustomers.length} matching accounts</p>
              </div>
              {foundCustomers.map((c) => (
                <div key={c.id} className="p-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#292929]">
                      {c.name}{' '}
                      {c.role && (
                        <span className="text-[11px] font-medium text-[#8C6D3F]">({c.role})</span>
                      )}
                    </p>
                    <p className="text-xs text-[#292929]/60">
                      {c.email} · {c.type} · {c.city} · {c.phone}
                    </p>
                    <p className="text-[11px] font-mono text-[#292929]/45">UID: {c.id}</p>
                  </div>
                  <p className="text-xs text-[#8C6D3F] font-medium tabular-nums">
                    Active {c.lastActive}
                  </p>
                </div>
              ))}
              {customers.length === 0 && (
                <p className="p-6 text-xs text-[#292929]/60">No registered users in Firestore yet.</p>
              )}
            </div>
          )}

          {/* 13. QUOTATIONS */}
          {adminSection === 'quotations' && hasAdminAccess && authUser && isSuperAdmin && <Sales138 key={authUser.uid} uid={authUser.uid} products={products} details={privateDetailsMap} quotes={quotations} sync={syncQuote138} orders={orders} ordered={syncOrder14}/>}
          {adminSection === 'quotations' && hasAdminAccess && (isSuperAdmin || FEATURE_FLAGS.advancedBilling) && (
            <div className="bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
              {quotations.map((q) => (
                <div key={q.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-[#8C6D3F] tabular-nums">
                      {q.quoteNumber} · {q.createdAt}
                    </p>
                    <p className="text-sm font-semibold text-[#292929]">
                      {q.projectTitle} — {q.customerName}
                    </p>
                    <p className="text-xs text-[#292929]/60">
                      {q.customerPhone} · {q.items.length} item(s) · Total{' '}
                      <strong className="text-[#292929] tabular-nums">
                        {formatCurrency(q.grandTotal, settings.currencySymbol)}
                      </strong>
                    </p>
                  </div>

                  <select
                    aria-label={`Status for quotation ${q.quoteNumber}`}
                    value={q.status}
                    onChange={(e) =>
                      updateQuotationStatus(q.id, e.target.value as Quotation['status'])
                    }
                    className="h-9 px-3 rounded-xl border border-[#E8E2D8] text-xs font-medium bg-[#FAF8F2]"
                  >
                    <option value="Draft">Draft</option>
                    <option value="Sent">Sent</option>
                    <option value="Approved">Approved</option>
                    {isSuperAdmin && <option value="Archived">Archived</option>}
                  </select>
                </div>
              ))}
              {quotations.length === 0 && (
                <p className="p-6 text-xs text-[#292929]/60">No quotations in Firestore yet.</p>
              )}
            </div>
          )}

          {/* 14. ORDERS */}
          {adminSection === 'orders' && hasAdminAccess && (isSuperAdmin || FEATURE_FLAGS.onlinePayments) && (
            <div className="bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
              {orders.map((ord) => (
                <div key={ord.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-0.5 max-w-xl">
                    <p className="text-xs font-semibold text-[#8C6D3F] tabular-nums">
                      {ord.reference} · {ord.channel} · {ord.createdAt}
                    </p>
                    <p className="text-sm font-semibold text-[#292929]">
                      {ord.customerName} ({ord.customerPhone})
                    </p>
                    <p className="text-xs text-[#292929]/65">{ord.itemsSummary}</p>
                    <p className="text-xs font-semibold text-[#292929] tabular-nums">
                      Value: {formatCurrency(ord.totalValue, settings.currencySymbol)}
                    </p>
                  </div>

                  <select
                    aria-label={`Status for order ${ord.reference}`}
                    value={ord.status}
                    onChange={(e) =>
                      updateOrderStatus(ord.id, e.target.value as OrderEnquiry['status'])
                    }
                    className="h-9 px-3 rounded-xl border border-[#E8E2D8] text-xs font-medium bg-[#FAF8F2]"
                  >
                    <option value="New Enquiry">New Enquiry</option>
                    <option value="In Review">In Review</option>
                    <option value="Confirmed">Confirmed</option>
                    <option value="Dispatched">Dispatched</option>
                    <option value="Delivered">Delivered</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>
              ))}
              {orders.length === 0 && (
                <p className="p-6 text-xs text-[#292929]/60">No orders in Firestore yet.</p>
              )}
            </div>
          )}

          {/* 15. PRODUCT ENQUIRIES */}
          {adminSection === 'enquiries' && (
            <div className="bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
              {enquiries.map((enq) => (
                <div key={enq.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-0.5 max-w-xl">
                    <p className="text-xs font-semibold text-[#8C6D3F]">
                      {enq.productName || 'General Enquiry'} · {enq.city || 'India'} · {enq.createdAt}
                    </p>
                    <p className="text-sm font-semibold text-[#292929]">
                      {enq.customerName} ({enq.customerPhone})
                    </p>
                    <p className="text-xs text-[#292929]/70">{enq.message}</p>
                  </div>
                  <select
                    aria-label={`Status for enquiry ${enq.id}`}
                    value={enq.status}
                    onChange={(e) =>
                      updateEnquiryStatus(enq.id, e.target.value as EnquiryRecord['status'])
                    }
                    className="h-9 px-3 rounded-xl border border-[#E8E2D8] text-xs font-medium bg-[#FAF8F2]"
                  >
                    <option value="New">New</option>
                    <option value="Contacted">Contacted</option>
                    <option value="Quoted">Quoted</option>
                    <option value="Closed">Closed</option>
                  </select>
                </div>
              ))}
              {enquiries.length === 0 && (
                <p className="p-6 text-xs text-[#292929]/60">No customer enquiries logged in Firestore yet.</p>
              )}
            </div>
          )}

          {/* 16. ROLES & STAFF RBAC */}
          {adminSection === 'staff' && isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!roleUid.trim() || !roleEmail.trim()) return;
                  try {
                    if (roleTarget === 'super_admin') {
                      await addSuperAdmin({
                        uid: roleUid.trim(),
                        email: roleEmail.trim(),
                        displayName: roleName.trim() || undefined,
                      });
                    } else {
                      await addStaffMember({
                        uid: roleUid.trim(),
                        email: roleEmail.trim(),
                        displayName: roleName.trim() || undefined,
                        assignedCategories: roleCategories
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      });
                    }
                    setRoleUid('');
                    setRoleEmail('');
                    setRoleName('');
                    setRoleCategories('');
                  } catch (err) {
                    showToast(extractFriendlyErrorMessage(err));
                  }
                }}
                className="lg:col-span-5 bg-white rounded-2xl p-5 border border-[#E8E2D8] space-y-3 h-fit"
              >
                <h2 className="font-display text-sm font-semibold text-[#292929]">
                  Assign Super Admin or Staff Role
                </h2>
                <p className="text-xs text-[#292929]/60">
                  Copy a verified user&apos;s UID from Customers &amp; Users, then grant role access.
                  Enforced directly by Firestore Security Rules.
                </p>
                <select
                  value={roleTarget}
                  onChange={(e) => setRoleTarget(e.target.value as 'staff' | 'super_admin')}
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm bg-white"
                >
                  <option value="staff">Staff (Products / Orders / Enquiries)</option>
                  <option value="super_admin">Super Admin (Full Control)</option>
                </select>
                <input
                  type="text"
                  required
                  value={roleUid}
                  onChange={(e) => setRoleUid(e.target.value)}
                  placeholder="Firebase Auth UID *"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm font-mono"
                />
                <input
                  type="email"
                  required
                  value={roleEmail}
                  onChange={(e) => setRoleEmail(e.target.value)}
                  placeholder="Verified User Email *"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                <input
                  type="text"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="Display Name"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                />
                {roleTarget === 'staff' && (
                  <input
                    type="text"
                    value={roleCategories}
                    onChange={(e) => setRoleCategories(e.target.value)}
                    placeholder="Assigned category IDs (empty = all)"
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                  />
                )}
                <button
                  type="submit"
                  className="w-full h-10 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
                >
                  Grant Role in Firestore
                </button>
              </form>

              <div className="lg:col-span-7 space-y-4">
                <div className="bg-white rounded-2xl border border-[#E8E2D8] p-5 space-y-3">
                  <h3 className="font-display text-sm font-semibold text-[#292929]">
                    Super Admins ({adminRegistry.length + 1})
                  </h3>
                  <div className="p-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs">
                    <p className="font-semibold text-[#292929]">{FIREBASE_META.bootstrapSuperAdminEmail}</p>
                    <p className="text-[#8C6D3F]">Bootstrap Super Admin (hard-pinned in firestore.rules)</p>
                  </div>
                  {adminRegistry.map((a) => (
                    <div key={a.uid} className="p-3 rounded-xl border border-[#EDE6DB] flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-semibold text-[#292929]">{a.email}</p>
                        <p className="font-mono text-[#292929]/50">{a.uid}</p>
                      </div>
                      {a.uid !== authUser?.uid && (
                        <button
                          type="button"
                          onClick={() => void removeSuperAdmin(a.uid, a.email)}
                          className="text-red-600 font-semibold cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="bg-white rounded-2xl border border-[#E8E2D8] p-5 space-y-3">
                  <h3 className="font-display text-sm font-semibold text-[#292929]">
                    Active Staff ({staffRegistry.length})
                  </h3>
                  {staffRegistry.map((s) => (
                    <div key={s.uid} className="p-3 rounded-xl border border-[#EDE6DB] flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-semibold text-[#292929]">{s.email}</p>
                        <p className="text-[#292929]/60">
                          Categories: {s.assignedCategories.length > 0 ? s.assignedCategories.join(', ') : 'All'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeStaffMember(s.uid, s.email)}
                        className="text-red-600 font-semibold cursor-pointer"
                      >
                        Revoke
                      </button>
                    </div>
                  ))}
                  {staffRegistry.length === 0 && (
                    <p className="text-xs text-[#292929]/55">No staff accounts assigned yet.</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 17. IMMUTABLE AUDIT LOGS */}
          {adminSection === 'audit-logs' && isSuperAdmin && (
            <div className="bg-white rounded-2xl border border-[#E8E2D8] divide-y divide-[#EDE6DB]">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold text-[#292929]">
                      <span className="text-[#8C6D3F] font-mono mr-2">{log.action}</span>
                      {log.summary}
                    </p>
                    <p className="text-[#292929]/55 mt-0.5">
                      By {log.actorEmail} ({log.actorRole}) · {log.entityType}/{log.entityId}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-[#292929]/50">
                    {log.createdAt.slice(0, 19).replace('T', ' ')}
                  </span>
                </div>
              ))}
              {auditLogs.length === 0 && (
                <p className="p-6 text-xs text-[#292929]/60">
                  No audit events logged yet. Every product, pricing, role, and settings mutation appends an immutable entry here.
                </p>
              )}
            </div>
          )}

          {/* 18. FIREBASE OPERATIONS, MIGRATION & COST MONITORING */}
          {adminSection === 'firebase-ops' && isSuperAdmin && (
            <div className="space-y-5">
              <div className="bg-white rounded-3xl p-6 border border-[#E8E2D8] space-y-4">
                <h2 className="font-display text-base font-semibold text-[#292929]">
                  Idempotent Sample Catalogue Migration
                </h2>
                <p className="text-xs sm:text-sm text-[#292929]/70 leading-relaxed">
                  Seeds all 12 categories (preserving photorealistic 3D icons), subcategories,
                  brands, collections, sample products with search tokens, hero banners, digital
                  catalogues, and public settings into Cloud Firestore. Existing production records
                  are <strong>never overwritten</strong> and nothing is deleted.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={migrating}
                    onClick={() => void handleRunMigration()}
                    className="h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {migrating ? <Loader2 className="w-4 h-4 animate-spin text-[#C5A574]" /> : <Database className="w-4 h-4 text-[#C5A574]" />}
                    {migrating ? 'Migrating...' : 'Run Safe Idempotent Migration'}
                  </button>
                  {migrationStatus && (
                    <span className="text-xs font-medium text-[#8C6D3F]">{migrationStatus}</span>
                  )}
                </div>

                {migrationResult && (
                  <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <p className="text-[#292929]/55">Products Seeded</p>
                      <p className="font-semibold text-[#292929] text-base tabular-nums">{migrationResult.productsSeeded}</p>
                    </div>
                    <div>
                      <p className="text-[#292929]/55">Categories</p>
                      <p className="font-semibold text-[#292929] text-base tabular-nums">{migrationResult.categoriesSeeded}</p>
                    </div>
                    <div>
                      <p className="text-[#292929]/55">Banners &amp; Lookbooks</p>
                      <p className="font-semibold text-[#292929] text-base tabular-nums">
                        {migrationResult.bannersSeeded + migrationResult.cataloguesSeeded}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#292929]/55">Skipped Existing</p>
                      <p className="font-semibold text-[#8C6D3F] text-base tabular-nums">{migrationResult.skippedExisting}</p>
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-white rounded-3xl p-6 border border-[#E8E2D8] space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#292929] inline-flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#8C6D3F]" />
                      Firebase Cloud Storage Security &amp; Connectivity Diagnostic (Super Admin Only)
                    </h2>
                    <p className="text-xs text-[#292929]/70 mt-1 leading-relaxed max-w-2xl">
                      Uploads a tiny 67-byte non-confidential 1×1 PNG privately to{' '}
                      <code className="bg-[#FAF8F2] px-1 rounded">admin-diagnostics/{'{uid}'}/</code>{' '}
                      (no persistent public download URL is generated), verifies authenticated SDK byte read
                      integrity, and immediately deletes the test file.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={storageDiagRunning || !authUser?.uid}
                    onClick={() => void handleRunStorageDiagnostic()}
                    className="h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    {storageDiagRunning ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#C5A574]" />
                    ) : (
                      <Upload className="w-4 h-4 text-[#C5A574]" />
                    )}
                    {storageDiagRunning ? 'Running Diagnostic...' : 'Run Upload / Read / Delete Test'}
                  </button>
                </div>

                {storageDiagResult && (
                  <div
                    className={`rounded-2xl p-4 border space-y-3 text-xs ${
                      storageDiagResult.overallOk
                        ? 'bg-emerald-50/60 border-emerald-200'
                        : 'bg-amber-50/70 border-amber-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`font-semibold inline-flex items-center gap-1.5 ${
                          storageDiagResult.overallOk ? 'text-emerald-900' : 'text-amber-900'
                        }`}
                      >
                        {storageDiagResult.overallOk ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                        ) : (
                          <ShieldAlert className="w-4 h-4 text-amber-700" />
                        )}
                        {storageDiagResult.overallOk
                          ? 'Storage Verified: Upload, Authenticated Read & Cleanup Delete Passed'
                          : 'Storage Action Required'}
                      </span>
                      <span className="text-[11px] text-[#292929]/65 tabular-nums">
                        {storageDiagResult.bucket} ({storageDiagResult.region}) · {storageDiagResult.totalLatencyMs} ms
                      </span>
                    </div>

                    <p className="text-[11px] text-[#292929]/75 font-mono break-all">
                      Path: {storageDiagResult.testedPath}
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      {(
                        [
                          ['1. Private Upload (PNG)', storageDiagResult.steps.upload],
                          ['2. Authenticated Read', storageDiagResult.steps.read],
                          ['3. Cleanup Delete', storageDiagResult.steps.delete],
                        ] as const
                      ).map(([label, step]) => (
                        <div
                          key={label}
                          className="rounded-xl bg-white/90 border border-[#E8E2D8] p-3 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#292929]">{label}</span>
                            <span
                              className={`text-[10px] font-semibold uppercase tracking-wide ${
                                step.status === 'pass'
                                  ? 'text-emerald-700'
                                  : step.status === 'fail'
                                    ? 'text-red-700'
                                    : 'text-[#292929]/45'
                              }`}
                            >
                              {step.status} {step.latencyMs > 0 ? `(${step.latencyMs}ms)` : ''}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#292929]/70 leading-relaxed">{step.message}</p>
                        </div>
                      ))}
                    </div>

                    <p className="text-[11px] text-[#292929]/80 leading-relaxed border-t border-[#E8E2D8]/80 pt-2.5">
                      <strong>Guidance:</strong> {storageDiagResult.guidance}
                    </p>
                  </div>
                )}
              </div>

              <div className="bg-white rounded-3xl p-6 border border-[#E8E2D8] space-y-3 text-xs text-[#292929]/75">
                <h2 className="font-display text-base font-semibold text-[#292929]">
                  Connected Firebase Architecture &amp; Security Guardrails
                </h2>
                <p>
                  <strong>Project ID:</strong> <code>{FIREBASE_META.projectId}</code> ·{' '}
                  <strong>Named Firestore DB:</strong> <code>{FIREBASE_META.firestoreDatabaseId}</code>
                </p>
                <p>
                  <strong>Cloud Storage Bucket:</strong> <code>{FIREBASE_META.storageBucket}</code> ({FIREBASE_META.storageRegion}) ·{' '}
                  <code>{FIREBASE_META.storageBucketUrl}</code>
                </p>
                <p>
                  <strong>Confidential Asset Isolation:</strong> Original supplier PDFs (
                  <code className="bg-[#FAF8F2] px-1 rounded">private-catalogues/</code>) and unpublished
                  product draft images (<code className="bg-[#FAF8F2] px-1 rounded">private-drafts/</code>)
                  are stored privately with <strong>no persistent public download URLs</strong> and read
                  strictly through authenticated SDK calls. Draft images are promoted to{' '}
                  <code className="bg-[#FAF8F2] px-1 rounded">products/</code> only when explicitly published.
                </p>
                <p>
                  <strong>Named Database Storage Auth Note:</strong> Firebase Storage Rules can only query
                  the <code>(default)</code> Firestore database directly. Additional Admins/Staff beyond the
                  verified bootstrap Super Admin require server-minted Firebase Auth custom claims (
                  <code>role</code> + <code>active</code>) or a <code>(default)</code> Firestore role mirror.
                </p>
                <p>
                  <strong>Cost Optimization Active:</strong> 24-SKU cursor pagination (<code>startAfter</code>),
                  debounced search queries, client-side WebP compression + 420px thumbnails, and zero
                  unauthenticated snapshot listeners.
                </p>
              </div>
            </div>
          )}

          {/* 19. SETTINGS */}
          {adminSection === 'settings' && isSuperAdmin && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateSettings(settingsDraft);
              }}
              className="bg-white rounded-3xl p-6 border border-[#E8E2D8] space-y-5 max-w-2xl"
            >
              <h2 className="font-display text-base font-semibold text-[#292929]">
                Storefront &amp; Commercial Defaults (Firestore: appSettings/public)
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="set-wa" className="block text-xs text-[#292929]/65 mb-1">
                    WhatsApp Concierge Number
                  </label>
                  <input
                    id="set-wa"
                    type="text"
                    value={settingsDraft.whatsappNumber}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({ ...s, whatsappNumber: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="set-email" className="block text-xs text-[#292929]/65 mb-1">
                    Support Email
                  </label>
                  <input
                    id="set-email"
                    type="email"
                    value={settingsDraft.supportEmail}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({ ...s, supportEmail: e.target.value }))
                    }
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="set-gst" className="block text-xs text-[#292929]/65 mb-1">
                    Default GST (%)
                  </label>
                  <input
                    id="set-gst"
                    type="number"
                    value={settingsDraft.defaultGstPercent}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({
                        ...s,
                        defaultGstPercent: Number(e.target.value),
                      }))
                    }
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="set-inst" className="block text-xs text-[#292929]/65 mb-1">
                    Default Installation Rate (%)
                  </label>
                  <input
                    id="set-inst"
                    type="number"
                    value={settingsDraft.defaultInstallationPercent}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({
                        ...s,
                        defaultInstallationPercent: Number(e.target.value),
                      }))
                    }
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="h-11 px-6 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
              >
                Save Global Settings to Firestore
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Mobile Admin Navigation Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#292929]/45 backdrop-blur-xs flex lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        >
          <div
            className="w-[82%] max-w-xs bg-white h-full flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-[#EDE6DB]">
              <span className="font-display text-sm font-bold">WALLDECOR99 Admin</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close admin menu"
                className="w-9 h-9 rounded-xl flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3.5">{renderNavList()}</div>
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      <ProductFormModal
        open={productModalOpen}
        editingProduct={editingProduct}
        onClose={() => setProductModalOpen(false)}
      />
    </div>
  );
}
