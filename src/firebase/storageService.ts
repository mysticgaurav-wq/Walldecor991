import { deleteObject, getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { FIREBASE_META, storage } from './config';

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif'];
export const ALLOWED_PDF_TYPES = ['application/pdf'];

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MB

export type StorageFolderBuilder = {
  productOriginal: (productId: string, filename: string) => string;
  productThumbnail: (productId: string, filename: string) => string;
  productTexture: (productId: string, filename: string) => string;
  categoryIcon: (filename: string) => string;
  brandLogo: (filename: string) => string;
  cataloguePdf: (filename: string) => string;
  bannerImage: (filename: string) => string;
  userRoomPhoto: (userId: string, filename: string) => string;
  userProjectAsset: (userId: string, filename: string) => string;
  userQuotationPdf: (userId: string, filename: string) => string;
};

function safeFilename(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .slice(0, 80);
}

export const STORAGE_PATHS: StorageFolderBuilder = {
  productOriginal: (productId, filename) => `products/${productId}/original/${safeFilename(filename)}`,
  productThumbnail: (productId, filename) => `products/${productId}/thumbnails/${safeFilename(filename)}`,
  productTexture: (productId, filename) => `products/${productId}/textures/${safeFilename(filename)}`,
  categoryIcon: (filename) => `categories/${safeFilename(filename)}`,
  brandLogo: (filename) => `brands/${safeFilename(filename)}`,
  cataloguePdf: (filename) => `catalogues/${safeFilename(filename)}`,
  bannerImage: (filename) => `banners/${safeFilename(filename)}`,
  userRoomPhoto: (userId, filename) => `users/${userId}/room-photos/${safeFilename(filename)}`,
  userProjectAsset: (userId, filename) => `users/${userId}/projects/${safeFilename(filename)}`,
  userQuotationPdf: (userId, filename) => `users/${userId}/quotations/${safeFilename(filename)}`,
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
    if (file.size > MAX_IMAGE_BYTES) {
      return {
        valid: false,
        error: 'Image exceeds 10 MB limit. Please select a smaller file.',
      };
    }
    return { valid: true };
  }

  if (!ALLOWED_PDF_TYPES.includes(file.type)) {
    return { valid: false, error: 'Only PDF documents are accepted for catalogues.' };
  }
  if (file.size > MAX_PDF_BYTES) {
    return { valid: false, error: 'PDF exceeds 25 MB limit.' };
  }
  return { valid: true };
}

/**
 * Compresses an uploaded image on the client using HTML5 Canvas and generates a 400px thumbnail.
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

export interface StorageUploadErrorInfo {
  requiresBillingApproval: boolean;
  message: string;
}

export function classifyStorageError(err: unknown): StorageUploadErrorInfo {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (
    lower.includes('bucket') ||
    lower.includes('billing') ||
    lower.includes('storage/unknown') ||
    lower.includes('storage/unauthorized') ||
    lower.includes('storage/retry-limit-exceeded') ||
    lower.includes('404') ||
    lower.includes('cors')
  ) {
    return {
      requiresBillingApproval: true,
      message: `Cloud Storage bucket (${FIREBASE_META.storageBucket}) is not yet active or requires Firebase Blaze billing approval & storage.rules deployment. Use studio/HTTPS asset URLs until Storage is enabled.`,
    };
  }
  return {
    requiresBillingApproval: false,
    message: msg || 'Upload failed. Please retry.',
  };
}

export async function uploadBlobToStorage(
  storagePath: string,
  data: Blob | File,
  contentType: string,
  onProgress?: (percent: number) => void
): Promise<StorageUploadResult> {
  const storageRef = ref(storage, storagePath);
  return new Promise((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, data, {
      contentType,
      cacheControl: 'public,max-age=31536000',
    });

    task.on(
      'state_changed',
      (snapshot) => {
        if (onProgress && snapshot.totalBytes > 0) {
          onProgress(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
        }
      },
      (error) => {
        reject(error);
      },
      async () => {
        try {
          const downloadUrl = await getDownloadURL(task.snapshot.ref);
          resolve({ downloadUrl, storagePath });
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

/**
 * Compresses + uploads both optimized main image and 420px thumbnail to Firebase Storage.
 * Never falls back to saving Base64 data URIs into Firestore.
 */
export async function uploadProductImagePair(
  productId: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<{ mainImageUrl: string; thumbnailUrl: string }> {
  const validation = validateUploadFile(file, 'image');
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const { optimized, thumbnail, contentType, ext } = await compressImageAndCreateThumbnail(file);
  const stamp = Date.now();
  const baseName = `${stamp}.${ext}`;
  const origPath = STORAGE_PATHS.productOriginal(productId, baseName);
  const thumbPath = STORAGE_PATHS.productThumbnail(productId, `thumb-${baseName}`);

  const mainRes = await uploadBlobToStorage(origPath, optimized, contentType, (p) =>
    onProgress?.(Math.round(p * 0.75))
  );
  const thumbRes = await uploadBlobToStorage(thumbPath, thumbnail, contentType, (p) =>
    onProgress?.(75 + Math.round(p * 0.25))
  );

  return {
    mainImageUrl: mainRes.downloadUrl,
    thumbnailUrl: thumbRes.downloadUrl,
  };
}

/**
 * Compresses and uploads a private customer room photograph to users/{userId}/room-photos/.
 * Keeps private customer room images out of public folders and never writes Base64 to Firestore.
 */
export async function uploadUserRoomPhoto(
  userId: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<StorageUploadResult> {
  const validation = validateUploadFile(file, 'image');
  if (!validation.valid) {
    throw new Error(validation.error);
  }
  const { optimized, contentType, ext } = await compressImageAndCreateThumbnail(file, 1600, 420);
  const path = STORAGE_PATHS.userRoomPhoto(userId, `room-${Date.now()}.${ext}`);
  return uploadBlobToStorage(path, optimized, contentType, onProgress);
}

/**
 * Deletes an uploaded file from Firebase Storage if it belongs to the app's configured bucket.
 */
export async function deleteStorageObjectByUrl(urlOrPath: string): Promise<void> {
  if (!urlOrPath || urlOrPath.startsWith('data:')) return;
  try {
    const targetRef = ref(storage, urlOrPath);
    await deleteObject(targetRef);
  } catch {
    // Ignore already-deleted or external non-Storage URLs
  }
}
