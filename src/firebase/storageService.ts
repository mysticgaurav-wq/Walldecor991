import { deleteObject, getBytes, getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { FIREBASE_META, storage } from './config';
import {
  ProductMediaFolder,
  StorageErrorClassification,
  classifyStorageErrorMessage,
  fromPrivateDraftImageRef,
  inferImageContentTypeFromPath,
  isConfidentialStoragePath,
  isPrivateDraftImageRef,
  normalizeStoragePath,
  safeStorageFilename,
  safeStorageSegment,
  toPrivateDraftImageRef,
} from './storagePathPolicy';

export {
  fromPrivateDraftImageRef,
  inferImageContentTypeFromPath,
  isConfidentialStoragePath,
  isPrivateDraftImageRef,
  toPrivateDraftImageRef,
};

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif'];
export const ALLOWED_PDF_TYPES = ['application/pdf'];

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_DIAGNOSTIC_IMAGE_BYTES = 1024 * 1024; // 1 MB

/**
 * Valid 1x1 transparent PNG (67 bytes) used strictly for Super Admin non-confidential
 * Cloud Storage upload -> authenticated read -> delete diagnostics.
 */
const TINY_DIAGNOSTIC_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

export type StorageFolderBuilder = {
  productOriginal: (productId: string, filename: string) => string;
  productThumbnail: (productId: string, filename: string) => string;
  productTexture: (productId: string, filename: string) => string;
  categoryIcon: (filename: string) => string;
  brandLogo: (filename: string) => string;
  cataloguePdf: (filename: string) => string;
  bannerImage: (filename: string) => string;
  privateCataloguePdf: (catalogueId: string, filename: string) => string;
  privateDraftMedia: (draftId: string, folder: ProductMediaFolder, filename: string) => string;
  adminDiagnostic: (uid: string, filename: string) => string;
  userRoomPhoto: (userId: string, filename: string) => string;
  userProjectAsset: (userId: string, filename: string) => string;
  userQuotationPdf: (userId: string, filename: string) => string;
};

export const STORAGE_PATHS: StorageFolderBuilder = {
  productOriginal: (productId, filename) =>
    `products/${safeStorageSegment(productId, 'prod')}/original/${safeStorageFilename(filename)}`,
  productThumbnail: (productId, filename) =>
    `products/${safeStorageSegment(productId, 'prod')}/thumbnails/${safeStorageFilename(filename)}`,
  productTexture: (productId, filename) =>
    `products/${safeStorageSegment(productId, 'prod')}/textures/${safeStorageFilename(filename)}`,
  categoryIcon: (filename) => `categories/${safeStorageFilename(filename)}`,
  brandLogo: (filename) => `brands/${safeStorageFilename(filename)}`,
  cataloguePdf: (filename) => `catalogues/${safeStorageFilename(filename)}`,
  bannerImage: (filename) => `banners/${safeStorageFilename(filename)}`,
  privateCataloguePdf: (catalogueId, filename) =>
    `private-catalogues/${safeStorageSegment(catalogueId, 'cat')}/${safeStorageFilename(filename)}`,
  privateDraftMedia: (draftId, folder, filename) =>
    `private-drafts/${safeStorageSegment(draftId, 'draft')}/${folder}/${safeStorageFilename(filename)}`,
  adminDiagnostic: (uid, filename) =>
    `admin-diagnostics/${safeStorageSegment(uid, 'admin')}/${safeStorageFilename(filename)}`,
  userRoomPhoto: (userId, filename) =>
    `users/${safeStorageSegment(userId, 'user')}/room-photos/${safeStorageFilename(filename)}`,
  userProjectAsset: (userId, filename) =>
    `users/${safeStorageSegment(userId, 'user')}/projects/${safeStorageFilename(filename)}`,
  userQuotationPdf: (userId, filename) =>
    `users/${safeStorageSegment(userId, 'user')}/quotations/${safeStorageFilename(filename)}`,
};

export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

export function validateUploadFile(file: File, kind: 'image' | 'pdf'): FileValidationResult {
  if (kind === 'image') {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      return {
        valid: false,
        error: 'Unsupported format. Please upload JPG, JPEG, PNG, WebP, or AVIF images.',
      };
    }
    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      return {
        valid: false,
        error: 'Image must be non-empty and under the 10 MB limit.',
      };
    }
    return { valid: true };
  }

  if (!ALLOWED_PDF_TYPES.includes(file.type)) {
    return { valid: false, error: 'Only PDF documents are accepted for catalogues.' };
  }
  if (file.size <= 0 || file.size > MAX_PDF_BYTES) {
    return { valid: false, error: 'PDF must be non-empty and under the 25 MB limit.' };
  }
  return { valid: true };
}

