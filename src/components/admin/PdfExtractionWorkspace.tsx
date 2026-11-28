import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Crop,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Square,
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
  uploadProductImagePair,
} from '../../firebase/storageService';
import {
  DetectedPdfCandidate,
  buildSampleSupplierPdfBytes,
  detectProductCandidatesFromPdfText,
} from '../../utils/catalogueImportEngine';
import { estimateCoverageFromDimensions } from '../../utils/materialCalculator';
import {
  GeminiDetectedCanvasBox,
  GeminiPdfAutoParserPanel,
} from './GeminiPdfAutoParserPanel';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfExtractionWorkspaceProps {
  catalogues: CatalogueDocument[];
  categories: Category[];
  existingProducts?: Product[];
  actor: AuditActor;
  isSuperAdmin: boolean;
  onDraftSaved: (draft: ProductDraftRecord) => void;
  onBatchSyncComplete?: (result: {
    publishedProducts: Product[];
    savedDrafts: ProductDraftRecord[];
    importJob?: ImportJobRecord;
  }) => void;
  onToast: (msg: string) => void;
}

interface CropBox extends PdfCropRegion {
  id: string;
  label: string;
  role: ImageRole;
  previewDataUrl?: string;
}

interface RenderedPageInfo {
  pageNumber: number;
  thumbUrl: string;
  text: string;
  candidates: DetectedPdfCandidate[];
  selected: boolean;
}

