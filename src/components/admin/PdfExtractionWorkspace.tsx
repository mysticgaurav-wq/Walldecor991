import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Crop,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Square,
  StopCircle,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CatalogueDocument,
  Category,
  ImageRole,
  ImportJobRecord,
  PdfCropRegion,
  PriceUnit,
  Product,
  ProductDraftRecord,
} from '../../types';
import { AuditActor } from '../../firebase/firestoreService';
import {
  allocateSkuBatchTransactional,
  saveCataloguePageInFirestore,
  saveProductDraftInFirestore,
  uploadPrivateSupplierPdf,
} from '../../firebase/catalogueImportService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';
import {
  classifyStorageError,
  uploadPrivateDraftImagePair,
} from '../../firebase/storageService';
import {
  DetectedPdfCandidate,
  buildSampleSupplierPdfBytes,
  detectProductCandidatesFromPdfText,
} from '../../utils/catalogueImportEngine';
import { estimateCoverageFromDimensions } from '../../utils/materialCalculator';
import {
  MAX_CLOUD_STORAGE_PDF_BYTES,
  MAX_LOCAL_PDF_BYTES,
  PDF_PIPELINE_STAGE_META,
  PdfPageContentClassification,
  PdfPipelineStageKey,
  PdfPipelineStageState,
  classifyPdfPageContent,
  computeThumbnailWindow,
  createInitialPipelineState,
  detectStagedProductDuplicates,
} from '../../utils/pdfProcessingEngine';
import {
  classifyPdfError,
  destroyPdfDocumentSafe,
  extractPdfPageTextSafe,
  getBrowserPdfRenderProfile,
  openPdfDocumentSafely,
  releaseCanvasMemory,
  renderPdfPageToCanvasSafe,
} from '../../utils/pdfWorkerSetup';
import {
  GeminiDetectedCanvasBox,
  GeminiPdfAutoParserPanel,
} from './GeminiPdfAutoParserPanel';
import {
  AUTO_CREATE_CATALOGUE_OPTION,
  buildUploadedPdfCatalogueDoc,
  computeAiUploaderWorkflowStatus,
  deriveCatalogueFromPdfFilename,
  resolveAutoUploadExtractionPlan,
} from '../../utils/aiPdfUploaderFlow';

interface PdfExtractionWorkspaceProps {
  catalogues: CatalogueDocument[];
  categories: Category[];
  existingProducts?: Product[];
  actor: AuditActor;
  isSuperAdmin: boolean;
  onSaveCatalogue?: (catDoc: CatalogueDocument) => Promise<void> | void;
  onDraftSaved: (draft: ProductDraftRecord) => void;
  onBatchSyncComplete?: (result: {
    publishedProducts: Product[];
    savedDrafts: ProductDraftRecord[];
    importJob?: ImportJobRecord;
  }) => void;
  onOpenProducts?: () => void;
  onOpenStorefront?: () => void;
  onToast: (msg: string) => void;
}

interface CropBox extends PdfCropRegion {
  id: string;
  label: string;
  role: ImageRole;
  previewDataUrl?: string;
}

interface PageTextCacheEntry {
  text: string;
  itemCount: number;
  classification: PdfPageContentClassification;
  candidates: DetectedPdfCandidate[];
}

interface BackgroundPdfUploadState {
  status: 'idle' | 'uploading' | 'uploaded-cloud' | 'staging-local' | 'cancelled' | 'error';
  percent: number;
  message: string;
  storagePath?: string;
  isPermanentCloudStorage: boolean;
}

const MAX_CACHED_THUMBNAILS = 48;