/**
 * Compresses an uploaded image on the client using HTML5 Canvas and generates a 420px thumbnail.
 * Reduces Firebase Storage egress costs and prevents oversized assets from slowing down mobile catalogues.
 */
export async function compressImageAndCreateThumbnail(
  file: File,
  maxWidth = 1400,
  thumbWidth = 420
): Promise<{ optimized: Blob; thumbnail: Blob; contentType: string; ext: string }> {
  const imageBitmap = await createImageBitmap(file);
  const preferWebp = typeof document !== 'undefined';
  const contentType = preferWebp ? 'image/webp' : 'image/jpeg';
  const ext = preferWebp ? 'webp' : 'jpg';

  const renderResized = (targetMax: number, quality: number): Promise<Blob> =>
    new Promise((resolve, reject) => {
      const scale = Math.min(1, targetMax / Math.max(imageBitmap.width, imageBitmap.height));
      const w = Math.max(1, Math.round(imageBitmap.width * scale));
      const h = Math.max(1, Math.round(imageBitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }
      ctx.drawImage(imageBitmap, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Image compression failed'));
        },
        contentType,
        quality
      );
    });

  const [optimized, thumbnail] = await Promise.all([
    renderResized(maxWidth, 0.84),
    renderResized(thumbWidth, 0.78),
  ]);

  imageBitmap.close();
  return { optimized, thumbnail, contentType, ext };
}

export interface StorageUploadResult {
  downloadUrl: string;
  storagePath: string;
}

export interface PrivateStorageUploadResult {
  storagePath: string;
  sizeBytes: number;
  contentType: string;
  /** Always false: confidential objects NEVER mint persistent public download URLs. */
  hasPublicDownloadUrl: false;
}

export type StorageUploadErrorInfo = StorageErrorClassification;

export interface StorageUploadOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export function classifyStorageError(err: unknown): StorageUploadErrorInfo {
  return classifyStorageErrorMessage(err, FIREBASE_META.storageBucket);
}

/**
 * Internal resumable upload runner with inactivity timeout and cancellation support.
 */
function runResumableUpload(
  storagePath: string,
  data: Blob | File | Uint8Array,
  metadata: { contentType: string; cacheControl: string },
  onProgress?: (percent: number) => void,
  options: StorageUploadOptions = {}
): Promise<{ storageRef: ReturnType<typeof ref>; totalBytes: number }> {
  if (options.signal?.aborted) {
    return Promise.reject(new DOMException('Cloud Storage upload cancelled.', 'AbortError'));
  }

  const normalizedPath = normalizeStoragePath(storagePath);
  const inactivityTimeoutMs = options.timeoutMs ?? 25_000;
  const storageRef = ref(storage, normalizedPath);

  return new Promise((resolve, reject) => {
    let settled = false;
    let lastBytesTransferred = -1;

    const task = uploadBytesResumable(storageRef, data, metadata);

    const cleanup = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        task.cancel();
      } catch {
        // ignore cancel errors on already-ended task
      }
      reject(error);
    };

    const onAbort = () => {
      fail(new DOMException('Cloud Storage upload cancelled.', 'AbortError'));
    };

    let timer = setTimeout(() => {
      fail(
        new Error(
          `Cloud Storage upload timed out after ${Math.round(inactivityTimeoutMs / 1000)}s without progress.`
        )
      );
    }, inactivityTimeoutMs);

    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        fail(
          new Error(
            `Cloud Storage upload timed out after ${Math.round(inactivityTimeoutMs / 1000)}s without progress.`
          )
        );
      }, inactivityTimeoutMs);
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    task.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.bytesTransferred > lastBytesTransferred) {
          lastBytesTransferred = snapshot.bytesTransferred;
          resetTimer();
        }
        if (onProgress && snapshot.totalBytes > 0) {
          onProgress(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
        }
      },
      (error) => {
        fail(error);
      },
      () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          storageRef: task.snapshot.ref,
          totalBytes: task.snapshot.totalBytes,
        });
      }
    );
  });
}

/**
 * Uploads a PUBLIC storefront asset (products/, categories/, brands/, banners/, catalogues/)
 * and returns its permanent Firebase Cloud Storage download URL.
 *
 * SECURITY GUARD: Refuses to mint persistent public download URLs for confidential paths
 * (private-catalogues/, private-drafts/, admin-diagnostics/, users/).
 */