export function PdfExtractionWorkspace({
  catalogues,
  categories,
  existingProducts = [],
  actor,
  isSuperAdmin,
  onDraftSaved,
  onBatchSyncComplete,
  onToast,
}: PdfExtractionWorkspaceProps) {
  const physicalCategories = categories.filter((c) => c.id !== 'all-products');

  const [selectedCatalogueId, setSelectedCatalogueId] = useState(catalogues[0]?.id || 'cat-studio-2026');
  const [pdfFileName, setPdfFileName] = useState('');
  const [storageNotice, setStorageNotice] = useState('');
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<RenderedPageInfo[]>([]);
  const [activePageNum, setActivePageNum] = useState(1);
  const [zoom, setZoom] = useState(1.25);
  const [mobilePane, setMobilePane] = useState<'pages' | 'canvas' | 'details'>('canvas');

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
  const [uploadingCrop, setUploadingCrop] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const [generatingSku, setGeneratingSku] = useState(false);

  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const activeCatalogue = catalogues.find((c) => c.id === selectedCatalogueId);
  const activePageInfo = pages.find((p) => p.pageNumber === activePageNum);
  const activePageCrops = cropsByPage[activePageNum] || [];
  const activeCrop = activePageCrops.find((c) => c.id === activeCropId) || null;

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

  // Render active page onto main canvas whenever pdfDoc, activePageNum, or zoom changes
  useEffect(() => {
    if (!pdfDoc || !mainCanvasRef.current) return;
    let cancelled = false;
    (async () => {
      try {
        const page = await pdfDoc.getPage(activePageNum);
        const viewport = page.getViewport({ scale: zoom });
        const canvas = mainCanvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      } catch (err) {
        console.warn('PDF page render error:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, activePageNum, zoom]);

  const loadPdfBytes = async (bytes: Uint8Array, fileName: string, rawFile?: File) => {
    setLoadingPdf(true);
    setStorageNotice('');
    setPdfFileName(fileName);
    try {
      // Attempt honest private Cloud Storage upload if a real File was selected
      if (rawFile) {
        const outcome = await uploadPrivateSupplierPdf(selectedCatalogueId, rawFile);
        setStorageNotice(outcome.message);
      } else {
        setStorageNotice('Sample multi-design supplier PDF loaded locally in browser staging (private, never published publicly).');
      }

      const loadingTask = pdfjsLib.getDocument({ data: bytes });
      const docProxy = await loadingTask.promise;
      setPdfDoc(docProxy);

      const rendered: RenderedPageInfo[] = [];
      const maxInitialPages = Math.min(docProxy.numPages, 30);
      for (let i = 1; i <= maxInitialPages; i++) {
        const page = await docProxy.getPage(i);
        const thumbVp = page.getViewport({ scale: 0.28 });
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = thumbVp.width;
        thumbCanvas.height = thumbVp.height;
        const tCtx = thumbCanvas.getContext('2d');
        if (tCtx) {
          await page.render({ canvasContext: tCtx, viewport: thumbVp, canvas: thumbCanvas }).promise;
        }
        const textContent = await page.getTextContent();
        const textStr = textContent.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .trim();
        const candidates = detectProductCandidatesFromPdfText(textStr);

        rendered.push({
          pageNumber: i,
          thumbUrl: thumbCanvas.toDataURL('image/jpeg', 0.72),
          text: textStr,
          candidates,
          selected: true,
        });
      }

      setPages(rendered);
      setActivePageNum(1);
      setCropsByPage({});
      setActiveCropId(null);
      if (rendered[0]?.candidates[0]) {
        setSupplierSku(rendered[0].candidates[0].code);
      }
      onToast(`Loaded "${fileName}" (${docProxy.numPages} page${docProxy.numPages === 1 ? '' : 's'})`);
    } catch (err) {
      onToast(`PDF load failed: ${extractFriendlyErrorMessage(err)}`);
    } finally {
      setLoadingPdf(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await loadPdfBytes(new Uint8Array(buffer), file.name, file);
  };

  const handleLoadSamplePdf = async () => {
    const bytes = buildSampleSupplierPdfBytes();
    await loadPdfBytes(bytes, 'atelier-lumiere-2026-sample-lookbook.pdf');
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
      }
      const dims = pageDimsCache[b.pageNumber];
      const x = Math.round((b.normalizedBox.xmin / 1000) * dims.width);
      const y = Math.round((b.normalizedBox.ymin / 1000) * dims.height);
      const width = Math.max(20, Math.round(((b.normalizedBox.xmax - b.normalizedBox.xmin) / 1000) * dims.width));
      const height = Math.max(20, Math.round(((b.normalizedBox.ymax - b.normalizedBox.ymin) / 1000) * dims.height));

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
    }
    setDrawStart(null);
    setDraftRect(null);
  };

  const updateCropRole = (cropId: string, role: ImageRole) => {
    setCropsByPage((prev) => ({
      ...prev,
      [activePageNum]: (prev[activePageNum] || []).map((c) => (c.id === cropId ? { ...c, role } : c)),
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
      const [allocated] = await allocateSkuBatchTransactional(categoryId, 1, activeCatalogue?.skuPrefix);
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
    setUploadingCrop(true);
    setUploadProgress(5);
    setStorageNotice('');
    try {
      const off = document.createElement('canvas');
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
      const safeKey = (code.trim() || supplierSku.trim() || `page-${activePageNum}-${Date.now()}`)
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-');
      const cropFile = new File([blob], `${safeKey}.jpg`, { type: 'image/jpeg' });
      const uploaded = await uploadProductImagePair(safeKey, cropFile, (pct) => setUploadProgress(pct));
      setHostedImageUrl(uploaded.mainImageUrl);
      onToast('Cropped design uploaded to Firebase Storage');
    } catch (err) {
      const info = classifyStorageError(err);
      setStorageNotice(info.message);
      onToast(info.message);
    } finally {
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
      if (!parsedSelling || parsedSelling <= 0) flags.push('Missing Selling Price — stays in draft until priced');
      if (!hostedImageUrl.trim()) flags.push('Missing hosted image URL — crop stored as coordinates; upload to Cloud Storage or attach HTTPS URL');
      if (!dimensions.trim()) flags.push('Missing Dimensions');

      const draft: ProductDraftRecord = {
        id: `draft-pdf-${Date.now()}`,
        sourceType: 'pdf',
        sourceCatalogueId: selectedCatalogueId,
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
        validationFlags: flags,
        status: approveImmediately && parsedSelling && parsedSelling > 0 ? 'approved' : 'draft',
        rightsConfirmed: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const saved = await saveProductDraftInFirestore(draft, actor);

      // Persist page crop metadata to cataloguePages
      await saveCataloguePageInFirestore(
        {
          id: `${selectedCatalogueId}-p${activePageNum}`,
          catalogueId: selectedCatalogueId,
          pageNumber: activePageNum,
          detectedCodes: activePageInfo?.candidates.map((c) => c.code) || [],
          extractedTextSnippet: (activePageInfo?.text || '').slice(0, 500),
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

      onDraftSaved(saved);
      onToast(
        `Saved unpublished draft "${saved.name}" (Page ${activePageNum}) to Firestore review queue`
      );
      setCode('');
      setSupplierSku('');
      setName('');
      if (approveImmediately && activePageNum < pages.length) {
        setActivePageNum((p) => p + 1);
      }
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleAllPages = (checked: boolean) => {
    setPages((prev) => prev.map((p) => ({ ...p, selected: checked })));
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-[#E8E2D8] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
              Gemini AI PDF Parser · PDF.js Multi-Design Extraction &amp; Interactive Crop Studio
            </p>
            <h3 className="font-display text-lg font-semibold text-[#292929]">
              PDF Catalogue Extraction &amp; Gemini Auto-Populator
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedCatalogueId}
              onChange={(e) => setSelectedCatalogueId(e.target.value)}
              className="h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs font-medium"
            >
              {catalogues.length === 0 && <option value="cat-studio-2026">2026 Studio Edition</option>}
              {catalogues.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.title}
                </option>
              ))}
            </select>
            <label className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#C5A574]" />
              Upload Supplier PDF
              <input type="file" accept="application/pdf" onChange={handleFileUpload} className="hidden" />
            </label>
            <button
              type="button"
              onClick={handleLoadSamplePdf}
              disabled={loadingPdf}
              className="h-10 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#8C6D3F]" />
              Load Sample Multi-Design PDF
            </button>
          </div>
        </div>

        {storageNotice && (
          <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] px-3.5 py-2.5 text-xs text-[#292929]/80 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-[#8C6D3F] shrink-0 mt-0.5" />
            <span>
              {storageNotice} Original supplier PDFs remain private by default and are never shown to customers unless publishing rights are confirmed.
            </span>
          </div>
        )}
      </div>

      {/* Mobile Pane Switcher */}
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
            {pane === 'pages' ? `Pages (${pages.length})` : pane === 'canvas' ? 'Canvas & Crop' : 'Product Draft'}
          </button>
        ))}
      </div>

      {loadingPdf ? (
        <div className="bg-white rounded-3xl p-12 border border-[#E8E2D8] text-center space-y-2">
          <Loader2 className="w-7 h-7 animate-spin text-[#8C6D3F] mx-auto" />
          <p className="text-sm font-medium text-[#292929]">Rendering PDF pages and scanning selectable text...</p>
        </div>
      ) : !pdfDoc ? (
        <div className="bg-white rounded-3xl p-10 border border-dashed border-[#C5A574] text-center space-y-3">
          <FileText className="w-10 h-10 text-[#C5A574] mx-auto" />
          <h4 className="font-display text-base font-semibold text-[#292929]">
            Upload a Supplier PDF Catalogue or Try the Built-in Multi-Design Sample
          </h4>
          <p className="text-xs text-[#292929]/65 max-w-lg mx-auto">
            Upload any supplier PDF catalogue to automatically extract product swatches, room scenes, SKUs,
            and architectural metadata via Gemini AI and populate your Cloud Firestore product database —
            or draw precision manual crops with PDF.js.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleLoadSamplePdf}
              className="h-10 px-4 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#C5A574]" />
              Open Sample 2-Page Lookbook PDF
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <GeminiPdfAutoParserPanel
            pdfDoc={pdfDoc}
            pdfFileName={pdfFileName}
            activeCatalogue={activeCatalogue}
            selectedCatalogueId={selectedCatalogueId}
            categories={categories}
            existingProducts={existingProducts}
            selectedPageNumbers={pages.filter((p) => p.selected).map((p) => p.pageNumber)}
            activePageNum={activePageNum}
            pageTextByNumber={Object.fromEntries(pages.map((p) => [p.pageNumber, p.text]))}
            actor={actor}
            onJumpToPage={(pageNum) => {
              setActivePageNum(pageNum);
              setMobilePane('canvas');
            }}
            onApplyGeminiCrops={(boxes) => void handleApplyGeminiCrops(boxes)}
            onSyncComplete={(res) => {
              if (onBatchSyncComplete) {
                onBatchSyncComplete(res);
              } else {
                res.savedDrafts.forEach((d) => onDraftSaved(d));
              }
            }}
            onToast={onToast}
          />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT: Page Thumbnails */}
          <div
            className={`lg:col-span-3 bg-white rounded-3xl p-4 border border-[#E8E2D8] space-y-3 ${
              mobilePane === 'pages' ? 'block' : 'hidden lg:block'
            }`}
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-[#292929]">Pages ({pages.length})</p>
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
                  onClick={() => toggleAllPages(false)}
                  className="text-[#292929]/60 hover:underline cursor-pointer"
                >
                  None
                </button>
              </div>
            </div>

            <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
              {pages.map((p) => {
                const isActive = p.pageNumber === activePageNum;
                const cropCount = (cropsByPage[p.pageNumber] || []).length;
                return (
                  <div
                    key={p.pageNumber}
                    className={`rounded-2xl p-2 border transition-colors ${
                      isActive ? 'border-[#C5A574] bg-[#FAF8F2]' : 'border-[#E8E2D8] bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setPages((prev) =>
                            prev.map((item) =>
                              item.pageNumber === p.pageNumber ? { ...item, selected: !item.selected } : item
                            )
                          )
                        }
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#292929] cursor-pointer"
                      >
                        {p.selected ? (
                          <CheckSquare className="w-3.5 h-3.5 text-[#8C6D3F]" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-[#292929]/35" />
                        )}
                        Page {p.pageNumber}
                      </button>
                      <span className="text-[10px] text-[#292929]/55 tabular-nums">
                        {cropCount} crop{cropCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePageNum(p.pageNumber);
                        setMobilePane('canvas');
                      }}
                      className="w-full rounded-xl overflow-hidden border border-[#E8E2D8] cursor-pointer block"
                    >
                      <img src={p.thumbUrl} alt={`PDF Page ${p.pageNumber}`} className="w-full h-auto block" />
                    </button>
                    {p.candidates.length > 0 && (
                      <p className="text-[10px] text-[#8C6D3F] mt-1 truncate">
                        Codes: {p.candidates.map((c) => c.code).join(', ')}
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
                  className="w-8 h-8 rounded-lg border border-[#E8E2D8] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-semibold text-[#292929] px-1.5 tabular-nums">
                  Page {activePageNum} / {pages.length}
                </span>
                <button
                  type="button"
                  disabled={activePageNum >= pages.length}
                  onClick={() => setActivePageNum((p) => Math.min(pages.length, p + 1))}
                  className="w-8 h-8 rounded-lg border border-[#E8E2D8] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(2)))}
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
                  onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.2).toFixed(2)))}
                  className="w-8 h-8 rounded-lg border border-[#E8E2D8] flex items-center justify-center cursor-pointer"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <p className="text-[11px] text-[#292929]/60 inline-flex items-center gap-1.5">
              <Crop className="w-3.5 h-3.5 text-[#8C6D3F]" />
              Click and drag on the page below to create one or more design crop boxes.
            </p>

            <div className="overflow-auto max-h-[540px] rounded-2xl border border-[#E8E2D8] bg-[#FAF8F2] p-2">
              <div
                ref={overlayRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className="relative inline-block select-none touch-none cursor-crosshair"
              >
                <canvas ref={mainCanvasRef} className="block max-w-full h-auto rounded-lg shadow-xs" />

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
                        <p className="text-xs font-semibold text-[#292929] truncate">{box.label}</p>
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

          {/* RIGHT: Detected Text & Product Draft Editor */}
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
                All extracted products save as unpublished drafts for human verification.
              </p>
            </div>

            {/* Detected Codes from PDF Text */}
            {activePageInfo && activePageInfo.candidates.length > 0 && (
              <div className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-[#8C6D3F]">
                  Detected Supplier Codes (Click to Fill)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {activePageInfo.candidates.map((cand) => (
                    <button
                      key={cand.code}
                      type="button"
                      onClick={() => {
                        setSupplierSku(cand.code);
                        if (!name.trim()) {
                          const guess = cand.snippet.replace(cand.code, '').replace(/[|,:]+/g, ' ').trim().slice(0, 60);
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
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">WALLDECOR99 SKU</label>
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
                    onClick={handleGenerateTransactionalSku}
                    disabled={generatingSku}
                    title="Allocate collision-free SKU from skuRegistry"
                    className="h-9 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-[#8C6D3F] cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${generatingSku ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Supplier Code</label>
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
              <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Product Name *</label>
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
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Category</label>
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
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Brand</label>
                <input
                  type="text"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Brand name"
                  className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Collection</label>
                <input
                  type="text"
                  value={collection}
                  onChange={(e) => setCollection(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Material</label>
                <input
                  type="text"
                  value={material}
                  onChange={(e) => setMaterial(e.target.value)}
                  placeholder="Non-Woven Vinyl"
                  className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Dimensions</label>
                <input
                  type="text"
                  value={dimensions}
                  onChange={(e) => setDimensions(e.target.value)}
                  placeholder="21 in × 33 ft"
                  className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Unit</label>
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
                  Hosted Image URL (Firebase Storage / HTTPS · No Base64)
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
                    {uploadingCrop ? `Uploading ${uploadProgress}%` : 'Upload Crop to Storage'}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={hostedImageUrl}
                onChange={(e) => setHostedImageUrl(e.target.value)}
                placeholder="/images/studio/wallpaper-hero.png"
                className="w-full h-9 px-2.5 rounded-xl border border-[#292929]/15 text-xs"
              />
            </div>

            <div className="flex flex-col gap-2 pt-2 border-t border-[#EDE6DB]">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveDraft(false)}
                className="h-10 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5 text-[#C5A574]" />
                {saving ? 'Saving Draft...' : 'Save as Unpublished Draft'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveDraft(true)}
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
