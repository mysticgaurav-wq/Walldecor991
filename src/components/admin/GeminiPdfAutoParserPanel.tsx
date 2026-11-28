import React, { useMemo, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Eye,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  CatalogueDocument,
  Category,
  ImageRole,
  ImportJobRecord,
  PriceUnit,
  Product,
  ProductDraftRecord,
} from '../../types';
import { AuditActor } from '../../firebase/firestoreService';
import {
  publishDraftToProductInFirestore,
  runChunkedDraftImport,
  saveCataloguePageInFirestore,
} from '../../firebase/catalogueImportService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';
import {
  GeminiExtractedProductItem,
  NormalizedBox,
  buildDraftRecordFromGeminiExtraction,
  cropNormalizedRegionFromCanvas,
  parsePdfPageViaServer,
  persistExtractedImageAsset,
} from '../../services/geminiPdfClient';

export interface GeminiDetectedCanvasBox {
  pageNumber: number;
  label: string;
  role: ImageRole;
  normalizedBox: NormalizedBox;
  previewDataUrl?: string;
}

interface StagedGeminiProduct extends GeminiExtractedProductItem {
  localId: string;
  pageNumber: number;
  swatchPreviewUrl?: string;
  swatchBlob?: Blob;
  swatchPixelRect?: { x: number; y: number; width: number; height: number };
  roomPreviewUrl?: string;
  roomBlob?: Blob;
  status: 'staged' | 'uploading' | 'saved-draft' | 'published' | 'error';
  statusNote?: string;
}

interface GeminiPdfAutoParserPanelProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pdfFileName: string;
  activeCatalogue?: CatalogueDocument;
  selectedCatalogueId: string;
  categories: Category[];
  existingProducts: Product[];
  selectedPageNumbers: number[];
  activePageNum: number;
  pageTextByNumber: Record<number, string>;
  actor: AuditActor;
  onJumpToPage: (pageNumber: number) => void;
  onApplyGeminiCrops: (boxes: GeminiDetectedCanvasBox[]) => void;
  onSyncComplete: (result: {
    publishedProducts: Product[];
    savedDrafts: ProductDraftRecord[];
    importJob?: ImportJobRecord;
  }) => void;
  onToast: (msg: string) => void;
}

async function renderPageToHighResCanvas(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  maxDimension = 1600
): Promise<{ canvas: HTMLCanvasElement; dataUrl: string }> {
  const page = await pdfDoc.getPage(pageNumber);
  const baseVp = page.getViewport({ scale: 1 });
  const scale = Math.min(2.2, Math.max(1.2, maxDimension / Math.max(baseVp.width, baseVp.height)));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  // Slightly compressed JPEG keeps payload compact and crisp for Gemini vision analysis
  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  return { canvas, dataUrl };
}