export function PdfExtractionWorkspace({
  catalogues,
  categories,
  existingProducts = [],
  actor,
  isSuperAdmin,
  onSaveCatalogue,
  onDraftSaved,
  onBatchSyncComplete,
  onOpenProducts,
  onOpenStorefront,
  onToast,
}: PdfExtractionWorkspaceProps) {
  const physicalCategories = useMemo(
    () => categories.filter((c) => c.id !== 'all-products'),
    [categories]
  );

  const renderProfile = useMemo(() => getBrowserPdfRenderProfile(), []);

  const [selectedCatalogueId, setSelectedCatalogueId] = useState(
    isSuperAdmin && onSaveCatalogue
      ? AUTO_CREATE_CATALOGUE_OPTION
      : catalogues[0]?.id || 'cat-studio-2026'
  );
  const [resolvedCatalogueId, setResolvedCatalogueId] = useState(
    catalogues[0]?.id || 'cat-studio-2026'
  );
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const [quickCategoryId, setQuickCategoryId] = useState(
    catalogues[0]?.categoryId || 'wallpaper'
  );
  const [quickDefaultPrice, setQuickDefaultPrice] = useState('');
  const [quickRightsConfirmed, setQuickRightsConfirmed] = useState(false);
  const [autoExtractOnUpload, setAutoExtractOnUpload] = useState(true);
  const [autoAddProductsOnUpload, setAutoAddProductsOnUpload] = useState(true);
  const [autoExtractTrigger, setAutoExtractTrigger] = useState<{
    runId: number;
    pages: number[];
    autoPublish: boolean;
  } | null>(null);
  const [catalogueLinkedInFirestore, setCatalogueLinkedInFirestore] = useState(false);
  const [sessionPublishedCount, setSessionPublishedCount] = useState(0);
  const [sessionDraftCount, setSessionDraftCount] = useState(0);
  const [pdfFileName, setPdfFileName] = useState('');
  const [pdfFileSizeBytes, setPdfFileSizeBytes] = useState(0);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfLoadError, setPdfLoadError] = useState('');
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [activePageNum, setActivePageNum] = useState(1);
  const [jumpInput, setJumpInput] = useState('1');
  const [zoom, setZoom] = useState(renderProfile.defaultPreviewZoom);
  const [mobilePane, setMobilePane] = useState<'pages' | 'canvas' | 'details'>('canvas');

  // Decoupled background Firebase Storage upload state (NEVER blocks PDF preview!)
  const [pdfCloudUpload, setPdfCloudUpload] = useState<BackgroundPdfUploadState>({
    status: 'idle',
    percent: 0,
    message: '',
    isPermanentCloudStorage: false,
  });

  // 7-stage visible progress tracker
  const [pipelineStages, setPipelineStages] = useState<
    Record<PdfPipelineStageKey, PdfPipelineStageState>
  >(() => createInitialPipelineState());

  // Lazy progressive caches (supports 100-500 page catalogues with bounded memory)
  const [thumbCache, setThumbCache] = useState<Record<number, string>>({});
  const [thumbWindowProgress, setThumbWindowProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [pageTextCache, setPageTextCache] = useState<Record<number, PageTextCacheEntry>>({});
  const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set());
  const [renderingMainPage, setRenderingMainPage] = useState(false);
  const [mainRenderError, setMainRenderError] = useState('');

  // Crop boxes indexed by page number
  const [cropsByPage, setCropsByPage] = useState<Record<number, CropBox[]>>({});
  const [activeCropId, setActiveCropId] = useState<string | null>(null);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [draftRect, setDraftRect] = useState<PdfCropRegion | null>(null);

  // Right-pane Product Draft Form
  const [code, setCode] = useState('');
  const [supplierSku, setSupplierSku] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('wallpaper');
  const [brand, setBrand] = useState('');
  const [collection, setCollection] = useState('');
  const [material, setMaterial] = useState('');
  const [dimensions, setDimensions] = useState('');
  const [unit, setUnit] = useState<PriceUnit>('per roll');
  const [purchasePrice, setPurchasePrice] = useState<string>('');
  const [sellingPrice, setSellingPrice] = useState<string>('');
  const [hostedImageUrl, setHostedImageUrl] = useState('');
  const [hostedThumbnailRef, setHostedThumbnailRef] = useState('');
  const [hostedImagePermanent, setHostedImagePermanent] = useState(false);
  const [uploadingCrop, setUploadingCrop] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [cropStorageError, setCropStorageError] = useState('');
  const [saving, setSaving] = useState(false);
  const [generatingSku, setGeneratingSku] = useState(false);

  // Refs for cancellation, retry, and memory cleanup
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const lastLoadedSourceRef = useRef<{ bytes: Uint8Array; fileName: string; rawFile?: File } | null>(
    null
  );
  const loadAbortRef = useRef<AbortController | null>(null);
  const bgUploadAbortRef = useRef<AbortController | null>(null);
  const cropUploadAbortRef = useRef<AbortController | null>(null);
  const pageTextCacheRef = useRef<Record<number, PageTextCacheEntry>>({});
  const thumbCacheRef = useRef<Record<number, string>>({});
  const activeStoragePathRef = useRef<string>('');
  const activePageCountRef = useRef<number>(0);
  const activeCatalogueDocRef = useRef<CatalogueDocument | undefined>(undefined);
  const autoRunCounterRef = useRef<number>(0);

  const effectiveCatalogueId =
    selectedCatalogueId === AUTO_CREATE_CATALOGUE_OPTION
      ? resolvedCatalogueId
      : selectedCatalogueId;
  const activeCatalogue =
    catalogues.find((c) => c.id === effectiveCatalogueId) || activeCatalogueDocRef.current;
  const activePageTextInfo = pageTextCache[activePageNum];
  const activePageCrops = cropsByPage[activePageNum] || [];
  const activeCrop = activePageCrops.find((c) => c.id === activeCropId) || null;

  const storedPdfCatalogues = useMemo(
    () => catalogues.filter((c) => Boolean(c.sourcePdfStoragePath || c.pdfUrl)),
    [catalogues]
  );

  const threeStepStatus = useMemo(
    () =>
      computeAiUploaderWorkflowStatus({
        pdfStorageStatus: pdfCloudUpload.status,
        pdfStoragePath: pdfCloudUpload.storagePath,
        pdfUploadPercent: pdfCloudUpload.percent,
        catalogueLinkedInFirestore,
        pipelineStages,
        publishedProductCount: sessionPublishedCount,
        savedDraftCount: sessionDraftCount,
      }),
    [
      pdfCloudUpload,
      catalogueLinkedInFirestore,
      pipelineStages,
      sessionPublishedCount,
      sessionDraftCount,
    ]
  );

  const thumbnailWindow = useMemo(
    () => computeThumbnailWindow(activePageNum, totalPages, renderProfile.thumbnailWindowSize),
    [activePageNum, totalPages, renderProfile.thumbnailWindowSize]
  );

  const selectedPageNumbers = useMemo(
    () => Array.from(selectedPages).sort((a, b) => a - b),
    [selectedPages]
  );

  // Check manual draft form against existing Firestore products for duplicates
  const manualDraftDuplicate = useMemo(() => {
    if (!code.trim() && !supplierSku.trim() && !name.trim()) return null;
    const dupMap = detectStagedProductDuplicates(
      [
        {
          localId: 'manual-draft',
          code,
          supplierSku,
          name,
          collection,
        },
      ],
      existingProducts
    );
    return dupMap['manual-draft']?.isDuplicate ? dupMap['manual-draft'] : null;
  }, [code, supplierSku, name, collection, existingProducts]);

  const updateStage = useCallback(
    (stage: PdfPipelineStageKey, patch: Partial<PdfPipelineStageState>) => {
      setPipelineStages((prev) => ({
        ...prev,
        [stage]: { ...prev[stage], ...patch },
      }));
    },
    []
  );

  // Keep jump input synced when activePageNum changes
  useEffect(() => {
    setJumpInput(String(activePageNum));
  }, [activePageNum]);

  // Apply catalogue defaults when catalogue changes
  useEffect(() => {
    if (!activeCatalogue) return;
    if (activeCatalogue.categoryId) setCategoryId(activeCatalogue.categoryId);
    if (activeCatalogue.brand) setBrand(activeCatalogue.brand);
    if (activeCatalogue.collectionName) setCollection(activeCatalogue.collectionName);
    if (activeCatalogue.defaultMaterial) setMaterial(activeCatalogue.defaultMaterial);
    if (activeCatalogue.defaultDimensions) setDimensions(activeCatalogue.defaultDimensions);
    if (activeCatalogue.defaultUnit) setUnit(activeCatalogue.defaultUnit);
  }, [activeCatalogue]);

  // Clean up PDF document & abort controllers on unmount
  useEffect(() => {
    return () => {
      loadAbortRef.current?.abort();
      bgUploadAbortRef.current?.abort();
      cropUploadAbortRef.current?.abort();
      if (pdfDocRef.current) {
        destroyPdfDocumentSafe(pdfDocRef.current);
        pdfDocRef.current = null;
      }
      releaseCanvasMemory(mainCanvasRef.current);
    };
  }, []);

  // Lazy text extractor with memoized ref cache (supports pages 1..500 on-demand)
  const getPageText = useCallback(
    async (pageNumber: number, signal?: AbortSignal): Promise<{ text: string; itemCount: number }> => {
      const cached = pageTextCacheRef.current[pageNumber];
      if (cached) {
        return { text: cached.text, itemCount: cached.itemCount };
      }
      const doc = pdfDocRef.current;
      if (!doc) return { text: '', itemCount: 0 };

      const extracted = await extractPdfPageTextSafe(doc, pageNumber, { signal, timeoutMs: 10_000 });
      const classification = classifyPdfPageContent(extracted.text, extracted.itemCount);
      const candidates = detectProductCandidatesFromPdfText(extracted.text);
      const entry: PageTextCacheEntry = {
        text: extracted.text,
        itemCount: extracted.itemCount,
        classification,
        candidates,
      };
      pageTextCacheRef.current[pageNumber] = entry;
      setPageTextCache((prev) => ({ ...prev, [pageNumber]: entry }));
      return { text: extracted.text, itemCount: extracted.itemCount };
    },
    []
  );

  // 1. IMMEDIATE ACTIVE PAGE RENDER + LAZY TEXT SCAN (cancels stale RenderTasks cleanly)
  useEffect(() => {
    if (!pdfDoc || !mainCanvasRef.current || activePageNum < 1 || activePageNum > totalPages) return;
    const controller = new AbortController();
    setRenderingMainPage(true);
    setMainRenderError('');
    updateStage('page-rendering', {
      status: 'active',
      detail: `Rendering Page ${activePageNum} of ${totalPages}`,
    });

    (async () => {
      try {
        const canvas = mainCanvasRef.current;
        if (!canvas || controller.signal.aborted) return;

        await renderPdfPageToCanvasSafe(pdfDoc, activePageNum, {
          scale: zoom,
          maxDimension: renderProfile.maxPreviewCanvasDimension,
          maxPixels: renderProfile.maxPreviewCanvasPixels,
          targetCanvas: canvas,
          signal: controller.signal,
          timeoutMs: 20_000,
        });

        if (controller.signal.aborted) return;
        setRenderingMainPage(false);
        updateStage('page-rendering', {
          status: 'done',
          detail: `Page ${activePageNum} / ${totalPages} ready`,
          percent: 100,
        });

        // Scan text layer lazily for active page (never blocks visual render!)
        if (!pageTextCacheRef.current[activePageNum]) {
          updateStage('text-extraction', {
            status: 'active',
            detail: `Scanning Page ${activePageNum} text...`,
          });
          const textRes = await getPageText(activePageNum, controller.signal);
          if (controller.signal.aborted) return;
          const cls = classifyPdfPageContent(textRes.text, textRes.itemCount);
          updateStage('text-extraction', {
            status: 'done',
            detail: `Page ${activePageNum}: ${cls.label}`,
            percent: 100,
          });
          const refreshedEntry = pageTextCacheRef.current[activePageNum] as
            | PageTextCacheEntry
            | undefined;
          const firstCand = refreshedEntry?.candidates[0];
          if (firstCand && !supplierSku.trim() && activePageNum === 1) {
            setSupplierSku(firstCand.code);
          }
        } else {
          const cached = pageTextCacheRef.current[activePageNum];
          updateStage('text-extraction', {
            status: 'done',
            detail: `Page ${activePageNum}: ${cached.classification.label}`,
            percent: 100,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = classifyPdfError(err);
        setRenderingMainPage(false);
        setMainRenderError(msg);
        updateStage('page-rendering', { status: 'error', detail: msg });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [pdfDoc, activePageNum, totalPages, zoom, renderProfile, getPageText, updateStage]);

  // 2. PROGRESSIVE WINDOWED THUMBNAIL GENERATION (only renders visible 8-16 page window, releases memory after each)
  useEffect(() => {
    if (!pdfDoc || thumbnailWindow.pages.length === 0) return;
    const missing = thumbnailWindow.pages.filter((p) => !thumbCacheRef.current[p]);
    if (missing.length === 0) {
      setThumbWindowProgress({
        done: thumbnailWindow.pages.length,
        total: thumbnailWindow.pages.length,
      });
      return;
    }

    const controller = new AbortController();
    let completed = thumbnailWindow.pages.length - missing.length;
    setThumbWindowProgress({ done: completed, total: thumbnailWindow.pages.length });

    (async () => {
      for (const pageNum of missing) {
        if (controller.signal.aborted) break;
        let tempCanvas: HTMLCanvasElement | null = null;
        try {
          const rendered = await renderPdfPageToCanvasSafe(pdfDoc, pageNum, {
            scale: renderProfile.thumbnailScale,
            maxDimension: 260,
            maxPixels: 90_000,
            signal: controller.signal,
            timeoutMs: 12_000,
          });
          tempCanvas = rendered.canvas;
          if (controller.signal.aborted) break;

          const thumbUrl = tempCanvas.toDataURL('image/jpeg', 0.68);
          thumbCacheRef.current[pageNum] = thumbUrl;

          // Evict distant cached thumbnails if over budget (keeps 100-500 page PDFs light on mobile RAM)
          const cachedKeys = Object.keys(thumbCacheRef.current).map(Number);
          if (cachedKeys.length > MAX_CACHED_THUMBNAILS) {
            cachedKeys.sort(
              (a, b) => Math.abs(b - activePageNum) - Math.abs(a - activePageNum)
            );
            for (const keyToDrop of cachedKeys.slice(0, cachedKeys.length - MAX_CACHED_THUMBNAILS)) {
              delete thumbCacheRef.current[keyToDrop];
            }
          }

          completed += 1;
          setThumbCache({ ...thumbCacheRef.current });
          setThumbWindowProgress({ done: completed, total: thumbnailWindow.pages.length });

          // Yield to main thread between thumbnails so taps/scrolls stay fluid on Android & iPhone
          await new Promise((r) => setTimeout(r, 12));
        } catch {
          if (controller.signal.aborted) break;
        } finally {
          releaseCanvasMemory(tempCanvas);
          tempCanvas = null;
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [pdfDoc, thumbnailWindow.startPage, thumbnailWindow.endPage, renderProfile.thumbnailScale]);

  // Persist/link uploaded PDF's Firebase Storage path + page count to Firestore catalogues/{id} (Super Admin)
  const persistCatalogueMetadata = useCallback(
    async (params: {
      catId: string;
      fileName: string;
      storagePath: string;
      pageCount: number;
      productCount?: number;
    }) => {
      if (!isSuperAdmin || !onSaveCatalogue || !params.storagePath) return;
      const existing =
        catalogues.find((c) => c.id === params.catId) ||
        (activeCatalogueDocRef.current?.id === params.catId
          ? activeCatalogueDocRef.current
          : undefined);
      const parsedFallbackPrice = quickDefaultPrice.trim() ? Number(quickDefaultPrice) : null;
      const catDoc = buildUploadedPdfCatalogueDoc({
        existingCatalogue: existing,
        fileName: params.fileName,
        categoryId: quickCategoryId || categoryId || 'wallpaper',
        storagePath: params.storagePath,
        pageCount: params.pageCount,
        productCount: params.productCount,
        rightsConfirmed: quickRightsConfirmed,
        defaultSellingPrice:
          parsedFallbackPrice && Number.isFinite(parsedFallbackPrice) && parsedFallbackPrice > 0
            ? parsedFallbackPrice
            : null,
        defaultUnit: unit,
        existingIds: catalogues.map((c) => c.id),
      });
      // Keep the resolved ID consistent with the Storage folder path
      const finalizedDoc: CatalogueDocument = {
        ...catDoc,
        id: existing ? existing.id : params.catId,
      };
      try {
        await onSaveCatalogue(finalizedDoc);
        activeCatalogueDocRef.current = finalizedDoc;
        setCatalogueLinkedInFirestore(true);
      } catch {
        // Non-blocking: PDF is still safely stored in Firebase Storage
      }
    },
    [
      isSuperAdmin,
      onSaveCatalogue,
      catalogues,
      quickDefaultPrice,
      quickCategoryId,
      categoryId,
      quickRightsConfirmed,
      unit,
    ]
  );

  // 3. INDEPENDENT NON-BLOCKING PRIVATE PDF CLOUD STORAGE UPLOAD
  const startBackgroundPdfUpload = useCallback(
    async (rawFile: File, catId: string) => {
      bgUploadAbortRef.current?.abort();
      const controller = new AbortController();
      bgUploadAbortRef.current = controller;

      setPdfCloudUpload({
        status: 'uploading',
        percent: 2,
        message: 'Uploading product PDF to Firebase Cloud Storage...',
        isPermanentCloudStorage: false,
      });
      updateStage('cloud-storage-upload', {
        status: 'active',
        detail: 'Uploading PDF to Storage (0%)...',
        percent: 2,
      });

      const outcome = await uploadPrivateSupplierPdf(
        catId,
        rawFile,
        (pct) => {
          if (controller.signal.aborted) return;
          setPdfCloudUpload((prev) => ({
            ...prev,
            percent: pct,
            message: `Uploading product PDF to Firebase Cloud Storage (${pct}%)...`,
          }));
          updateStage('cloud-storage-upload', {
            status: 'active',
            detail: `Uploading PDF (${pct}%)`,
            percent: pct,
          });
        },
        { timeoutMs: 25_000, signal: controller.signal }
      );

      if (controller.signal.aborted) {
        setPdfCloudUpload({
          status: 'cancelled',
          percent: 0,
          message:
            'Cloud Storage upload cancelled. PDF remains open locally in browser only (NOT stored in Cloud Storage).',
          isPermanentCloudStorage: false,
        });
        updateStage('cloud-storage-upload', {
          status: 'cancelled',
          detail: 'PDF upload cancelled (local preview only)',
        });
        return;
      }

      if (outcome.isPermanentCloudStorage && outcome.storagePath) {
        activeStoragePathRef.current = outcome.storagePath;
      }

      setPdfCloudUpload({
        status: outcome.isPermanentCloudStorage ? 'uploaded-cloud' : 'staging-local',
        percent: outcome.isPermanentCloudStorage ? 100 : 0,
        message: outcome.message,
        storagePath: outcome.storagePath || undefined,
        isPermanentCloudStorage: outcome.isPermanentCloudStorage,
      });
      updateStage('cloud-storage-upload', {
        status: outcome.isPermanentCloudStorage ? 'done' : 'warning',
        detail: outcome.isPermanentCloudStorage
          ? 'PDF permanently saved in Firebase Storage'
          : 'Local staging only — NOT in Cloud Storage',
        percent: outcome.isPermanentCloudStorage ? 100 : 0,
      });

      if (outcome.isPermanentCloudStorage && outcome.storagePath) {
        await persistCatalogueMetadata({
          catId,
          fileName: rawFile.name,
          storagePath: outcome.storagePath,
          pageCount: activePageCountRef.current,
        });
        onToast(`PDF saved to Firebase Storage (${outcome.storagePath})`);
      }
    },
    [updateStage, persistCatalogueMetadata, onToast]
  );

  // 4. DECOUPLED, INSTANT PDF LOADING (never blocked by Firebase Storage!)
  const loadPdfBytes = async (bytes: Uint8Array, fileName: string, rawFile?: File) => {
    loadAbortRef.current?.abort();
    bgUploadAbortRef.current?.abort();

    const controller = new AbortController();
    loadAbortRef.current = controller;
    lastLoadedSourceRef.current = { bytes, fileName, rawFile };

    // Resolve target catalogue ID (auto-create clean ID from PDF filename when selected)
    let targetCatId = selectedCatalogueId;
    if (selectedCatalogueId === AUTO_CREATE_CATALOGUE_OPTION) {
      const derived = deriveCatalogueFromPdfFilename(
        fileName,
        quickCategoryId || categoryId || 'wallpaper',
        Date.now(),
        catalogues.map((c) => c.id)
      );
      targetCatId = derived.id;
      setResolvedCatalogueId(targetCatId);
      activeCatalogueDocRef.current = buildUploadedPdfCatalogueDoc({
        fileName,
        categoryId: quickCategoryId || categoryId || 'wallpaper',
        storagePath: '',
        pageCount: 0,
        rightsConfirmed: quickRightsConfirmed,
        existingIds: catalogues.map((c) => c.id),
      });
      activeCatalogueDocRef.current.id = targetCatId;
    } else {
      setResolvedCatalogueId(selectedCatalogueId);
      activeCatalogueDocRef.current = catalogues.find((c) => c.id === selectedCatalogueId);
    }

    activeStoragePathRef.current = '';
    activePageCountRef.current = 0;
    setCatalogueLinkedInFirestore(false);
    setSessionPublishedCount(0);
    setSessionDraftCount(0);
    setAutoExtractTrigger(null);

    setLoadingPdf(true);
    setPdfLoadError('');
    setMainRenderError('');
    setPdfFileName(fileName);
    setPdfFileSizeBytes(rawFile?.size ?? bytes.byteLength);
    setTotalPages(0);
    setActivePageNum(1);
    setCropsByPage({});
    setActiveCropId(null);
    thumbCacheRef.current = {};
    pageTextCacheRef.current = {};
    setThumbCache({});
    setPageTextCache({});
    setSelectedPages(new Set());

    setPipelineStages({
      ...createInitialPipelineState(),
      'pdf-loading': {
        key: 'pdf-loading',
        label: 'PDF Loading',
        status: 'active',
        detail: `Loading "${fileName}" via PDF.js worker...`,
        percent: 15,
      },
    });

    // Destroy previous PDF document to free worker & WASM memory
    if (pdfDocRef.current) {
      destroyPdfDocumentSafe(pdfDocRef.current);
      pdfDocRef.current = null;
      setPdfDoc(null);
    }

    // Fire background private PDF upload INDEPENDENTLY so local rendering starts immediately
    if (rawFile) {
      void startBackgroundPdfUpload(rawFile, targetCatId);
    } else {
      setPdfCloudUpload({
        status: 'staging-local',
        percent: 0,
        message:
          'Built-in sample PDF loaded locally in browser staging (NOT uploaded to Firebase Cloud Storage).',
        isPermanentCloudStorage: false,
      });
      updateStage('cloud-storage-upload', {
        status: 'warning',
        detail: 'Sample PDF in browser only (not in Cloud Storage)',
      });
    }

    try {
      const docProxy = await openPdfDocumentSafely(bytes, {
        timeoutMs: 25_000,
        signal: controller.signal,
        onProgress: (loaded, total) => {
          if (total > 0) {
            const pct = Math.min(95, Math.round((loaded / total) * 100));
            updateStage('pdf-loading', {
              status: 'active',
              detail: `Parsing PDF structure (${pct}%)`,
              percent: pct,
            });
          }
        },
      });

      if (controller.signal.aborted) {
        destroyPdfDocumentSafe(docProxy);
        return;
      }

      pdfDocRef.current = docProxy;
      const pageCount = docProxy.numPages;
      activePageCountRef.current = pageCount;

      // Immediately show true page count and open Page 1 — NO 30-page blocking loop!
      setPdfDoc(docProxy);
      setTotalPages(pageCount);
      setActivePageNum(1);
      // Pre-select up to first 10 pages for quick batch actions; users can select All (1..500) or any range
      const initialSelected = new Set<number>();
      for (let i = 1; i <= Math.min(pageCount, 10); i++) initialSelected.add(i);
      setSelectedPages(initialSelected);

      updateStage('pdf-loading', {
        status: 'done',
        detail: `${pageCount} page${pageCount === 1 ? '' : 's'} ready`,
        percent: 100,
      });
      onToast(`Loaded "${fileName}" (${pageCount} page${pageCount === 1 ? '' : 's'})`);

      // If Cloud Storage upload already finished before PDF.js finished reading pageCount, update pageCount in Firestore
      if (rawFile && activeStoragePathRef.current) {
        void persistCatalogueMetadata({
          catId: targetCatId,
          fileName,
          storagePath: activeStoragePathRef.current,
          pageCount,
        });
      }

      // Automatically trigger Gemini AI extraction right after PDF loads when enabled
      const autoPlan = resolveAutoUploadExtractionPlan({
        totalPages: pageCount,
        autoExtractEnabled: autoExtractOnUpload && Boolean(rawFile),
        autoPublishRequested: autoAddProductsOnUpload,
        rightsConfirmed: quickRightsConfirmed,
      });
      if (autoPlan.shouldAutoExtract) {
        autoRunCounterRef.current += 1;
        setAutoExtractTrigger({
          runId: autoRunCounterRef.current,
          pages: autoPlan.pages,
          autoPublish: autoPlan.shouldAutoPublish || autoAddProductsOnUpload,
        });
      }
    } catch (err) {
      const msg = classifyPdfError(err);
      setPdfLoadError(msg);
      updateStage('pdf-loading', {
        status: err instanceof DOMException && err.name === 'AbortError' ? 'cancelled' : 'error',
        detail: msg,
      });
      onToast(`PDF load failed: ${msg}`);
    } finally {
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null;
      }
      setLoadingPdf(false);
    }
  };

  const processSelectedPdfFile = async (file: File) => {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setPdfLoadError('Only valid PDF (.pdf) documents are supported.');
      onToast('Please select a valid PDF (.pdf) catalogue file.');
      return;
    }
    if (file.size > MAX_LOCAL_PDF_BYTES) {
      const maxMb = Math.round(MAX_LOCAL_PDF_BYTES / (1024 * 1024));
      const msg = `PDF exceeds the ${maxMb} MB browser memory limit. Split the supplier catalogue into smaller parts and retry.`;
      setPdfLoadError(msg);
      onToast(msg);
      return;
    }

    const buffer = await file.arrayBuffer();
    await loadPdfBytes(new Uint8Array(buffer), file.name, file);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    await processSelectedPdfFile(file);
  };

  const handlePdfDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingPdf(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processSelectedPdfFile(file);
  };

  const handleLoadSamplePdf = async () => {
    const bytes = buildSampleSupplierPdfBytes();
    await loadPdfBytes(bytes, 'atelier-lumiere-2026-sample-lookbook.pdf');
  };

  const handleCancelPdfLoad = () => {
    loadAbortRef.current?.abort();
    loadAbortRef.current = null;
    setLoadingPdf(false);
  };

  const handleRetryPdfLoad = () => {
    const src = lastLoadedSourceRef.current;
    if (!src) return;
    void loadPdfBytes(src.bytes, src.fileName, src.rawFile);
  };

  const handleRetryCloudUpload = () => {
    const rawFile = lastLoadedSourceRef.current?.rawFile;
    if (!rawFile) return;
    void startBackgroundPdfUpload(rawFile, effectiveCatalogueId);
  };

  const handleJumpToPageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (totalPages === 0) return;
    const parsed = Number(jumpInput);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(1, Math.min(totalPages, Math.floor(parsed)));
    setActivePageNum(clamped);
    setJumpInput(String(clamped));
  };

  const handleApplyGeminiCrops = async (boxes: GeminiDetectedCanvasBox[]) => {
    if (!pdfDoc || boxes.length === 0) return;
    const grouped: Record<number, CropBox[]> = {};
    const pageDimsCache: Record<number, { width: number; height: number }> = {};

    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (!pageDimsCache[b.pageNumber]) {
        const page = await pdfDoc.getPage(b.pageNumber);
        const vp = page.getViewport({ scale: zoom });
        pageDimsCache[b.pageNumber] = { width: vp.width, height: vp.height };
        try {
          page.cleanup();
        } catch {
          // ignore
        }
      }
      const dims = pageDimsCache[b.pageNumber];
      const x = Math.round((b.normalizedBox.xmin / 1000) * dims.width);
      const y = Math.round((b.normalizedBox.ymin / 1000) * dims.height);
      const width = Math.max(
        20,
        Math.round(((b.normalizedBox.xmax - b.normalizedBox.xmin) / 1000) * dims.width)
      );
      const height = Math.max(
        20,
        Math.round(((b.normalizedBox.ymax - b.normalizedBox.ymin) / 1000) * dims.height)
      );

      if (!grouped[b.pageNumber]) grouped[b.pageNumber] = [];
      grouped[b.pageNumber].push({
        id: `gem-box-${b.pageNumber}-${i}-${Date.now()}`,
        label: b.label,
        role: b.role,
        x,
        y,
        width,
        height,
        previewDataUrl: b.previewDataUrl,
      });
    }

    setCropsByPage((prev) => {
      const next = { ...prev };
      for (const [pageStr, list] of Object.entries(grouped)) {
        const pNum = Number(pageStr);
        next[pNum] = [...(prev[pNum] || []), ...list];
      }
      return next;
    });
  };

  const captureCropPreview = (region: PdfCropRegion): string | undefined => {
    const src = mainCanvasRef.current;
    if (!src || region.width < 12 || region.height < 12) return undefined;
    const out = document.createElement('canvas');
    out.width = Math.round(region.width);
    out.height = Math.round(region.height);
    try {
      const ctx = out.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(
        src,
        region.x,
        region.y,
        region.width,
        region.height,
        0,
        0,
        out.width,
        out.height
      );
      return out.toDataURL('image/webp', 0.85);
    } finally {
      releaseCanvasMemory(out);
    }
  };

  const getRelativePoint = (clientX: number, clientY: number) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    const canvas = mainCanvasRef.current;
    if (!rect || !canvas || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: Math.max(0, Math.min(canvas.width, (clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(canvas.height, (clientY - rect.top) * scaleY)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pdfDoc) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    setDrawStart(pt);
    setDraftRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawStart) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    setDraftRect({
      x: Math.min(drawStart.x, pt.x),
      y: Math.min(drawStart.y, pt.y),
      width: Math.abs(pt.x - drawStart.x),
      height: Math.abs(pt.y - drawStart.y),
    });
  };

  const handlePointerUp = () => {
    if (!drawStart || !draftRect) {
      setDrawStart(null);
      setDraftRect(null);
      return;
    }
    if (draftRect.width >= 20 && draftRect.height >= 20) {
      const id = `crop-${Date.now()}`;
      const newBox: CropBox = {
        ...draftRect,
        id,
        label: `Design #${activePageCrops.length + 1}`,
        role: 'product',
        previewDataUrl: captureCropPreview(draftRect),
      };
      setCropsByPage((prev) => ({
        ...prev,
        [activePageNum]: [...(prev[activePageNum] || []), newBox],
      }));
      setActiveCropId(id);
      updateStage('image-cropping', {
        status: 'done',
        detail: `${activePageCrops.length + 1} crop region(s) on Page ${activePageNum}`,
      });
    }
    setDrawStart(null);
    setDraftRect(null);
  };

  const updateCropRole = (cropId: string, role: ImageRole) => {
    setCropsByPage((prev) => ({
      ...prev,
      [activePageNum]: (prev[activePageNum] || []).map((c) =>
        c.id === cropId ? { ...c, role } : c
      ),
    }));
  };

  const removeCrop = (cropId: string) => {
    setCropsByPage((prev) => ({
      ...prev,
      [activePageNum]: (prev[activePageNum] || []).filter((c) => c.id !== cropId),
    }));
    if (activeCropId === cropId) setActiveCropId(null);
  };

  const handleGenerateTransactionalSku = async () => {
    setGeneratingSku(true);
    try {
      const [allocated] = await allocateSkuBatchTransactional(
        categoryId,
        1,
        activeCatalogue?.skuPrefix
      );
      setCode(allocated);
      onToast(`Allocated transactional SKU ${allocated}`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setGeneratingSku(false);
    }
  };

  const handleUploadActiveCropToStorage = async () => {
    const canvas = mainCanvasRef.current;
    if (!canvas || !activeCrop) {
      onToast('Draw and select a crop box on the PDF page first.');
      return;
    }
    cropUploadAbortRef.current?.abort();
    const controller = new AbortController();
    cropUploadAbortRef.current = controller;

    setUploadingCrop(true);
    setUploadProgress(5);
    setCropStorageError('');
    updateStage('cloud-storage-upload', {
      status: 'active',
      detail: 'Uploading cropped swatch to Firebase Storage...',
      percent: 5,
    });

    const off = document.createElement('canvas');
    try {
      off.width = Math.max(40, Math.round(activeCrop.width));
      off.height = Math.max(40, Math.round(activeCrop.height));
      const octx = off.getContext('2d');
      if (!octx) throw new Error('Canvas context unavailable');
      octx.drawImage(
        canvas,
        activeCrop.x,
        activeCrop.y,
        activeCrop.width,
        activeCrop.height,
        0,
        0,
        off.width,
        off.height
      );
      const blob = await new Promise<Blob | null>((resolve) =>
        off.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
      );
      if (!blob) throw new Error('Failed to export cropped image blob');
      const safeKey = (
        code.trim() ||
        supplierSku.trim() ||
        `page-${activePageNum}-${Date.now()}`
      )
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-');
      const cropFile = new File([blob], `${safeKey}.jpg`, { type: 'image/jpeg' });
      const uploaded = await uploadPrivateDraftImagePair(
        safeKey,
        cropFile,
        (pct) => {
          setUploadProgress(pct);
          updateStage('cloud-storage-upload', {
            status: 'active',
            detail: `Uploading private draft crop (${pct}%)`,
            percent: pct,
          });
        },
        { timeoutMs: 25_000, signal: controller.signal }
      );
      setHostedImageUrl(uploaded.mainImageRef);
      setHostedThumbnailRef(uploaded.thumbnailRef);
      setHostedImagePermanent(true);
      updateStage('cloud-storage-upload', {
        status: 'done',
        detail: 'Cropped draft image stored privately in Firebase Storage',
        percent: 100,
      });
      onToast('Cropped draft image stored privately in Firebase Cloud Storage (no public URL minted)');
    } catch (err) {
      const info = classifyStorageError(err);
      setHostedImagePermanent(false);
      setCropStorageError(info.message);
      updateStage('cloud-storage-upload', {
        status: 'error',
        detail: 'Crop NOT stored in Cloud Storage',
      });
      onToast(info.message);
    } finally {
      releaseCanvasMemory(off);
      cropUploadAbortRef.current = null;
      setUploadingCrop(false);
      setUploadProgress(0);
    }
  };

  const handleSaveDraft = async (approveImmediately: boolean) => {
    if (!name.trim()) {
      onToast('Enter a Product Name before saving draft (never auto-invented).');
      return;
    }
    setSaving(true);
    updateStage('firestore-draft-creation', {
      status: 'active',
      detail: `Saving "${name.trim()}" to Firestore...`,
    });
    try {
      const parsedSelling = sellingPrice.trim() ? Number(sellingPrice) : null;
      const parsedPurchase = purchasePrice.trim() ? Number(purchasePrice) : null;
      const derivedCoverage =
        unit === 'per sqft'
          ? 1
          : estimateCoverageFromDimensions(
              dimensions,
              categoryId === 'uv-marble-sheets' ? 32 : categoryId === 'wall-panels' ? 5 : 57
            );
      const flags: string[] = [];
      if (!code.trim()) flags.push('Missing SKU — allocate before publishing');
      if (!parsedSelling || parsedSelling <= 0)
        flags.push('Missing Selling Price — stays in draft until priced');
      if (!hostedImageUrl.trim())
        flags.push(
          'Missing permanent Firebase Storage image URL — crop stored as coordinates only'
        );
      if (!dimensions.trim()) flags.push('Dimensions not specified');

      const draft: ProductDraftRecord = {
        id: `draft-pdf-${Date.now()}`,
        sourceType: 'pdf',
        sourceCatalogueId: effectiveCatalogueId,
        sourceCatalogueName: activeCatalogue?.title || pdfFileName || 'PDF Catalogue',
        sourcePageNumber: activePageNum,
        cropCoordinates: activeCrop
          ? {
              x: Math.round(activeCrop.x),
              y: Math.round(activeCrop.y),
              width: Math.round(activeCrop.width),
              height: Math.round(activeCrop.height),
            }
          : undefined,
        code: code.trim().toUpperCase(),
        supplierSku: supplierSku.trim() || undefined,
        name: name.trim(),
        categoryId,
        brand: brand.trim() || undefined,
        collection: collection.trim() || undefined,
        material: material.trim() || undefined,
        dimensions: dimensions.trim() || undefined,
        coverageSqFt: derivedCoverage,
        unit,
        purchasePrice: isSuperAdmin ? parsedPurchase : null,
        sellingPrice: parsedSelling,
        availability: 'In Stock',
        mainImage: hostedImageUrl.trim() || undefined,
        ...(hostedThumbnailRef.trim()
          ? { mediaGallery: { thumbnail: hostedThumbnailRef.trim() } }
          : {}),
        validationFlags: flags,
        status:
          approveImmediately && parsedSelling && parsedSelling > 0 && hostedImageUrl.trim()
            ? 'approved'
            : 'draft',
        rightsConfirmed: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const saved = await saveProductDraftInFirestore(draft, actor);

      // Persist page crop metadata to cataloguePages
      await saveCataloguePageInFirestore(
        {
          id: `${effectiveCatalogueId}-p${activePageNum}`,
          catalogueId: effectiveCatalogueId,
          pageNumber: activePageNum,
          detectedCodes: activePageTextInfo?.candidates.map((c) => c.code) || [],
          extractedTextSnippet: (activePageTextInfo?.text || '').slice(0, 500),
          cropRegions: activePageCrops.map((c) => ({
            id: c.id,
            label: c.label,
            role: c.role,
            x: Math.round(c.x),
            y: Math.round(c.y),
            width: Math.round(c.width),
            height: Math.round(c.height),
          })),
          processed: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        actor
      );

      updateStage('firestore-draft-creation', {
        status: 'done',
        detail: `Saved draft "${saved.name}" (Page ${activePageNum})`,
        percent: 100,
      });
      onDraftSaved(saved);
      onToast(
        `Saved unpublished draft "${saved.name}" (Page ${activePageNum}) to Firestore review queue`
      );
      setCode('');
      setSupplierSku('');
      setName('');
      if (approveImmediately && activePageNum < totalPages) {
        setActivePageNum((p) => p + 1);
      }
    } catch (err) {
      const msg = extractFriendlyErrorMessage(err);
      updateStage('firestore-draft-creation', { status: 'error', detail: msg });
      onToast(msg);
    } finally {
      setSaving(false);
    }
  };

  const toggleAllPages = (checked: boolean) => {
    if (!checked) {
      setSelectedPages(new Set());
      return;
    }
    const next = new Set<number>();
    for (let i = 1; i <= totalPages; i++) next.add(i);
    setSelectedPages(next);
  };

  const toggleWindowPages = () => {
    setSelectedPages((prev) => {
      const next = new Set(prev);
      const allWindowSelected = thumbnailWindow.pages.every((p) => next.has(p));
      for (const p of thumbnailWindow.pages) {
        if (allWindowSelected) next.delete(p);
        else next.add(p);
      }
      return next;
    });
  };

  const toggleSinglePage = (pageNum: number) => {
    setSelectedPages((prev) => {
      const next = new Set(prev);
      if (next.has(pageNum)) next.delete(pageNum);
      else next.add(pageNum);
      return next;
    });
  };

  const stagePillColor = (status: PdfPipelineStageState['status']) => {
    switch (status) {
      case 'done':
        return 'bg-emerald-50 border-emerald-200 text-emerald-900';
      case 'active':
        return 'bg-[#FAF8F2] border-[#C5A574] text-[#292929]';
      case 'warning':
        return 'bg-amber-50 border-amber-200 text-amber-900';
      case 'error':
        return 'bg-red-50 border-red-200 text-red-800';
      case 'cancelled':
        return 'bg-neutral-100 border-neutral-300 text-neutral-700';
      default:
        return 'bg-white border-[#E8E2D8] text-[#292929]/60';
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-[#E8E2D8] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
              AI PDF Product Uploader · Firebase Cloud Storage + Gemini AI + Instant Web App Sync
            </p>
            <h3 className="font-display text-lg font-semibold text-[#292929]">
              Upload Product PDF → Save to Storage &amp; Add Products to Web App
            </h3>
            <p className="text-[11px] text-[#292929]/60">
              Uploads PDF to Firebase Cloud Storage (up to{' '}
              {Math.round(MAX_CLOUD_STORAGE_PDF_BYTES / (1024 * 1024))} MB), extracts designs with
              Gemini AI, crops product images, and adds them directly into WALLDECOR99.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedCatalogueId}
              onChange={(e) => setSelectedCatalogueId(e.target.value)}
              aria-label="Target Catalogue"
              className="h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs font-medium max-w-[230px]"
            >
              {isSuperAdmin && onSaveCatalogue && (
                <option value={AUTO_CREATE_CATALOGUE_OPTION}>
                  + Auto-create catalogue from PDF
                </option>
              )}
              {catalogues.length === 0 && (
                <option value="cat-studio-2026">2026 Studio Edition</option>
              )}
              {catalogues.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.title}
                </option>
              ))}
            </select>
            <label className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#C5A574]" />
              Upload Product PDF
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={() => void handleLoadSamplePdf()}
              disabled={loadingPdf}
              className="h-10 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#8C6D3F]" />
              Try Sample PDF
            </button>
          </div>
        </div>

        {/* 3-Step Visual Workflow Progress Bar */}
        <div
          aria-label="AI PDF Uploader 3-Step Workflow"
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
        >
          {threeStepStatus.map((step) => (
            <div
              key={step.stepNumber}
              className={`rounded-2xl px-3.5 py-2.5 border transition-colors ${stagePillColor(
                step.status
              )}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider">
                  Step {step.stepNumber} · {step.title}
                </span>
                {step.status === 'active' && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                {step.status === 'done' && (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                )}
                {step.status === 'warning' && (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                )}
                {step.status === 'error' && (
                  <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                )}
              </div>
              <p className="text-[11px] opacity-85 mt-0.5 truncate" title={step.summary}>
                {step.summary}
              </p>
            </div>
          ))}
        </div>

        {/* Independent Background Cloud Storage Status Banner (Honest Reporting) */}
        {pdfCloudUpload.status !== 'idle' && (
          <div
            className={`rounded-2xl px-3.5 py-2.5 text-xs border flex flex-wrap items-center justify-between gap-2 ${
              pdfCloudUpload.isPermanentCloudStorage
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                : pdfCloudUpload.status === 'uploading'
                  ? 'bg-[#FAF8F2] border-[#C5A574]/60 text-[#292929]'
                  : 'bg-amber-50/80 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-2 flex-1 min-w-0">
              {pdfCloudUpload.status === 'uploading' ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#8C6D3F] shrink-0 mt-0.5" />
              ) : pdfCloudUpload.isPermanentCloudStorage ? (
                <Cloud className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <CloudOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="font-semibold">
                  {pdfCloudUpload.isPermanentCloudStorage
                    ? 'Private PDF Stored Permanently in Firebase Cloud Storage'
                    : pdfCloudUpload.status === 'uploading'
                      ? `Background Cloud Storage Upload (${pdfCloudUpload.percent}%) — Local Preview Active`
                      : 'Local Browser Staging Only — NOT Stored in Firebase Cloud Storage'}
                </p>
                <p className="opacity-85">
                  {pdfCloudUpload.message}{' '}
                  {pdfFileName && pdfFileSizeBytes > 0
                    ? `(${pdfFileName} · ${(pdfFileSizeBytes / (1024 * 1024)).toFixed(2)} MB)`
                    : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {pdfCloudUpload.status === 'uploading' && (
                <button
                  type="button"
                  onClick={() => bgUploadAbortRef.current?.abort()}
                  className="h-8 px-2.5 rounded-lg bg-white border border-[#E8E2D8] text-[#292929] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <StopCircle className="w-3 h-3 text-red-600" />
                  Cancel Upload
                </button>
              )}
              {!pdfCloudUpload.isPermanentCloudStorage &&
                pdfCloudUpload.status !== 'uploading' &&
                lastLoadedSourceRef.current?.rawFile &&
                lastLoadedSourceRef.current.rawFile.size <= MAX_CLOUD_STORAGE_PDF_BYTES && (
                  <button
                    type="button"
                    onClick={handleRetryCloudUpload}
                    className="h-8 px-2.5 rounded-lg bg-white border border-amber-300 text-amber-950 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry Cloud Upload
                  </button>
                )}
            </div>
          </div>
        )}

        {/* 7-Stage Pipeline Progress Strip */}
        {(loadingPdf || pdfDoc || pdfLoadError) && (
          <div
            aria-label="PDF Extraction Pipeline Progress"
            className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5 pt-1"
          >
            {PDF_PIPELINE_STAGE_META.map(({ key, label }) => {
              const st = pipelineStages[key];
              return (
                <div
                  key={key}
                  className={`rounded-xl px-2.5 py-1.5 border text-[10px] leading-tight transition-colors ${stagePillColor(
                    st.status
                  )}`}
                >
                  <div className="flex items-center justify-between gap-1 font-semibold">
                    <span className="truncate">{label}</span>
                    {st.status === 'active' && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                    {st.status === 'done' && (
                      <CheckCircle2 className="w-3 h-3 text-emerald-700 shrink-0" />
                    )}
                    {st.status === 'warning' && (
                      <AlertTriangle className="w-3 h-3 text-amber-700 shrink-0" />
                    )}
                    {st.status === 'error' && (
                      <AlertCircle className="w-3 h-3 text-red-600 shrink-0" />
                    )}
                  </div>
                  <p className="truncate opacity-80 mt-0.5" title={st.detail}>
                    {st.detail}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {pdfLoadError && (
          <div
            role="alert"
            className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start gap-2 flex-1 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{pdfLoadError}</span>
            </div>
            {lastLoadedSourceRef.current && (
              <button
                type="button"
                onClick={handleRetryPdfLoad}
                className="h-8 px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Retry Load
              </button>
            )}
          </div>
        )}
      </div>

      {/* Mobile Pane Switcher (shows true totalPages immediately!) */}
      <div className="flex lg:hidden gap-1.5 bg-white p-1.5 rounded-2xl border border-[#E8E2D8]">
        {(['pages', 'canvas', 'details'] as const).map((pane) => (
          <button
            key={pane}
            type="button"
            onClick={() => setMobilePane(pane)}
            className={`flex-1 py-2 rounded-xl text-xs font-semibold capitalize cursor-pointer ${
              mobilePane === pane ? 'bg-[#292929] text-white' : 'text-[#292929]/70'
            }`}
          >
            {pane === 'pages'
              ? `Pages (${totalPages})`
              : pane === 'canvas'
                ? 'Canvas & Crop'
                : 'Product Draft'}
          </button>
        ))}
      </div>

      {loadingPdf ? (
        <div className="bg-white rounded-3xl p-8 sm:p-10 border border-[#E8E2D8] text-center space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-[#8C6D3F] mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#292929]">
              Loading PDF catalogue via PDF.js worker...
            </p>
            <p className="text-xs text-[#292929]/60">
              {pipelineStages['pdf-loading'].detail} · Page 1 will preview immediately without
              waiting for Cloud Storage upload.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCancelPdfLoad}
            className="h-9 px-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <StopCircle className="w-3.5 h-3.5" />
            Cancel Loading
          </button>
        </div>
      ) : !pdfDoc ? (
        <div className="space-y-4">
          {/* Interactive Drag-and-Drop + Quick Pre-Upload Configuration */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingPdf(true);
            }}
            onDragLeave={() => setIsDraggingPdf(false)}
            onDrop={(e) => void handlePdfDrop(e)}
            className={`bg-white rounded-3xl p-6 sm:p-8 border-2 border-dashed transition-colors space-y-5 ${
              isDraggingPdf
                ? 'border-[#8C6D3F] bg-[#FAF8F2]'
                : 'border-[#C5A574]'
            }`}
          >
            <div className="text-center space-y-2 max-w-xl mx-auto">
              <div className="w-12 h-12 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] flex items-center justify-center mx-auto">
                <FileText className="w-6 h-6 text-[#8C6D3F]" />
              </div>
              <h4 className="font-display text-base sm:text-lg font-semibold text-[#292929]">
                Drag &amp; Drop Your Product PDF Catalogue Here
              </h4>
              <p className="text-xs text-[#292929]/65">
                Your PDF is automatically saved in Firebase Cloud Storage and scanned by Gemini AI
                to extract product names, SKU codes, specs, and cropped photos directly into your
                WALLDECOR99 web app.
              </p>
            </div>

            {/* Quick Pre-Upload Setup Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-4 text-xs">
              <div>
                <label
                  htmlFor="quick-pdf-category"
                  className="block text-[11px] font-semibold text-[#292929]/75 mb-1"
                >
                  Product Category
                </label>
                <select
                  id="quick-pdf-category"
                  value={quickCategoryId}
                  onChange={(e) => {
                    setQuickCategoryId(e.target.value);
                    setCategoryId(e.target.value);
                  }}
                  className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 bg-white text-xs"
                >
                  {physicalCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="quick-pdf-price"
                  className="block text-[11px] font-semibold text-[#292929]/75 mb-1"
                >
                  Default Price (₹, Optional)
                </label>
                <input
                  id="quick-pdf-price"
                  type="number"
                  min={0}
                  value={quickDefaultPrice}
                  onChange={(e) => setQuickDefaultPrice(e.target.value)}
                  placeholder="Blank = use PDF printed price"
                  className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 bg-white text-xs tabular-nums"
                />
              </div>

              <label className="flex items-start gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={quickRightsConfirmed}
                  onChange={(e) => setQuickRightsConfirmed(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-[#C5A574]"
                />
                <span className="text-[11px] leading-snug text-[#292929]/80">
                  <strong className="text-[#292929]">Rights Confirmed:</strong> Publish extracted
                  products live to web app.
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={autoExtractOnUpload}
                  onChange={(e) => {
                    setAutoExtractOnUpload(e.target.checked);
                    setAutoAddProductsOnUpload(e.target.checked);
                  }}
                  className="w-4 h-4 mt-0.5 accent-[#C5A574]"
                />
                <span className="text-[11px] leading-snug text-[#292929]/80">
                  <strong className="text-[#292929]">Auto AI Extract &amp; Add:</strong> Run Gemini
                  AI immediately after PDF upload.
                </span>
              </label>
            </div>

            <div className="flex flex-wrap justify-center gap-2.5 pt-1">
              <label className="h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer">
                <Upload className="w-4 h-4 text-[#C5A574]" />
                Choose Product PDF to Upload
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => void handleLoadSamplePdf()}
                className="h-11 px-4 rounded-xl bg-[#FAF8F2] border border-[#C5A574] hover:bg-[#EDE6DB] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#8C6D3F]" />
                Open Sample 2-Page Lookbook PDF
              </button>
            </div>
          </div>

          {/* Cloud Storage PDF Archive Summary */}
          {storedPdfCatalogues.length > 0 && (
            <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-display text-sm font-semibold text-[#292929] inline-flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-emerald-700" />
                  Uploaded PDFs Saved in Cloud Storage ({storedPdfCatalogues.length})
                </h4>
                <span className="text-[11px] text-[#292929]/55">
                  Private archive linked to Firestore catalogues
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {storedPdfCatalogues.slice(0, 6).map((cat) => (
                  <div
                    key={cat.id}
                    className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#292929] truncate">{cat.title}</p>
                      <p className="text-[10px] text-[#292929]/60 truncate">
                        {cat.pageCount ? `${cat.pageCount} pages` : 'PDF linked'}
                        {typeof cat.productCount === 'number' && cat.productCount > 0
                          ? ` · ${cat.productCount} products`
                          : ''}
                      </p>
                      {cat.sourcePdfStoragePath && (
                        <p className="text-[10px] text-emerald-800 truncate mt-0.5">
                          {cat.sourcePdfStoragePath}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCatalogueId(cat.id)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-[#E8E2D8] hover:border-[#C5A574] text-[11px] font-semibold text-[#292929] shrink-0 cursor-pointer"
                    >
                      Select
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <GeminiPdfAutoParserPanel
            pdfDoc={pdfDoc}
            totalPages={totalPages}
            pdfFileName={pdfFileName}
            activeCatalogue={activeCatalogue}
            selectedCatalogueId={effectiveCatalogueId}
            defaultCategoryId={quickCategoryId || categoryId}
            initialDefaultPrice={quickDefaultPrice}
            initialRightsConfirmed={quickRightsConfirmed}
            initialAutoPublish={autoAddProductsOnUpload}
            autoExtractTrigger={autoExtractTrigger}
            categories={categories}
            existingProducts={existingProducts}
            selectedPageNumbers={selectedPageNumbers}
            activePageNum={activePageNum}
            getPageText={getPageText}
            actor={actor}
            onStageUpdate={updateStage}
            onJumpToPage={(pageNum) => {
              setActivePageNum(pageNum);
              setMobilePane('canvas');
            }}
            onApplyGeminiCrops={(boxes) => void handleApplyGeminiCrops(boxes)}
            onSyncComplete={(res) => {
              const nextPublished = sessionPublishedCount + res.publishedProducts.length;
              const nextDrafts = sessionDraftCount + res.savedDrafts.length;
              setSessionPublishedCount(nextPublished);
              setSessionDraftCount(nextDrafts);
              if (res.publishedProducts.length > 0 && activeStoragePathRef.current) {
                void persistCatalogueMetadata({
                  catId: effectiveCatalogueId,
                  fileName: pdfFileName,
                  storagePath: activeStoragePathRef.current,
                  pageCount: totalPages,
                  productCount: nextPublished,
                });
              }
              if (onBatchSyncComplete) {
                onBatchSyncComplete(res);
              } else {
                res.savedDrafts.forEach((d) => onDraftSaved(d));
              }
            }}
            onOpenProducts={onOpenProducts}
            onOpenStorefront={onOpenStorefront}
            onToast={onToast}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* LEFT: Windowed Lazy Page Thumbnails (supports 1..500+ pages!) */}
            <div
              className={`lg:col-span-3 bg-white rounded-3xl p-4 border border-[#E8E2D8] space-y-3 ${
                mobilePane === 'pages' ? 'block' : 'hidden lg:block'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#292929] tabular-nums">
                  Pages ({totalPages})
                </p>
                <div className="flex gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => toggleAllPages(true)}
                    className="text-[#8C6D3F] hover:underline cursor-pointer"
                  >
                    All
                  </button>
                  <span className="text-[#292929]/30">/</span>
                  <button
                    type="button"
                    onClick={toggleWindowPages}
                    className="text-[#8C6D3F] hover:underline cursor-pointer"
                  >
                    Window
                  </button>
                  <span className="text-[#292929]/30">/</span>
                  <button
                    type="button"
                    onClick={() => toggleAllPages(false)}
                    className="text-[#292929]/60 hover:underline cursor-pointer"
                  >
                    None
                  </button>
                </div>
              </div>

              {/* Thumbnail Window Navigator for Large Catalogues */}
              {thumbnailWindow.totalWindows > 1 && (
                <div className="flex items-center justify-between gap-1.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] px-2 py-1.5 text-[11px]">
                  <button
                    type="button"
                    disabled={!thumbnailWindow.hasPrev}
                    onClick={() =>
                      setActivePageNum(
                        Math.max(1, thumbnailWindow.startPage - renderProfile.thumbnailWindowSize)
                      )
                    }
                    className="w-7 h-7 rounded-lg bg-white border border-[#E8E2D8] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                    aria-label="Previous thumbnail window"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-semibold text-[#292929] tabular-nums">
                    {thumbnailWindow.startPage}–{thumbnailWindow.endPage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={!thumbnailWindow.hasNext}
                    onClick={() =>
                      setActivePageNum(Math.min(totalPages, thumbnailWindow.endPage + 1))
                    }
                    className="w-7 h-7 rounded-lg bg-white border border-[#E8E2D8] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                    aria-label="Next thumbnail window"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {thumbWindowProgress.total > 0 &&
                thumbWindowProgress.done < thumbWindowProgress.total && (
                  <p className="text-[10px] text-[#8C6D3F] inline-flex items-center gap-1.5">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Generating thumbnails ({thumbWindowProgress.done}/{thumbWindowProgress.total})...
                  </p>
                )}

              <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
                {thumbnailWindow.pages.map((pageNum) => {
                  const isActive = pageNum === activePageNum;
                  const isSelected = selectedPages.has(pageNum);
                  const cropCount = (cropsByPage[pageNum] || []).length;
                  const thumbUrl = thumbCache[pageNum];
                  const textMeta = pageTextCache[pageNum];
                  return (
                    <div
                      key={pageNum}
                      className={`rounded-2xl p-2 border transition-colors ${
                        isActive
                          ? 'border-[#C5A574] bg-[#FAF8F2]'
                          : 'border-[#E8E2D8] bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSinglePage(pageNum)}
                          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#292929] cursor-pointer"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-3.5 h-3.5 text-[#8C6D3F]" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-[#292929]/35" />
                          )}
                          Page {pageNum}
                        </button>
                        <span className="text-[10px] text-[#292929]/55 tabular-nums">
                          {cropCount} crop{cropCount === 1 ? '' : 's'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActivePageNum(pageNum);
                          setMobilePane('canvas');
                        }}
                        className="w-full rounded-xl overflow-hidden border border-[#E8E2D8] cursor-pointer block bg-[#FAF8F2] min-h-[110px] flex items-center justify-center"
                      >
                        {thumbUrl ? (
                          <img
                            src={thumbUrl}
                            alt={`PDF Page ${pageNum}`}
                            loading="lazy"
                            className="w-full h-auto block"
                          />
                        ) : (
                          <span className="text-[10px] text-[#292929]/45 inline-flex items-center gap-1 py-6">
                            <Loader2 className="w-3 h-3 animate-spin" /> Rendering...
                          </span>
                        )}
                      </button>
                      {textMeta?.classification.kind === 'scanned-image' && (
                        <p className="text-[10px] text-amber-800 mt-1">
                          Scanned / image-only page
                        </p>
                      )}
                      {textMeta && textMeta.candidates.length > 0 && (
                        <p className="text-[10px] text-[#8C6D3F] mt-1 truncate">
                          Codes: {textMeta.candidates.map((c) => c.code).join(', ')}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* CENTER: Interactive Multi-Crop Canvas */}
            <div
              className={`lg:col-span-5 bg-white rounded-3xl p-4 border border-[#E8E2D8] space-y-3 ${
                mobilePane === 'canvas' ? 'block' : 'hidden lg:block'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={activePageNum <= 1}
                    onClick={() => setActivePageNum((p) => Math.max(1, p - 1))}
                    aria-label="Previous PDF page"
                    className="w-8 h-8 rounded-lg border border-[#E8E2D8] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <form onSubmit={handleJumpToPageSubmit} className="inline-flex items-center gap-1">
                    <span className="text-xs font-semibold text-[#292929]">Page</span>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, totalPages)}
                      value={jumpInput}
                      onChange={(e) => setJumpInput(e.target.value)}
                      onBlur={handleJumpToPageSubmit}
                      aria-label="Jump to page number"
                      className="w-14 h-8 px-1.5 text-center rounded-lg border border-[#E8E2D8] text-xs font-semibold tabular-nums"
                    />
                    <span className="text-xs font-semibold text-[#292929]/70 tabular-nums">
                      / {totalPages}
                    </span>
                  </form>
                  <button
                    type="button"
                    disabled={activePageNum >= totalPages}
                    onClick={() => setActivePageNum((p) => Math.min(totalPages, p + 1))}
                    aria-label="Next PDF page"
                    className="w-8 h-8 rounded-lg border border-[#E8E2D8] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.55, +(z - 0.2).toFixed(2)))}
                    className="w-8 h-8 rounded-lg border border-[#E8E2D8] flex items-center justify-center cursor-pointer"
                    aria-label="Zoom out"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-xs font-medium tabular-nums w-12 text-center">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) =>
                        Math.min(renderProfile.maxPreviewZoom, +(z + 0.2).toFixed(2))
                      )
                    }
                    className="w-8 h-8 rounded-lg border border-[#E8E2D8] flex items-center justify-center cursor-pointer"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-[#292929]/60 inline-flex items-center gap-1.5">
                  <Crop className="w-3.5 h-3.5 text-[#8C6D3F]" />
                  Drag on page to crop multiple designs
                </span>
                {activePageTextInfo && (
                  <span
                    className={`px-2 py-0.5 rounded-md font-medium ${
                      activePageTextInfo.classification.kind === 'scanned-image'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-[#FAF8F2] text-[#8C6D3F] border border-[#E8E2D8]'
                    }`}
                  >
                    {activePageTextInfo.classification.label}
                  </span>
                )}
              </div>

              {mainRenderError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800 flex items-center justify-between gap-2">
                  <span>{mainRenderError}</span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => +(z + 0.001).toFixed(3))}
                    className="px-2.5 py-1 rounded-lg bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}

              <div className="relative overflow-auto max-h-[540px] rounded-2xl border border-[#E8E2D8] bg-[#FAF8F2] p-2">
                {renderingMainPage && (
                  <div className="absolute top-3 right-3 z-10 rounded-lg bg-white/95 border border-[#E8E2D8] px-2.5 py-1 text-[11px] font-medium text-[#292929] inline-flex items-center gap-1.5 shadow-xs">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8C6D3F]" />
                    Rendering Page {activePageNum}...
                  </div>
                )}

                <div
                  ref={overlayRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  className="relative inline-block select-none touch-none cursor-crosshair"
                >
                  <canvas
                    ref={mainCanvasRef}
                    className="block max-w-full h-auto rounded-lg shadow-xs bg-white"
                  />

                  {/* Existing crop rectangles */}
                  {activePageCrops.map((box) => {
                    const canvas = mainCanvasRef.current;
                    if (!canvas || canvas.width === 0) return null;
                    const leftPct = (box.x / canvas.width) * 100;
                    const topPct = (box.y / canvas.height) * 100;
                    const wPct = (box.width / canvas.width) * 100;
                    const hPct = (box.height / canvas.height) * 100;
                    const isSel = box.id === activeCropId;
                    return (
                      <div
                        key={box.id}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setActiveCropId(box.id);
                        }}
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${wPct}%`,
                          height: `${hPct}%`,
                        }}
                        className={`absolute border-2 transition-colors ${
                          isSel
                            ? 'border-[#C5A574] bg-[#C5A574]/20'
                            : 'border-[#292929] bg-[#292929]/10'
                        }`}
                      >
                        <span className="absolute -top-5 left-0 bg-[#292929] text-white text-[10px] px-1.5 py-0.5 rounded-sm whitespace-nowrap">
                          {box.label} ({box.role})
                        </span>
                      </div>
                    );
                  })}

                  {/* Live drawing rectangle */}
                  {draftRect && mainCanvasRef.current && mainCanvasRef.current.width > 0 && (
                    <div
                      style={{
                        left: `${(draftRect.x / mainCanvasRef.current.width) * 100}%`,
                        top: `${(draftRect.y / mainCanvasRef.current.height) * 100}%`,
                        width: `${(draftRect.width / mainCanvasRef.current.width) * 100}%`,
                        height: `${(draftRect.height / mainCanvasRef.current.height) * 100}%`,
                      }}
                      className="absolute border-2 border-dashed border-[#8C6D3F] bg-[#C5A574]/25 pointer-events-none"
                    />
                  )}
                </div>
              </div>

              {/* Extracted Crops Strip */}
              {activePageCrops.length > 0 && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs font-semibold text-[#292929]">
                    Page {activePageNum} Crop Regions ({activePageCrops.length})
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activePageCrops.map((box) => (
                      <div
                        key={box.id}
                        onClick={() => setActiveCropId(box.id)}
                        className={`rounded-xl p-2 border flex items-center gap-2.5 cursor-pointer ${
                          box.id === activeCropId
                            ? 'border-[#C5A574] bg-[#FAF8F2]'
                            : 'border-[#E8E2D8] bg-white'
                        }`}
                      >
                        {box.previewDataUrl && (
                          <img
                            src={box.previewDataUrl}
                            alt={box.label}
                            className="w-12 h-12 rounded-lg object-cover border border-[#E8E2D8] shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-xs font-semibold text-[#292929] truncate">
                            {box.label}
                          </p>
                          <select
                            value={box.role}
                            onChange={(e) => updateCropRole(box.id, e.target.value as ImageRole)}
                            onClick={(e) => e.stopPropagation()}
                            className="h-7 px-1.5 rounded-lg border border-[#E8E2D8] text-[11px] bg-white w-full"
                          >
                            <option value="product">Main Product</option>
                            <option value="texture">Seamless Texture</option>
                            <option value="lifestyle">Room / Lifestyle</option>
                            <option value="closeup">Close-up Detail</option>
                            <option value="installation">Installation Ref</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeCrop(box.id);
                          }}
                          className="w-7 h-7 rounded-lg hover:bg-red-50 text-red-600 flex items-center justify-center shrink-0 cursor-pointer"
                          aria-label={`Remove ${box.label}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* RIGHT: Detected Text & Manual Product Draft Editor */}
            <div
              className={`lg:col-span-4 bg-white rounded-3xl p-4 border border-[#E8E2D8] space-y-3.5 ${
                mobilePane === 'details' ? 'block' : 'hidden lg:block'
              }`}
            >
              <div>
                <h4 className="font-display text-sm font-semibold text-[#292929]">
                  Product Details · Page {activePageNum}
                </h4>
                <p className="text-[11px] text-[#292929]/60">
                  All manually extracted products save as unpublished drafts for human verification.
                </p>
              </div>

              {manualDraftDuplicate && (
                <div className="rounded-2xl bg-amber-50 border border-amber-300 px-3 py-2 text-xs text-amber-950 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    <strong>Possible Duplicate:</strong> {manualDraftDuplicate.reasons.join(' · ')}
                  </span>
                </div>
              )}

              {/* Detected Codes from PDF Text OR Scanned Notice */}
              {activePageTextInfo && activePageTextInfo.candidates.length > 0 ? (
                <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3 space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8C6D3F]">
                    Detected Supplier Codes (Click to Fill)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {activePageTextInfo.candidates.map((cand) => (
                      <button
                        key={cand.code}
                        type="button"
                        onClick={() => {
                          setSupplierSku(cand.code);
                          if (!name.trim()) {
                            const guess = cand.snippet
                              .replace(cand.code, '')
                              .replace(/[|,:]+/g, ' ')
                              .trim()
                              .slice(0, 60);
                            if (guess) setName(guess);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] cursor-pointer"
                      >
                        {cand.code}
                      </button>
                    ))}
                  </div>
                </div>
              ) : activePageTextInfo?.classification.kind === 'scanned-image' ? (
                <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-3 text-[11px] text-amber-950 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Page {activePageNum} has no selectable text layer (scanned/image-based PDF). Use{' '}
                    <strong>Gemini Vision (Page {activePageNum})</strong> above or draw manual crops
                    and fill product details below.
                  </span>
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    WALLDECOR99 SKU
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="WP-000001"
                      className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs uppercase"
                    />
                    <button
                      type="button"
                      onClick={() => void handleGenerateTransactionalSku()}
                      disabled={generatingSku}
                      title="Allocate collision-free SKU from skuRegistry"
                      className="h-9 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-[#8C6D3F] cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${generatingSku ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    Supplier Code
                  </label>
                  <input
                    type="text"
                    value={supplierSku}
                    onChange={(e) => setSupplierSku(e.target.value)}
                    placeholder="LUM-1041"
                    className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                  Product Name *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Ivory Linen Weave Wallpaper"
                  className="w-full h-9 px-3 rounded-xl border border-[#292929]/15 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    Category
                  </label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs bg-white"
                  >
                    {physicalCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    Brand
                  </label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Brand name"
                    className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    Collection
                  </label>
                  <input
                    type="text"
                    value={collection}
                    onChange={(e) => setCollection(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    Material
                  </label>
                  <input
                    type="text"
                    value={material}
                    onChange={(e) => setMaterial(e.target.value)}
                    placeholder="Non-Woven Vinyl"
                    className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    Dimensions
                  </label>
                  <input
                    type="text"
                    value={dimensions}
                    onChange={(e) => setDimensions(e.target.value)}
                    placeholder="21 in × 33 ft"
                    className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    Unit
                  </label>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as PriceUnit)}
                    className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs bg-white"
                  >
                    <option value="per roll">per roll</option>
                    <option value="per panel">per panel</option>
                    <option value="per sqft">per sqft</option>
                    <option value="per piece">per piece</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {isSuperAdmin && (
                  <div>
                    <label className="block text-[11px] font-medium text-[#8C6D3F] mb-1">
                      Purchase Cost (Private ₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={purchasePrice}
                      onChange={(e) => setPurchasePrice(e.target.value)}
                      placeholder="Leave blank if unknown"
                      className="w-full h-9 px-2.5 rounded-xl border border-[#C5A574]/60 text-xs tabular-nums"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                    Selling Price (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="Required before publish"
                    className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[11px] font-medium text-[#292929]/70">
                    Permanent Image URL (Firebase Storage / HTTPS)
                  </label>
                  {activeCrop && (
                    <button
                      type="button"
                      disabled={uploadingCrop}
                      onClick={() => void handleUploadActiveCropToStorage()}
                      className="text-[11px] font-semibold text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {uploadingCrop ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Upload className="w-3 h-3" />
                      )}
                      {uploadingCrop
                        ? `Uploading ${uploadProgress}%`
                        : 'Upload Crop to Firebase Storage'}
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={hostedImageUrl}
                  onChange={(e) => {
                    setHostedImageUrl(e.target.value);
                    setHostedThumbnailRef('');
                    setHostedImagePermanent(false);
                  }}
                  placeholder="/private-drafts/... or https://..."
                  className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                />
                {hostedImagePermanent && hostedImageUrl && (
                  <p className="text-[10px] text-emerald-800 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> Stored privately in Firebase Storage (promoted to public only when published)
                  </p>
                )}
                {cropStorageError && (
                  <p className="text-[10px] text-red-700">{cropStorageError}</p>
                )}
              </div>

              <div className="flex flex-col gap-2 pt-2 border-t border-[#EDE6DB]">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveDraft(false)}
                  className="h-10 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5 text-[#C5A574]" />
                  {saving ? 'Saving Draft...' : 'Save as Unpublished Draft'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveDraft(true)}
                  className="h-9 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5 text-[#8C6D3F]" />
                  Save Draft &amp; Next Page
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