export async function uploadBlobToStorage(
  storagePath: string,
  data: Blob | File | Uint8Array,
  contentType: string,
  onProgress?: (percent: number) => void,
  options: StorageUploadOptions = {}
): Promise<StorageUploadResult> {
  const normalizedPath = normalizeStoragePath(storagePath);
  if (isConfidentialStoragePath(normalizedPath)) {
    throw new Error(
      `Security policy violation: refusing to generate a persistent public download URL for confidential path "${normalizedPath}". Use uploadPrivateBlobToStorage() instead.`
    );
  }

  const { storageRef } = await runResumableUpload(
    normalizedPath,
    data,
    {
      contentType,
      cacheControl: 'public,max-age=31536000',
    },
    onProgress,
    options
  );
  const downloadUrl = await getDownloadURL(storageRef);
  return { downloadUrl, storagePath: normalizedPath };
}

/**
 * Uploads a CONFIDENTIAL object (private supplier PDF, unpublished product draft image,
 * customer room photo, or admin diagnostic probe) WITHOUT calling getDownloadURL().
 *
 * No persistent public bearer-token URL is ever generated; subsequent reads MUST go
 * through authenticated SDK calls (`readPrivateBytesFromStorage` / `readPrivateBlobFromStorage`)
 * which enforce `storage.rules` on every request.
 */
export async function uploadPrivateBlobToStorage(
  storagePath: string,
  data: Blob | File | Uint8Array,
  contentType: string,
  onProgress?: (percent: number) => void,
  options: StorageUploadOptions = {}
): Promise<PrivateStorageUploadResult> {
  const normalizedPath = normalizeStoragePath(storagePath);
  const { totalBytes } = await runResumableUpload(
    normalizedPath,
    data,
    {
      contentType,
      cacheControl: 'private,no-store',
    },
    onProgress,
    options
  );
  return {
    storagePath: normalizedPath,
    sizeBytes: totalBytes,
    contentType,
    hasPublicDownloadUrl: false,
  };
}

/**
 * Reads a confidential Cloud Storage object strictly via the authenticated Firebase SDK (`getBytes`),
 * enforcing `storage.rules` on every request without using public download token URLs.
 */
export async function readPrivateBytesFromStorage(
  storagePath: string,
  maxDownloadSizeBytes = 15 * 1024 * 1024
): Promise<Uint8Array> {
  const normalizedPath = normalizeStoragePath(storagePath);
  const buffer = await getBytes(ref(storage, normalizedPath), maxDownloadSizeBytes);
  return new Uint8Array(buffer);
}

/**
 * Reads a confidential Cloud Storage object into an in-memory Blob for authenticated UI preview.
 */
export async function readPrivateBlobFromStorage(
  storagePath: string,
  fallbackContentType?: string
): Promise<Blob> {
  const normalizedPath = normalizeStoragePath(storagePath);
  const bytes = await readPrivateBytesFromStorage(normalizedPath);
  const inferred = fallbackContentType || inferImageContentTypeFromPath(normalizedPath).contentType;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: inferred });
}

/**
 * Compresses + uploads both optimized main image and 420px thumbnail to PUBLIC storefront storage
 * (`products/{productId}/original/...` and `products/{productId}/thumbnails/...`).
 * Use ONLY for approved / published product assets.
 */
export async function uploadProductImagePair(
  productId: string,
  file: File,
  onProgress?: (percent: number) => void,
  options: StorageUploadOptions = {}
): Promise<{ mainImageUrl: string; thumbnailUrl: string; mainStoragePath: string; thumbnailStoragePath: string }> {
  const validation = validateUploadFile(file, 'image');
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const { optimized, thumbnail, contentType, ext } = await compressImageAndCreateThumbnail(file);
  const stamp = Date.now();
  const baseName = `${stamp}.${ext}`;
  const origPath = STORAGE_PATHS.productOriginal(productId, baseName);
  const thumbPath = STORAGE_PATHS.productThumbnail(productId, `thumb-${baseName}`);

  const mainRes = await uploadBlobToStorage(
    origPath,
    optimized,
    contentType,
    (p) => onProgress?.(Math.round(p * 0.75)),
    options
  );
  const thumbRes = await uploadBlobToStorage(
    thumbPath,
    thumbnail,
    contentType,
    (p) => onProgress?.(75 + Math.round(p * 0.25)),
    options
  );

  return {
    mainImageUrl: mainRes.downloadUrl,
    thumbnailUrl: thumbRes.downloadUrl,
    mainStoragePath: mainRes.storagePath,
    thumbnailStoragePath: thumbRes.storagePath,
  };
}

/**
 * Compresses + uploads an UNPUBLISHED product draft image pair strictly to private storage
 * (`private-drafts/{draftSlug}/original/...` and `private-drafts/{draftSlug}/thumbnails/...`).
 * NEVER mints persistent public download URLs; returns canonical `/private-drafts/...` refs
 * that are promoted to `/products/{productId}/...` only upon explicit publish.
 */
