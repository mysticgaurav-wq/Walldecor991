import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertOctagon,
  Archive,
  BadgeIndianRupee,
  BookOpen,
  Building2,
  CheckCircle2,
  Copy,
  Database,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  History,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Brand,
  CatalogueDocument,
  CatalogueSubTab,
  Category,
  Collection,
  ImportErrorRecord,
  ImportJobRecord,
  PriceHistoryRecord,
  PriceUnit,
  Product,
  ProductDraftRecord,
  ProductPrivateDetail,
  SupplierRecord,
} from '../../types';
import { FEATURE_FLAGS } from '../../config/featureFlags';
import { AuditActor } from '../../firebase/firestoreService';
import {
  CatalogueDashboardStats,
  rollbackImportJobInFirestore,
} from '../../firebase/catalogueImportService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';
import {
  computeCatalogueStatsSummary,
  detectDuplicateProducts,
  getPublishedProductsForCatalogue,
  getSkuPrefixForCategory,
} from '../../utils/catalogueImportEngine';
import { SupplierManager } from './SupplierManager';
import { PdfExtractionWorkspace } from './PdfExtractionWorkspace';
import { ExcelCsvImporter } from './ExcelCsvImporter';
import { BulkMediaZipImporter } from './BulkMediaZipImporter';
import { DraftReviewTable } from './DraftReviewTable';
import { BulkPriceManager } from './BulkPriceManager';

interface CatalogueManagementHubProps {
  initialTab?: CatalogueSubTab;
  catalogues: CatalogueDocument[];
  products: Product[];
  categories: Category[];
  brands: Brand[];
  collections: Collection[];
  suppliers: SupplierRecord[];
  drafts: ProductDraftRecord[];
  importJobs: ImportJobRecord[];
  importErrors: ImportErrorRecord[];
  priceHistory: PriceHistoryRecord[];
  privateDetailsMap: Record<string, ProductPrivateDetail>;
  firestoreStats: CatalogueDashboardStats | null;
  statsLoading: boolean;
  statsError: string | null;
  catalogueSource: 'firestore' | 'seed-preview';
  currencySymbol: string;
  actor: AuditActor;
  isSuperAdmin: boolean;
  onSaveCatalogue: (catDoc: CatalogueDocument) => Promise<void> | void;
  onDeleteCatalogue: (id: string) => Promise<void> | void;
  onSuppliersChange: (next: SupplierRecord[]) => void;
  onDraftsChange: (next: ProductDraftRecord[]) => void;
  onImportJobsChange: (next: ImportJobRecord[]) => void;
  onImportErrorsChange: (next: ImportErrorRecord[]) => void;
  onPriceHistoryChange: (next: PriceHistoryRecord[]) => void;
  onPrivateDetailsChange: (next: Record<string, ProductPrivateDetail>) => void;
  onProductPublished: (product: Product) => void;
  onRefreshProducts: () => void;
  onRefreshCatalogueData: () => Promise<void>;
  onJumpToAdminSection: (section: 'brands' | 'collections' | 'universal-import') => void;
  onToast: (msg: string) => void;
}

const SUB_TABS: Array<{ id: CatalogueSubTab; label: string; icon: React.ElementType; superAdminOnly?: boolean }> = [
  { id: 'all-catalogues', label: 'All Catalogues', icon: BookOpen },
  { id: 'upload-catalogue', label: 'Upload New Catalogue', icon: Upload },
  { id: 'pdf-import', label: 'Universal Importer', icon: FileText },
  { id: 'excel-csv', label: 'Excel & CSV Import', icon: FileSpreadsheet },
  { id: 'bulk-images', label: 'Bulk Images', icon: ImagePlus },
  { id: 'zip-import', label: 'ZIP Import', icon: Archive },
  { id: 'draft-products', label: 'Draft Products', icon: Package },
  { id: 'published-products', label: 'Published Products', icon: CheckCircle2 },
  { id: 'import-history', label: 'Import History', icon: History },
  { id: 'failed-imports', label: 'Failed Imports', icon: AlertOctagon },
  { id: 'duplicates', label: 'Duplicate Products', icon: Copy },
  { id: 'suppliers', label: 'Suppliers', icon: Lock, superAdminOnly: true },
  { id: 'bulk-pricing', label: 'Bulk Pricing', icon: BadgeIndianRupee, superAdminOnly: true },
  { id: 'brands', label: 'Brands', icon: Building2, superAdminOnly: true },
  { id: 'collections', label: 'Collections', icon: Layers, superAdminOnly: true },
];

