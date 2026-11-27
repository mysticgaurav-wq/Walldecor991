import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FolderTree,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Category,
  ImportErrorRecord,
  ImportJobRecord,
  Product,
  ProductDraftRecord,
} from '../../types';
import { AuditActor } from '../../firebase/firestoreService';
import {
  computeFileFingerprint,
  runChunkedDraftImport,
  uploadTypedProductMedia,
} from '../../firebase/catalogueImportService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';
import {
  ZIP_IMPORT_LIMITS,
  inferMetadataFromZipPath,
  validateZipEntryPath,
} from '../../utils/catalogueImportEngine';

interface BulkMediaZipImporterProps {
  mode: 'images' | 'zip';
  products: Product[];
  categories: Category[];
  actor: AuditActor;
  onImportComplete: (job: ImportJobRecord, drafts: ProductDraftRecord[], errors: ImportErrorRecord[]) => void;
  onToast: (msg: string) => void;
}

interface StagedMediaRow {
  id: string;
  fileName: string;
  relativePath: string;
  previewUrl: string;
  hostedUrl: string;
  fingerprint: string;
  duplicateWarning?: string;
  sku: string;
  name: string;
  categoryId: string;
  brand: string;
  collection: string;
  sellingPrice: string;
  dimensions: string;
  storageStatus: 'pending' | 'uploaded-cloud' | 'staging-local';
  file: File | Blob;
}