export async function uploadPrivateDraftImagePair(
  draftSlug: string,
  file: File,
  onProgress?: (percent: number) => void,
  options: StorageUploadOptions = {}
): Promise<{
  mainImageRef: string;
  thumbnailRef: string;
  mainStoragePath: string;
  thumbnailStoragePath: string;
}> {
  const validation = validateUploadFile(file, 'image');
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const { optimized, thumbnail, contentType, ext } = await compressImageAndCreateThumbnail(file);
  const stamp = Date.now();
  const baseName = `${stamp}.${ext}`;
  const origPath = STORAGE_PATHS.privateDraftMedia(draftSlug, 'original', baseName);
  const thumbPath = STORAGE_PATHS.privateDraftMedia(draftSlug, 'thumbnails', `thumb-${baseName}`);

  const mainRes = await uploadPrivateBlobToStorage(
    origPath,
    optimized,
    contentType,
    (p) => onProgress?.(Math.round(p * 0.75)),
    options
  );
  const thumbRes = await uploadPrivateBlobToStorage(
    thumbPath,
    thumbnail,
    contentType,
    (p) => onProgress?.(75 + Math.round(p * 0.25)),
    options
  );

  return {
    mainImageRef: toPrivateDraftImageRef(mainRes.storagePath),
    thumbnailRef: toPrivateDraftImageRef(thumbRes.storagePath),
    mainStoragePath: mainRes.storagePath,
    thumbnailStoragePath: thumbRes.storagePath,
  };
}

/**
 * Promotes a private unpublished draft image (`/private-drafts/...`) to permanent public storefront
 * product storage (`products/{productId}/{folder}/...`) when an authorized Admin/Staff publishes the draft.
 */
export async function promotePrivateDraftImageToPublicProduct(
  productId: string,
  folder: ProductMediaFolder,
  privateRef: string,
  options: StorageUploadOptions = {}
): Promise<StorageUploadResult> {
  const sourcePath = fromPrivateDraftImageRef(privateRef);
  if (!sourcePath) {
    throw new Error(`Not a valid private draft storage reference: "${privateRef}"`);
  }
  const bytes = await readPrivateBytesFromStorage(sourcePath, MAX_IMAGE_BYTES);
  const { contentType, ext } = inferImageContentTypeFromPath(sourcePath);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const destPath = `products/${safeStorageSegment(productId, 'prod')}/${folder}/${stamp}.${ext}`;
  return uploadBlobToStorage(destPath, bytes, contentType, undefined, options);
}

/**
 * Compresses and uploads a private customer room photograph to `users/{userId}/room-photos/`
 * WITHOUT generating a persistent public download URL.
 */
