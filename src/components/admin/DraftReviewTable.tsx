import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Lock,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  AvailabilityStatus,
  Category,
  PriceUnit,
  Product,
  ProductDraftRecord,
  ProductPrivateDetail,
} from '../../types';
import { AuditActor } from '../../firebase/firestoreService';
import {
  bulkUpdateProductsInFirestore,
  deleteProductDraftInFirestore,
  publishDraftToProductInFirestore,
  saveProductDraftInFirestore,
} from '../../firebase/catalogueImportService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';
import { estimateCoverageFromDimensions, formatCurrency } from '../../utils/materialCalculator';
import { ProtectedStorageImage } from './ProtectedStorageImage';

interface DraftReviewTableProps {
  mode: 'drafts' | 'published';
  drafts: ProductDraftRecord[];
  products: Product[];
  privateDetailsMap: Record<string, ProductPrivateDetail>;
  categories: Category[];
  currencySymbol: string;
  actor: AuditActor;
  isSuperAdmin: boolean;
  onDraftsChange: (next: ProductDraftRecord[]) => void;
  onProductPublished: (product: Product) => void;
  onRefreshProducts: () => void;
  onToast: (msg: string) => void;
}

export function DraftReviewTable({
  mode,
  drafts,
  products,
  privateDetailsMap,
  categories,
  currencySymbol,
  actor,
  isSuperAdmin,
  onDraftsChange,
  onProductPublished,
  onRefreshProducts,
  onToast,
}: DraftReviewTableProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editDimensions, setEditDimensions] = useState('');
  const [editUnit, setEditUnit] = useState<PriceUnit>('per roll');
  const [editImage, setEditImage] = useState('');
  const [bulkStock, setBulkStock] = useState<AvailabilityStatus>('In Stock');
  const [bulkCat, setBulkCat] = useState('');
  const [busy, setBusy] = useState(false);

  const physicalCategories = useMemo(
    () => categories.filter((c) => c.id !== 'all-products'),
    [categories]
  );

  const visibleDrafts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return drafts.filter((d) => {
      if (d.status === 'published' || d.status === 'rejected') return false;
      if (!q) return true;
      return (
        (d.collection || '').toLowerCase() === q ||
        (d.supplierSku || '').toLowerCase().includes(q) ||
        d.name.toLowerCase().includes(q) ||
        (d.code || '').toLowerCase().includes(q) ||
        (d.brand || '').toLowerCase().includes(q) ||
        (d.sourceCatalogueName || '').toLowerCase().includes(q)
      );
    });
  }, [drafts, search]);

  const group = mode === 'drafts' && search.startsWith('WD12-')
    ? visibleDrafts.find(d => d.collection === search) : undefined;

  const visiblePublished = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (p.archived || p.published === false) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        (p.catalogueName || '').toLowerCase().includes(q)
      );
    });
  }, [products, search]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAll = () => {
    const ids = mode === 'drafts' ? visibleDrafts.map((d) => d.id) : visiblePublished.map((p) => p.id);
    if (selectedIds.length === ids.length) setSelectedIds([]);
    else setSelectedIds(ids);
  };

  const startInlineEdit = (d: ProductDraftRecord) => {
    setEditingDraftId(d.id);
    setEditCode(d.code || '');
    setEditName(d.name);
    setEditPrice(d.sellingPrice ? String(d.sellingPrice) : '');
    setEditDimensions(d.dimensions || '');
    setEditUnit(d.unit || 'per roll');
    setEditImage(d.mainImage || '');
  };

  const saveInlineEdit = async (draft: ProductDraftRecord) => {
    setBusy(true);
    try {
      const priceNum = editPrice.trim() ? Number(editPrice) : null;
      const flags: string[] = [];
      if (!editCode.trim()) flags.push('Missing SKU');
      if (!priceNum || priceNum <= 0) flags.push('Missing Selling Price');
      if (!editImage.trim()) flags.push('Missing Image URL');
      if (!editDimensions.trim()) flags.push('Missing Dimensions');

      const derivedCoverage =
        editUnit === 'per sqft'
          ? 1
          : estimateCoverageFromDimensions(
              editDimensions.trim(),
              draft.coverageSqFt && draft.coverageSqFt > 0 ? draft.coverageSqFt : 57
            );

      const updated: ProductDraftRecord = {
        ...draft,
        code: editCode.trim().toUpperCase(),
        name: editName.trim() || draft.name,
        sellingPrice: priceNum,
        dimensions: editDimensions.trim() || undefined,
        unit: editUnit,
        coverageSqFt: derivedCoverage,
        mainImage: editImage.trim() || undefined,
        validationFlags: flags,
      };
      const saved = await saveProductDraftInFirestore(updated, actor);
      onDraftsChange(drafts.map((d) => (d.id === draft.id ? saved : d)));
      setEditingDraftId(null);
      onToast(`Updated draft "${saved.name}"`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePublishDrafts = async (targetDrafts: ProductDraftRecord[]) => {
    if (!rightsConfirmed) {
      onToast('Confirm publishing rights checkbox first before publishing imported products.');
      return;
    }
    setBusy(true);
    let publishedCount = 0;
    const errors: string[] = [];
    const updatedDraftMap = new Map(drafts.map((d) => [d.id, d]));

    for (const draft of targetDrafts) {
      try {
        const prod = await publishDraftToProductInFirestore(draft, actor, products, true);
        onProductPublished(prod);
        updatedDraftMap.set(draft.id, { ...draft, code: prod.code, status: 'published', rightsConfirmed: true });
        publishedCount += 1;
      } catch (err) {
        errors.push(`${draft.name}: ${extractFriendlyErrorMessage(err)}`);
      }
    }

    onDraftsChange(Array.from(updatedDraftMap.values()));
    setSelectedIds([]);
    setBusy(false);
    if (publishedCount > 0) onRefreshProducts();
    onToast(
      errors.length > 0
        ? `Published ${publishedCount}; ${errors.length} skipped (${errors[0]})`
        : `Published ${publishedCount} product(s) to live customer catalogue`
    );
  };

  const handleDeleteDraft = async (draft: ProductDraftRecord) => {
    try {
      await deleteProductDraftInFirestore(draft.id, actor);
      onDraftsChange(drafts.filter((d) => d.id !== draft.id));
      onToast(`Deleted draft "${draft.name}"`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    }
  };

  const handleBulkProductAction = async (
    patch: Partial<{
      published: boolean;
      archived: boolean;
      categoryId: string;
      availability: AvailabilityStatus;
      featured: boolean;
      trending: boolean;
    }>,
    label: string
  ) => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      const count = await bulkUpdateProductsInFirestore(selectedIds, patch, actor);
      setSelectedIds([]);
      onRefreshProducts();
      onToast(`${label} applied to ${count} product(s)`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExportSelectedCsv = () => {
    const rows =
      mode === 'drafts'
        ? visibleDrafts.filter((d) => selectedIds.length === 0 || selectedIds.includes(d.id))
        : visiblePublished.filter((p) => selectedIds.length === 0 || selectedIds.includes(p.id));
    const lines = ['SKU,Product Name,Category,Brand,Collection,Dimensions,Selling Price,Stock Status'];
    for (const r of rows) {
      const price = 'price' in r ? r.price : r.sellingPrice ?? '';
      lines.push(
        [
          `"${(r.code || '').replace(/"/g, '""')}"`,
          `"${(r.name || '').replace(/"/g, '""')}"`,
          `"${r.categoryId}"`,
          `"${(r.brand || '').replace(/"/g, '""')}"`,
          `"${(r.collection || '').replace(/"/g, '""')}"`,
          `"${(r.dimensions || '').replace(/"/g, '""')}"`,
          String(price),
          `"${r.availability}"`,
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `walldecor99-${mode}-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(`Exported ${rows.length} row(s) to CSV`);
  };

  return (
    <div className="space-y-4">
      {/* Search + Export Header */}
      <div className="bg-white rounded-3xl p-4 border border-[#E8E2D8] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-semibold text-[#292929]">
            {mode === 'drafts'
              ? `Unpublished Draft Products Review Queue (${visibleDrafts.length})`
              : `Published Live Products (${visiblePublished.length})`}
          </h3>
          <p className="text-xs text-[#292929]/60">
            {mode === 'drafts'
              ? 'Imported products remain hidden drafts until missing codes, prices, images, and publishing rights are verified.'
              : 'Select products to bulk unpublish, archive, update category/stock/featured flags, or export CSV.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {group && (
            <div className="flex items-center gap-2">
              {group.mediaGallery?.lifestyle && <ProtectedStorageImage src={group.mediaGallery.lifestyle}
                alt="Shared room preview" className="h-20 w-28 rounded-lg object-contain" />}
              <span className="text-xs">{visibleDrafts.length} colour drafts</span>
            </div>
          )}
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by SKU, name, brand..."
            className="h-9 px-3 rounded-xl border border-[#E8E2D8] text-xs w-52"
          />
          <button
            type="button"
            onClick={handleExportSelectedCsv}
            className="h-9 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#8C6D3F]" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Publishing Rights Confirmation (Drafts Mode) */}
      {mode === 'drafts' && (
        <div className="bg-[#FAF8F2] rounded-2xl p-4 border border-[#C5A574]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <label className="inline-flex items-start gap-2.5 text-xs text-[#292929] cursor-pointer">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(e) => setRightsConfirmed(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-[#C5A574]"
            />
            <span>
              <strong>Publishing Rights Confirmation:</strong> I confirm WALLDECOR99 holds valid
              brand/supplier authorization to publish the selected product images, codes, and
              specifications to customers.
            </span>
          </label>
          <button
            type="button"
            disabled={busy || selectedIds.length === 0 || !rightsConfirmed}
            onClick={() => handlePublishDrafts(visibleDrafts.filter((d) => selectedIds.includes(d.id)))}
            className="h-10 px-4 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 shrink-0"
          >
            <ShieldCheck className="w-4 h-4 text-[#C5A574]" />
            Publish Selected ({selectedIds.length})
          </button>
        </div>
      )}

      {/* Bulk Toolbar (Published Mode) */}
      {mode === 'published' && selectedIds.length > 0 && (
        <div className="bg-[#FAF8F2] rounded-2xl p-3.5 border border-[#C5A574] flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[#292929] mr-1">{selectedIds.length} selected:</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleBulkProductAction({ published: false }, 'Unpublished')}
            className="h-8 px-3 rounded-lg bg-white border border-[#E8E2D8] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" /> Unpublish
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleBulkProductAction({ archived: true, published: false }, 'Archived')}
            className="h-8 px-3 rounded-lg bg-white border border-[#E8E2D8] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" /> Archive
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleBulkProductAction({ featured: true }, 'Marked Featured')}
            className="h-8 px-3 rounded-lg bg-white border border-[#E8E2D8] font-semibold cursor-pointer"
          >
            Mark Featured
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleBulkProductAction({ trending: true }, 'Marked Trending')}
            className="h-8 px-3 rounded-lg bg-white border border-[#E8E2D8] font-semibold cursor-pointer"
          >
            Mark Trending
          </button>
          <div className="inline-flex items-center gap-1">
            <select
              value={bulkStock}
              onChange={(e) => setBulkStock(e.target.value as AvailabilityStatus)}
              className="h-8 px-2 rounded-lg bg-white border border-[#E8E2D8] text-xs"
            >
              <option value="In Stock">In Stock</option>
              <option value="Low Stock">Low Stock</option>
              <option value="Made to Order">Made to Order</option>
              <option value="Out of Stock">Out of Stock</option>
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleBulkProductAction({ availability: bulkStock }, `Stock set to ${bulkStock}`)}
              className="h-8 px-2.5 rounded-lg bg-[#292929] text-white font-semibold cursor-pointer"
            >
              Apply Stock
            </button>
          </div>
          <div className="inline-flex items-center gap-1">
            <select
              value={bulkCat}
              onChange={(e) => setBulkCat(e.target.value)}
              className="h-8 px-2 rounded-lg bg-white border border-[#E8E2D8] text-xs"
            >
              <option value="">Move Category...</option>
              {physicalCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {bulkCat && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleBulkProductAction({ categoryId: bulkCat }, 'Category updated')}
                className="h-8 px-2.5 rounded-lg bg-[#292929] text-white font-semibold cursor-pointer"
              >
                Move
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Table */}
      <div className="bg-white rounded-3xl border border-[#E8E2D8] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAF8F2] border-b border-[#EDE6DB] text-[11px] uppercase text-[#292929]/60">
              <tr>
                <th className="py-3 px-3 w-8">
                  <input
                    type="checkbox"
                    checked={
                      (mode === 'drafts' ? visibleDrafts.length : visiblePublished.length) > 0 &&
                      selectedIds.length === (mode === 'drafts' ? visibleDrafts.length : visiblePublished.length)
                    }
                    onChange={toggleAll}
                    className="w-4 h-4 accent-[#C5A574]"
                  />
                </th>
                <th className="py-3 px-3">Product</th>
                <th className="py-3 px-3">SKU / Source</th>
                <th className="py-3 px-3">Category &amp; Brand</th>
                {isSuperAdmin && (
                  <th className="py-3 px-3 text-[#8C6D3F]">
                    <span className="inline-flex items-center gap-1">
                      <Lock className="w-3 h-3" /> Cost
                    </span>
                  </th>
                )}
                <th className="py-3 px-3">Selling Price</th>
                <th className="py-3 px-3">Validation / Status</th>
                <th className="py-3 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE6DB]">
              {mode === 'drafts' ? (
                visibleDrafts.length === 0 ? (
                  <tr>
                    <td colSpan={isSuperAdmin ? 8 : 7} className="py-10 text-center text-[#292929]/55">
                      No pending product drafts. Import via PDF, Excel/CSV, Bulk Images, or ZIP to stage drafts here.
                    </td>
                  </tr>
                ) : (
                  visibleDrafts.map((d) => {
                    const isEditing = editingDraftId === d.id;
                    const missingPrice = !d.sellingPrice || d.sellingPrice <= 0;
                    const missingImg = !d.mainImage;
                    return (
                      <tr key={d.id} className="align-top">
                        <td className="py-3 px-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(d.id)}
                            onChange={() => toggleSelect(d.id)}
                            className="w-4 h-4 accent-[#C5A574]"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-11 h-11 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] overflow-hidden shrink-0 flex items-center justify-center">
                              {d.mainImage ? (
                                <ProtectedStorageImage
                                  src={d.mainImage}
                                  alt={d.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <AlertTriangle className="w-4 h-4 text-amber-600" />
                              )}
                            </div>
                            <div className="min-w-0">
                              {isEditing ? (
                                <div className="space-y-1">
                                  <input
                                    type="text"
                                    value={editName}
                                    onChange={(e) => setEditName(e.target.value)}
                                    className="h-7 px-2 rounded border border-[#C5A574] text-xs w-44"
                                  />
                                  <div className="flex gap-1">
                                    <input
                                      type="text"
                                      value={editDimensions}
                                      onChange={(e) => setEditDimensions(e.target.value)}
                                      placeholder="Dimensions (e.g. 6 in × 10 ft)"
                                      className="h-7 px-2 rounded border border-[#E8E2D8] text-[11px] w-28"
                                    />
                                    <select
                                      value={editUnit}
                                      onChange={(e) => setEditUnit(e.target.value as PriceUnit)}
                                      className="h-7 px-1 rounded border border-[#E8E2D8] text-[10px] bg-white"
                                    >
                                      <option value="per roll">roll</option>
                                      <option value="per panel">panel</option>
                                      <option value="per sqft">sqft</option>
                                      <option value="per piece">piece</option>
                                    </select>
                                  </div>
                                  <input
                                    type="text"
                                    value={editImage}
                                    onChange={(e) => setEditImage(e.target.value)}
                                    placeholder="HTTPS or /images/... URL"
                                    className="h-7 px-2 rounded border border-[#E8E2D8] text-[11px] w-44 block"
                                  />
                                </div>
                              ) : (
                                <>
                                  <p className="font-semibold text-[#292929] truncate max-w-[200px]">{d.name}</p>
                                  {d.collection?.startsWith('WD12-') && (
                                    <button type="button" title={d.collection}
                                      className="flex items-center gap-2 text-xs text-emerald-900 underline"
                                      onClick={() => {
                                        setSelectedIds([]);
                                        setSearch(search === d.collection ? '' : d.collection || '');
                                      }}>
                                      {search === d.collection ? 'Show all drafts' : 'Show design colours'}
                                    </button>
                                  )}
                                  <p className="text-[11px] text-[#292929]/55">
                                    {d.dimensions || 'Missing dimensions'} · {d.unit}
                                  </p>
                                </>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editCode}
                              onChange={(e) => setEditCode(e.target.value)}
                              placeholder="WP-000001"
                              className="h-7 px-2 rounded border border-[#C5A574] text-xs uppercase w-28"
                            />
                          ) : (
                            <>
                              <p className="font-semibold text-[#292929]">
                                {d.code || <span className="text-amber-700">Auto on Publish</span>}
                              </p>
                              <p className="text-[11px] text-[#292929]/55">
                                {d.sourceType.toUpperCase()}
                                {d.sourcePageNumber ? ` · Pg ${d.sourcePageNumber}` : ''}
                                {d.supplierSku ? ` · Sup: ${d.supplierSku}` : ''}
                              </p>
                            </>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-medium text-[#292929]">
                            {categories.find((c) => c.id === d.categoryId)?.name || d.categoryId}
                          </p>
                          <p className="text-[11px] text-[#292929]/55">{d.brand || '—'}</p>
                        </td>
                        {isSuperAdmin && (
                          <td className="py-3 px-3 tabular-nums text-[#8C6D3F] font-medium">
                            {typeof d.purchasePrice === 'number'
                              ? formatCurrency(d.purchasePrice, currencySymbol)
                              : '—'}
                          </td>
                        )}
                        <td className="py-3 px-3 tabular-nums">
                          {isEditing ? (
                            <div className="space-y-1">
                              <input
                                type="number"
                                value={editPrice}
                                onChange={(e) => setEditPrice(e.target.value)}
                                placeholder="Selling ₹"
                                className="h-7 px-2 rounded border border-[#C5A574] text-xs w-24"
                              />
                              <input
                                type="text"
                                value={editDimensions}
                                onChange={(e) => setEditDimensions(e.target.value)}
                                placeholder="Dimensions"
                                className="h-7 px-2 rounded border border-[#E8E2D8] text-[11px] w-24 block"
                              />
                            </div>
                          ) : missingPrice ? (
                            <span className="text-amber-700 font-semibold">Missing</span>
                          ) : (
                            <span className="font-semibold text-[#292929]">
                              {formatCurrency(d.sellingPrice!, currencySymbol)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap gap-1 max-w-[220px]">
                            {missingPrice && (
                              <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 text-[10px] font-semibold">
                                Missing Price
                              </span>
                            )}
                            {missingImg && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-semibold">
                                Missing Image
                              </span>
                            )}
                            {!d.code && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-semibold">
                                Auto-SKU
                              </span>
                            )}
                            {!missingPrice && !missingImg && d.code && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold inline-flex items-center gap-0.5">
                                <CheckCircle2 className="w-3 h-3" /> Ready
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {isEditing ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => saveInlineEdit(d)}
                                className="h-7 px-2.5 rounded-lg bg-[#292929] text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Save className="w-3 h-3 text-[#C5A574]" /> Save
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startInlineEdit(d)}
                                className="w-7 h-7 rounded-lg hover:bg-[#FAF8F2] text-[#292929]/70 flex items-center justify-center cursor-pointer"
                                aria-label={`Edit draft ${d.name}`}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy || missingPrice || !rightsConfirmed}
                              onClick={() => handlePublishDrafts([d])}
                              title={
                                !rightsConfirmed
                                  ? 'Confirm publishing rights first'
                                  : missingPrice
                                    ? 'Set selling price before publishing'
                                    : 'Publish to live catalogue'
                              }
                              className="h-7 px-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                            >
                              Publish
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteDraft(d)}
                              className="w-7 h-7 rounded-lg hover:bg-red-50 text-red-600 flex items-center justify-center cursor-pointer"
                              aria-label={`Delete draft ${d.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )
              ) : (
                visiblePublished.map((p) => {
                  const priv = privateDetailsMap[p.id];
                  return (
                    <tr key={p.id}>
                      <td className="py-2.5 px-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(p.id)}
                          onChange={() => toggleSelect(p.id)}
                          className="w-4 h-4 accent-[#C5A574]"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5">
                          <img
                            src={p.thumbnailImage || p.images[0]}
                            alt={p.name}
                            className="w-10 h-10 rounded-xl object-cover bg-[#FAF8F2] border border-[#E8E2D8] shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-semibold text-[#292929] truncate max-w-[200px]">{p.name}</p>
                            <p className="text-[11px] text-[#292929]/55">{p.dimensions}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#292929]">{p.code}</p>
                        <p className="text-[11px] text-[#292929]/55">
                          {p.catalogueName || p.collection}
                          {p.sourcePageNumber ? ` · Pg ${p.sourcePageNumber}` : ''}
                        </p>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-medium text-[#292929]">
                          {categories.find((c) => c.id === p.categoryId)?.name || p.categoryId}
                        </p>
                        <p className="text-[11px] text-[#292929]/55">{p.brand}</p>
                      </td>
                      {isSuperAdmin && (
                        <td className="py-2.5 px-3 tabular-nums text-[#8C6D3F] font-medium">
                          {priv ? formatCurrency(priv.landedCost, currencySymbol) : '—'}
                        </td>
                      )}
                      <td className="py-2.5 px-3 font-semibold tabular-nums text-[#292929]">
                        {formatCurrency(p.price, currencySymbol)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[11px] font-semibold">
                          {p.availability}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleBulkProductAction({ published: false }, 'Unpublished')}
                          onMouseDown={() => setSelectedIds([p.id])}
                          className="h-7 px-2.5 rounded-lg bg-[#FAF8F2] border border-[#E8E2D8] text-[11px] font-semibold text-[#292929] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" /> Unpublish
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
