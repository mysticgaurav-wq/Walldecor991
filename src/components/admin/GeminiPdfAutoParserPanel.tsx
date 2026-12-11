import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Database,
  Eye,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  StopCircle,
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
  computeFileFingerprint,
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
import {
  PdfPipelineStageKey,
  PdfPipelineStageState,
  classifyPdfPageContent,
  detectStagedProductDuplicates,
  parseFlexiblePageSelection,
} from '../../utils/pdfProcessingEngine';
import {
  classifyPdfError,
  getBrowserPdfRenderProfile,
  releaseCanvasMemory,
  renderPdfPageToCanvasSafe,
} from '../../utils/pdfWorkerSetup';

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
  included: boolean;
  pageContentKind?: 'selectable-text' | 'sparse-text' | 'scanned-image';
  swatchPreviewUrl?: string;
  swatchBlob?: Blob;
  swatchFingerprint?: string;
  swatchPixelRect?: { x: number; y: number; width: number; height: number };
  roomPreviewUrl?: string;
  roomBlob?: Blob;
  status: 'staged' | 'uploading' | 'saved-draft' | 'published' | 'error';
  statusNote?: string;
}

interface GeminiPdfAutoParserPanelProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  totalPages: number;
  pdfFileName: string;
  activeCatalogue?: CatalogueDocument;
  selectedCatalogueId: string;
  defaultCategoryId?: string;
  initialDefaultPrice?: string;
  initialRightsConfirmed?: boolean;
  initialAutoPublish?: boolean;
  autoExtractTrigger?: { runId: number; pages: number[]; autoPublish: boolean } | null;
  categories: Category[];
  existingProducts: Product[];
  selectedPageNumbers: number[];
  activePageNum: number;
  getPageText: (pageNumber: number, signal?: AbortSignal) => Promise<{ text: string; itemCount: number }>;
  actor: AuditActor;
  onStageUpdate?: (stage: PdfPipelineStageKey, patch: Partial<PdfPipelineStageState>) => void;
  onJumpToPage: (pageNumber: number) => void;
  onApplyGeminiCrops: (boxes: GeminiDetectedCanvasBox[]) => void;
  onSyncComplete: (result: {
    publishedProducts: Product[];
    savedDrafts: ProductDraftRecord[];
    importJob?: ImportJobRecord;
  }) => void;
  onOpenProducts?: () => void;
  onOpenStorefront?: () => void;
  onToast: (msg: string) => void;
}

