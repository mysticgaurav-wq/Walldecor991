import React, { useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Database,
  ExternalLink,
  FileText,
  FileUp,
  Loader2,
  Lock,
  Printer,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ASSETS } from '../data/assets';
import { t } from '../data/i18n';
import { CatalogueDocument, PriceUnit, Product } from '../types';
import { getPublishedProductsForCatalogue } from '../utils/catalogueImportEngine';
import { formatCurrency } from '../utils/materialCalculator';
import { ImageWithFallback } from '../components/ImageWithFallback';
import {
  AuditActor,
  bulkUpsertProductsInFirestore,
} from '../firebase/firestoreService';
import { extractFriendlyErrorMessage } from '../firebase/errorHandler';
import {
  GeminiExtractedProductItem,
  cropNormalizedRegionFromCanvas,
  parsePdfPageViaServer,
  persistExtractedImageAsset,
} from '../services/geminiPdfClient';
import {
  buildCatalogueDocFromPdfUpload,
  findMatchingExistingProduct,
  mapGeminiItemToProductInput,
  normalizeToStoreCategoryId,
  validateMappedProductForFirestore,
} from '../services/pdfCatalogueMapper';
import {
  MAX_LOCAL_PDF_BYTES,
  parseFlexiblePageSelection,
} from '../utils/pdfProcessingEngine';
import {
  classifyPdfError,
  destroyPdfDocumentSafe,
  extractPdfPageTextSafe,
  getBrowserPdfRenderProfile,
  openPdfDocumentSafely,
  releaseCanvasMemory,
  renderPdfPageToCanvasSafe,
} from '../utils/pdfWorkerSetup';

interface ParsedPdfProductRow {
  localId: string;
  selected: boolean;
  pageNumber: number;
  item: GeminiExtractedProductItem;
  swatchPreviewUrl?: string;
  swatchBlob?: Blob;
  swatchPixelRect?: { x: number; y: number; width: number; height: number };
  roomPreviewUrl?: string;
  roomBlob?: Blob;
  syncStatus: 'ready' | 'uploading' | 'saved' | 'error';
  syncNote?: string;
}

async function renderPdfPageToCanvas(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  maxDimension?: number,
  signal?: AbortSignal
): Promise<{ canvas: HTMLCanvasElement; dataUrl: string; pageText: string }> {
  const profile = getBrowserPdfRenderProfile();
  const rendered = await renderPdfPageToCanvasSafe(pdfDoc, pageNumber, {
    scale: 1.6,
    maxDimension: maxDimension ?? profile.geminiMaxDimension,
    maxPixels: profile.maxPreviewCanvasPixels,
    signal,
    timeoutMs: 25_000,
  });

  let pageText = '';
  try {
    const textInfo = await extractPdfPageTextSafe(pdfDoc, pageNumber, { signal, timeoutMs: 10_000 });
    pageText = textInfo.text.slice(0, 4000);
  } catch {
    pageText = '';
  }

  return {
    canvas: rendered.canvas,
    dataUrl: rendered.canvas.toDataURL('image/jpeg', profile.geminiJpegQuality),
    pageText,
  };
}