export function BulkMediaZipImporter({
  mode,
  products,
  categories,
  actor,
  onImportComplete,
  onToast,
}: BulkMediaZipImporterProps) {
  const physicalCategories = categories.filter((c) => c.id !== 'all-products');

  const [stagedRows, setStagedRows] = useState<StagedMediaRow[]>([]);
  const [blockedEntries, setBlockedEntries] = useState<Array<{ path: string; reason: string }>>([]);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [storageBanner, setStorageBanner] = useState('');
  const [sourceName, setSourceName] = useState('');

  const existingFingerprints = useMemo(
    () => new Set(products.map((p) => p.imageFingerprint).filter(Boolean) as string[]),
    [products]
  );

  const handleImageFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setParsing(true);
    setBlockedEntries([]);
    setSourceName(`${files.length} image file(s)`);
    try {
      const seenBatch = new Set<string>();
      const next: StagedMediaRow[] = [];
      for (let i = 0; i < Math.min(files.length, 100); i++) {
        const f = files[i];
        const fp = await computeFileFingerprint(f);
        const inferred = inferMetadataFromZipPath(f.name, categories);
        const dupMsg = existingFingerprints.has(fp)
          ? 'Matches existing published product image'
          : seenBatch.has(fp)
            ? 'Duplicate image within this upload batch'
            : undefined;
        seenBatch.add(fp);

        next.push({
          id: `img-${Date.now()}-${i}`,
          fileName: f.name,
          relativePath: f.name,
          previewUrl: URL.createObjectURL(f),
          hostedUrl: '',
          fingerprint: fp,
          duplicateWarning: dupMsg,
          sku: inferred.detectedSku,
          name: inferred.suggestedName,
          categoryId: inferred.categoryId,
          brand: inferred.brand || '',
          collection: inferred.collection || '',
          sellingPrice: '',
          dimensions: '',
          storageStatus: 'pending',
          file: f,
        });
      }
      setStagedRows(next);
      onToast(`Staged ${next.length} image(s) for review`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setParsing(false);
    }
  };

  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > ZIP_IMPORT_LIMITS.maxArchiveBytes) {
      onToast(`ZIP exceeds ${Math.round(ZIP_IMPORT_LIMITS.maxArchiveBytes / (1024 * 1024))} MB safety limit.`);
      return;
    }

    setParsing(true);
    setBlockedEntries([]);
    setSourceName(file.name);
    try {
      const zip = await JSZip.loadAsync(file);
      const entries = Object.values(zip.files).filter((f) => !f.dir);
      if (entries.length > ZIP_IMPORT_LIMITS.maxFileCount) {
        onToast(`ZIP contains ${entries.length} files (limit: ${ZIP_IMPORT_LIMITS.maxFileCount}). Split into smaller batches.`);
        setParsing(false);
        return;
      }

      const blocked: Array<{ path: string; reason: string }> = [];
      const seenBatch = new Set<string>();
      const staged: StagedMediaRow[] = [];

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const blob = await entry.async('blob');
        const guard = validateZipEntryPath(entry.name, blob.size);
        if (!guard.safe) {
          if (guard.reason !== 'System metadata entry skipped') {
            blocked.push({ path: entry.name, reason: guard.reason || 'Blocked' });
          }
          continue;
        }
        // Only image files become visual design drafts here
        if (guard.ext === '.csv' || guard.ext === '.xlsx') {
          blocked.push({ path: entry.name, reason: 'Spreadsheet detected inside ZIP — import via Excel/CSV tab' });
          continue;
        }

        const fp = await computeFileFingerprint(blob);
        const inferred = inferMetadataFromZipPath(entry.name, categories);
        const dupMsg = existingFingerprints.has(fp)
          ? 'Matches existing product image'
          : seenBatch.has(fp)
            ? 'Duplicate image in ZIP'
            : undefined;
        seenBatch.add(fp);

        staged.push({
          id: `zip-${Date.now()}-${i}`,
          fileName: entry.name.split('/').pop() || entry.name,
          relativePath: entry.name,
          previewUrl: URL.createObjectURL(blob),
          hostedUrl: '',
          fingerprint: fp,
          duplicateWarning: dupMsg,
          sku: inferred.detectedSku,
          name: inferred.suggestedName,
          categoryId: inferred.categoryId,
          brand: inferred.brand || '',
          collection: inferred.collection || '',
          sellingPrice: '',
          dimensions: '',
          storageStatus: 'pending',
          file: blob,
        });
      }

      setBlockedEntries(blocked);
      setStagedRows(staged);
      onToast(`Safely extracted ${staged.length} image(s) from ${file.name} (${blocked.length} blocked/skipped)`);
    } catch (err) {
      onToast(`ZIP inspection failed: ${extractFriendlyErrorMessage(err)}`);
    } finally {
      setParsing(false);
    }
  };

  const updateRow = (id: string, patch: Partial<StagedMediaRow>) => {
    setStagedRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleTryCloudUploadAndSaveDrafts = async () => {
    if (stagedRows.length === 0) return;
    setSaving(true);
    setStorageBanner('');
    try {
      const updatedRows = [...stagedRows];
      let cloudUnavailableNotified = false;

      for (let i = 0; i < updatedRows.length; i++) {
        const row = updatedRows[i];
        if (!row.hostedUrl && !cloudUnavailableNotified) {
          const asFile =
            row.file instanceof File
              ? row.file
              : new File([row.file], row.fileName, { type: row.file.type || 'image/jpeg' });
          const outcome = await uploadTypedProductMedia(row.sku || row.id, 'original', asFile);
          if (outcome.status === 'uploaded-cloud' && outcome.downloadUrl) {
            updatedRows[i] = { ...row, hostedUrl: outcome.downloadUrl, storageStatus: 'uploaded-cloud' };
          } else {
            updatedRows[i] = { ...row, storageStatus: 'staging-local' };
            setStorageBanner(outcome.message);
            cloudUnavailableNotified = true;
          }
        } else if (!row.hostedUrl && cloudUnavailableNotified) {
          updatedRows[i] = { ...row, storageStatus: 'staging-local' };
        }
      }

      setStagedRows(updatedRows);

      const drafts: Array<Omit<ProductDraftRecord, 'id' | 'createdAt' | 'updatedAt'>> = updatedRows.map((row) => {
        const priceNum = row.sellingPrice.trim() ? Number(row.sellingPrice) : null;
        const flags: string[] = [];
        if (!row.sku.trim()) flags.push('Missing SKU — auto-SKU recommended');
        if (!priceNum || priceNum <= 0) flags.push('Missing Selling Price — stays in draft until priced');
        if (!row.hostedUrl.trim()) flags.push('Missing Cloud Storage URL — attach HTTPS URL or enable Blaze Storage');
        if (!row.dimensions.trim()) flags.push('Missing Dimensions');
        if (row.duplicateWarning) flags.push(row.duplicateWarning);

        return {
          sourceType: mode,
          code: row.sku.trim().toUpperCase(),
          name: row.name.trim() || row.fileName,
          categoryId: row.categoryId,
          brand: row.brand.trim() || undefined,
          collection: row.collection.trim() || undefined,
          dimensions: row.dimensions.trim() || undefined,
          unit: 'per roll',
          sellingPrice: priceNum,
          availability: 'In Stock',
          mainImage: row.hostedUrl.trim() || undefined,
          imageFingerprint: row.fingerprint,
          validationFlags: flags,
          status: 'draft',
          rightsConfirmed: false,
        };
      });

      const res = await runChunkedDraftImport({
        jobType: mode,
        fileName: sourceName || (mode === 'zip' ? 'archive.zip' : 'bulk-images'),
        drafts,
        actor,
      });

      onImportComplete(res.job, res.savedDrafts, res.errors);
      onToast(`Saved ${res.savedDrafts.length} unpublished draft(s) to Draft Review Queue`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F] inline-flex items-center gap-1.5">
            {mode === 'zip' ? <Archive className="w-3.5 h-3.5" /> : <ImagePlus className="w-3.5 h-3.5" />}
            {mode === 'zip'
              ? 'Safe JSZip Extraction · Zip-Slip Guard · Folder Hierarchy Inference'
              : 'Multi-Image Batch Importer · Duplicate Fingerprinting'}
          </p>
          <h3 className="font-display text-lg font-semibold text-[#292929] mt-0.5">
            {mode === 'zip' ? 'ZIP Catalogue Archive Importer' : 'Bulk Image Uploader'}
          </h3>
          <p className="text-xs text-[#292929]/60 mt-0.5">
            {mode === 'zip'
              ? 'Supports nested folder paths like Category/Brand/Collection/SKU.jpg. Blocks ../ path traversal, executables, and nested archives.'
              : 'Upload multiple product photos, infer SKU codes from filenames, detect duplicate files, and create review drafts.'}
          </p>
        </div>

        <label className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto">
          <Upload className="w-3.5 h-3.5 text-[#C5A574]" />
          {mode === 'zip' ? 'Select .ZIP Archive' : 'Select Multiple Images'}
          {mode === 'zip' ? (
            <input type="file" accept=".zip,application/zip" onChange={handleZipUpload} className="hidden" />
          ) : (
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,image/avif"
              onChange={handleImageFiles}
              className="hidden"
            />
          )}
        </label>
      </div>

      {storageBanner && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>{storageBanner}</span>
        </div>
      )}

      {blockedEntries.length > 0 && (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-3.5 text-xs text-red-800 space-y-1">
          <p className="font-semibold inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" />
            Security &amp; Type Guard Skipped {blockedEntries.length} Entry(s):
          </p>
          <ul className="list-disc pl-5 space-y-0.5">
            {blockedEntries.slice(0, 8).map((b, idx) => (
              <li key={idx}>
                <code className="bg-white/70 px-1 rounded">{b.path}</code> — {b.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {parsing ? (
        <div className="bg-white rounded-3xl p-10 border border-[#E8E2D8] text-center space-y-2">
          <Loader2 className="w-7 h-7 animate-spin text-[#8C6D3F] mx-auto" />
          <p className="text-xs font-medium text-[#292929]">Validating paths &amp; computing image fingerprints...</p>
        </div>
      ) : stagedRows.length === 0 ? (
        <div className="bg-white rounded-3xl p-10 border border-dashed border-[#C5A574] text-center space-y-2">
          <FolderTree className="w-9 h-9 text-[#C5A574] mx-auto" />
          <p className="text-sm font-semibold text-[#292929]">
            {mode === 'zip'
              ? 'Expected Folder Layout: Wallpaper/Brand-A/Luxury-Collection/WD-1001.jpg'
              : 'Select JPG, PNG, WebP, or AVIF product images to stage drafts'}
          </p>
          <p className="text-xs text-[#292929]/60">
            Limits: max {ZIP_IMPORT_LIMITS.maxFileCount} files per ZIP, 15 MB per file, 0 Base64 payloads written to Firestore.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#292929]">
              Staged Media Items ({stagedRows.length})
            </p>
            <button
              type="button"
              disabled={saving}
              onClick={handleTryCloudUploadAndSaveDrafts}
              className="h-10 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-[#C5A574]" />
              {saving ? 'Uploading & Creating Drafts...' : `Save ${stagedRows.length} Draft(s) to Review Queue`}
            </button>
          </div>

          <div className="space-y-2.5">
            {stagedRows.map((row) => (
              <div
                key={row.id}
                className="bg-white rounded-2xl p-3.5 border border-[#E8E2D8] flex flex-col md:flex-row gap-3.5 items-start md:items-center"
              >
                <img
                  src={row.previewUrl}
                  alt={row.name}
                  className="w-16 h-16 rounded-xl object-cover border border-[#E8E2D8] shrink-0"
                />
                <div className="flex-1 min-w-0 space-y-2 w-full">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-mono text-[#292929]/60 truncate max-w-xs">{row.relativePath}</span>
                    {row.duplicateWarning && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-semibold">
                        {row.duplicateWarning}
                      </span>
                    )}
                    {row.storageStatus === 'staging-local' && (
                      <span className="px-2 py-0.5 rounded-md bg-[#FAF8F2] border border-[#E8E2D8] text-[#8C6D3F] font-semibold">
                        Local Staging
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                    <input
                      type="text"
                      value={row.sku}
                      onChange={(e) => updateRow(row.id, { sku: e.target.value })}
                      placeholder="SKU"
                      className="h-8 px-2 rounded-lg border border-[#E8E2D8] text-xs uppercase"
                    />
                    <input
                      type="text"
                      value={row.name}
                      onChange={(e) => updateRow(row.id, { name: e.target.value })}
                      placeholder="Product Name"
                      className="h-8 px-2 rounded-lg border border-[#E8E2D8] text-xs sm:col-span-2"
                    />
                    <select
                      value={row.categoryId}
                      onChange={(e) => updateRow(row.id, { categoryId: e.target.value })}
                      className="h-8 px-2 rounded-lg border border-[#E8E2D8] text-xs bg-white"
                    >
                      {physicalCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={row.brand}
                      onChange={(e) => updateRow(row.id, { brand: e.target.value })}
                      placeholder="Brand"
                      className="h-8 px-2 rounded-lg border border-[#E8E2D8] text-xs"
                    />
                    <input
                      type="number"
                      value={row.sellingPrice}
                      onChange={(e) => updateRow(row.id, { sellingPrice: e.target.value })}
                      placeholder="Price ₹"
                      className="h-8 px-2 rounded-lg border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStagedRows((prev) => prev.filter((r) => r.id !== row.id))}
                  className="w-8 h-8 rounded-lg hover:bg-red-50 text-red-600 flex items-center justify-center shrink-0 cursor-pointer"
                  aria-label={`Remove ${row.fileName}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