export function GeminiPdfAutoParserPanel({
  pdfDoc,
  pdfFileName,
  activeCatalogue,
  selectedCatalogueId,
  categories,
  existingProducts,
  selectedPageNumbers,
  activePageNum,
  pageTextByNumber,
  actor,
  onJumpToPage,
  onApplyGeminiCrops,
  onSyncComplete,
  onToast,
}: GeminiPdfAutoParserPanelProps) {
  const physicalCategories = useMemo(
    () => categories.filter((c) => c.id !== 'all-products'),
    [categories]
  );

  const [stagedItems, setStagedItems] = useState<StagedGeminiProduct[]>([]);
  const [defaultSellingPrice, setDefaultSellingPrice] = useState<string>('2850');
  const [rightsConfirmed, setRightsConfirmed] = useState<boolean>(true);
  const [autoPopulateAfterParse, setAutoPopulateAfterParse] = useState<boolean>(false);

  const [parsing, setParsing] = useState(false);
  const [populating, setPopulating] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [errorBanner, setErrorBanner] = useState('');
  const [lastRunSummary, setLastRunSummary] = useState('');

  const updateItem = (localId: string, patch: Partial<StagedGeminiProduct>) => {
    setStagedItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
    );
  };

  const removeItem = (localId: string) => {
    setStagedItems((prev) => prev.filter((item) => item.localId !== localId));
  };

  const populateFirestore = async (
    itemsToSync: StagedGeminiProduct[],
    publishLive: boolean
  ) => {
    if (itemsToSync.length === 0) {
      onToast('No extracted products ready to save.');
      return;
    }

    const fallbackPrice = defaultSellingPrice.trim() ? Number(defaultSellingPrice) : null;
    if (publishLive && !rightsConfirmed) {
      setErrorBanner('Confirm publishing rights before auto-populating public Firestore products.');
      return;
    }

    setPopulating(true);
    setErrorBanner('');
    setProgressPct(5);
    setProgressText(`Uploading extracted image assets (0 / ${itemsToSync.length})...`);

    try {
      const preparedDraftInputs: Array<Omit<ProductDraftRecord, 'id' | 'createdAt' | 'updatedAt'>> = [];
      const itemIndexByDraftOrder: string[] = [];
      const tempJobId = `job-pdf-${Date.now()}`;
      let storageFallbackNoted = false;

      // 1. Upload cropped swatch & room assets for each staged item
      for (let i = 0; i < itemsToSync.length; i++) {
        const item = itemsToSync[i];
        updateItem(item.localId, { status: 'uploading', statusNote: 'Uploading cropped assets...' });
        setProgressPct(Math.round(((i + 0.3) / itemsToSync.length) * 55));
        setProgressText(
          `Uploading cropped assets for ${item.code || item.name} (${i + 1} / ${itemsToSync.length})...`
        );

        let mainImageUrl: string | undefined;
        let thumbnailUrl: string | undefined;
        let roomPreviewUrl: string | undefined;

        const baseSlug = `${item.brand || 'catalogue'}-${item.code || `p${item.pageNumber}-${i + 1}`}`;

        if (item.swatchBlob) {
          const uploaded = await persistExtractedImageAsset({
            slug: baseSlug,
            blob: item.swatchBlob,
            categoryId: item.categoryId,
          });
          mainImageUrl = uploaded.mainImageUrl;
          thumbnailUrl = uploaded.thumbnailUrl;
          if (uploaded.storageMode === 'server-static') storageFallbackNoted = true;
        }

        if (item.roomBlob) {
          const uploadedRoom = await persistExtractedImageAsset({
            slug: `${baseSlug}-room`,
            blob: item.roomBlob,
            categoryId: item.categoryId,
          });
          roomPreviewUrl = uploadedRoom.mainImageUrl;
        }

        const fullDraft = buildDraftRecordFromGeminiExtraction({
          item,
          pageNumber: item.pageNumber,
          catalogueId: selectedCatalogueId,
          catalogueName: activeCatalogue?.title || pdfFileName || 'AI Parsed PDF Catalogue',
          importJobId: tempJobId,
          mainImageUrl,
          thumbnailUrl,
          roomPreviewUrl,
          fallbackSellingPrice: Number.isFinite(fallbackPrice) ? fallbackPrice : null,
          pixelCropRect: item.swatchPixelRect,
          rightsConfirmed,
        });

        const { id: _id, createdAt: _c, updatedAt: _u, ...draftInput } = fullDraft;
        preparedDraftInputs.push(draftInput);
        itemIndexByDraftOrder.push(item.localId);
      }

      // 2. Persist all drafts + auditable importJob in Firestore
      setProgressPct(62);
      setProgressText('Saving extracted drafts & import job to Firestore...');
      const chunkRes = await runChunkedDraftImport({
        jobType: 'pdf',
        fileName: pdfFileName || 'gemini-parsed-catalogue.pdf',
        catalogueId: selectedCatalogueId,
        drafts: preparedDraftInputs,
        actor,
      });

      // 3. Persist catalogue page records for each touched page
      const touchedPages = Array.from(new Set(itemsToSync.map((it) => it.pageNumber)));
      for (const pageNum of touchedPages) {
        const pageItems = itemsToSync.filter((it) => it.pageNumber === pageNum);
        await saveCataloguePageInFirestore(
          {
            id: `${selectedCatalogueId}-p${pageNum}`,
            catalogueId: selectedCatalogueId,
            pageNumber: pageNum,
            detectedCodes: pageItems.map((it) => it.code || it.supplierSku).filter(Boolean),
            extractedTextSnippet: (pageTextByNumber[pageNum] || '').slice(0, 500),
            cropRegions: pageItems
              .filter((it) => it.swatchPixelRect)
              .map((it, idx) => ({
                id: `gemini-p${pageNum}-${idx + 1}`,
                label: it.code || it.name.slice(0, 32),
                role: 'product' as ImageRole,
                x: it.swatchPixelRect!.x,
                y: it.swatchPixelRect!.y,
                width: it.swatchPixelRect!.width,
                height: it.swatchPixelRect!.height,
              })),
            processed: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          actor
        );
      }

      // 4. Auto-publish directly into Firestore `products` when publishLive is requested
      const publishedProducts: Product[] = [];
      let liveProductsPool = [...existingProducts];

      if (publishLive) {
        for (let i = 0; i < chunkRes.savedDrafts.length; i++) {
          const savedDraft = chunkRes.savedDrafts[i];
          const localId = itemIndexByDraftOrder[i];
          setProgressPct(68 + Math.round(((i + 1) / chunkRes.savedDrafts.length) * 30));
          setProgressText(
            `Publishing "${savedDraft.name}" to Firestore products (${i + 1} / ${chunkRes.savedDrafts.length})...`
          );

          if (!savedDraft.sellingPrice || savedDraft.sellingPrice <= 0) {
            updateItem(localId, {
              status: 'saved-draft',
              statusNote: 'Saved as draft (set selling price to publish)',
            });
            continue;
          }

          try {
            const published = await publishDraftToProductInFirestore(
              savedDraft,
              actor,
              liveProductsPool,
              true
            );
            publishedProducts.push(published);
            liveProductsPool = [published, ...liveProductsPool.filter((p) => p.id !== published.id)];
            updateItem(localId, {
              code: published.code,
              status: 'published',
              statusNote: `Live in Firestore (${published.code})`,
            });
          } catch (pubErr) {
            updateItem(localId, {
              status: 'error',
              statusNote: extractFriendlyErrorMessage(pubErr),
            });
          }
        }
      } else {
        for (const localId of itemIndexByDraftOrder) {
          updateItem(localId, {
            status: 'saved-draft',
            statusNote: 'Saved in Firestore productDrafts queue',
          });
        }
      }

      setProgressPct(100);
      const summary = publishLive
        ? `Populated ${publishedProducts.length} live product(s) & ${chunkRes.savedDrafts.length} draft record(s) in Cloud Firestore.${
            storageFallbackNoted ? ' Extracted crops saved via server media storage.' : ''
          }`
        : `Saved ${chunkRes.savedDrafts.length} extracted product draft(s) to Firestore review queue.`;

      setLastRunSummary(summary);
      setProgressText(summary);
      onSyncComplete({
        publishedProducts,
        savedDrafts: chunkRes.savedDrafts,
        importJob: chunkRes.job,
      });
      onToast(summary);
    } catch (err) {
      const msg = extractFriendlyErrorMessage(err);
      setErrorBanner(msg);
      onToast(`Firestore population error: ${msg}`);
    } finally {
      setPopulating(false);
    }
  };

  const handleRunGeminiParse = async (pageNumbers: number[]) => {
    if (pageNumbers.length === 0) {
      onToast('Select at least one PDF page to parse with Gemini AI.');
      return;
    }

    setParsing(true);
    setErrorBanner('');
    setLastRunSummary('');
    setProgressPct(4);

    const newlyExtracted: StagedGeminiProduct[] = [];
    const canvasBoxes: GeminiDetectedCanvasBox[] = [];

    try {
      for (let idx = 0; idx < pageNumbers.length; idx++) {
        const pageNum = pageNumbers[idx];
        setProgressPct(Math.round(((idx + 0.2) / pageNumbers.length) * 90));
        setProgressText(
          `Rendering Page ${pageNum} (${idx + 1} of ${pageNumbers.length}) & extracting with Gemini AI...`
        );

        const { canvas, dataUrl } = await renderPageToHighResCanvas(pdfDoc, pageNum);
        const pageText = pageTextByNumber[pageNum] || '';

        const result = await parsePdfPageViaServer({
          pageNumber: pageNum,
          imageDataUrl: dataUrl,
          pageText,
          catalogue: activeCatalogue,
        });

        for (let pIdx = 0; pIdx < result.products.length; pIdx++) {
          const item = result.products[pIdx];
          let swatchPreviewUrl: string | undefined;
          let swatchBlob: Blob | undefined;
          let swatchPixelRect: { x: number; y: number; width: number; height: number } | undefined;

          if (item.swatchBox) {
            const cropped = await cropNormalizedRegionFromCanvas(canvas, item.swatchBox, 960);
            swatchPreviewUrl = cropped.previewDataUrl;
            swatchBlob = cropped.blob;
            swatchPixelRect = cropped.pixelRect;
            canvasBoxes.push({
              pageNumber: pageNum,
              label: item.code || item.name.slice(0, 26),
              role: 'product',
              normalizedBox: item.swatchBox,
              previewDataUrl: cropped.previewDataUrl,
            });
          }

          let roomPreviewUrl: string | undefined;
          let roomBlob: Blob | undefined;
          if (item.roomPreviewBox) {
            const croppedRoom = await cropNormalizedRegionFromCanvas(canvas, item.roomPreviewBox, 1100);
            roomPreviewUrl = croppedRoom.previewDataUrl;
            roomBlob = croppedRoom.blob;
            canvasBoxes.push({
              pageNumber: pageNum,
              label: `${item.code || `P${pageNum}`} Room`,
              role: 'lifestyle',
              normalizedBox: item.roomPreviewBox,
              previewDataUrl: croppedRoom.previewDataUrl,
            });
          }

          newlyExtracted.push({
            ...item,
            localId: `gem-${pageNum}-${pIdx}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            pageNumber: pageNum,
            swatchPreviewUrl,
            swatchBlob,
            swatchPixelRect,
            roomPreviewUrl,
            roomBlob,
            status: 'staged',
          });
        }
      }

      if (canvasBoxes.length > 0) {
        onApplyGeminiCrops(canvasBoxes);
      }

      setStagedItems((prev) => [...newlyExtracted, ...prev]);
      setProgressPct(100);

      if (newlyExtracted.length === 0) {
        const msg = `Gemini analyzed ${pageNumbers.length} page(s) and found no distinct product swatches (e.g. cover/index pages).`;
        setLastRunSummary(msg);
        onToast(msg);
      } else {
        const msg = `Gemini extracted ${newlyExtracted.length} product(s) with cropped swatch assets across ${pageNumbers.length} page(s).`;
        setLastRunSummary(msg);
        onToast(msg);

        if (autoPopulateAfterParse) {
          await populateFirestore(newlyExtracted, true);
        }
      }
    } catch (err) {
      const msg = extractFriendlyErrorMessage(err);
      setErrorBanner(msg);
      onToast(`Gemini parsing failed: ${msg}`);
    } finally {
      setParsing(false);
    }
  };

  const pendingItems = stagedItems.filter((it) => it.status === 'staged' || it.status === 'error');

  return (
    <div className="bg-white rounded-3xl p-4 sm:p-5 border border-[#C5A574]/60 shadow-[0_6px_24px_rgba(140,109,63,0.06)] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F] inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            Gemini Multimodal PDF Extraction &amp; Firestore Auto-Populator
          </p>
          <h4 className="font-display text-base font-semibold text-[#292929]">
            Auto-Extract Swatches, Room Previews &amp; Metadata from PDF
          </h4>
          <p className="text-xs text-[#292929]/65 max-w-2xl">
            Analyzes rendered catalogue pages via server-side Gemini AI, automatically crops product swatches &amp; room
            scenes, extracts SKUs, bilingual names, materials &amp; dimensions, and populates Cloud Firestore.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={parsing || populating}
            onClick={() => void handleRunGeminiParse([activePageNum])}
            className="h-10 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] border border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8C6D3F]" /> : <Wand2 className="w-3.5 h-3.5 text-[#8C6D3F]" />}
            Parse Page {activePageNum}
          </button>
          <button
            type="button"
            disabled={parsing || populating || selectedPageNumbers.length === 0}
            onClick={() => void handleRunGeminiParse(selectedPageNumbers)}
            className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C5A574]" /> : <Sparkles className="w-3.5 h-3.5 text-[#C5A574]" />}
            Parse Selected Pages ({selectedPageNumbers.length})
          </button>
        </div>
      </div>

      {/* Batch Configuration Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3.5 text-xs">
        <div>
          <label
            htmlFor="gemini-default-price"
            className="block text-[11px] font-semibold text-[#292929]/75 mb-1"
          >
            Fallback Selling Price (₹) if unprinted in PDF
          </label>
          <input
            id="gemini-default-price"
            type="number"
            min={0}
            value={defaultSellingPrice}
            onChange={(e) => setDefaultSellingPrice(e.target.value)}
            placeholder="e.g. 2850 (leave blank for drafts)"
            className="w-full h-9 px-3 rounded-xl border border-[#292929]/15 bg-white text-xs tabular-nums"
          />
        </div>

        <label className="flex items-start gap-2 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={rightsConfirmed}
            onChange={(e) => setRightsConfirmed(e.target.checked)}
            className="w-4 h-4 mt-0.5 accent-[#C5A574]"
          />
          <span className="text-[11px] leading-snug text-[#292929]/80">
            <strong className="text-[#292929]">Publishing Rights Confirmed:</strong> Authorized to publish extracted
            designs into the live Firestore product catalogue.
          </span>
        </label>

        <label className="flex items-start gap-2 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={autoPopulateAfterParse}
            onChange={(e) => setAutoPopulateAfterParse(e.target.checked)}
            className="w-4 h-4 mt-0.5 accent-[#C5A574]"
          />
          <span className="text-[11px] leading-snug text-[#292929]/80">
            <strong className="text-[#292929]">Auto-Populate Firestore Immediately:</strong> Upload crops &amp; publish
            directly to Firestore right after Gemini finishes parsing.
          </span>
        </label>
      </div>

      {/* Live Progress Bar */}
      {(parsing || populating) && (
        <div className="rounded-2xl bg-[#FAF8F2] border border-[#C5A574]/50 p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-[#292929]">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#8C6D3F]" />
              {progressText || 'Working...'}
            </span>
            <span className="tabular-nums text-[#8C6D3F] font-semibold">{progressPct}%</span>
          </div>
          <div className="h-2 rounded-full bg-[#E8E2D8] overflow-hidden">
            <div
              className="h-full bg-[#C5A574] transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(4, progressPct))}%` }}
            />
          </div>
        </div>
      )}

      {/* Honest Error Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <div className="flex-1">{errorBanner}</div>
        </div>
      )}

      {/* Success Summary Banner */}
      {lastRunSummary && !errorBanner && !parsing && !populating && (
        <div className="rounded-2xl bg-emerald-50/80 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{lastRunSummary}</span>
        </div>
      )}

      {/* Extracted Products Staging & Auto-Populate Queue */}
      {stagedItems.length > 0 && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E8E2D8] pt-3">
            <div>
              <h5 className="font-display text-sm font-semibold text-[#292929]">
                Gemini Extracted Products ({stagedItems.length})
              </h5>
              <p className="text-[11px] text-[#292929]/60">
                Review or edit extracted SKUs, names, and prices before populating Cloud Firestore.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={populating || parsing || pendingItems.length === 0}
                onClick={() => void populateFirestore(pendingItems, false)}
                className="h-9 px-3.5 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] border border-[#E8E2D8] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#8C6D3F]" />
                Save as Drafts ({pendingItems.length})
              </button>
              <button
                type="button"
                disabled={populating || parsing || pendingItems.length === 0}
                onClick={() => void populateFirestore(pendingItems, true)}
                className="h-9 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {populating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C5A574]" />
                ) : (
                  <Database className="w-3.5 h-3.5 text-[#C5A574]" />
                )}
                Auto-Populate Firestore ({pendingItems.length})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 max-h-[460px] overflow-y-auto pr-1">
            {stagedItems.map((item) => (
              <div
                key={item.localId}
                className={`rounded-2xl p-3 border transition-colors flex gap-3 ${
                  item.status === 'published'
                    ? 'border-emerald-300 bg-emerald-50/40'
                    : item.status === 'error'
                      ? 'border-red-300 bg-red-50/40'
                      : 'border-[#E8E2D8] bg-[#FAF8F2]/60'
                }`}
              >
                {/* Cropped Swatch + Room Preview Thumbnails */}
                <div className="flex flex-col gap-1.5 shrink-0">
                  <div className="w-20 h-20 rounded-xl overflow-hidden border border-[#E8E2D8] bg-white flex items-center justify-center">
                    {item.swatchPreviewUrl ? (
                      <img
                        src={item.swatchPreviewUrl}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-[10px] text-[#292929]/45 px-1 text-center">No swatch crop</span>
                    )}
                  </div>
                  {item.roomPreviewUrl && (
                    <div className="w-20 h-12 rounded-lg overflow-hidden border border-[#E8E2D8] bg-white">
                      <img
                        src={item.roomPreviewUrl}
                        alt={`${item.name} room preview`}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                </div>

                {/* Inline Editable Metadata */}
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-[#E8E2D8] text-[#8C6D3F] tabular-nums">
                        Page {item.pageNumber}
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-white border border-[#E8E2D8] text-[#292929]/70 tabular-nums">
                        {Math.round(item.confidence * 100)}% conf.
                      </span>
                      {item.status === 'published' && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 inline-flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" /> Published
                        </span>
                      )}
                      {item.status === 'saved-draft' && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">
                          Draft Saved
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onJumpToPage(item.pageNumber)}
                        title={`View on Page ${item.pageNumber}`}
                        className="w-7 h-7 rounded-lg hover:bg-white text-[#292929]/70 flex items-center justify-center cursor-pointer"
                        aria-label={`Inspect ${item.name} on page ${item.pageNumber}`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeItem(item.localId)}
                        disabled={item.status === 'uploading'}
                        title="Remove from extraction batch"
                        className="w-7 h-7 rounded-lg hover:bg-red-50 text-red-600 flex items-center justify-center cursor-pointer disabled:opacity-40"
                        aria-label={`Remove ${item.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-12 gap-1.5">
                    <input
                      type="text"
                      value={item.code}
                      onChange={(e) => updateItem(item.localId, { code: e.target.value.toUpperCase() })}
                      placeholder="SKU / Code"
                      aria-label="Product SKU"
                      className="col-span-4 h-8 px-2 rounded-lg border border-[#292929]/15 bg-white text-[11px] font-semibold uppercase"
                    />
                    <input
                      type="text"
                      value={item.name}
                      onChange={(e) => updateItem(item.localId, { name: e.target.value })}
                      placeholder="Product Name"
                      aria-label="Product Name"
                      className="col-span-8 h-8 px-2 rounded-lg border border-[#292929]/15 bg-white text-[11px] font-medium"
                    />
                  </div>

                  <div className="grid grid-cols-12 gap-1.5">
                    <select
                      value={item.categoryId}
                      onChange={(e) => updateItem(item.localId, { categoryId: e.target.value })}
                      aria-label="Category"
                      className="col-span-4 h-8 px-1.5 rounded-lg border border-[#292929]/15 bg-white text-[11px]"
                    >
                      {physicalCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={item.color}
                      onChange={(e) => updateItem(item.localId, { color: e.target.value })}
                      placeholder="Color"
                      aria-label="Colorway"
                      className="col-span-3 h-8 px-2 rounded-lg border border-[#292929]/15 bg-white text-[11px]"
                    />
                    <input
                      type="number"
                      min={0}
                      value={item.sellingPrice ?? ''}
                      onChange={(e) =>
                        updateItem(item.localId, {
                          sellingPrice: e.target.value.trim() ? Number(e.target.value) : null,
                        })
                      }
                      placeholder={defaultSellingPrice ? `₹${defaultSellingPrice}` : 'Price ₹'}
                      aria-label="Selling Price"
                      className="col-span-3 h-8 px-2 rounded-lg border border-[#292929]/15 bg-white text-[11px] tabular-nums"
                    />
                    <select
                      value={item.unit}
                      onChange={(e) => updateItem(item.localId, { unit: e.target.value as PriceUnit })}
                      aria-label="Unit"
                      className="col-span-2 h-8 px-1 rounded-lg border border-[#292929]/15 bg-white text-[10px]"
                    >
                      <option value="per roll">roll</option>
                      <option value="per panel">panel</option>
                      <option value="per sqft">sqft</option>
                      <option value="per piece">piece</option>
                    </select>
                  </div>

                  <p className="text-[10px] text-[#292929]/60 truncate">
                    {item.brand} · {item.material} · {item.dimensions}
                    {item.statusNote ? ` — ${item.statusNote}` : ''}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