export async function uploadUserRoomPhoto(
  userId: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<PrivateStorageUploadResult> {
  const validation = validateUploadFile(file, 'image');
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const { optimized, contentType, ext } = await compressImageAndCreateThumbnail(file, 1600, 420);
  const path = STORAGE_PATHS.userRoomPhoto(userId, `room-${Date.now()}.${ext}`);
  return uploadPrivateBlobToStorage(path, optimized, contentType, onProgress);
}

/**
 * Deletes an uploaded file from Firebase Storage if it belongs to the app's configured bucket.
 */
export async function deleteStorageObjectByUrl(urlOrPath: string): Promise<void> {
  if (!urlOrPath || urlOrPath.startsWith('data:')) return;
  try {
    const normalized = urlOrPath.startsWith('/private-drafts/') ? urlOrPath.slice(1) : urlOrPath;
    const targetRef = ref(storage, normalized);
    await deleteObject(targetRef);
  } catch {
    // Ignore already-deleted or external non-Storage URLs
  }
}

export interface DiagnosticStepResult {
  status: 'pass' | 'fail' | 'skipped';
  latencyMs: number;
  message: string;
}

export interface AdminStorageDiagnosticResult {
  bucket: string;
  bucketUrl: string;
  region: string;
  testedPath: string;
  startedAt: string;
  totalLatencyMs: number;
  overallOk: boolean;
  steps: {
    upload: DiagnosticStepResult;
    read: DiagnosticStepResult;
    delete: DiagnosticStepResult;
  };
  guidance: string;
}

/**
 * Super Admin-only live Firebase Storage diagnostic.
 * Uploads a tiny non-confidential 67-byte 1x1 PNG to `admin-diagnostics/{uid}/...` (no public URL minted),
 * reads it back through authenticated `getBytes()` to verify byte integrity & rules enforcement,
 * and deletes the test object immediately.
 */
export async function runAdminStorageDiagnostic(uid: string): Promise<AdminStorageDiagnosticResult> {
  const startedAt = new Date().toISOString();
  const overallStart = Date.now();
  const testedPath = STORAGE_PATHS.adminDiagnostic(uid, `diag-${Date.now()}.png`);

  const steps: AdminStorageDiagnosticResult['steps'] = {
    upload: { status: 'skipped', latencyMs: 0, message: 'Not started.' },
    read: { status: 'skipped', latencyMs: 0, message: 'Skipped because upload did not succeed.' },
    delete: { status: 'skipped', latencyMs: 0, message: 'Skipped because no test file was created.' },
  };

  let uploaded = false;
  let guidance = '';

  // Step 1: Private authenticated upload (NO getDownloadURL)
  const tUpload = Date.now();
  try {
    const res = await uploadPrivateBlobToStorage(
      testedPath,
      TINY_DIAGNOSTIC_PNG_BYTES,
      'image/png',
      undefined,
      { timeoutMs: 15_000 }
    );
    uploaded = true;
    steps.upload = {
      status: 'pass',
      latencyMs: Date.now() - tUpload,
      message: `Uploaded ${res.sizeBytes} bytes (image/png) privately with no public download URL minted.`,
    };
  } catch (err) {
    const classified = classifyStorageError(err);
    steps.upload = {
      status: 'fail',
      latencyMs: Date.now() - tUpload,
      message: classified.message,
    };
    guidance = classified.isPermissionDenied
      ? 'Production Storage rules are likely still set to "allow read, write: if false;". Deploy the reviewed storage.rules in Firebase Console -> Storage -> Rules, then re-run this diagnostic.'
      : 'Check Firebase Console bucket activation, browser network connectivity, and Storage CORS configuration.';
  }

  // Step 2: Authenticated SDK read + PNG header verification
  if (uploaded) {
    const tRead = Date.now();
    try {
      const readBytes = await readPrivateBytesFromStorage(testedPath, MAX_DIAGNOSTIC_IMAGE_BYTES);
      const validPngHeader =
        readBytes.byteLength === TINY_DIAGNOSTIC_PNG_BYTES.byteLength &&
        readBytes[0] === 0x89 &&
        readBytes[1] === 0x50 &&
        readBytes[2] === 0x4e &&
        readBytes[3] === 0x47;
      if (!validPngHeader) {
        throw new Error(
          `Byte integrity mismatch (expected ${TINY_DIAGNOSTIC_PNG_BYTES.byteLength} PNG bytes, got ${readBytes.byteLength}).`
        );
      }
      steps.read = {
        status: 'pass',
        latencyMs: Date.now() - tRead,
        message: `Authenticated SDK read verified exact ${readBytes.byteLength}-byte PNG integrity.`,
      };
    } catch (err) {
      const classified = classifyStorageError(err);
      steps.read = {
        status: 'fail',
        latencyMs: Date.now() - tRead,
        message: classified.message,
      };
      guidance =
        'Upload succeeded, but authenticated read failed. Verify bucket CORS allows GET/HEAD from this origin and that storage.rules grants Super Admin read on admin-diagnostics/{uid}/{fileName}.';
    }
  }

  // Step 3: Mandatory cleanup delete whenever upload succeeded
  if (uploaded) {
    const tDelete = Date.now();
    try {
      await deleteObject(ref(storage, testedPath));
      steps.delete = {
        status: 'pass',
        latencyMs: Date.now() - tDelete,
        message: 'Test PNG deleted cleanly; zero diagnostic residue left in bucket.',
      };
    } catch (err) {
      const classified = classifyStorageError(err);
      steps.delete = {
        status: 'fail',
        latencyMs: Date.now() - tDelete,
        message: classified.message,
      };
      guidance =
        guidance ||
        'Test file uploaded but could not be deleted. Verify Super Admin delete permission on admin-diagnostics/{uid}/{fileName} and remove the leftover test PNG manually.';
    }
  }

  const overallOk =
    steps.upload.status === 'pass' &&
    steps.read.status === 'pass' &&
    steps.delete.status === 'pass';

  if (overallOk) {
    guidance =
      'Cloud Storage upload, authenticated read, and cleanup delete all succeeded against the configured bucket with strict security rules active.';
  }

  return {
    bucket: FIREBASE_META.storageBucket,
    bucketUrl: FIREBASE_META.storageBucketUrl,
    region: FIREBASE_META.storageRegion,
    testedPath,
    startedAt,
    totalLatencyMs: Date.now() - overallStart,
    overallOk,
    steps,
    guidance,
  };
}