export function PdfCataloguePage() {
  const {
    language,
    products,
    collections,
    categories,
    brands,
    catalogues,
    settings,
    navigate,
    authUser,
    userRole,
    setAuthModalOpen,
    upsertProductInState,
    refreshCatalogueFromFirestore,
    showToast,
  } = useApp();

  const [selectedCatalogueId, setSelectedCatalogueId] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedBrand, setSelectedBrand] = useState<string>('ALL');
  const [selectedCollection, setSelectedCollection] = useState<string>('ALL');
  const [selectedRoom, setSelectedRoom] = useState<string>('ALL');
  const [selectedMaterial, setSelectedMaterial] = useState<string>('ALL');
  const [selectedColor, setSelectedColor] = useState<string>('ALL');
  const [selectedDesign, setSelectedDesign] = useState<string>('ALL');
  const [selectedStyle, setSelectedStyle] = useState<string>('ALL');
  const [showFilters, setShowFilters] = useState<boolean>(false);

  // Gemini PDF Parser & Bulk Firestore Importer State
  const [showPdfParser, setShowPdfParser] = useState<boolean>(false);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState<number>(0);
  const [pdfCoverPreview, setPdfCoverPreview] = useState<string>('');
  const [pdfCoverBlob, setPdfCoverBlob] = useState<Blob | null>(null);
  const [loadingPdfFile, setLoadingPdfFile] = useState<boolean>(false);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [catalogueTitle, setCatalogueTitle] = useState<string>('');
  const [defaultCategoryId, setDefaultCategoryId] = useState<string>('wallpaper');
  const [defaultBrand, setDefaultBrand] = useState<string>('');
  const [defaultCollection, setDefaultCollection] = useState<string>('');
  const [defaultPrice, setDefaultPrice] = useState<string>('');
  const [pageRangeInput, setPageRangeInput] = useState<string>('1-3');
  const [rightsConfirmed, setRightsConfirmed] = useState<boolean>(true);

  const [parsingPdf, setParsingPdf] = useState<boolean>(false);
  const [savingToFirestore, setSavingToFirestore] = useState<boolean>(false);
  const [parserProgressText, setParserProgressText] = useState<string>('');
  const [parserProgressPct, setParserProgressPct] = useState<number>(0);
  const [parserError, setParserError] = useState<string>('');
  const [parserSuccessSummary, setParserSuccessSummary] = useState<string>('');
  const [extractedRows, setExtractedRows] = useState<ParsedPdfProductRow[]>([]);

  const isAuthorizedAdmin = Boolean(
    authUser && (userRole === 'super_admin' || userRole === 'staff')
  );

  const physicalCategories = useMemo(
    () => categories.filter((c) => c.id !== 'all-products'),
    [categories]
  );

  const handlePdfFileSelected = async (file: File | null) => {
    if (!file) return;
    setParserError('');
    setParserSuccessSummary('');

    const isPdfMime = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdfMime) {
      setParserError('Please select a valid PDF (.pdf) catalogue file.');
      return;
    }
    if (file.size > MAX_LOCAL_PDF_BYTES) {
      setParserError(
        `PDF file exceeds the ${Math.round(MAX_LOCAL_PDF_BYTES / (1024 * 1024))} MB browser parsing limit.`
      );
      return;
    }

    setLoadingPdfFile(true);
    setExtractedRows([]);

    try {
      const arrayBuffer = await file.arrayBuffer();
      const loadedPdf = await openPdfDocumentSafely(new Uint8Array(arrayBuffer), {
        timeoutMs: 25_000,
      });
      if (pdfDoc) {
        destroyPdfDocumentSafe(pdfDoc);
      }
      setPdfFile(file);
      setPdfDoc(loadedPdf);
      setPdfPageCount(loadedPdf.numPages);

      const cleanTitle = file.name
        .replace(/\.pdf$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim();
      setCatalogueTitle(cleanTitle || 'Uploaded PDF Catalogue');
      setPageRangeInput(loadedPdf.numPages > 3 ? '1-3' : `1-${loadedPdf.numPages}`);

      // Render cover thumbnail (page 1) immediately & release offscreen canvas memory
      const firstPage = await renderPdfPageToCanvas(loadedPdf, 1, 720);
      try {
        setPdfCoverPreview(firstPage.dataUrl);
        const coverBlob = await new Promise<Blob | null>((resolve) =>
          firstPage.canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85)
        );
        setPdfCoverBlob(coverBlob);
      } finally {
        releaseCanvasMemory(firstPage.canvas);
      }
    } catch (err) {
      setPdfFile(null);
      setPdfDoc(null);
      setPdfPageCount(0);
      setPdfCoverPreview('');
      setPdfCoverBlob(null);
      setParserError(`Could not read PDF file: ${classifyPdfError(err)}`);
    } finally {
      setLoadingPdfFile(false);
    }
  };

  const handleResetPdfParser = () => {
    setPdfFile(null);
    setPdfDoc(null);
    setPdfPageCount(0);
    setPdfCoverPreview('');
    setPdfCoverBlob(null);
    setExtractedRows([]);
    setParserError('');
    setParserSuccessSummary('');
    setParserProgressText('');
    setParserProgressPct(0);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleExtractWithGemini = async () => {
    if (!pdfDoc || !pdfFile) {
      setParserError('Upload a PDF catalogue file first.');
      return;
    }
    if (!isAuthorizedAdmin) {
      setParserError('Sign in with an authorized Admin or Staff account to run Gemini PDF extraction.');
      return;
    }

    const parsedRange = parseFlexiblePageSelection(pageRangeInput, pdfPageCount);
    const pagesToParse = parsedRange.pages;
    if (pagesToParse.length === 0) {
      setParserError('Enter a valid page number, range (e.g. 1-20, 31-50), or "all".');
      return;
    }
    setParsingPdf(true);
    setParserError('');
    setParserSuccessSummary('');
    setExtractedRows([]);
    setParserProgressPct(4);

    const syntheticCatalogue: CatalogueDocument = {
      id: 'pending-pdf-upload',
      title: catalogueTitle.trim() || pdfFile.name.replace(/\.pdf$/i, ''),
      categoryId: defaultCategoryId,
      brand: defaultBrand.trim() || undefined,
      collectionName: defaultCollection.trim() || catalogueTitle.trim(),
      coverImage: '',
      pageCount: pdfPageCount,
      published: true,
      status: 'active',
    };

    const collectedRows: ParsedPdfProductRow[] = [];
    const failedPages: string[] = [];

    try {
      for (let idx = 0; idx < pagesToParse.length; idx++) {
        const pageNum = pagesToParse[idx];
        setParserProgressText(
          `Rendering & analyzing page ${pageNum} of ${pdfPageCount} (${idx + 1}/${pagesToParse.length}) with Gemini AI...`
        );
        setParserProgressPct(Math.round(((idx + 0.25) / pagesToParse.length) * 92));

        let renderedCanvas: HTMLCanvasElement | null = null;
        try {
          const rendered = await renderPdfPageToCanvas(pdfDoc, pageNum);
          renderedCanvas = rendered.canvas;
          const parsed = await parsePdfPageViaServer({
            pageNumber: pageNum,
            imageDataUrl: rendered.dataUrl,
            pageText: rendered.pageText,
            catalogue: syntheticCatalogue,
          });

          for (let pIdx = 0; pIdx < parsed.products.length; pIdx++) {
            const rawItem = parsed.products[pIdx];
            const normalizedItem: GeminiExtractedProductItem = {
              ...rawItem,
              categoryId: normalizeToStoreCategoryId(rawItem.categoryId, defaultCategoryId),
              brand: rawItem.brand || defaultBrand.trim() || 'WALLDECOR99 Studio',
              collection: rawItem.collection || defaultCollection.trim() || syntheticCatalogue.title,
            };

            let swatchPreviewUrl: string | undefined;
            let swatchBlob: Blob | undefined;
            let swatchPixelRect: { x: number; y: number; width: number; height: number } | undefined;
            let roomPreviewUrl: string | undefined;
            let roomBlob: Blob | undefined;

            if (normalizedItem.swatchBox) {
              try {
                const cropped = await cropNormalizedRegionFromCanvas(
                  rendered.canvas,
                  normalizedItem.swatchBox,
                  960
                );
                swatchPreviewUrl = cropped.previewDataUrl;
                swatchBlob = cropped.blob;
                swatchPixelRect = cropped.pixelRect;
              } catch {
                // Keep text metadata even if crop box fails
              }
            }

            if (normalizedItem.roomPreviewBox) {
              try {
                const croppedRoom = await cropNormalizedRegionFromCanvas(
                  rendered.canvas,
                  normalizedItem.roomPreviewBox,
                  960
                );
                roomPreviewUrl = croppedRoom.previewDataUrl;
                roomBlob = croppedRoom.blob;
              } catch {
                // Optional room preview crop
              }
            }

            collectedRows.push({
              localId: `row-${pageNum}-${pIdx}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              selected: true,
              pageNumber: pageNum,
              item: normalizedItem,
              swatchPreviewUrl,
              swatchBlob,
              swatchPixelRect,
              roomPreviewUrl,
              roomBlob,
              syncStatus: 'ready',
            });
          }

          setExtractedRows([...collectedRows]);
        } catch (pageErr) {
          const msg = pageErr instanceof Error ? pageErr.message : 'Page parsing failed';
          failedPages.push(`Page ${pageNum}: ${msg}`);
          // Stop early on auth / key / quota failures instead of hammering remaining pages
          if (msg.includes('401') || msg.includes('403') || msg.includes('API key') || msg.includes('Sign in')) {
            throw pageErr;
          }
        } finally {
          releaseCanvasMemory(renderedCanvas);
          renderedCanvas = null;
        }
      }

      setParserProgressPct(100);
      if (collectedRows.length === 0) {
        setParserError(
          failedPages.length > 0
            ? failedPages[0]
            : `No product swatches were detected on page(s) ${pagesToParse.join(', ')}. Try selecting product pages (skipping cover/index pages).`
        );
      } else {
        setParserSuccessSummary(
          `Extracted ${collectedRows.length} product(s) across ${pagesToParse.length} page(s). Review the mapped Firestore fields below and click Bulk Update Firestore.`
        );
        if (failedPages.length > 0) {
          setParserError(`Some pages had issues: ${failedPages.slice(0, 2).join(' | ')}`);
        }
      }
    } catch (err) {
      setParserError(extractFriendlyErrorMessage(err));
    } finally {
      setParsingPdf(false);
      setParserProgressText('');
    }
  };

  const updateExtractedRowItem = (
    localId: string,
    patch: Partial<GeminiExtractedProductItem>
  ) => {
    setExtractedRows((prev) =>
      prev.map((row) =>
        row.localId === localId
          ? { ...row, item: { ...row.item, ...patch }, syncStatus: 'ready', syncNote: undefined }
          : row
      )
    );
  };

  const toggleRowSelected = (localId: string) => {
    setExtractedRows((prev) =>
      prev.map((row) => (row.localId === localId ? { ...row, selected: !row.selected } : row))
    );
  };

  const removeExtractedRow = (localId: string) => {
    setExtractedRows((prev) => prev.filter((row) => row.localId !== localId));
  };

  const handleBulkSaveToFirestore = async () => {
    if (!isAuthorizedAdmin || !authUser) {
      setParserError('Sign in with an authorized Admin or Staff account to update Firestore.');
      return;
    }

    const chosenRows = extractedRows.filter((r) => r.selected);
    if (chosenRows.length === 0) {
      setParserError('Select at least one extracted product row to sync to Firestore.');
      return;
    }
    if (!rightsConfirmed) {
      setParserError('Confirm publishing rights before writing products to Firestore.');
      return;
    }

    const actor: AuditActor = {
      uid: authUser.uid,
      email: authUser.email || 'admin@walldecor99.com',
      role: userRole === 'super_admin' ? 'super_admin' : 'staff',
    };

    const fallbackPriceNum = defaultPrice.trim() ? Number(defaultPrice) : null;
    const safeCatalogueTitle =
      catalogueTitle.trim() || pdfFile?.name.replace(/\.pdf$/i, '') || 'PDF Catalogue';

    const provisionalCatalogueDoc = buildCatalogueDocFromPdfUpload({
      fileName: pdfFile?.name || `${safeCatalogueTitle}.pdf`,
      title: safeCatalogueTitle,
      categoryId: defaultCategoryId,
      brand: defaultBrand.trim() || chosenRows[0]?.item.brand || 'WALLDECOR99 Studio',
      collectionName: defaultCollection.trim() || safeCatalogueTitle,
      pageCount: pdfPageCount || 1,
      productCount: chosenRows.length,
      rightsConfirmed,
    });

    setSavingToFirestore(true);
    setParserError('');
    setParserSuccessSummary('');
    setParserProgressPct(5);
    setParserProgressText(`Preparing & validating ${chosenRows.length} product(s) for Firestore...`);

    try {
      const mappedProducts: Array<Omit<Product, 'createdAt' | 'updatedAt'> & { id: string }> = [];
      const validationFailures: string[] = [];
      let coverHostedUrl = '';

      if (pdfCoverBlob) {
        try {
          const uploadedCover = await persistExtractedImageAsset({
            slug: `${provisionalCatalogueDoc.id}-cover`,
            blob: pdfCoverBlob,
            categoryId: provisionalCatalogueDoc.categoryId || defaultCategoryId,
          });
          coverHostedUrl = uploadedCover.mainImageUrl;
        } catch {
          // Optional cover upload
        }
      }

      for (let i = 0; i < chosenRows.length; i++) {
        const row = chosenRows[i];
        setExtractedRows((prev) =>
          prev.map((r) =>
            r.localId === row.localId
              ? { ...r, syncStatus: 'uploading', syncNote: 'Uploading swatch asset...' }
              : r
          )
        );
        setParserProgressPct(Math.round(((i + 0.3) / chosenRows.length) * 65));
        setParserProgressText(
          `Uploading image assets & validating schema (${i + 1}/${chosenRows.length}): ${row.item.code || row.item.name}`
        );

        let mainImageUrl: string | undefined;
        let thumbnailUrl: string | undefined;
        let roomPreviewUrl: string | undefined;
        const baseSlug = `${row.item.brand || 'pdf'}-${row.item.code || `p${row.pageNumber}-${i + 1}`}`;

        if (row.swatchBlob) {
          const uploadedSwatch = await persistExtractedImageAsset({
            slug: baseSlug,
            blob: row.swatchBlob,
            categoryId: row.item.categoryId || defaultCategoryId,
          });
          mainImageUrl = uploadedSwatch.mainImageUrl;
          thumbnailUrl = uploadedSwatch.thumbnailUrl;
        }

        if (row.roomBlob) {
          const uploadedRoom = await persistExtractedImageAsset({
            slug: `${baseSlug}-room`,
            blob: row.roomBlob,
            categoryId: row.item.categoryId || defaultCategoryId,
          });
          roomPreviewUrl = uploadedRoom.mainImageUrl;
        }

        const mapped = mapGeminiItemToProductInput({
          item: row.item,
          pageNumber: row.pageNumber,
          catalogueId: provisionalCatalogueDoc.id,
          catalogueName: safeCatalogueTitle,
          defaultCategoryId,
          defaultBrand: defaultBrand.trim() || undefined,
          defaultCollection: defaultCollection.trim() || undefined,
          fallbackSellingPrice:
            fallbackPriceNum !== null && Number.isFinite(fallbackPriceNum) ? fallbackPriceNum : null,
          mainImageUrl,
          thumbnailUrl,
          roomPreviewUrl,
          pixelCropRect: row.swatchPixelRect,
          existingProducts: products,
          rightsConfirmed,
          indexOnPage: i,
        });

        const check = validateMappedProductForFirestore(mapped.product, !mapped.isUpdate);
        if (!check.valid) {
          const errText = check.errors.join(' ');
          validationFailures.push(`${mapped.product.code}: ${errText}`);
          setExtractedRows((prev) =>
            prev.map((r) =>
              r.localId === row.localId
                ? { ...r, syncStatus: 'error', syncNote: errText }
                : r
            )
          );
          continue;
        }

        mappedProducts.push(mapped.product);
      }

      if (mappedProducts.length === 0) {
        setParserError(
          validationFailures[0] ||
            'No selected products passed Firestore schema validation. Please check prices and required fields.'
        );
        return;
      }

      setParserProgressPct(75);
      setParserProgressText(`Committing ${mappedProducts.length} product(s) to Firestore in bulk batches...`);

      const finalCatalogueDoc: CatalogueDocument = {
        ...provisionalCatalogueDoc,
        coverImage: coverHostedUrl || mappedProducts[0]?.mainImage || '',
        productCount: mappedProducts.length,
      };

      const bulkResult = await bulkUpsertProductsInFirestore(mappedProducts, actor, {
        catalogueDoc: actor.role === 'super_admin' ? finalCatalogueDoc : undefined,
        onProgress: (done, total) => {
          setParserProgressPct(75 + Math.round((done / Math.max(1, total)) * 23));
        },
      });

      for (const saved of bulkResult.savedProducts) {
        upsertProductInState(saved);
      }

      setExtractedRows((prev) =>
        prev.map((row) =>
          row.selected && row.syncStatus !== 'error'
            ? { ...row, syncStatus: 'saved', syncNote: 'Synced to Firestore' }
            : row
        )
      );

      await refreshCatalogueFromFirestore();
      setParserProgressPct(100);

      const summary = `Bulk Firestore update complete: ${bulkResult.createdCount} created, ${bulkResult.updatedCount} updated${
        validationFailures.length > 0 ? ` (${validationFailures.length} skipped due to validation)` : ''
      }.`;
      setParserSuccessSummary(summary);
      showToast(summary);
    } catch (err) {
      setParserError(extractFriendlyErrorMessage(err));
    } finally {
      setSavingToFirestore(false);
      setParserProgressText('');
    }
  };

  const publicProducts = useMemo(
    () => products.filter((p) => p.published !== false && !p.archived),
    [products]
  );

  // Strictly only published catalogues (never exposes private supplierId or private sourcePdfStoragePath)
  const publishedCatalogues = useMemo(
    () => catalogues.filter((c) => c.published !== false && c.status !== 'archived'),
    [catalogues]
  );

  const facets = useMemo(() => {
    const rooms = new Set<string>();
    const materials = new Set<string>();
    const colors = new Set<string>();
    const designs = new Set<string>();
    const styles = new Set<string>();
    for (const p of publicProducts) {
      (p.rooms || []).forEach((r) => rooms.add(r));
      if (p.material) materials.add(p.material);
      if (p.color) colors.add(p.color);
      (p.colors || []).forEach((c) => colors.add(c.name));
      if (p.design) designs.add(p.design);
      if (p.style) styles.add(p.style);
      (p.styleTags || []).forEach((s) => styles.add(s));
    }
    return {
      rooms: Array.from(rooms).sort(),
      materials: Array.from(materials).sort(),
      colors: Array.from(colors).sort(),
      designs: Array.from(designs).sort(),
      styles: Array.from(styles).sort(),
    };
  }, [publicProducts]);

  const countDesignsForCatalogue = (catDoc: CatalogueDocument) =>
    getPublishedProductsForCatalogue(catDoc, publicProducts).length;

  const activeCatalogue = publishedCatalogues.find((c) => c.id === selectedCatalogueId) || null;
  const activeCatalogueProductIds = useMemo(() => {
    if (!activeCatalogue) return null;
    return new Set(getPublishedProductsForCatalogue(activeCatalogue, publicProducts).map((p) => p.id));
  }, [activeCatalogue, publicProducts]);

  const filteredProducts = useMemo(() => {
    return publicProducts.filter((p) => {
      if (activeCatalogueProductIds && !activeCatalogueProductIds.has(p.id)) {
        return false;
      }
      if (selectedCategory !== 'ALL' && p.categoryId !== selectedCategory) return false;
      if (selectedBrand !== 'ALL' && p.brand !== selectedBrand) return false;
      if (selectedCollection !== 'ALL' && p.collection !== selectedCollection) return false;
      if (selectedRoom !== 'ALL' && !(p.rooms || []).includes(selectedRoom)) return false;
      if (selectedMaterial !== 'ALL' && p.material !== selectedMaterial) return false;
      if (
        selectedColor !== 'ALL' &&
        p.color !== selectedColor &&
        !(p.colors || []).some((c) => c.name === selectedColor)
      ) {
        return false;
      }
      if (selectedDesign !== 'ALL' && p.design !== selectedDesign) return false;
      if (
        selectedStyle !== 'ALL' &&
        p.style !== selectedStyle &&
        !(p.styleTags || []).includes(selectedStyle)
      ) {
        return false;
      }
      return true;
    });
  }, [
    publicProducts,
    activeCatalogueProductIds,
    selectedCategory,
    selectedBrand,
    selectedCollection,
    selectedRoom,
    selectedMaterial,
    selectedColor,
    selectedDesign,
    selectedStyle,
  ]);

  const activeFilterCount = [
    selectedCatalogueId,
    selectedCategory,
    selectedBrand,
    selectedCollection,
    selectedRoom,
    selectedMaterial,
    selectedColor,
    selectedDesign,
    selectedStyle,
  ].filter((v) => v !== 'ALL').length;

  const resetAllFilters = () => {
    setSelectedCatalogueId('ALL');
    setSelectedCategory('ALL');
    setSelectedBrand('ALL');
    setSelectedCollection('ALL');
    setSelectedRoom('ALL');
    setSelectedMaterial('ALL');
    setSelectedColor('ALL');
    setSelectedDesign('ALL');
    setSelectedStyle('ALL');
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] overflow-hidden shrink-0">
            <ImageWithFallback
              src={ASSETS.tools.catalogue}
              alt="Digital Catalogue"
              priority
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#8C6D3F]">
              Curated Digital Lookbooks &amp; Surface Library
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#292929] mt-0.5">
              {t(language, 'toolCatalogue')}
            </h1>
            <p className="text-xs sm:text-sm text-[#292929]/60 mt-0.5">
              Explore published interior collections by catalogue, brand, room, material, colour, or architectural style.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowPdfParser((v) => !v)}
            aria-expanded={showPdfParser}
            className={`h-11 px-4 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
              showPdfParser
                ? 'bg-[#8C6D3F] border-[#8C6D3F] text-white'
                : 'bg-[#FAF8F2] border-[#C5A574] hover:bg-[#F3ECE0] text-[#292929]'
            }`}
          >
            <Sparkles className={`w-4 h-4 ${showPdfParser ? 'text-white' : 'text-[#8C6D3F]'}`} />
            {showPdfParser ? 'Hide AI PDF Parser' : 'Parse PDF with Gemini AI'}
          </button>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="h-11 px-4 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-2 cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4 text-[#8C6D3F]" />
            Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4 text-[#C5A574]" />
            Print / Save Sheet
          </button>
        </div>
      </div>

      {/* Gemini AI PDF Catalogue Parser & Bulk Firestore Importer */}
      {showPdfParser && (
        <section
          aria-label="Gemini AI PDF Catalogue Parser"
          className="bg-white rounded-3xl p-5 sm:p-6 border border-[#C5A574]/60 shadow-xs space-y-5 no-print"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-[#EDE6DB]">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#8C6D3F]">
                <Sparkles className="w-4 h-4" />
                Gemini AI Catalogue Extractor · Bulk Firestore Sync
              </div>
              <h2 className="font-display text-lg sm:text-xl font-semibold text-[#292929]">
                Upload a PDF Catalogue &amp; Bulk Update Firestore
              </h2>
              <p className="text-xs sm:text-sm text-[#292929]/65 max-w-2xl">
                Select a supplier or brand PDF catalogue. Gemini AI extracts product SKUs, specifications, prices, and swatch crops mapped directly to your Firestore product schema for chunked bulk updates.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPdfParser(false)}
              aria-label="Close AI PDF Parser"
              className="self-end sm:self-start w-9 h-9 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] inline-flex items-center justify-center text-[#292929]/70 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!isAuthorizedAdmin && (
            <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Lock className="w-4 h-4 text-[#8C6D3F] mt-0.5 shrink-0" />
                <div className="text-xs text-[#292929]/80 space-y-0.5">
                  <p className="font-semibold text-[#292929]">
                    Admin or Staff sign-in required for Gemini extraction &amp; Firestore writes
                  </p>
                  <p className="text-[#292929]/65">
                    You can preview any PDF locally below. Sign in with your authorized account to run Gemini AI extraction and bulk update the database.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="h-9 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold whitespace-nowrap cursor-pointer shrink-0"
              >
                Sign In as Admin
              </button>
            </div>
          )}

          {/* Step 1: File Input & PDF Metadata */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 space-y-3">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(false);
                  const dropped = e.dataTransfer.files?.[0] || null;
                  void handlePdfFileSelected(dropped);
                }}
                className={`rounded-2xl border-2 border-dashed p-5 transition-colors ${
                  isDraggingFile
                    ? 'border-[#8C6D3F] bg-[#FAF8F2]'
                    : 'border-[#E8E2D8] bg-[#FAF8F2]/60 hover:border-[#C5A574]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  id="pdf-catalogue-file-input"
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => void handlePdfFileSelected(e.target.files?.[0] || null)}
                  className="sr-only"
                />
                <label
                  htmlFor="pdf-catalogue-file-input"
                  className="flex flex-col items-center text-center gap-2.5 cursor-pointer"
                >
                  <div className="w-12 h-12 rounded-2xl bg-white border border-[#E8E2D8] flex items-center justify-center">
                    {loadingPdfFile ? (
                      <Loader2 className="w-5 h-5 text-[#8C6D3F] animate-spin" />
                    ) : (
                      <FileUp className="w-5 h-5 text-[#8C6D3F]" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-[#292929]">
                      {pdfFile ? 'Change PDF Catalogue File' : 'Choose PDF Catalogue File'}
                    </p>
                    <p className="text-xs text-[#292929]/60">
                      Drag and drop a PDF here, or click to browse (max 150 MB · up to 500 pages)
                    </p>
                  </div>
                </label>

                {pdfFile && (
                  <div className="mt-4 pt-4 border-t border-[#E8E2D8] flex items-center gap-3">
                    {pdfCoverPreview ? (
                      <img
                        src={pdfCoverPreview}
                        alt="PDF Page 1 Preview"
                        className="w-14 h-18 rounded-xl object-cover border border-[#E8E2D8] bg-white shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-18 rounded-xl bg-white border border-[#E8E2D8] flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5 text-[#8C6D3F]" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#292929] truncate">{pdfFile.name}</p>
                      <p className="text-[11px] text-[#292929]/60 tabular-nums mt-0.5">
                        {pdfPageCount} page{pdfPageCount === 1 ? '' : 's'} ·{' '}
                        {(pdfFile.size / (1024 * 1024)).toFixed(2)} MB
                      </p>
                      <button
                        type="button"
                        onClick={handleResetPdfParser}
                        className="mt-1.5 text-[11px] font-semibold text-[#8C6D3F] hover:text-[#292929] cursor-pointer"
                      >
                        Remove file
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Step 2: Catalogue Mapping Defaults & Extraction Trigger */}
            <div className="lg:col-span-7 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="pdf-catalogue-title"
                    className="block text-[11px] font-semibold text-[#292929]/75"
                  >
                    Catalogue Title
                  </label>
                  <input
                    id="pdf-catalogue-title"
                    type="text"
                    value={catalogueTitle}
                    onChange={(e) => setCatalogueTitle(e.target.value)}
                    placeholder="e.g. FERROLI Premium Wallpaper 2026"
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs text-[#292929] focus:outline-none focus:border-[#8C6D3F]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="pdf-default-category"
                    className="block text-[11px] font-semibold text-[#292929]/75"
                  >
                    Default Firestore Category
                  </label>
                  <select
                    id="pdf-default-category"
                    value={defaultCategoryId}
                    onChange={(e) => setDefaultCategoryId(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs text-[#292929] focus:outline-none focus:border-[#8C6D3F]"
                  >
                    {physicalCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="pdf-default-brand"
                    className="block text-[11px] font-semibold text-[#292929]/75"
                  >
                    Default Brand
                  </label>
                  <input
                    id="pdf-default-brand"
                    type="text"
                    value={defaultBrand}
                    onChange={(e) => setDefaultBrand(e.target.value)}
                    placeholder="e.g. FERROLI or Atelier Milano"
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs text-[#292929] focus:outline-none focus:border-[#8C6D3F]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="pdf-default-collection"
                    className="block text-[11px] font-semibold text-[#292929]/75"
                  >
                    Collection Name
                  </label>
                  <input
                    id="pdf-default-collection"
                    type="text"
                    value={defaultCollection}
                    onChange={(e) => setDefaultCollection(e.target.value)}
                    placeholder="e.g. Ivory Heritage 2026"
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs text-[#292929] focus:outline-none focus:border-[#8C6D3F]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="pdf-default-price"
                    className="block text-[11px] font-semibold text-[#292929]/75"
                  >
                    Fallback Selling Price ({settings.currencySymbol})
                  </label>
                  <input
                    id="pdf-default-price"
                    type="number"
                    min={1}
                    value={defaultPrice}
                    onChange={(e) => setDefaultPrice(e.target.value)}
                    placeholder="Optional (leave blank if unprinted)"
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs text-[#292929] tabular-nums focus:outline-none focus:border-[#8C6D3F]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="pdf-page-range"
                    className="block text-[11px] font-semibold text-[#292929]/75"
                  >
                    Pages to Parse (e.g. 1-20, 31-120, 5, or all)
                  </label>
                  <input
                    id="pdf-page-range"
                    type="text"
                    value={pageRangeInput}
                    onChange={(e) => setPageRangeInput(e.target.value)}
                    placeholder="1-10 or all"
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs text-[#292929] tabular-nums focus:outline-none focus:border-[#8C6D3F]"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-[#292929]/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rightsConfirmed}
                    onChange={(e) => setRightsConfirmed(e.target.checked)}
                    className="w-4 h-4 accent-[#8C6D3F] rounded"
                  />
                  <span>I confirm rights to publish extracted swatches &amp; specifications</span>
                </label>

                <button
                  type="button"
                  disabled={!pdfDoc || parsingPdf || savingToFirestore}
                  onClick={() => void handleExtractWithGemini()}
                  className="h-10 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {parsingPdf ? (
                    <Loader2 className="w-4 h-4 text-[#C5A574] animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-[#C5A574]" />
                  )}
                  {parsingPdf ? 'Extracting with Gemini...' : 'Extract Products with Gemini AI'}
                </button>
              </div>
            </div>
          </div>

          {/* Progress Bar & Status Banners */}
          {(parsingPdf || savingToFirestore) && (
            <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#292929]">{parserProgressText || 'Processing...'}</span>
                <span className="font-semibold text-[#8C6D3F] tabular-nums">{parserProgressPct}%</span>
              </div>
              <div className="h-2 rounded-full bg-[#EDE6DB] overflow-hidden">
                <div
                  className="h-full bg-[#8C6D3F] transition-all duration-300"
                  style={{ width: `${Math.max(4, parserProgressPct)}%` }}
                />
              </div>
            </div>
          )}

          {parserError && (
            <div
              role="alert"
              className="rounded-2xl bg-[#FDF4F3] border border-[#EBC6C2] p-3.5 flex items-start gap-2.5 text-xs text-[#8E2A23]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{parserError}</span>
            </div>
          )}

          {parserSuccessSummary && (
            <div
              role="status"
              className="rounded-2xl bg-[#F4F8F2] border border-[#CFE0C8] p-3.5 flex items-start gap-2.5 text-xs text-[#2D5A27]"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{parserSuccessSummary}</span>
            </div>
          )}

          {/* Step 3: Extracted Schema Mapping Review & Bulk Update Trigger */}
          {extractedRows.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-[#EDE6DB]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-[#292929]">
                    Extracted Products Mapped to Firestore Schema ({extractedRows.length})
                  </h3>
                  <p className="text-xs text-[#292929]/60">
                    Matching SKUs will update existing Firestore documents; new SKUs will be created in atomic chunks.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingToFirestore || parsingPdf || extractedRows.every((r) => !r.selected)}
                  onClick={() => void handleBulkSaveToFirestore()}
                  className="h-10 px-5 rounded-xl bg-[#8C6D3F] hover:bg-[#755930] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {savingToFirestore ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Database className="w-4 h-4" />
                  )}
                  {savingToFirestore
                    ? 'Syncing Bulk Batches...'
                    : `Bulk Update Firestore (${extractedRows.filter((r) => r.selected).length})`}
                </button>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-[#E8E2D8]">
                <table className="w-full text-left border-collapse min-w-[820px]">
                  <thead>
                    <tr className="bg-[#FAF8F2] border-b border-[#E8E2D8] text-[11px] font-semibold text-[#292929]/70">
                      <th className="py-2.5 px-3 w-10">Sync</th>
                      <th className="py-2.5 px-3 w-20">Swatch</th>
                      <th className="py-2.5 px-3">SKU &amp; Mode</th>
                      <th className="py-2.5 px-3">Product Name &amp; Material</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Price &amp; Unit</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDE6DB] text-xs">
                    {extractedRows.map((row) => {
                      const matchedExisting = findMatchingExistingProduct(row.item, products);
                      const effectivePrice =
                        row.item.sellingPrice && row.item.sellingPrice > 0
                          ? row.item.sellingPrice
                          : defaultPrice.trim()
                            ? Number(defaultPrice)
                            : 0;
                      const isSchemaValid =
                        row.item.code.trim().length >= 2 &&
                        row.item.name.trim().length >= 2 &&
                        effectivePrice > 0;

                      return (
                        <tr key={row.localId} className="align-top hover:bg-[#FAF8F2]/50">
                          <td className="py-3 px-3">
                            <input
                              type="checkbox"
                              aria-label={`Select ${row.item.code || row.item.name} for Firestore update`}
                              checked={row.selected}
                              onChange={() => toggleRowSelected(row.localId)}
                              className="w-4 h-4 accent-[#8C6D3F] mt-1"
                            />
                          </td>
                          <td className="py-3 px-3">
                            <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#FAF8F2] border border-[#E8E2D8]">
                              {row.swatchPreviewUrl ? (
                                <img
                                  src={row.swatchPreviewUrl}
                                  alt={row.item.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[10px] text-[#292929]/45">
                                  P.{row.pageNumber}
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 space-y-1.5 min-w-[140px]">
                            <input
                              type="text"
                              aria-label="Product SKU code"
                              value={row.item.code}
                              onChange={(e) =>
                                updateExtractedRowItem(row.localId, { code: e.target.value })
                              }
                              className="w-full h-8 px-2.5 rounded-lg border border-[#E8E2D8] bg-white text-xs font-semibold tabular-nums"
                            />
                            <div className="flex items-center gap-1.5 text-[10px] font-semibold">
                              <span
                                className={
                                  matchedExisting ? 'text-[#8C6D3F]' : 'text-[#2D5A27]'
                                }
                              >
                                {matchedExisting ? 'UPDATE EXISTING' : 'NEW PRODUCT'}
                              </span>
                              <span className="text-[#292929]/45">· Pg {row.pageNumber}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 space-y-1.5 min-w-[210px]">
                            <input
                              type="text"
                              aria-label="Product name"
                              value={row.item.name}
                              onChange={(e) =>
                                updateExtractedRowItem(row.localId, { name: e.target.value })
                              }
                              className="w-full h-8 px-2.5 rounded-lg border border-[#E8E2D8] bg-white text-xs font-medium"
                            />
                            <input
                              type="text"
                              aria-label="Product material"
                              value={row.item.material}
                              onChange={(e) =>
                                updateExtractedRowItem(row.localId, { material: e.target.value })
                              }
                              placeholder="Material specification"
                              className="w-full h-7 px-2.5 rounded-lg border border-[#EDE6DB] bg-[#FAF8F2] text-[11px] text-[#292929]/75"
                            />
                          </td>
                          <td className="py-3 px-3 min-w-[145px]">
                            <select
                              aria-label="Product category"
                              value={row.item.categoryId}
                              onChange={(e) =>
                                updateExtractedRowItem(row.localId, { categoryId: e.target.value })
                              }
                              className="w-full h-8 px-2 rounded-lg border border-[#E8E2D8] bg-white text-xs"
                            >
                              {physicalCategories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                            <p className="text-[11px] text-[#292929]/55 mt-1 truncate max-w-[140px]">
                              {row.item.dimensions || 'Standard'}
                            </p>
                          </td>
                          <td className="py-3 px-3 space-y-1.5 min-w-[135px]">
                            <input
                              type="number"
                              aria-label="Selling price"
                              min={1}
                              value={row.item.sellingPrice ?? ''}
                              placeholder={defaultPrice || 'Price'}
                              onChange={(e) =>
                                updateExtractedRowItem(row.localId, {
                                  sellingPrice: e.target.value ? Number(e.target.value) : null,
                                })
                              }
                              className="w-full h-8 px-2.5 rounded-lg border border-[#E8E2D8] bg-white text-xs tabular-nums"
                            />
                            <select
                              aria-label="Pricing unit"
                              value={row.item.unit}
                              onChange={(e) =>
                                updateExtractedRowItem(row.localId, {
                                  unit: e.target.value as PriceUnit,
                                })
                              }
                              className="w-full h-7 px-2 rounded-lg border border-[#EDE6DB] bg-[#FAF8F2] text-[11px]"
                            >
                              <option value="per roll">per roll</option>
                              <option value="per panel">per panel</option>
                              <option value="per sqft">per sqft</option>
                              <option value="per piece">per piece</option>
                            </select>
                          </td>
                          <td className="py-3 px-3 min-w-[120px]">
                            {row.syncStatus === 'saved' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2D5A27]">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Synced
                              </span>
                            ) : row.syncStatus === 'uploading' ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8C6D3F]">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Syncing...
                              </span>
                            ) : row.syncStatus === 'error' ? (
                              <span className="text-[11px] font-medium text-[#8E2A23]">
                                {row.syncNote || 'Validation error'}
                              </span>
                            ) : isSchemaValid ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2D5A27]">
                                <ShieldCheck className="w-3.5 h-3.5" /> Schema Ready
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium text-[#8E2A23]">
                                Needs SKU/Price
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <button
                              type="button"
                              aria-label={`Remove ${row.item.code || row.item.name}`}
                              onClick={() => removeExtractedRow(row.localId)}
                              className="p-1.5 rounded-lg text-[#292929]/50 hover:text-[#8E2A23] hover:bg-[#FDF4F3] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Published Digital Catalogue Cards */}
      {publishedCatalogues.length > 0 && (
        <section className="space-y-3 no-print">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base sm:text-lg font-semibold text-[#292929]">
              Digital Lookbook Collections ({publishedCatalogues.length})
            </h2>
            {selectedCatalogueId !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedCatalogueId('ALL')}
                className="text-xs font-semibold text-[#8C6D3F] hover:text-[#292929] cursor-pointer"
              >
                Show All Catalogues
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {publishedCatalogues.map((catDoc) => {
              const designCount = countDesignsForCatalogue(catDoc);
              const catMeta = categories.find((c) => c.id === catDoc.categoryId);
              const isSelected = selectedCatalogueId === catDoc.id;
              // Strictly expose View/Download PDF ONLY when admin explicitly enabled public PDF + confirmed publishing rights
              const canShowPublicPdf = Boolean(
                catDoc.isPublicPdf === true &&
                  catDoc.rightsConfirmed === true &&
                  catDoc.pdfUrl &&
                  !catDoc.pdfUrl.startsWith('data:')
              );

              return (
                <div
                  key={catDoc.id}
                  className={`bg-white rounded-3xl border overflow-hidden flex flex-col transition-all ${
                    isSelected ? 'border-[#C5A574] ring-2 ring-[#C5A574]/25' : 'border-[#E8E2D8]'
                  }`}
                >
                  <div className="h-40 bg-[#FAF8F2] relative overflow-hidden">
                    <ImageWithFallback
                      src={catDoc.coverImage || ASSETS.hero.livingRoom}
                      alt={catDoc.title}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-white/90 backdrop-blur-xs text-[11px] font-semibold text-[#292929]">
                      {catMeta?.name || catDoc.collectionName || 'Architectural Series'}
                    </div>
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                    <div>
                      <p className="text-[11px] font-semibold text-[#8C6D3F] uppercase tracking-wider">
                        {catDoc.brand || catDoc.collectionName || 'WALLDECOR99 Curated'}{' '}
                        {catDoc.year ? `· ${catDoc.year}` : ''}
                      </p>
                      <h3 className="font-display text-base font-semibold text-[#292929] mt-0.5 leading-snug">
                        {catDoc.title}
                      </h3>
                      <p className="text-xs text-[#292929]/60 mt-1 tabular-nums">
                        {designCount} published design{designCount === 1 ? '' : 's'}
                        {typeof catDoc.pageCount === 'number' && catDoc.pageCount > 0
                          ? ` · ${catDoc.pageCount} pages`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-2 border-t border-[#EDE6DB]">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCatalogueId(isSelected ? 'ALL' : catDoc.id);
                          document
                            .getElementById('catalogue-designs-grid')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className={`flex-1 h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#292929] text-white'
                            : 'bg-[#FAF8F2] hover:bg-[#EDE6DB] text-[#292929]'
                        }`}
                      >
                        {isSelected ? 'Viewing Collection' : 'View Collection'}
                        <ArrowRight className="w-3.5 h-3.5 text-[#8C6D3F]" />
                      </button>
                      {canShowPublicPdf && (
                        <a
                          href={catDoc.pdfUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="h-9 px-3 rounded-xl border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-[#8C6D3F]" />
                          PDF
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Multi-Facet Customer Filter Bar (Category, Brand, Collection, Room, Material, Colour, Design, Style) */}
      {showFilters && (
        <section className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-3 no-print">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#292929]">
              Refine Digital Catalogue Specifications
            </h3>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="text-xs font-semibold text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset All
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <select
              aria-label="Filter by category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Categories</option>
              {categories
                .filter((c) => c.id !== 'all-products')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <select
              aria-label="Filter by brand"
              value={selectedBrand}
              onChange={(e) => setSelectedBrand(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Brands</option>
              {brands.map((b) => (
                <option key={b.id} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by collection"
              value={selectedCollection}
              onChange={(e) => setSelectedCollection(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Collections</option>
              {collections.map((col) => (
                <option key={col.id} value={col.name}>
                  {col.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by room"
              value={selectedRoom}
              onChange={(e) => setSelectedRoom(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Rooms</option>
              {facets.rooms.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by material"
              value={selectedMaterial}
              onChange={(e) => setSelectedMaterial(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Materials</option>
              {facets.materials.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by colour"
              value={selectedColor}
              onChange={(e) => setSelectedColor(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Colours</option>
              {facets.colors.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by design"
              value={selectedDesign}
              onChange={(e) => setSelectedDesign(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Designs</option>
              {facets.designs.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by style"
              value={selectedStyle}
              onChange={(e) => setSelectedStyle(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Styles</option>
              {facets.styles.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}

      {/* Quick Collection Strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar no-print">
        <button
          type="button"
          onClick={() => setSelectedCollection('ALL')}
          className={`px-4 py-2 rounded-xl text-xs font-medium whitespace-nowrap cursor-pointer ${
            selectedCollection === 'ALL'
              ? 'bg-[#292929] text-white'
              : 'bg-white border border-[#E8E2D8] text-[#292929]/75'
          }`}
        >
          Complete Edition ({publicProducts.length})
        </button>
        {collections.map((col) => (
          <button
            key={col.id}
            type="button"
            onClick={() => setSelectedCollection(col.name)}
            className={`px-4 py-2 rounded-xl text-xs font-medium whitespace-nowrap cursor-pointer ${
              selectedCollection === col.name
                ? 'bg-[#292929] text-white'
                : 'bg-white border border-[#E8E2D8] text-[#292929]/75'
            }`}
          >
            {col.name}
          </button>
        ))}
      </div>

      {/* Printable Architectural Lookbook Sheet */}
      <div
        id="catalogue-designs-grid"
        className="bg-white rounded-3xl p-6 sm:p-10 border border-[#E8E2D8] space-y-8"
      >
        <div className="pb-6 border-b border-[#EDE6DB] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="font-display text-2xl font-bold tracking-tight text-[#292929]">
              WALLDECOR<span className="text-[#8C6D3F]">99</span>
            </p>
            <p className="text-xs text-[#292929]/60 mt-1">
              {settings.tagline} · Architectural Surface Catalogue 2026
            </p>
          </div>
          <div className="text-left sm:text-right text-xs text-[#292929]/65">
            <p className="font-semibold text-[#292929]">
              {activeCatalogue
                ? activeCatalogue.title
                : selectedCollection === 'ALL'
                  ? 'Complete Published Edition'
                  : selectedCollection}
            </p>
            <p className="tabular-nums">{filteredProducts.length} Published Specifications</p>
          </div>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <p className="text-sm font-semibold text-[#292929]">No published designs match the current filters.</p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="h-9 px-4 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-xs font-semibold text-[#292929] cursor-pointer"
            >
              Clear All Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {filteredProducts.map((prod) => {
              const cat = categories.find((c) => c.id === prod.categoryId);
              return (
                <div
                  key={prod.id}
                  className="flex gap-4 pb-6 border-b border-[#EDE6DB] break-inside-avoid"
                >
                  <button
                    type="button"
                    onClick={() => navigate('product-detail', { productId: prod.id })}
                    className="w-28 h-28 sm:w-32 sm:h-32 rounded-2xl overflow-hidden bg-[#FAF8F2] shrink-0 cursor-pointer"
                  >
                    <ImageWithFallback
                      src={prod.thumbnailImage || prod.images[0]}
                      alt={prod.name}
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#8C6D3F] tabular-nums">
                      {prod.code} · {cat?.name ?? prod.categoryId}
                    </p>
                    <button
                      type="button"
                      onClick={() => navigate('product-detail', { productId: prod.id })}
                      className="text-left font-display text-sm sm:text-base font-semibold text-[#292929] hover:text-[#8C6D3F] leading-snug cursor-pointer"
                    >
                      {prod.name}
                    </button>
                    <p className="text-xs text-[#292929]/65">
                      {prod.brand} · {prod.material}
                    </p>
                    <p className="text-xs text-[#292929]/60">{prod.dimensions}</p>
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <span className="font-display text-sm font-semibold text-[#292929] tabular-nums">
                        {formatCurrency(prod.price, settings.currencySymbol)}{' '}
                        <span className="text-[11px] font-normal text-[#292929]/55">{prod.unit}</span>
                      </span>
                      <div className="flex items-center gap-1">
                        {prod.colors.slice(0, 3).map((c) => (
                          <span
                            key={c.name}
                            title={c.name}
                            className="w-3.5 h-3.5 rounded-full border border-[#292929]/20"
                            style={{ backgroundColor: c.hex }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="pt-2 flex items-center justify-between text-xs text-[#292929]/55">
          <span className="inline-flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-[#8C6D3F]" />
            WALLDECOR99 Digital Lookbook
          </span>
          <span>WhatsApp: +{settings.whatsappNumber}</span>
        </div>
      </div>
    </div>
  );
}
