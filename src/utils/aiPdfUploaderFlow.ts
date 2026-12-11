import { CatalogueDocument, PriceUnit } from '../types';
import { getSkuPrefixForCategory } from './catalogueImportEngine';
import { PdfPipelineStageKey, PdfPipelineStageState, PdfStageStatus } from './pdfProcessingEngine';

export const AUTO_CREATE_CATALOGUE_OPTION = '__auto_create_from_pdf__';
export const MAX_AUTO_EXTRACT_PAGES_ON_UPLOAD = 15;

export interface DerivedCatalogueIdentity {
  id: string;
  title: string;
  skuPrefix: string;
  collectionName: string;
  year: string;
}

/**
 * Derives a clean, Firestore-rule-compliant CatalogueDocument identity from an uploaded PDF filename.
 * Ensures the ID matches firestore.rules isValidId() (`^[a-zA-Z0-9_-]{2,80}$`) and title is 2..140 chars.
 */
export function deriveCatalogueFromPdfFilename(
  fileName: string,
  categoryId: string,
  nowMs: number = Date.now(),
  existingIds: string[] = []
): DerivedCatalogueIdentity {
  const withoutExt = (fileName || '')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-zA-Z0-9\s.&()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTitle = withoutExt.length >= 2 ? withoutExt : 'Uploaded Product Catalogue';
  const title = rawTitle
    .split(' ')
    .map((word) => {
      if (!word) return '';
      if (/^[A-Z0-9]{2,6}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ')
    .slice(0, 120)
    .trim();

  const yearMatch = /\b(20\d{2})\b/.exec(title);
  const year = yearMatch ? yearMatch[1] : String(new Date(nowMs).getFullYear());

  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 38);

  const suffix = String(Math.abs(Math.floor(nowMs)) % 1000000).padStart(6, '0');
  let candidateId = `cat-${slug || 'pdf'}-${suffix}`.slice(0, 64);

  const existingSet = new Set(existingIds);
  let attempt = 1;
  while (existingSet.has(candidateId)) {
    candidateId = `cat-${slug || 'pdf'}-${suffix}-${attempt}`.slice(0, 64);
    attempt += 1;
  }

  return {
    id: candidateId,
    title,
    skuPrefix: getSkuPrefixForCategory(categoryId || 'wallpaper'),
    collectionName: `${title.slice(0, 80)} Edition`.slice(0, 120),
    year,
  };
}

export interface BuildUploadedPdfCatalogueParams {
  existingCatalogue?: CatalogueDocument;
  fileName: string;
  categoryId: string;
  storagePath: string;
  pageCount: number;
  productCount?: number;
  rightsConfirmed: boolean;
  defaultSellingPrice?: number | null;
  defaultUnit?: PriceUnit;
  nowMs?: number;
  existingIds?: string[];
}

/**
 * Builds or updates a CatalogueDocument record linking the permanently uploaded Firebase Storage PDF
 * (`sourcePdfStoragePath`) and actual page count, while keeping supplier PDFs private by default
 * (`isPublicPdf: false`) and never fabricating prices.
 */
export function buildUploadedPdfCatalogueDoc(
  params: BuildUploadedPdfCatalogueParams
): CatalogueDocument {
  const nowMs = params.nowMs ?? Date.now();
  const safePageCount = Math.max(0, Math.min(2000, Math.floor(params.pageCount || 0)));
  const cleanStoragePath = (params.storagePath || '').trim().slice(0, 400);
  const explicitPrice =
    typeof params.defaultSellingPrice === 'number' &&
    Number.isFinite(params.defaultSellingPrice) &&
    params.defaultSellingPrice > 0
      ? Math.min(10_000_000, params.defaultSellingPrice)
      : undefined;

  if (params.existingCatalogue) {
    return {
      ...params.existingCatalogue,
      categoryId: params.existingCatalogue.categoryId || params.categoryId || 'wallpaper',
      sourcePdfStoragePath: cleanStoragePath || params.existingCatalogue.sourcePdfStoragePath,
      pageCount: safePageCount > 0 ? safePageCount : params.existingCatalogue.pageCount || 0,
      productCount:
        typeof params.productCount === 'number'
          ? Math.max(0, Math.min(50_000, Math.round(params.productCount)))
          : params.existingCatalogue.productCount,
      rightsConfirmed: Boolean(params.existingCatalogue.rightsConfirmed || params.rightsConfirmed),
      defaultSellingPrice: explicitPrice ?? params.existingCatalogue.defaultSellingPrice,
      updatedAt: new Date(nowMs).toISOString(),
    };
  }

  const derived = deriveCatalogueFromPdfFilename(
    params.fileName,
    params.categoryId,
    nowMs,
    params.existingIds
  );

  return {
    id: derived.id,
    title: derived.title,
    categoryId: params.categoryId || 'wallpaper',
    collectionName: derived.collectionName,
    year: derived.year,
    skuPrefix: derived.skuPrefix,
    sourcePdfStoragePath: cleanStoragePath || undefined,
    pageCount: safePageCount,
    productCount: typeof params.productCount === 'number' ? Math.max(0, Math.round(params.productCount)) : 0,
    published: false,
    isPublicPdf: false,
    rightsConfirmed: Boolean(params.rightsConfirmed),
    status: 'draft',
    defaultUnit: params.defaultUnit || 'per roll',
    ...(explicitPrice !== undefined ? { defaultSellingPrice: explicitPrice } : {}),
    isDemoData: false,
    createdAt: new Date(nowMs).toISOString().slice(0, 10),
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export interface AutoUploadExtractionPlan {
  shouldAutoExtract: boolean;
  pages: number[];
  shouldAutoPublish: boolean;
  reason: string;
}

/**
 * Computes the safe automatic extraction plan right after a PDF finishes loading.
 * - Limits automatic first-pass extraction to MAX_AUTO_EXTRACT_PAGES_ON_UPLOAD pages so 200-page
 *   catalogues never accidentally trigger runaway API calls on drop.
 * - Never auto-publishes live products unless publishing rights are explicitly confirmed.
 */
export function resolveAutoUploadExtractionPlan(params: {
  totalPages: number;
  autoExtractEnabled: boolean;
  autoPublishRequested: boolean;
  rightsConfirmed: boolean;
  maxAutoPages?: number;
}): AutoUploadExtractionPlan {
  const safeTotal = Math.max(0, Math.floor(params.totalPages));
  const limit = Math.max(1, Math.floor(params.maxAutoPages ?? MAX_AUTO_EXTRACT_PAGES_ON_UPLOAD));

  if (!params.autoExtractEnabled || safeTotal === 0) {
    return {
      shouldAutoExtract: false,
      pages: [],
      shouldAutoPublish: false,
      reason: 'Manual extraction mode selected.',
    };
  }

  const count = Math.min(safeTotal, limit);
  const pages = Array.from({ length: count }, (_, idx) => idx + 1);
  const shouldAutoPublish = Boolean(params.autoPublishRequested && params.rightsConfirmed);

  const pageLabel =
    safeTotal > limit
      ? `first ${limit} of ${safeTotal} pages`
      : count === 1
        ? 'Page 1'
        : `all ${count} pages`;

  const reason = shouldAutoPublish
    ? `Auto-extracting ${pageLabel} with Gemini AI and adding priced products directly to the web app.`
    : `Auto-extracting ${pageLabel} with Gemini AI for review before publishing.`;

  return {
    shouldAutoExtract: true,
    pages,
    shouldAutoPublish,
    reason,
  };
}

export interface ThreeStepWorkflowStep {
  stepNumber: 1 | 2 | 3;
  title: string;
  status: PdfStageStatus;
  summary: string;
}

/**
 * Summarizes the 7 internal PDF pipeline stages + cloud upload + published product counts
 * into a clean 3-step user-facing status bar:
 * 1) PDF -> Firebase Storage
 * 2) AI Product Extraction
 * 3) Products Added to Web App
 */
export function computeAiUploaderWorkflowStatus(params: {
  pdfStorageStatus: 'idle' | 'uploading' | 'uploaded-cloud' | 'staging-local' | 'cancelled' | 'error';
  pdfStoragePath?: string;
  pdfUploadPercent: number;
  catalogueLinkedInFirestore: boolean;
  pipelineStages: Record<PdfPipelineStageKey, PdfPipelineStageState>;
  publishedProductCount: number;
  savedDraftCount: number;
}): ThreeStepWorkflowStep[] {
  let step1Status: PdfStageStatus = 'idle';
  let step1Summary = 'Drop or select a product PDF to archive in Firebase Storage.';

  if (params.pdfStorageStatus === 'uploading') {
    step1Status = 'active';
    step1Summary = `Uploading PDF to Firebase Storage (${params.pdfUploadPercent}%)...`;
  } else if (params.pdfStorageStatus === 'uploaded-cloud') {
    step1Status = 'done';
    step1Summary = params.catalogueLinkedInFirestore
      ? `Saved in Cloud Storage & linked to catalogue (${params.pdfStoragePath || 'private-catalogues'})`
      : `Saved in Cloud Storage (${params.pdfStoragePath || 'private-catalogues'})`;
  } else if (params.pdfStorageStatus === 'staging-local') {
    step1Status = 'warning';
    step1Summary = 'Loaded locally — click Retry Cloud Upload to save PDF in Firebase Storage.';
  } else if (params.pdfStorageStatus === 'cancelled') {
    step1Status = 'cancelled';
    step1Summary = 'Cloud Storage upload cancelled (local preview active).';
  } else if (params.pdfStorageStatus === 'error') {
    step1Status = 'error';
    step1Summary = 'PDF upload to Cloud Storage failed — retry after checking Storage rules.';
  }

  const aiStage = params.pipelineStages['gemini-extraction'];
  const cropStage = params.pipelineStages['image-cropping'];
  let step2Status: PdfStageStatus = aiStage.status;
  let step2Summary = aiStage.detail;

  if (aiStage.status === 'idle' && params.pipelineStages['pdf-loading'].status === 'active') {
    step2Status = 'active';
    step2Summary = 'Reading PDF pages before AI extraction...';
  } else if (aiStage.status === 'done' && cropStage.status === 'active') {
    step2Status = 'active';
    step2Summary = cropStage.detail;
  }

  const dbStage = params.pipelineStages['firestore-draft-creation'];
  let step3Status: PdfStageStatus = 'idle';
  let step3Summary = 'Extracted products will be added to your web app here.';

  if (dbStage.status === 'active') {
    step3Status = 'active';
    step3Summary = dbStage.detail;
  } else if (params.publishedProductCount > 0) {
    step3Status = 'done';
    step3Summary =
      params.savedDraftCount > 0
        ? `${params.publishedProductCount} product(s) live in web app · ${params.savedDraftCount} draft(s) in review`
        : `${params.publishedProductCount} product(s) live in your web app!`;
  } else if (params.savedDraftCount > 0) {
    step3Status = 'warning';
    step3Summary = `${params.savedDraftCount} product draft(s) saved — add prices & confirm rights to publish live.`;
  } else if (dbStage.status === 'error') {
    step3Status = 'error';
    step3Summary = dbStage.detail;
  }

  return [
    { stepNumber: 1, title: 'PDF to Cloud Storage', status: step1Status, summary: step1Summary },
    { stepNumber: 2, title: 'AI Product Extraction', status: step2Status, summary: step2Summary },
    { stepNumber: 3, title: 'Products in Web App', status: step3Status, summary: step3Summary },
  ];
}
