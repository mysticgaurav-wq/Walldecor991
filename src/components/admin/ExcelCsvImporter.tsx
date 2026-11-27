import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Play,
  RefreshCw,
  Upload,
  XCircle,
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
  ChunkedImportProgress,
  runChunkedDraftImport,
} from '../../firebase/catalogueImportService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';
import {
  EXCEL_IMPORT_COLUMNS,
  ExcelColumnKey,
  ValidatedImportRow,
  autoMapImportColumns,
  buildCsvErrorReport,
  validateImportRow,
} from '../../utils/catalogueImportEngine';

interface ExcelCsvImporterProps {
  products: Product[];
  categories: Category[];
  actor: AuditActor;
  onImportComplete: (job: ImportJobRecord, drafts: ProductDraftRecord[], errors: ImportErrorRecord[]) => void;
  onToast: (msg: string) => void;
}

export function ExcelCsvImporter({
  products,
  categories,
  actor,
  onImportComplete,
  onToast,
}: ExcelCsvImporterProps) {
  const [fileName, setFileName] = useState('');
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [columnMap, setColumnMap] = useState<Record<ExcelColumnKey, string>>(() =>
    autoMapImportColumns([...EXCEL_IMPORT_COLUMNS])
  );
  const [dryRun, setDryRun] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ChunkedImportProgress | null>(null);
  const [lastResult, setLastResult] = useState<ImportJobRecord | null>(null);
  const [editingFailedRows, setEditingFailedRows] = useState<Record<number, { name: string; category: string; sellingPrice: string; mainImage: string }>>({});
  const cancelRef = useRef(false);

  const existingSkusLower = useMemo(
    () => new Set(products.map((p) => p.code.toLowerCase())),
    [products]
  );

  const validatedRows: ValidatedImportRow[] = useMemo(() => {
    if (rawRows.length === 0) return [];
    return rawRows.map((row, idx) =>
      validateImportRow(idx + 2, row, columnMap, existingSkusLower, categories)
    );
  }, [rawRows, columnMap, existingSkusLower, categories]);

  const validRows = useMemo(() => validatedRows.filter((r) => r.valid), [validatedRows]);
  const invalidRows = useMemo(() => validatedRows.filter((r) => !r.valid), [validatedRows]);
  const duplicateRows = useMemo(() => validatedRows.filter((r) => r.isDuplicateSku), [validatedRows]);

  const downloadTemplate = (format: 'xlsx' | 'csv') => {
    const sampleRow: Record<string, string> = {
      SKU: 'WP-000101',
      'Supplier Code': 'MIL-882',
      'Product Name': 'Ivory Silk Botanical Wallpaper',
      Category: 'Wallpaper',
      Subcategory: 'Botanical & Silk',
      Brand: 'Atelier Milano',
      Collection: 'Heritage Botanicals 2026',
      'Catalogue Name': 'Milano Vol. 4',
      Description: 'Matte embossed non-woven architectural wallcovering.',
      Material: 'Non-Woven Vinyl',
      Color: 'Warm Ivory',
      Design: 'Botanical Damask',
      Texture: 'Woven Linen',
      Style: 'Modern Luxury',
      'Room Type': 'Living Room, Bedroom',
      Dimensions: '21 in x 33 ft',
      'Coverage Area': '57',
      'Unit Type': 'per roll',
      'Purchase Price': '1650',
      'Selling Price': '2950',
      MRP: '3450',
      'Stock Status': 'In Stock',
      'Main Image URL': '/images/studio/wallpaper-hero.png',
      'Gallery Image URLs': '',
      'Texture Image URL': '',
    };

    const ws = XLSX.utils.json_to_sheet([sampleRow], { header: [...EXCEL_IMPORT_COLUMNS] });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'WALLDECOR99_Products');

    if (format === 'xlsx') {
      XLSX.writeFile(wb, 'walldecor99-product-import-template.xlsx');
    } else {
      const csv = XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'walldecor99-product-import-template.csv';
      a.click();
      URL.revokeObjectURL(url);
    }
    onToast(`Downloaded 25-column ${format.toUpperCase()} template`);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLastResult(null);
    setProgress(null);
    setEditingFailedRows({});
    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      const headers = jsonRows.length > 0 ? Object.keys(jsonRows[0]) : [];
      const stringified = jsonRows.map((row) => {
        const out: Record<string, string> = {};
        for (const h of headers) out[h] = String(row[h] ?? '');
        return out;
      });
      setFileName(file.name);
      setRawHeaders(headers);
      setRawRows(stringified);
      setColumnMap(autoMapImportColumns(headers));
      onToast(`Parsed ${stringified.length} row(s) from ${file.name}`);
    } catch (err) {
      onToast(`Could not parse file: ${extractFriendlyErrorMessage(err)}`);
    }
  };

  const handleRunImport = async (rowsToRun: ValidatedImportRow[], isRetry = false) => {
    const validSubset = rowsToRun.filter((r) => r.valid);
    const invalidSubset = rowsToRun.filter((r) => !r.valid);
    if (validSubset.length === 0 && invalidSubset.length === 0) {
      onToast('No rows available to import.');
      return;
    }

    cancelRef.current = false;
    setImporting(true);
    try {
      const jobType = fileName.toLowerCase().endsWith('.csv') ? 'csv' : 'excel';
      const result = await runChunkedDraftImport({
        jobType,
        fileName: isRetry ? `${fileName} (failed-rows-retry)` : fileName || 'bulk-upload.xlsx',
        drafts: validSubset.map((r) => ({ ...r.draft, sourceType: jobType })),
        invalidRows: invalidSubset.map((r) => ({
          rowNumber: r.rowNumber,
          sku: r.draft.code,
          message: r.errors.join('; '),
          rawRow: r.rawRow,
        })),
        actor,
        dryRun,
        shouldCancel: () => cancelRef.current,
        onProgress: (p) => setProgress(p),
      });
      setLastResult(result.job);
      onImportComplete(result.job, result.savedDrafts, result.errors);
      onToast(result.job.summary || 'Import completed');
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadErrors = () => {
    const csv = buildCsvErrorReport(
      invalidRows.map((r) => ({
        rowNumber: r.rowNumber,
        sku: r.draft.code,
        errors: r.errors,
        rawRow: r.rawRow,
      }))
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `walldecor99-import-errors-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFixAndRetryFailed = async () => {
    const fixedRawRows = invalidRows.map((r) => {
      const edits = editingFailedRows[r.rowNumber];
      const nextRaw = { ...r.rawRow };
      if (edits) {
        if (columnMap['Product Name']) nextRaw[columnMap['Product Name']] = edits.name;
        if (columnMap['Category']) nextRaw[columnMap['Category']] = edits.category;
        if (columnMap['Selling Price']) nextRaw[columnMap['Selling Price']] = edits.sellingPrice;
        if (columnMap['Main Image URL']) nextRaw[columnMap['Main Image URL']] = edits.mainImage;
      }
      return validateImportRow(r.rowNumber, nextRaw, columnMap, existingSkusLower, categories);
    });
    const stillInvalid = fixedRawRows.filter((r) => !r.valid);
    if (stillInvalid.length === fixedRawRows.length) {
      onToast('Fix at least one failed row before retrying.');
      return;
    }
    await handleRunImport(fixedRawRows, true);
  };

  return (
    <div className="space-y-4">
      {/* Header & Template Downloads */}
      <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
            25-Column SheetJS Importer · Strict Validation · Chunked Commits
          </p>
          <h3 className="font-display text-lg font-semibold text-[#292929]">
            Excel (.xlsx) &amp; CSV Bulk Product Import
          </h3>
          <p className="text-xs text-[#292929]/60 mt-0.5">
            Missing prices or specs are flagged—never invented. All valid rows enter the unpublished Draft Review Queue.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadTemplate('xlsx')}
            className="h-10 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#8C6D3F]" />
            .XLSX Template
          </button>
          <button
            type="button"
            onClick={() => downloadTemplate('csv')}
            className="h-10 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#8C6D3F]" />
            .CSV Template
          </button>
          <label className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-[#C5A574]" />
            Upload Excel / CSV
            <input
              type="file"
              accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Empty State */}
      {rawRows.length === 0 ? (
        <div className="bg-white rounded-3xl p-10 border border-dashed border-[#C5A574] text-center space-y-2.5">
          <FileSpreadsheet className="w-10 h-10 text-[#C5A574] mx-auto" />
          <p className="font-display text-sm font-semibold text-[#292929]">
            Download the 25-column template above or drop a supplier spreadsheet
          </p>
          <p className="text-xs text-[#292929]/60 max-w-lg mx-auto">
            Supports SKU, Supplier Code, Product Name, Category, Subcategory, Brand, Collection, Catalogue Name,
            Material, Color, Design, Texture, Style, Room Type, Dimensions, Coverage, Unit, Purchase Price,
            Selling Price, MRP, Stock Status, Main/Gallery/Texture Image URLs.
          </p>
        </div>
      ) : (
        <>
          {/* Summary Strip + Column Mapping */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl p-4 border border-[#E8E2D8]">
              <p className="text-[11px] text-[#292929]/60">Total Parsed Rows</p>
              <p className="font-display text-2xl font-bold text-[#292929] tabular-nums">{validatedRows.length}</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-[#E8E2D8]">
              <p className="text-[11px] text-emerald-700">Valid Ready for Drafts</p>
              <p className="font-display text-2xl font-bold text-emerald-700 tabular-nums">{validRows.length}</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-[#E8E2D8]">
              <p className="text-[11px] text-amber-700">Duplicate SKUs Detected</p>
              <p className="font-display text-2xl font-bold text-amber-700 tabular-nums">{duplicateRows.length}</p>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-[#E8E2D8]">
              <p className="text-[11px] text-red-600">Failed Validation</p>
              <p className="font-display text-2xl font-bold text-red-600 tabular-nums">{invalidRows.length}</p>
            </div>
          </div>

          {/* Column Mapper */}
          <details className="bg-white rounded-3xl p-4 border border-[#E8E2D8]">
            <summary className="text-xs font-semibold text-[#292929] cursor-pointer">
              Column Mapping ({Object.values(columnMap).filter(Boolean).length} of {EXCEL_IMPORT_COLUMNS.length} fields mapped from "{fileName}")
            </summary>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-3">
              {EXCEL_IMPORT_COLUMNS.map((col) => (
                <div key={col}>
                  <label className="block text-[10px] font-semibold text-[#292929]/65 mb-0.5">{col}</label>
                  <select
                    value={columnMap[col] || ''}
                    onChange={(e) => setColumnMap((prev) => ({ ...prev, [col]: e.target.value }))}
                    className="w-full h-8 px-2 rounded-lg border border-[#E8E2D8] text-xs bg-white"
                  >
                    <option value="">-- Unmapped --</option>
                    {rawHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </details>

          {/* Execution Bar */}
          <div className="bg-white rounded-3xl p-4 border border-[#E8E2D8] flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#292929] cursor-pointer">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(e) => setDryRun(e.target.checked)}
                className="w-4 h-4 accent-[#C5A574]"
              />
              Dry-Run Mode (validate &amp; log report without writing draft products)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {invalidRows.length > 0 && (
                <button
                  type="button"
                  onClick={handleDownloadErrors}
                  className="h-9 px-3.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Error Report ({invalidRows.length})
                </button>
              )}
              {importing ? (
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="h-10 px-4 rounded-xl bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <XCircle className="w-4 h-4" />
                  Cancel Remaining Chunks
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleRunImport(validatedRows)}
                  className="h-10 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 text-[#C5A574]" />
                  {dryRun ? 'Run Dry-Run Check' : `Import ${validRows.length} Valid Row(s) to Drafts`}
                </button>
              )}
            </div>
          </div>

          {progress && (
            <div className="bg-[#FAF8F2] rounded-2xl p-4 border border-[#E8E2D8] space-y-2">
              <div className="flex justify-between text-xs font-semibold text-[#292929]">
                <span>Chunked Progress: {progress.processed} / {progress.total}</span>
                <span>Created: {progress.created} · Failed: {progress.failed}</span>
              </div>
              <div className="h-2 rounded-full bg-[#EDE6DB] overflow-hidden">
                <div
                  className="h-full bg-[#C5A574] transition-all"
                  style={{ width: `${progress.total ? Math.round((progress.processed / progress.total) * 100) : 0}%` }}
                />
              </div>
            </div>
          )}

          {lastResult && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                <strong>Job {lastResult.id}:</strong> {lastResult.summary}
              </span>
            </div>
          )}

          {/* Inline Fix & Retry Failed Rows Panel */}
          {invalidRows.length > 0 && (
            <div className="bg-white rounded-3xl p-4 border border-red-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-display text-sm font-semibold text-red-700 inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  Failed Rows ({invalidRows.length}) — Edit Inline &amp; Retry Failed Only
                </h4>
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleFixAndRetryFailed}
                  className="h-9 px-3.5 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#C5A574]" />
                  Retry Failed Rows Only
                </button>
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {invalidRows.slice(0, 20).map((r) => {
                  const current = editingFailedRows[r.rowNumber] || {
                    name: r.draft.name,
                    category: r.draft.categoryId,
                    sellingPrice: r.draft.sellingPrice ? String(r.draft.sellingPrice) : '',
                    mainImage: r.draft.mainImage || '',
                  };
                  return (
                    <div key={r.rowNumber} className="rounded-2xl bg-red-50/40 border border-red-100 p-3 space-y-2">
                      <p className="text-[11px] font-semibold text-red-700">
                        Row {r.rowNumber} ({r.draft.code || 'No SKU'}): {r.errors.join(' · ')}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <input
                          type="text"
                          value={current.name}
                          onChange={(e) =>
                            setEditingFailedRows((prev) => ({
                              ...prev,
                              [r.rowNumber]: { ...current, name: e.target.value },
                            }))
                          }
                          placeholder="Product Name"
                          className="h-8 px-2.5 rounded-lg border border-[#E8E2D8] bg-white text-xs"
                        />
                        <input
                          type="text"
                          value={current.category}
                          onChange={(e) =>
                            setEditingFailedRows((prev) => ({
                              ...prev,
                              [r.rowNumber]: { ...current, category: e.target.value },
                            }))
                          }
                          placeholder="Category"
                          className="h-8 px-2.5 rounded-lg border border-[#E8E2D8] bg-white text-xs"
                        />
                        <input
                          type="number"
                          value={current.sellingPrice}
                          onChange={(e) =>
                            setEditingFailedRows((prev) => ({
                              ...prev,
                              [r.rowNumber]: { ...current, sellingPrice: e.target.value },
                            }))
                          }
                          placeholder="Selling Price"
                          className="h-8 px-2.5 rounded-lg border border-[#E8E2D8] bg-white text-xs"
                        />
                        <input
                          type="text"
                          value={current.mainImage}
                          onChange={(e) =>
                            setEditingFailedRows((prev) => ({
                              ...prev,
                              [r.rowNumber]: { ...current, mainImage: e.target.value },
                            }))
                          }
                          placeholder="HTTPS / Studio Image URL"
                          className="h-8 px-2.5 rounded-lg border border-[#E8E2D8] bg-white text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Preview Table */}
          <div className="bg-white rounded-3xl border border-[#E8E2D8] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF8F2] border-b border-[#EDE6DB] text-[11px] uppercase text-[#292929]/60">
                  <tr>
                    <th className="py-2.5 px-3">Row</th>
                    <th className="py-2.5 px-3">SKU</th>
                    <th className="py-2.5 px-3">Product Name</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Selling Price</th>
                    <th className="py-2.5 px-3">Status &amp; Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDE6DB]">
                  {validatedRows.slice(0, 50).map((r) => (
                    <tr key={r.rowNumber} className={!r.valid ? 'bg-red-50/40' : ''}>
                      <td className="py-2.5 px-3 tabular-nums text-[#292929]/60">{r.rowNumber}</td>
                      <td className="py-2.5 px-3 font-semibold text-[#292929]">
                        {r.draft.code || <span className="text-amber-700">Auto-SKU</span>}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#292929]">{r.draft.name || '—'}</td>
                      <td className="py-2.5 px-3">{r.draft.categoryId}</td>
                      <td className="py-2.5 px-3 tabular-nums">
                        {r.draft.sellingPrice ? `₹${r.draft.sellingPrice}` : <span className="text-amber-700">Missing</span>}
                      </td>
                      <td className="py-2.5 px-3">
                        {r.errors.length > 0 ? (
                          <span className="text-red-700 font-medium">{r.errors.join(' · ')}</span>
                        ) : r.warnings.length > 0 ? (
                          <span className="text-amber-700">{r.warnings.slice(0, 2).join(' · ')}</span>
                        ) : (
                          <span className="text-emerald-700 font-medium">Valid</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