export function CatalogueManagementHub({
  initialTab = 'all-catalogues',
  catalogues,
  products,
  categories,
  brands,
  collections,
  suppliers,
  drafts,
  importJobs,
  importErrors,
  priceHistory,
  privateDetailsMap,
  firestoreStats,
  statsLoading,
  statsError,
  catalogueSource,
  currencySymbol,
  actor,
  isSuperAdmin,
  onSaveCatalogue,
  onDeleteCatalogue,
  onSuppliersChange,
  onDraftsChange,
  onImportJobsChange,
  onImportErrorsChange,
  onPriceHistoryChange,
  onPrivateDetailsChange,
  onProductPublished,
  onRefreshProducts,
  onRefreshCatalogueData,
  onJumpToAdminSection,
  onToast,
}: CatalogueManagementHubProps) {
  const [activeTab, setActiveTab] = useState<CatalogueSubTab>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [rollingBackJobId, setRollingBackJobId] = useState<string | null>(null);
  const [savingCatalogue, setSavingCatalogue] = useState(false);
  const [catalogueSearch, setCatalogueSearch] = useState('');
  const [catalogueStatusFilter, setCatalogueStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | ImportJobRecord['status']>('all');

  // New Catalogue Creation Form
  const [catTitle, setCatTitle] = useState('');
  const [catBrand, setCatBrand] = useState(brands[0]?.name || '');
  const [catSupplierId, setCatSupplierId] = useState('');
  const [catCategoryId, setCatCategoryId] = useState('wallpaper');
  const [catCollection, setCatCollection] = useState(collections[0]?.name || '2026 Studio Edition');
  const [catYear, setCatYear] = useState('2026');
  const [catSkuPrefix, setCatSkuPrefix] = useState('WP');
  const [catCoverImage, setCatCoverImage] = useState('/images/studio/wallpaper-hero.png');
  const [catPdfUrl, setCatPdfUrl] = useState('');
  const [catPageCount, setCatPageCount] = useState(24);
  const [catDefaultMaterial, setCatDefaultMaterial] = useState('Non-Woven Vinyl');
  const [catDefaultDimensions, setCatDefaultDimensions] = useState('21 in × 33 ft');
  const [catDefaultUnit, setCatDefaultUnit] = useState<PriceUnit>('per roll');
  const [catRightsConfirmed, setCatRightsConfirmed] = useState(false);
  const [catIsPublicPdf, setCatIsPublicPdf] = useState(false);
  const [catPublished, setCatPublished] = useState(false);

  const physicalCategories = categories.filter((c) => c.id !== 'all-products');

  const localStats = useMemo(
    () =>
      computeCatalogueStatsSummary({
        catalogues,
        products,
        drafts,
        brandsCount: brands.length,
        suppliersCount: suppliers.length,
        importJobs,
      }),
    [catalogues, products, drafts, brands.length, suppliers.length, importJobs]
  );

  // Prefer live server-side Firestore aggregate counts whenever Firestore is seeded/active
  const useLiveFirestoreCounts = Boolean(catalogueSource === 'firestore' && firestoreStats);
  const stats = useMemo(() => {
    if (useLiveFirestoreCounts && firestoreStats) {
      return {
        totalCatalogues: firestoreStats.totalCatalogues,
        publishedCatalogues: firestoreStats.publishedCatalogues,
        totalProducts: firestoreStats.totalProducts,
        publishedProducts: firestoreStats.publishedProducts,
        draftProducts: firestoreStats.draftProducts,
        totalBrands: firestoreStats.totalBrands,
        totalSuppliers: firestoreStats.totalSuppliers ?? localStats.totalSuppliers,
        totalImportJobs: firestoreStats.totalImportJobs,
        pendingImports: firestoreStats.pendingImports,
      };
    }
    return localStats;
  }, [useLiveFirestoreCounts, firestoreStats, localStats]);

  const filteredCatalogues = useMemo(() => {
    const q = catalogueSearch.trim().toLowerCase();
    return catalogues.filter((c) => {
      if (catalogueStatusFilter === 'published' && !c.published) return false;
      if (catalogueStatusFilter === 'draft' && c.published) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        (c.brand || '').toLowerCase().includes(q) ||
        (c.collectionName || '').toLowerCase().includes(q) ||
        (c.skuPrefix || '').toLowerCase().includes(q)
      );
    });
  }, [catalogues, catalogueSearch, catalogueStatusFilter]);

  const filteredImportJobs = useMemo(() => {
    if (historyStatusFilter === 'all') return importJobs;
    return importJobs.filter((j) => j.status === historyStatusFilter);
  }, [importJobs, historyStatusFilter]);

  const duplicateGroups = useMemo(() => detectDuplicateProducts(products, drafts), [products, drafts]);

  const visibleTabs = useMemo(
    () =>
      SUB_TABS.filter((tab) => {
        if (!isSuperAdmin && tab.superAdminOnly) return false;
        if (tab.id === 'suppliers' && !FEATURE_FLAGS.inventoryAndProcurement) return false;
        return true;
      }),
    [isSuperAdmin]
  );

  const handleCreateCatalogue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catTitle.trim()) {
      onToast('Catalogue title is required.');
      return;
    }
    if ((catPublished || catIsPublicPdf) && !catRightsConfirmed) {
      onToast('Please confirm publishing rights before marking a catalogue or PDF public.');
      return;
    }
    setSavingCatalogue(true);
    try {
      const newCat: CatalogueDocument = {
        id: `cat-${Date.now()}`,
        title: catTitle.trim(),
        brand: catBrand.trim() || undefined,
        supplierId: catSupplierId || undefined,
        categoryId: catCategoryId,
        collectionName: catCollection.trim() || undefined,
        year: catYear.trim() || '2026',
        skuPrefix: catSkuPrefix.trim().toUpperCase() || getSkuPrefixForCategory(catCategoryId),
        coverImage: catCoverImage.trim() || undefined,
        pdfUrl: catIsPublicPdf && catRightsConfirmed ? catPdfUrl.trim() : undefined,
        pageCount: Number(catPageCount) || 0,
        published: catPublished && catRightsConfirmed,
        isPublicPdf: catIsPublicPdf && catRightsConfirmed,
        rightsConfirmed: catRightsConfirmed,
        status: catPublished && catRightsConfirmed ? 'active' : 'draft',
        defaultMaterial: catDefaultMaterial.trim() || undefined,
        defaultDimensions: catDefaultDimensions.trim() || undefined,
        defaultUnit: catDefaultUnit,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      await onSaveCatalogue(newCat);
      setCatTitle('');
      setCatPdfUrl('');
      setCatRightsConfirmed(false);
      setCatIsPublicPdf(false);
      setCatPublished(false);
      setActiveTab('all-catalogues');
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setSavingCatalogue(false);
    }
  };

  const handleToggleCataloguePublish = async (cat: CatalogueDocument) => {
    if (!cat.published && !cat.rightsConfirmed) {
      onToast('Confirm publishing rights on this catalogue before publishing to customers.');
      return;
    }
    try {
      await onSaveCatalogue({
        ...cat,
        published: !cat.published,
        status: !cat.published ? 'active' : 'draft',
      });
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    }
  };

  const handleRollbackImport = async (job: ImportJobRecord) => {
    setRollingBackJobId(job.id);
    try {
      const removed = await rollbackImportJobInFirestore(job, actor);
      onImportJobsChange(
        importJobs.map((j) =>
          j.id === job.id ? { ...j, status: 'rolled_back', summary: `Rolled back ${removed} draft(s)` } : j
        )
      );
      onDraftsChange(drafts.filter((d) => !job.createdProductIds.includes(d.id)));
      onToast(`Rolled back ${job.id} (${removed} draft record(s) removed)`);
      await onRefreshCatalogueData();
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setRollingBackJobId(null);
    }
  };

  const syncedTimeLabel = firestoreStats?.syncedAt
    ? new Date(firestoreStats.syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div className="space-y-5">
      {/* Premium Ivory Header Bar with Live Firestore Sync Status */}
      <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
            WALLDECOR99 Digital Lookbooks &amp; Bulk Operations
          </p>
          <h2 className="font-display text-lg sm:text-xl font-semibold text-[#292929]">
            Catalogue Management
          </h2>
          <p className="text-xs text-[#292929]/60 inline-flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-[#8C6D3F]" />
            {useLiveFirestoreCounts
              ? `Live Firestore counts${syncedTimeLabel ? ` · Synced ${syncedTimeLabel}` : ''}`
              : 'Preview dataset counts (run Sample Migration in Overview to sync Firestore)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={statsLoading}
            onClick={() => void onRefreshCatalogueData()}
            className="h-9 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#8C6D3F] ${statsLoading ? 'animate-spin' : ''}`} />
            {statsLoading ? 'Syncing...' : 'Refresh Stats'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('upload-catalogue')}
            className="h-9 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-[#C5A574]" />
            Upload New Catalogue
          </button>
        </div>
      </div>

      {statsError && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p>{statsError}</p>
        </div>
      )}

      {/* Live Firestore-Backed Statistics KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {[
          {
            label: 'Total Catalogues',
            value: stats.totalCatalogues,
            sub: `${stats.publishedCatalogues} published`,
          },
          {
            label: 'Total Products',
            value: stats.totalProducts,
            sub: 'Active SKUs',
          },
          {
            label: 'Published Products',
            value: stats.publishedProducts,
            sub: 'Customer visible',
          },
          {
            label: 'Draft Queue',
            value: stats.draftProducts,
            sub: 'Pending review',
          },
          {
            label: 'Total Brands',
            value: stats.totalBrands,
            sub: 'Registered',
          },
          {
            label: 'Suppliers',
            value: isSuperAdmin ? stats.totalSuppliers : 'Private',
            sub: isSuperAdmin ? 'Super Admin only' : 'Restricted',
          },
          {
            label: 'Import History',
            value: stats.totalImportJobs,
            sub: stats.pendingImports > 0 ? `${stats.pendingImports} active` : 'All settled',
          },
          {
            label: 'Storage Mode',
            value: 'Staging',
            sub: 'No Base64 in DB',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white rounded-2xl p-3 border border-[#E8E2D8]">
            <p className="text-[10px] font-medium uppercase tracking-wider text-[#292929]/55 truncate">
              {kpi.label}
            </p>
            <p
              className={`font-display text-lg font-bold text-[#292929] mt-0.5 tabular-nums ${
                statsLoading ? 'opacity-50' : ''
              }`}
            >
              {kpi.value}
            </p>
            <p className="text-[10px] text-[#8C6D3F] truncate mt-0.5">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Sub-Navigation Pills (Clean Ivory/Charcoal Architectural Strip) */}
      <div className="bg-white rounded-2xl p-2 border border-[#E8E2D8] flex flex-wrap gap-1.5">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const badge =
            tab.id === 'draft-products' && stats.draftProducts > 0
              ? stats.draftProducts
              : tab.id === 'failed-imports' && importErrors.filter((e) => !e.resolved).length > 0
                ? importErrors.filter((e) => !e.resolved).length
                : tab.id === 'duplicates' && duplicateGroups.length > 0
                  ? duplicateGroups.length
                  : null;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (tab.id === 'pdf-import') {
                  onJumpToAdminSection('universal-import');
                } else if (tab.id === 'brands' || tab.id === 'collections') {
                  onJumpToAdminSection(tab.id);
                } else {
                  setActiveTab(tab.id);
                }
              }}
              className={`h-9 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#292929] text-white'
                  : 'bg-[#FAF8F2] text-[#292929]/75 hover:bg-[#EDE6DB]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#C5A574]' : 'text-[#8C6D3F]'}`} />
              <span>{tab.label}</span>
              {badge !== null && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                    active ? 'bg-[#C5A574] text-[#292929]' : 'bg-[#292929] text-white'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active Sub-Tab Body */}
      {activeTab === 'all-catalogues' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl p-3.5 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-[#8C6D3F] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                aria-label="Search catalogues"
                value={catalogueSearch}
                onChange={(e) => setCatalogueSearch(e.target.value)}
                placeholder="Search catalogue title, brand, collection, or prefix..."
                className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs focus:outline-none focus:border-[#C5A574]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'published', 'draft'] as const).map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setCatalogueStatusFilter(statusKey)}
                  className={`h-8 px-3 rounded-xl text-xs font-medium capitalize cursor-pointer ${
                    catalogueStatusFilter === statusKey
                      ? 'bg-[#292929] text-white'
                      : 'bg-[#FAF8F2] text-[#292929]/75 hover:bg-[#EDE6DB]'
                  }`}
                >
                  {statusKey === 'all' ? `All (${catalogues.length})` : statusKey}
                </button>
              ))}
            </div>
          </div>

          {filteredCatalogues.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 border border-[#E8E2D8] text-center space-y-2">
              <BookOpen className="w-7 h-7 text-[#C5A574] mx-auto" />
              <p className="text-sm font-semibold text-[#292929]">No catalogues match your filter.</p>
              <button
                type="button"
                onClick={() => setActiveTab('upload-catalogue')}
                className="h-9 px-4 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#C5A574]" />
                Upload New Catalogue
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCatalogues.map((cat) => {
                const linkedCount = getPublishedProductsForCatalogue(cat, products).length;
                return (
                  <div key={cat.id} className="bg-white rounded-3xl border border-[#E8E2D8] overflow-hidden flex flex-col">
                    <div className="h-36 bg-[#FAF8F2] relative overflow-hidden">
                      {cat.coverImage ? (
                        <img src={cat.coverImage} alt={cat.title} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <BookOpen className="w-8 h-8 text-[#C5A574]" />
                        </div>
                      )}
                      <div className="absolute top-2.5 left-2.5 flex gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${
                            cat.published ? 'bg-emerald-600 text-white' : 'bg-[#292929] text-white'
                          }`}
                        >
                          {cat.published ? 'Published' : 'Private Draft'}
                        </span>
                        {cat.isPublicPdf && cat.rightsConfirmed && (
                          <span className="px-2 py-0.5 rounded-md bg-white/90 text-[#292929] text-[10px] font-semibold">
                            Public PDF
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                      <div>
                        <p className="text-[11px] font-semibold text-[#8C6D3F] uppercase tracking-wider">
                          {cat.brand || cat.collectionName || 'WALLDECOR99'} · {cat.year || '2026'}
                        </p>
                        <h4 className="font-display text-sm font-semibold text-[#292929] mt-0.5">{cat.title}</h4>
                        <p className="text-xs text-[#292929]/60 mt-1 tabular-nums">
                          {linkedCount} published design{linkedCount === 1 ? '' : 's'}
                          {cat.skuPrefix ? ` · Prefix: ${cat.skuPrefix}` : ''}
                          {cat.pageCount ? ` · ${cat.pageCount} pages` : ''}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-[#EDE6DB] gap-2">
                        <button
                          type="button"
                          onClick={() => onJumpToAdminSection('universal-import')}
                          className="text-xs font-semibold text-[#8C6D3F] hover:text-[#292929] cursor-pointer"
                        >
                          Open importer →
                        </button>
                        <div className="flex items-center gap-1">
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleToggleCataloguePublish(cat)}
                              title={cat.published ? 'Unpublish catalogue' : 'Publish catalogue'}
                              aria-label={`${cat.published ? 'Unpublish' : 'Publish'} ${cat.title}`}
                              className="w-7 h-7 rounded-lg hover:bg-[#FAF8F2] text-[#292929]/70 flex items-center justify-center cursor-pointer"
                            >
                              {cat.published ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          )}
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => void onDeleteCatalogue(cat.id)}
                              className="w-7 h-7 rounded-lg hover:bg-red-50 text-red-600 flex items-center justify-center cursor-pointer"
                              aria-label={`Delete ${cat.title}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'upload-catalogue' && (
        <form onSubmit={handleCreateCatalogue} className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
              Catalogue Metadata, SKU Prefix &amp; Rights Control
            </p>
            <h3 className="font-display text-lg font-semibold text-[#292929]">
              Create / Register New Digital Catalogue
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Catalogue Name *</label>
              <input
                type="text"
                required
                value={catTitle}
                onChange={(e) => setCatTitle(e.target.value)}
                placeholder="e.g. Milano Heritage Linen Vol. 6"
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Edition Year</label>
              <input
                type="text"
                value={catYear}
                onChange={(e) => setCatYear(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Primary Category</label>
              <select
                value={catCategoryId}
                onChange={(e) => {
                  setCatCategoryId(e.target.value);
                  setCatSkuPrefix(getSkuPrefixForCategory(e.target.value));
                }}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
              >
                {physicalCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Brand</label>
              <input
                type="text"
                value={catBrand}
                onChange={(e) => setCatBrand(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">SKU Prefix</label>
              <input
                type="text"
                value={catSkuPrefix}
                onChange={(e) => setCatSkuPrefix(e.target.value.toUpperCase())}
                maxLength={6}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm uppercase"
              />
            </div>
            {isSuperAdmin && (
              <div>
                <label className="block text-xs font-medium text-[#8C6D3F] mb-1">Private Supplier Link</label>
                <select
                  value={catSupplierId}
                  onChange={(e) => setCatSupplierId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#C5A574]/60 text-sm bg-white"
                >
                  <option value="">-- Optional Private Supplier --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.supplierName} ({s.city})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Collection Name</label>
              <input
                type="text"
                value={catCollection}
                onChange={(e) => setCatCollection(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Default Material</label>
              <input
                type="text"
                value={catDefaultMaterial}
                onChange={(e) => setCatDefaultMaterial(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Default Dimensions</label>
              <input
                type="text"
                value={catDefaultDimensions}
                onChange={(e) => setCatDefaultDimensions(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Default Unit</label>
              <select
                value={catDefaultUnit}
                onChange={(e) => setCatDefaultUnit(e.target.value as PriceUnit)}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm bg-white"
              >
                <option value="per roll">per roll</option>
                <option value="per panel">per panel</option>
                <option value="per sqft">per sqft</option>
                <option value="per piece">per piece</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Cover Image URL</label>
              <input
                type="text"
                value={catCoverImage}
                onChange={(e) => setCatCoverImage(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">Page Count</label>
              <input
                type="number"
                min={0}
                value={catPageCount}
                onChange={(e) => setCatPageCount(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm tabular-nums"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#292929]/70 mb-1">
                Public Customer PDF URL (Optional — Only exposed if both rights &amp; public PDF toggles enabled)
              </label>
              <input
                type="text"
                value={catPdfUrl}
                onChange={(e) => setCatPdfUrl(e.target.value)}
                placeholder="https://... (leave empty to keep supplier PDF strictly private)"
                className="w-full h-10 px-3 rounded-xl border border-[#292929]/15 text-sm"
              />
            </div>
          </div>

          <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-4 space-y-2.5 text-xs">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={catRightsConfirmed}
                onChange={(e) => setCatRightsConfirmed(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-[#C5A574]"
              />
              <span>
                <strong>Copyright &amp; Publishing Rights Confirmed:</strong> I confirm WALLDECOR99 has explicit
                authorization to display this catalogue and its extracted designs publicly.
              </span>
            </label>
            <div className="flex flex-wrap gap-5 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={catPublished}
                  onChange={(e) => setCatPublished(e.target.checked)}
                  className="w-4 h-4 accent-[#C5A574]"
                />
                Publish Catalogue Card to Customers
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={catIsPublicPdf}
                  onChange={(e) => setCatIsPublicPdf(e.target.checked)}
                  className="w-4 h-4 accent-[#C5A574]"
                />
                Allow Public PDF View / Download (Private by default)
              </label>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={savingCatalogue}
              className="h-10 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {savingCatalogue ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#C5A574]" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-[#C5A574]" />
              )}
              {savingCatalogue ? 'Saving to Firestore...' : 'Save Catalogue Record'}
            </button>
          </div>
        </form>
      )}

      {activeTab === 'pdf-import' && (
        <PdfExtractionWorkspace
          catalogues={catalogues}
          categories={categories}
          existingProducts={products}
          actor={actor}
          isSuperAdmin={isSuperAdmin}
          onSaveCatalogue={onSaveCatalogue}
          onDraftSaved={(draft) => onDraftsChange([draft, ...drafts])}
          onBatchSyncComplete={({ publishedProducts, savedDrafts, importJob }) => {
            if (importJob) onImportJobsChange([importJob, ...importJobs]);
            if (savedDrafts.length > 0) onDraftsChange([...savedDrafts, ...drafts]);
            if (publishedProducts.length > 0) {
              publishedProducts.forEach((p) => onProductPublished(p));
              onRefreshProducts();
            }
          }}
          onToast={onToast}
        />
      )}

      {activeTab === 'excel-csv' && (
        <ExcelCsvImporter
          products={products}
          categories={categories}
          actor={actor}
          onImportComplete={(job, newDrafts, newErrors) => {
            onImportJobsChange([job, ...importJobs]);
            if (newDrafts.length > 0) onDraftsChange([...newDrafts, ...drafts]);
            if (newErrors.length > 0) onImportErrorsChange([...newErrors, ...importErrors]);
          }}
          onToast={onToast}
        />
      )}

      {(activeTab === 'bulk-images' || activeTab === 'zip-import') && (
        <BulkMediaZipImporter
          mode={activeTab === 'zip-import' ? 'zip' : 'images'}
          products={products}
          categories={categories}
          actor={actor}
          onImportComplete={(job, newDrafts, newErrors) => {
            onImportJobsChange([job, ...importJobs]);
            if (newDrafts.length > 0) onDraftsChange([...newDrafts, ...drafts]);
            if (newErrors.length > 0) onImportErrorsChange([...newErrors, ...importErrors]);
          }}
          onToast={onToast}
        />
      )}

      {(activeTab === 'draft-products' || activeTab === 'published-products') && (
        <DraftReviewTable
          mode={activeTab === 'draft-products' ? 'drafts' : 'published'}
          drafts={drafts}
          products={products}
          privateDetailsMap={privateDetailsMap}
          categories={categories}
          currencySymbol={currencySymbol}
          actor={actor}
          isSuperAdmin={isSuperAdmin}
          onDraftsChange={onDraftsChange}
          onProductPublished={onProductPublished}
          onRefreshProducts={onRefreshProducts}
          onToast={onToast}
        />
      )}

      {activeTab === 'import-history' && (
        <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-[#292929]">
                Import History &amp; Controlled Rollback ({filteredImportJobs.length})
              </h3>
              <p className="text-xs text-[#292929]/55 mt-0.5">
                Live Firestore audit trail of PDF, Excel/CSV, Bulk Image, and ZIP catalogue imports.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'completed', 'partial', 'failed', 'rolled_back'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setHistoryStatusFilter(st)}
                  className={`h-8 px-2.5 rounded-xl text-[11px] font-medium capitalize cursor-pointer ${
                    historyStatusFilter === st
                      ? 'bg-[#292929] text-white'
                      : 'bg-[#FAF8F2] text-[#292929]/70 hover:bg-[#EDE6DB]'
                  }`}
                >
                  {st.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          {filteredImportJobs.length === 0 ? (
            <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-6 text-center space-y-2">
              <History className="w-6 h-6 text-[#C5A574] mx-auto" />
              <p className="text-xs font-medium text-[#292929]/70">
                {importJobs.length === 0
                  ? 'No bulk import jobs recorded in Firestore yet.'
                  : 'No import jobs match the selected status filter.'}
              </p>
              <div className="flex justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('excel-csv')}
                  className="h-8 px-3 rounded-xl bg-white border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] cursor-pointer"
                >
                  Start Excel / CSV Import
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToAdminSection('universal-import')}
                  className="h-8 px-3 rounded-xl bg-white border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] cursor-pointer"
                >
                  Open importer
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredImportJobs.map((job) => (
                <div
                  key={job.id}
                  className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-white border border-[#E8E2D8] text-[10px] font-bold uppercase text-[#8C6D3F]">
                        {job.jobType}
                      </span>
                      <p className="text-xs font-semibold text-[#292929] truncate">{job.fileName}</p>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${
                          job.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : job.status === 'failed'
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : job.status === 'rolled_back'
                                ? 'bg-[#EDE6DB] text-[#292929]/70'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {job.status.replace('_', ' ')}
                      </span>
                      {job.dryRun && (
                        <span className="px-2 py-0.5 rounded-md bg-white text-[10px] font-medium text-[#292929]/65 border border-[#E8E2D8]">
                          Dry Run
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#292929]/65 tabular-nums">
                      {job.summary || `Processed ${job.processedItems}/${job.totalItems}`} · Created:{' '}
                      <strong>{job.createdCount}</strong> · Failed: <strong>{job.failedCount}</strong> · By{' '}
                      {job.actorEmail} · {job.createdAt ? new Date(job.createdAt).toLocaleString() : 'Recent'}
                    </p>
                  </div>
                  {job.createdProductIds.length > 0 && job.status !== 'rolled_back' && !job.dryRun && (
                    <button
                      type="button"
                      disabled={rollingBackJobId === job.id}
                      onClick={() => handleRollbackImport(job)}
                      className="h-8 px-3 rounded-xl bg-white border border-[#C5A574] hover:bg-[#EDE6DB] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-[#8C6D3F]" />
                      {rollingBackJobId === job.id ? 'Rolling Back...' : 'Rollback Drafts'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'failed-imports' && (
        <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-3">
          <h3 className="font-display text-base font-semibold text-[#292929]">
            Failed Import Rows ({importErrors.length})
          </h3>
          {importErrors.length === 0 ? (
            <p className="text-xs text-[#292929]/55">No failed import rows recorded.</p>
          ) : (
            <div className="space-y-2">
              {importErrors.map((err) => (
                <div key={err.id} className="rounded-2xl bg-red-50/50 border border-red-200 p-3 text-xs">
                  <p className="font-semibold text-red-700">
                    Job {err.importJobId} · Row {err.rowNumber} {err.sku ? `(${err.sku})` : ''}
                  </p>
                  <p className="text-[#292929]/80 mt-0.5">{err.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'duplicates' && (
        <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-3">
          <h3 className="font-display text-base font-semibold text-[#292929]">
            Duplicate SKU &amp; Image Detector ({duplicateGroups.length} conflict{duplicateGroups.length === 1 ? '' : 's'})
          </h3>
          {duplicateGroups.length === 0 ? (
            <p className="text-xs text-emerald-700 font-medium inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Zero duplicate SKUs or duplicate image fingerprints detected across live products and drafts.
            </p>
          ) : (
            <div className="space-y-2.5">
              {duplicateGroups.map((g, idx) => (
                <div key={idx} className="rounded-2xl bg-amber-50/70 border border-amber-200 p-3.5 space-y-1.5 text-xs">
                  <p className="font-semibold text-amber-900">
                    {g.reason === 'duplicate_sku' ? `Duplicate SKU: ${g.key}` : `Duplicate Image Fingerprint: ${g.key}`}
                  </p>
                  <ul className="space-y-1">
                    {g.items.map((item) => (
                      <li key={item.id} className="text-[#292929]/80">
                        <span className="uppercase text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-amber-200 mr-1.5">
                          {item.source}
                        </span>
                        <strong>{item.code || '(no SKU)'}</strong> — {item.name} ({item.categoryId})
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'suppliers' && (
        <SupplierManager
          suppliers={suppliers}
          categories={categories}
          actor={actor}
          isSuperAdmin={isSuperAdmin}
          onSuppliersChange={onSuppliersChange}
          onToast={onToast}
        />
      )}

      {activeTab === 'bulk-pricing' && (
        <BulkPriceManager
          products={products}
          categories={categories}
          brands={brands}
          collections={collections}
          catalogues={catalogues}
          privateDetailsMap={privateDetailsMap}
          priceHistory={priceHistory}
          currencySymbol={currencySymbol}
          actor={actor}
          isSuperAdmin={isSuperAdmin}
          onPrivateDetailsChange={onPrivateDetailsChange}
          onPriceHistoryChange={onPriceHistoryChange}
          onRefreshProducts={onRefreshProducts}
          onToast={onToast}
        />
      )}
    </div>
  );
}