export function GeminiPdfAutoParserPanel({
  pdfDoc,
  totalPages,
  pdfFileName,
  activeCatalogue,
  selectedCatalogueId,
  defaultCategoryId,
  initialDefaultPrice = '',
  initialRightsConfirmed = false,
  initialAutoPublish = false,
  autoExtractTrigger = null,
  categories,
  existingProducts,
  selectedPageNumbers,
  activePageNum,
  getPageText,
  actor,
  onStageUpdate,
  onJumpToPage,
  onApplyGeminiCrops,
  onSyncComplete,
  onOpenProducts,
  onOpenStorefront,
  onToast,
}: GeminiPdfAutoParserPanelProps) {
  const physicalCategories = useMemo(
    () => categories.filter((c) => c.id !== 'all-products'),
    [categories]
  );

  const [stagedItems, setStagedItems] = useState<StagedGeminiProduct[]>([]);
  // Never pre-fill a fabricated fallback price — leave empty unless admin explicitly supplies one
  const [defaultSellingPrice, setDefaultSellingPrice] = useState<string>(initialDefaultPrice);
  const [rightsConfirmed, setRightsConfirmed] = useState<boolean>(initialRightsConfirmed);
  const [autoPopulateAfterParse, setAutoPopulateAfterParse] = useState<boolean>(initialAutoPublish);
  const [customRangeInput, setCustomRangeInput] = useState<string>(
    totalPages > 10 ? '1-10' : `1-${Math.max(1, totalPages)}`
  );

  const [parsing, setParsing] = useState(false);
  const [populating, setPopulating] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [errorBanner, setErrorBanner] = useState('');
  const [lastRunSummary, setLastRunSummary] = useState('');
  const [lastPublishedCount, setLastPublishedCount] = useState(0);
  const [failedPages, setFailedPages] = useState<number[]>([]);

  const parseAbortRef = useRef<AbortController | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);
  const lastTriggeredRunIdRef = useRef<number>(0);

  useEffect(() => {
    setCustomRangeInput(totalPages > 10 ? '1-10' : `1-${Math.max(1, totalPages)}`);
  }, [totalPages]);

  useEffect(() => {
    setDefaultSellingPrice(initialDefaultPrice);
  }, [initialDefaultPrice]);

  useEffect(() => {
    setRightsConfirmed(initialRightsConfirmed);
  }, [initialRightsConfirmed]);

  useEffect(() => {
    setAutoPopulateAfterParse(initialAutoPublish);
  }, [initialAutoPublish]);

  const parsedCustomRange = useMemo(
    () => parseFlexiblePageSelection(customRangeInput, totalPages),
    [customRangeInput, totalPages]
  );

  // Live duplicate detection against existing Firestore products AND within the current batch
  const duplicateMap = useMemo(
    () =>
      detectStagedProductDuplicates(
        stagedItems.map((it) => ({
          localId: it.localId,
          code: it.code,
          supplierSku: it.supplierSku,
          name: it.name,
          collection: it.collection,
          imageFingerprint: it.swatchFingerprint,
        })),
        existingProducts
      ),
    [stagedItems, existingProducts]
  );

  const duplicateCount = useMemo(
    () => Object.values(duplicateMap).filter((d) => d.isDuplicate).length,
    [duplicateMap]
  );

  const updateItem = (localId: string, patch: Partial<StagedGeminiProduct>) => {
    setStagedItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
    );
  };

  const removeItem = (localId: string) => {
    setStagedItems((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleCancelActiveJob = () => {
    if (parseAbortRef.current) {
      parseAbortRef.current.abort();
      parseAbortRef.current = null;
    }
    if (syncAbortRef.current) {
      syncAbortRef.current.abort();
      syncAbortRef.current = null;
    }
  };

  const populateFirestore = async (
    itemsToSync: StagedGeminiProduct[],
    publishLive: boolean
  ) => {
    if (itemsToSync.length === 0) {
      onToast('Select at least one reviewed product to save.');
      return;
    }

    const fallbackPrice = defaultSellingPrice.trim() ? Number(defaultSellingPrice) : null;
    if (publishLive && !rightsConfirmed) {
      setErrorBanner(
        'Confirm publishing rights before publishing extracted designs to the live Firestore product catalogue.'
      );
      return;
    }

    const controller = new AbortController();
    syncAbortRef.current = controller;

    setPopulating(true);
    setErrorBanner('');
    setProgressPct(5);
    setProgressText(`Uploading cropped images to Firebase Cloud Storage (0 / ${itemsToSync.length})...`);
    onStageUpdate?.('cloud-storage-upload', {
      status: 'active',
      detail: `Uploading 0/${itemsToSync.length} image(s) to Firebase Storage`,
      percent: 0,
    });
    onStageUpdate?.('firestore-draft-creation', {
      status: 'idle',
      detail: 'Waiting for image uploads...',
    });

    try {
      const preparedDraftInputs: Array<Omit<ProductDraftRecord, 'id' | 'createdAt' | 'updatedAt'>> = [];
      const itemIndexByDraftOrder: string[] = [];
      const tempJobId = `job-pdf-${Date.now()}`;
      const uploadFailures: string[] = [];
      let cloudUploadedCount = 0;

      // 1. Upload cropped swatch & room assets permanently to Firebase Cloud Storage
      for (let i = 0; i < itemsToSync.length; i++) {
        if (controller.signal.aborted) {
          throw new DOMException('Firestore sync cancelled by user.', 'AbortError');
        }
        const item = itemsToSync[i];
        updateItem(item.localId, {
          status: 'uploading',
          statusNote: 'Uploading cropped assets to Firebase Cloud Storage...',
        });
        const pct = Math.round(((i + 0.3) / itemsToSync.length) * 55);
        setProgressPct(pct);
        setProgressText(
          `Uploading to Firebase Cloud Storage: ${item.code || item.name} (${i + 1} / ${itemsToSync.length})...`
        );
        onStageUpdate?.('cloud-storage-upload', {
          status: 'active',
          detail: `Uploading ${i + 1}/${itemsToSync.length} (${item.code || `Page ${item.pageNumber}`})`,
          percent: Math.round(((i + 0.3) / itemsToSync.length) * 100),
        });

        let mainImageUrl: string | undefined;
        let thumbnailUrl: string | undefined;
        let roomPreviewUrl: string | undefined;

        const baseSlug = `${item.brand || 'catalogue'}-${item.code || `p${item.pageNumber}-${i + 1}`}`;

        try {
          if (item.swatchBlob) {
            const uploaded = await persistExtractedImageAsset({
              slug: baseSlug,
              blob: item.swatchBlob,
              categoryId: item.categoryId,
              visibility: publishLive ? 'public-product' : 'private-draft',
              // Enforce permanent Firebase Cloud Storage — NEVER silently write to ephemeral disk
              requirePermanentCloudStorage: true,
              signal: controller.signal,
            });
            mainImageUrl = uploaded.mainImageUrl;
            thumbnailUrl = uploaded.thumbnailUrl;
            if (uploaded.isPermanentCloudStorage) cloudUploadedCount += 1;
          }

          if (item.roomBlob) {
            const uploadedRoom = await persistExtractedImageAsset({
              slug: `${baseSlug}-room`,
              blob: item.roomBlob,
              categoryId: item.categoryId,
              visibility: publishLive ? 'public-product' : 'private-draft',
              requirePermanentCloudStorage: true,
              signal: controller.signal,
            });
            roomPreviewUrl = uploadedRoom.mainImageUrl;
          }
        } catch (uploadErr) {
          if (controller.signal.aborted) throw uploadErr;
          const uploadMsg = extractFriendlyErrorMessage(uploadErr);
          if (publishLive) {
            // Never publish a live product without permanent Cloud Storage image persistence
            uploadFailures.push(`${item.code || item.name}: ${uploadMsg}`);
            updateItem(item.localId, {
              status: 'error',
              statusNote: `Cloud Storage upload failed (not published): ${uploadMsg}`,
            });
            continue;
          }
          // For unpublished drafts, allow saving metadata + crop coordinates honestly WITHOUT claiming cloud image storage
          uploadFailures.push(`${item.code || item.name}: ${uploadMsg}`);
          updateItem(item.localId, {
            statusNote: 'Saved metadata draft only — image NOT uploaded to Cloud Storage',
          });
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
          fallbackSellingPrice:
            fallbackPrice !== null && Number.isFinite(fallbackPrice) && fallbackPrice > 0
              ? fallbackPrice
              : null,
          pixelCropRect: item.swatchPixelRect,
          rightsConfirmed,
        });

        const { id: _id, createdAt: _c, updatedAt: _u, ...draftInput } = fullDraft;
        preparedDraftInputs.push(draftInput);
        itemIndexByDraftOrder.push(item.localId);
      }

      if (cloudUploadedCount > 0 && uploadFailures.length === 0) {
        onStageUpdate?.('cloud-storage-upload', {
          status: 'done',
          detail: `${cloudUploadedCount} image pair(s) stored permanently in Firebase Storage`,
          percent: 100,
        });
      } else if (uploadFailures.length > 0) {
        onStageUpdate?.('cloud-storage-upload', {
          status: cloudUploadedCount > 0 ? 'warning' : 'error',
          detail:
            cloudUploadedCount > 0
              ? `${cloudUploadedCount} uploaded; ${uploadFailures.length} failed permanent Cloud Storage`
              : `Permanent Cloud Storage upload failed (${uploadFailures.length})`,
        });
      } else {
        onStageUpdate?.('cloud-storage-upload', {
          status: 'warning',
          detail: 'No cropped images attached to upload',
        });
      }

      if (preparedDraftInputs.length === 0) {
        const msg =
          uploadFailures[0] ||
          'No products could be written because permanent Firebase Cloud Storage image upload failed.';
        setErrorBanner(msg);
        onStageUpdate?.('firestore-draft-creation', {
          status: 'error',
          detail: 'Aborted — permanent Cloud Storage upload required before publish',
        });
        onToast(msg);
        return;
      }

      // 2. Persist all drafts + auditable importJob in Firestore
      setProgressPct(62);
      setProgressText('Saving extracted drafts & import job to Cloud Firestore...');
      onStageUpdate?.('firestore-draft-creation', {
        status: 'active',
        detail: `Writing ${preparedDraftInputs.length} draft(s) to Firestore...`,
        percent: 30,
      });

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
        const pageTextMeta = await getPageText(pageNum).catch(() => ({ text: '', itemCount: 0 }));
        await saveCataloguePageInFirestore(
          {
            id: `${selectedCatalogueId}-p${pageNum}`,
            catalogueId: selectedCatalogueId,
            pageNumber: pageNum,
            detectedCodes: pageItems.map((it) => it.code || it.supplierSku).filter(Boolean),
            extractedTextSnippet: pageTextMeta.text.slice(0, 500),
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

      // 4. Publish directly into Firestore `products` when publishLive is requested
      const publishedProducts: Product[] = [];
      let liveProductsPool = [...existingProducts];

      if (publishLive) {
        for (let i = 0; i < chunkRes.savedDrafts.length; i++) {
          if (controller.signal.aborted) {
            throw new DOMException('Publishing cancelled by user.', 'AbortError');
          }
          const savedDraft = chunkRes.savedDrafts[i];
          const localId = itemIndexByDraftOrder[i];
          setProgressPct(68 + Math.round(((i + 1) / chunkRes.savedDrafts.length) * 30));
          setProgressText(
            `Publishing "${savedDraft.name}" to Firestore products (${i + 1} / ${chunkRes.savedDrafts.length})...`
          );

          if (!savedDraft.sellingPrice || savedDraft.sellingPrice <= 0) {
            updateItem(localId, {
              status: 'saved-draft',
              statusNote: 'Saved as draft — missing selling price (never invented)',
            });
            continue;
          }
          if (!savedDraft.mainImage) {
            updateItem(localId, {
              status: 'saved-draft',
              statusNote: 'Saved as draft — requires permanent Firebase Cloud Storage image',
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
              statusNote: `Live in Firestore (${published.code}) · Permanent Cloud Storage`,
            });
          } catch (pubErr) {
            updateItem(localId, {
              status: 'error',
              statusNote: extractFriendlyErrorMessage(pubErr),
            });
          }
        }
      } else {
        for (let i = 0; i < itemIndexByDraftOrder.length; i++) {
          const localId = itemIndexByDraftOrder[i];
          const savedDraft = chunkRes.savedDrafts[i];
          updateItem(localId, {
            status: 'saved-draft',
            statusNote: savedDraft?.mainImage
              ? 'Saved in Firestore productDrafts (Firebase Storage image attached)'
              : 'Saved in Firestore productDrafts (metadata only — no Cloud Storage image)',
          });
        }
      }

      setProgressPct(100);
      const summary = publishLive
        ? `Published ${publishedProducts.length} live product(s) & ${chunkRes.savedDrafts.length} draft(s) in Cloud Firestore (${cloudUploadedCount} permanent Firebase Storage asset pair(s)).`
        : `Saved ${chunkRes.savedDrafts.length} product draft(s) to Cloud Firestore review queue (${cloudUploadedCount} permanent Firebase Storage asset pair(s)).`;

      onStageUpdate?.('firestore-draft-creation', {
        status: 'done',
        detail: `${chunkRes.savedDrafts.length} draft(s) written${publishLive ? `, ${publishedProducts.length} published` : ''}`,
        percent: 100,
      });

      if (uploadFailures.length > 0) {
        setErrorBanner(
          `${uploadFailures.length} image(s) failed permanent Firebase Cloud Storage upload: ${uploadFailures[0]}`
        );
      }

      setLastRunSummary(summary);
      setProgressText(summary);
      onSyncComplete({
        publishedProducts,
        savedDrafts: chunkRes.savedDrafts,
        importJob: chunkRes.job,
      });
      setLastPublishedCount((prev) => prev + publishedProducts.length);
      onToast(summary);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorBanner('Cloud upload / Firestore sync cancelled.');
        onStageUpdate?.('cloud-storage-upload', { status: 'cancelled', detail: 'Cancelled by user' });
        onStageUpdate?.('firestore-draft-creation', { status: 'cancelled', detail: 'Cancelled by user' });
        onToast('Sync cancelled.');
      } else {
        const msg = extractFriendlyErrorMessage(err);
        setErrorBanner(msg);
        onStageUpdate?.('firestore-draft-creation', { status: 'error', detail: msg });
        onToast(`Firestore population error: ${msg}`);
      }
    } finally {
      syncAbortRef.current = null;
      setPopulating(false);
    }
  };

  const handleRunGeminiParse = async (pageNumbers: number[], forceAutoPublish?: boolean) => {
    if (pageNumbers.length === 0) {
      onToast('Select at least one PDF page or valid page range to parse.');
      return;
    }

    const controller = new AbortController();
    parseAbortRef.current = controller;
    const profile = getBrowserPdfRenderProfile();

    setParsing(true);
    setErrorBanner('');
    setLastRunSummary('');
    setFailedPages([]);
    setProgressPct(4);

    onStageUpdate?.('gemini-extraction', {
      status: 'active',
      detail: `Starting extraction across ${pageNumbers.length} page(s)`,
      percent: 0,
    });
    onStageUpdate?.('image-cropping', { status: 'idle', detail: 'Waiting for detections...' });

    const newlyExtracted: StagedGeminiProduct[] = [];
    const canvasBoxes: GeminiDetectedCanvasBox[] = [];
    const pageErrors: Array<{ page: number; message: string }> = [];
    let scannedCount = 0;

    try {
      for (let idx = 0; idx < pageNumbers.length; idx++) {
        if (controller.signal.aborted) {
          throw new DOMException('Gemini extraction cancelled by user.', 'AbortError');
        }

        const pageNum = pageNumbers[idx];
        const basePct = Math.round((idx / pageNumbers.length) * 92);
        setProgressPct(Math.max(4, basePct));

        let tempCanvas: HTMLCanvasElement | null = null;
        try {
          // Stage: Page Rendering (mobile-safe resolution)
          setProgressText(`Rendering Page ${pageNum} (${idx + 1} / ${pageNumbers.length})...`);
          onStageUpdate?.('page-rendering', {
            status: 'active',
            detail: `Rendering Page ${pageNum} (${idx + 1}/${pageNumbers.length})`,
            percent: Math.round(((idx + 0.2) / pageNumbers.length) * 100),
          });

          const rendered = await renderPdfPageToCanvasSafe(pdfDoc, pageNum, {
            scale: 1.6,
            maxDimension: profile.geminiMaxDimension,
            maxPixels: profile.maxPreviewCanvasPixels,
            signal: controller.signal,
            timeoutMs: 25_000,
          });
          tempCanvas = rendered.canvas;
          const dataUrl = tempCanvas.toDataURL('image/jpeg', profile.geminiJpegQuality);

          // Stage: Text Extraction (detects selectable-text vs scanned/image-only pages)
          setProgressText(`Scanning text layer on Page ${pageNum} (${idx + 1} / ${pageNumbers.length})...`);
          onStageUpdate?.('text-extraction', {
            status: 'active',
            detail: `Scanning Page ${pageNum}`,
          });
          const textInfo = await getPageText(pageNum, controller.signal);
          const contentClass = classifyPdfPageContent(textInfo.text, textInfo.itemCount);
          if (contentClass.requiresVision) scannedCount += 1;

          onStageUpdate?.('text-extraction', {
            status: 'done',
            detail: `Page ${pageNum}: ${contentClass.label}`,
          });

          // Stage: Gemini AI Extraction (works seamlessly on BOTH selectable-text & scanned/image-only pages)
          setProgressText(
            `Gemini Vision analyzing Page ${pageNum} (${idx + 1}/${pageNumbers.length}) — ${contentClass.label}...`
          );
          onStageUpdate?.('gemini-extraction', {
            status: 'active',
            detail: `Analyzing Page ${pageNum} (${idx + 1}/${pageNumbers.length})`,
            percent: Math.round(((idx + 0.55) / pageNumbers.length) * 100),
          });

          const effectiveCatalogue: CatalogueDocument | undefined =
            activeCatalogue ||
            (defaultCategoryId
              ? {
                  id: selectedCatalogueId,
                  title: pdfFileName.replace(/\.pdf$/i, '') || 'Uploaded PDF Catalogue',
                  categoryId: defaultCategoryId,
                  published: false,
                }
              : undefined);

          const result = await parsePdfPageViaServer({
            pageNumber: pageNum,
            imageDataUrl: dataUrl,
            pageText: textInfo.text,
            catalogue: effectiveCatalogue,
            signal: controller.signal,
            timeoutMs: 45_000,
          });

          // Stage: Image Cropping (multi-design per page supported)
          if (result.products.length > 0) {
            setProgressText(
              `Cropping ${result.products.length} detected design(s) from Page ${pageNum}...`
            );
            onStageUpdate?.('image-cropping', {
              status: 'active',
              detail: `Cropping ${result.products.length} design(s) on Page ${pageNum}`,
            });
          }

          for (let pIdx = 0; pIdx < result.products.length; pIdx++) {
            const item = result.products[pIdx];
            let swatchPreviewUrl: string | undefined;
            let swatchBlob: Blob | undefined;
            let swatchFingerprint: string | undefined;
            let swatchPixelRect: { x: number; y: number; width: number; height: number } | undefined;

            if (item.swatchBox) {
              const cropped = await cropNormalizedRegionFromCanvas(tempCanvas, item.swatchBox, 960);
              swatchPreviewUrl = cropped.previewDataUrl;
              swatchBlob = cropped.blob;
              swatchFingerprint = await computeFileFingerprint(cropped.blob);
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
              const croppedRoom = await cropNormalizedRegionFromCanvas(
                tempCanvas,
                item.roomPreviewBox,
                1100
              );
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
              included: true,
              pageContentKind: contentClass.kind,
              swatchPreviewUrl,
              swatchBlob,
              swatchFingerprint,
              swatchPixelRect,
              roomPreviewUrl,
              roomBlob,
              status: 'staged',
            });
          }

          // Stream newly extracted items immediately so the user sees live progress on large catalogues
          if (result.products.length > 0) {
            setStagedItems((prev) => {
              const pageChunk = newlyExtracted.slice(newlyExtracted.length - result.products.length);
              return [...pageChunk, ...prev];
            });
          }
        } catch (pageErr) {
          if (controller.signal.aborted) throw pageErr;
          const msg = classifyPdfError(pageErr);
          pageErrors.push({ page: pageNum, message: msg });
          setFailedPages((prev) => Array.from(new Set([...prev, pageNum])));
          // Abort whole batch immediately on auth / API key failures
          if (/401|403|api key|sign in|unauthorized/i.test(msg)) {
            throw pageErr;
          }
        } finally {
          // Immediately free mobile/desktop canvas RAM after each page!
          releaseCanvasMemory(tempCanvas);
          tempCanvas = null;
        }
      }

      if (canvasBoxes.length > 0) {
        onApplyGeminiCrops(canvasBoxes);
      }

      setProgressPct(100);
      onStageUpdate?.('page-rendering', {
        status: 'done',
        detail: `Rendered ${pageNumbers.length} page(s)`,
        percent: 100,
      });
      onStageUpdate?.('gemini-extraction', {
        status: pageErrors.length > 0 ? 'warning' : 'done',
        detail: `${newlyExtracted.length} design(s) across ${pageNumbers.length - pageErrors.length}/${pageNumbers.length} page(s)`,
        percent: 100,
      });
      onStageUpdate?.('image-cropping', {
        status: canvasBoxes.length > 0 ? 'done' : 'idle',
        detail: `${canvasBoxes.length} crop region(s) extracted`,
        percent: 100,
      });

      if (pageErrors.length > 0) {
        setErrorBanner(
          `${pageErrors.length} page(s) failed (${pageErrors.map((e) => `P${e.page}`).join(', ')}): ${pageErrors[0].message}`
        );
      }

      if (newlyExtracted.length === 0) {
        const msg = `Gemini analyzed ${pageNumbers.length} page(s) and found no distinct product swatches (e.g. cover/index pages).`;
        setLastRunSummary(msg);
        onToast(msg);
      } else {
        const scannedNote =
          scannedCount > 0 ? ` (including ${scannedCount} scanned/image-only page(s))` : '';
        const msg = `Extracted ${newlyExtracted.length} design draft(s) across ${pageNumbers.length} page(s)${scannedNote}. Review duplicates & missing prices below before saving.`;
        setLastRunSummary(msg);
        onToast(msg);

        const shouldAutoSync = forceAutoPublish ?? autoPopulateAfterParse;
        if (shouldAutoSync) {
          // If publishing rights are confirmed, auto-publish priced products directly to the web app;
          // otherwise save cleanly as drafts so extracted products are preserved in Firestore.
          await populateFirestore(newlyExtracted, Boolean(rightsConfirmed));
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorBanner(
          `Extraction cancelled after extracting ${newlyExtracted.length} design(s).`
        );
        onStageUpdate?.('gemini-extraction', { status: 'cancelled', detail: 'Cancelled by user' });
        onToast('Gemini extraction cancelled.');
      } else {
        const msg = extractFriendlyErrorMessage(err);
        setErrorBanner(msg);
        onStageUpdate?.('gemini-extraction', { status: 'error', detail: msg });
        onToast(`Gemini parsing failed: ${msg}`);
      }
    } finally {
      parseAbortRef.current = null;
      setParsing(false);
    }
  };

  // Automatically start Gemini extraction when a newly uploaded PDF triggers auto-extract mode
  useEffect(() => {
    if (!autoExtractTrigger || autoExtractTrigger.pages.length === 0) return;
    if (lastTriggeredRunIdRef.current === autoExtractTrigger.runId) return;
    lastTriggeredRunIdRef.current = autoExtractTrigger.runId;
    void handleRunGeminiParse(autoExtractTrigger.pages, autoExtractTrigger.autoPublish);
  }, [autoExtractTrigger]);

  const pendingIncludedItems = stagedItems.filter(
    (it) => it.included && (it.status === 'staged' || it.status === 'error')
  );

  return (
    <div className="bg-white rounded-3xl p-4 sm:p-5 border border-[#C5A574]/60 shadow-[0_6px_24px_rgba(140,109,63,0.06)] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F] inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            Gemini Multimodal PDF Extraction · Single Page, Range &amp; Full Catalogue
          </p>
          <h4 className="font-display text-base font-semibold text-[#292929]">
            Auto-Extract Multi-Design Swatches, Room Previews &amp; Specs
          </h4>
          <p className="text-xs text-[#292929]/65 max-w-2xl">
            Works on selectable-text, hybrid, and scanned/image-only PDFs. Detects multiple designs per page
            without inventing missing prices or specs, flags duplicates, and uploads approved images permanently
            to Firebase Cloud Storage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={parsing || populating}
            onClick={() => void handleRunGeminiParse([activePageNum])}
            className="h-9 px-3.5 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] border border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Wand2 className="w-3.5 h-3.5 text-[#8C6D3F]" />
            Page {activePageNum}
          </button>
          <button
            type="button"
            disabled={parsing || populating || selectedPageNumbers.length === 0}
            onClick={() => void handleRunGeminiParse(selectedPageNumbers)}
            className="h-9 px-3.5 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] border border-[#E8E2D8] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#8C6D3F]" />
            Selected ({selectedPageNumbers.length})
          </button>
          <button
            type="button"
            disabled={parsing || populating || totalPages === 0}
            onClick={() =>
              void handleRunGeminiParse(Array.from({ length: totalPages }, (_, i) => i + 1))
            }
            className="h-9 px-3.5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#C5A574]" />
            Complete Catalogue (1–{totalPages})
          </button>
          {(parsing || populating) && (
            <button
              type="button"
              onClick={handleCancelActiveJob}
              className="h-9 px-3 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <StopCircle className="w-3.5 h-3.5" />
              Cancel
            </button>
          )}
        </div>
      </div>

      {/* Custom Page Range & Batch Configuration Bar */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3.5 text-xs">
        <div className="md:col-span-4 space-y-1">
          <label
            htmlFor="gemini-page-range-input"
            className="block text-[11px] font-semibold text-[#292929]/75"
          >
            Page Range (e.g. 1-20, 31-120, 5, all)
          </label>
          <div className="flex gap-1.5">
            <input
              id="gemini-page-range-input"
              type="text"
              value={customRangeInput}
              onChange={(e) => setCustomRangeInput(e.target.value)}
              placeholder={`1-${Math.min(20, Math.max(1, totalPages))} or all`}
              className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-[#292929]/15 bg-white text-xs"
            />
            <button
              type="button"
              disabled={parsing || populating || parsedCustomRange.pages.length === 0}
              onClick={() => void handleRunGeminiParse(parsedCustomRange.pages)}
              className="h-9 px-3 rounded-xl bg-[#292929] text-white text-xs font-semibold shrink-0 cursor-pointer disabled:opacity-50"
            >
              Extract ({parsedCustomRange.pages.length})
            </button>
          </div>
          <p className="text-[10px] text-[#292929]/55">
            {parsedCustomRange.summary}
            {parsedCustomRange.invalidTokens.length > 0
              ? ` · Ignored: ${parsedCustomRange.invalidTokens.join(', ')}`
              : ''}
          </p>
        </div>

        <div className="md:col-span-3 space-y-1">
          <label
            htmlFor="gemini-default-price"
            className="block text-[11px] font-semibold text-[#292929]/75"
          >
            Optional Fallback Price (₹)
          </label>
          <input
            id="gemini-default-price"
            type="number"
            min={0}
            value={defaultSellingPrice}
            onChange={(e) => setDefaultSellingPrice(e.target.value)}
            placeholder="Blank = never invent price"
            className="w-full h-9 px-3 rounded-xl border border-[#292929]/15 bg-white text-xs tabular-nums"
          />
          <p className="text-[10px] text-[#292929]/55">Leave blank to keep unprinted prices as drafts.</p>
        </div>

        <label className="md:col-span-3 flex items-start gap-2 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={rightsConfirmed}
            onChange={(e) => setRightsConfirmed(e.target.checked)}
            className="w-4 h-4 mt-0.5 accent-[#C5A574]"
          />
          <span className="text-[11px] leading-snug text-[#292929]/80">
            <strong className="text-[#292929]">Publishing Rights Confirmed:</strong> Authorized to store &amp;
            publish extracted designs to Firestore.
          </span>
        </label>

        <label className="md:col-span-2 flex items-start gap-2 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={autoPopulateAfterParse}
            onChange={(e) => setAutoPopulateAfterParse(e.target.checked)}
            className="w-4 h-4 mt-0.5 accent-[#C5A574]"
          />
          <span className="text-[11px] leading-snug text-[#292929]/80">
            <strong className="text-[#292929]">Auto-Publish:</strong> Push immediately after parse.
          </span>
        </label>
      </div>

      {/* Live Progress Bar */}
      {(parsing || populating) && (
        <div className="rounded-2xl bg-[#FAF8F2] border border-[#C5A574]/50 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#292929]">
            <span className="inline-flex items-center gap-2 min-w-0">
              <Loader2 className="w-4 h-4 animate-spin text-[#8C6D3F] shrink-0" />
              <span className="truncate">{progressText || 'Processing...'}</span>
            </span>
            <span className="tabular-nums text-[#8C6D3F] font-semibold shrink-0">{progressPct}%</span>
          </div>
          <div className="h-2 rounded-full bg-[#E8E2D8] overflow-hidden">
            <div
              className="h-full bg-[#C5A574] transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(4, progressPct))}%` }}
            />
          </div>
        </div>
      )}

      {/* Honest Error Banner + Retry Failed Pages */}
      {errorBanner && (
        <div
          role="alert"
          className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2 flex-1 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span>{errorBanner}</span>
          </div>
          {failedPages.length > 0 && !parsing && (
            <button
              type="button"
              onClick={() => void handleRunGeminiParse(failedPages)}
              className="h-8 px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              Retry Failed ({failedPages.length})
            </button>
          )}
        </div>
      )}

      {/* Success Summary Banner + Quick Storefront / Product Links */}
      {lastRunSummary && !errorBanner && !parsing && !populating && (
        <div className="rounded-2xl bg-emerald-50/80 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>{lastRunSummary}</span>
          </div>
          {lastPublishedCount > 0 && (onOpenProducts || onOpenStorefront) && (
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenProducts && (
                <button
                  type="button"
                  onClick={onOpenProducts}
                  className="h-8 px-3 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 text-[11px] font-semibold cursor-pointer"
                >
                  View in Product Manager
                </button>
              )}
              {onOpenStorefront && (
                <button
                  type="button"
                  onClick={onOpenStorefront}
                  className="h-8 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                >
                  Open Web App Storefront
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Extracted Products Review, Duplicate Detection & Firestore Sync Queue */}
      {stagedItems.length > 0 && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E8E2D8] pt-3">
            <div>
              <h5 className="font-display text-sm font-semibold text-[#292929] flex items-center gap-2 flex-wrap">
                <span>Extracted Product Drafts ({stagedItems.length})</span>
                {duplicateCount > 0 && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-amber-100 text-amber-900 inline-flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />
                    {duplicateCount} Duplicate{duplicateCount === 1 ? '' : 's'} Flagged
                  </span>
                )}
              </h5>
              <p className="text-[11px] text-[#292929]/60">
                Manually review each design, verify SKUs/prices/dimensions, and approve for Firebase Cloud
                Storage + Firestore.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={populating || parsing || pendingIncludedItems.length === 0}
                onClick={() => void populateFirestore(pendingIncludedItems, false)}
                className="h-9 px-3.5 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] border border-[#E8E2D8] text-[#292929] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#8C6D3F]" />
                Save Drafts ({pendingIncludedItems.length})
              </button>
              <button
                type="button"
                disabled={populating || parsing || pendingIncludedItems.length === 0}
                onClick={() => void populateFirestore(pendingIncludedItems, true)}
                className="h-9 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {populating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C5A574]" />
                ) : (
                  <Database className="w-3.5 h-3.5 text-[#C5A574]" />
                )}
                Approve &amp; Publish ({pendingIncludedItems.length})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 max-h-[480px] overflow-y-auto pr-1">
            {stagedItems.map((item) => {
              const dup = duplicateMap[item.localId];
              return (
                <div
                  key={item.localId}
                  className={`rounded-2xl p-3 border transition-colors flex gap-3 ${
                    item.status === 'published'
                      ? 'border-emerald-300 bg-emerald-50/40'
                      : item.status === 'error'
                        ? 'border-red-300 bg-red-50/40'
                        : dup?.isDuplicate
                          ? 'border-amber-300 bg-amber-50/40'
                          : 'border-[#E8E2D8] bg-[#FAF8F2]/60'
                  }`}
                >
                  {/* Selection Checkbox + Cropped Swatch / Room Thumbnails */}
                  <div className="flex flex-col gap-1.5 shrink-0 items-center">
                    <button
                      type="button"
                      onClick={() => updateItem(item.localId, { included: !item.included })}
                      aria-label={`Include ${item.name || item.code}`}
                      className="self-start text-[#292929] cursor-pointer"
                    >
                      {item.included ? (
                        <CheckSquare className="w-4 h-4 text-[#8C6D3F]" />
                      ) : (
                        <Square className="w-4 h-4 text-[#292929]/35" />
                      )}
                    </button>
                    <div className="w-20 h-20 rounded-xl overflow-hidden border border-[#E8E2D8] bg-white flex items-center justify-center">
                      {item.swatchPreviewUrl ? (
                        <img
                          src={item.swatchPreviewUrl}
                          alt={item.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] text-[#292929]/45 px-1 text-center">
                          No swatch crop
                        </span>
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
                        {item.pageContentKind === 'scanned-image' && (
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[#EDE6DB] text-[#292929]/80">
                            Scanned Vision
                          </span>
                        )}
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

                    {dup?.isDuplicate && (
                      <div className="rounded-lg bg-amber-100/80 border border-amber-300 px-2 py-1 text-[10px] text-amber-950 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                        <span>Duplicate detected: {dup.reasons.join(' · ')}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        value={item.code}
                        onChange={(e) =>
                          updateItem(item.localId, { code: e.target.value.toUpperCase() })
                        }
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
                        value={item.dimensions}
                        onChange={(e) => updateItem(item.localId, { dimensions: e.target.value })}
                        placeholder="Dimensions"
                        aria-label="Dimensions"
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
                        placeholder={defaultSellingPrice ? `₹${defaultSellingPrice}` : 'Unprinted'}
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
                      {[item.brand, item.material, item.color].filter(Boolean).join(' · ')}
                      {item.statusNote ? ` — ${item.statusNote}` : ''}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
