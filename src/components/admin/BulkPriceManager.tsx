import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeIndianRupee,
  Calculator,
  CheckCircle2,
  History,
  Lock,
  RotateCcw,
} from 'lucide-react';
import {
  Brand,
  BulkPriceRule,
  BulkPriceRuleType,
  CatalogueDocument,
  Category,
  Collection,
  PriceHistoryRecord,
  PriceRoundingInterval,
  Product,
  ProductPrivateDetail,
} from '../../types';
import { AuditActor } from '../../firebase/firestoreService';
import {
  applyBulkPriceUpdatesInFirestore,
  rollbackPriceBatchInFirestore,
  saveProductPrivateDetailInFirestore,
} from '../../firebase/catalogueImportService';
import { extractFriendlyErrorMessage } from '../../firebase/errorHandler';
import {
  calculateDiscountedPrice,
  calculateGrossMarginPercent,
  calculateLandedCost,
  calculatePriceWithGrossMargin,
  calculatePriceWithMarkup,
  previewBulkPriceChanges,
} from '../../utils/catalogueImportEngine';
import { formatCurrency } from '../../utils/materialCalculator';

interface BulkPriceManagerProps {
  products: Product[];
  categories: Category[];
  brands: Brand[];
  collections: Collection[];
  catalogues: CatalogueDocument[];
  privateDetailsMap: Record<string, ProductPrivateDetail>;
  priceHistory: PriceHistoryRecord[];
  currencySymbol: string;
  actor: AuditActor;
  isSuperAdmin: boolean;
  onPrivateDetailsChange: (next: Record<string, ProductPrivateDetail>) => void;
  onPriceHistoryChange: (next: PriceHistoryRecord[]) => void;
  onRefreshProducts: () => void;
  onToast: (msg: string) => void;
}

export function BulkPriceManager({
  products,
  categories,
  brands,
  collections,
  catalogues,
  privateDetailsMap,
  priceHistory,
  currencySymbol,
  actor,
  isSuperAdmin,
  onPrivateDetailsChange,
  onPriceHistoryChange,
  onRefreshProducts,
  onToast,
}: BulkPriceManagerProps) {
  const physicalCategories = categories.filter((c) => c.id !== 'all-products');

  // Bulk rule state
  const [ruleType, setRuleType] = useState<BulkPriceRuleType>('increase_percent');
  const [ruleValue, setRuleValue] = useState<number>(10);
  const [rounding, setRounding] = useState<PriceRoundingInterval>(50);
  const [scopeType, setScopeType] = useState<BulkPriceRule['scopeType']>('all');
  const [scopeValue, setScopeValue] = useState<string>('');
  const [applying, setApplying] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  // Per-Product Landed Cost Quick Editor
  const [costProductId, setCostProductId] = useState(products[0]?.id || '');
  const [purchasePrice, setPurchasePrice] = useState<number>(1400);
  const [freightCost, setFreightCost] = useState<number>(120);
  const [handlingCost, setHandlingCost] = useState<number>(50);
  const [additionalCost, setAdditionalCost] = useState<number>(30);
  const [dealerPrice, setDealerPrice] = useState<number>(2100);
  const [savingCost, setSavingCost] = useState(false);

  const preview = useMemo(
    () =>
      previewBulkPriceChanges(products, privateDetailsMap, {
        ruleType,
        value: Number(ruleValue),
        rounding,
        scopeType,
        scopeValue,
      }),
    [products, privateDetailsMap, ruleType, ruleValue, rounding, scopeType, scopeValue]
  );

  const batchGroups = useMemo(() => {
    const map = new Map<string, PriceHistoryRecord[]>();
    for (const r of priceHistory) {
      const list = map.get(r.batchId) || [];
      list.push(r);
      map.set(r.batchId, list);
    }
    return Array.from(map.entries()).map(([batchId, records]) => ({
      batchId,
      records,
      ruleSummary: records[0]?.ruleSummary || 'Bulk Update',
      actorEmail: records[0]?.actorEmail || '',
      createdAt: records[0]?.createdAt || '',
      rolledBack: records.every((r) => r.rolledBack),
    }));
  }, [priceHistory]);

  if (!isSuperAdmin) {
    return (
      <div className="bg-white rounded-3xl p-8 border border-[#E8E2D8] text-center space-y-2">
        <Lock className="w-8 h-8 text-[#8C6D3F] mx-auto" />
        <h3 className="font-display text-base font-semibold text-[#292929]">
          Bulk Price &amp; Profit Margin Engine — Super Admin Only
        </h3>
        <p className="text-xs text-[#292929]/65 max-w-md mx-auto">
          Landed costs, dealer prices, gross margins, and batch price rollbacks are strictly
          protected for Super Administrators.
        </p>
      </div>
    );
  }

  const landedPreview = calculateLandedCost({
    purchasePrice,
    freightCost,
    handlingCost,
    additionalCost,
  });
  const markup40 = calculatePriceWithMarkup(landedPreview, 40);
  const margin40 = calculatePriceWithGrossMargin(landedPreview, 40);
  const disc10 = calculateDiscountedPrice(margin40, 10);
  const selectedProduct = products.find((p) => p.id === costProductId);
  const liveMargin = selectedProduct
    ? calculateGrossMarginPercent(landedPreview, selectedProduct.price)
    : 0;

  const handleSaveLandedCost = async () => {
    if (!costProductId) return;
    setSavingCost(true);
    try {
      const detail: ProductPrivateDetail = {
        productId: costProductId,
        supplierName: selectedProduct?.brand || 'Primary Supplier',
        supplierSku: selectedProduct?.supplierSku,
        purchasePrice,
        freightCost,
        handlingCost,
        additionalCost,
        landedCost: landedPreview,
        grossMarginPercent: liveMargin,
        dealerPrice,
        retailPrice: selectedProduct?.price,
      };
      await saveProductPrivateDetailInFirestore(detail, actor);
      onPrivateDetailsChange({ ...privateDetailsMap, [costProductId]: detail });
      onToast(`Saved confidential landed cost (${formatCurrency(landedPreview, currencySymbol)}) to productPrivateDetails`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setSavingCost(false);
    }
  };

  const handleApplyBulkRule = async () => {
    if (preview.validationError || preview.items.length === 0) return;
    setApplying(true);
    try {
      const ruleSummary = `${ruleType.replace(/_/g, ' ')} (${ruleValue}, round ₹${rounding}) on ${scopeType}${scopeValue ? `:${scopeValue}` : ''}`;
      const res = await applyBulkPriceUpdatesInFirestore(preview.items, ruleSummary, actor);
      onPriceHistoryChange([...res.historyRecords, ...priceHistory]);
      onRefreshProducts();
      onToast(`Updated ${res.updatedCount} product prices (Batch ${res.batchId})`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setApplying(false);
    }
  };

  const handleRollbackBatch = async (batchId: string) => {
    setRollingBackId(batchId);
    try {
      const restored = await rollbackPriceBatchInFirestore(batchId, priceHistory, actor);
      onPriceHistoryChange(
        priceHistory.map((r) => (r.batchId === batchId ? { ...r, rolledBack: true } : r))
      );
      onRefreshProducts();
      onToast(`Rolled back batch ${batchId} — restored ${restored} product price(s)`);
    } catch (err) {
      onToast(extractFriendlyErrorMessage(err));
    } finally {
      setRollingBackId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Landed Cost & Margin Calculator (Private Super Admin) */}
      <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F] inline-flex items-center gap-1.5">
              <Calculator className="w-3.5 h-3.5" /> Confidential Cost Sheet · Never Public
            </p>
            <h3 className="font-display text-base font-semibold text-[#292929]">
              Landed Cost &amp; Margin Record (`productPrivateDetails`)
            </h3>
          </div>
          <button
            type="button"
            disabled={savingCost || !costProductId}
            onClick={handleSaveLandedCost}
            className="h-9 px-4 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {savingCost ? 'Saving...' : 'Save Private Cost Record'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Select Product</label>
            <select
              value={costProductId}
              onChange={(e) => {
                const pid = e.target.value;
                setCostProductId(pid);
                const existing = privateDetailsMap[pid];
                if (existing) {
                  setPurchasePrice(existing.purchasePrice);
                  setFreightCost(existing.freightCost ?? 0);
                  setHandlingCost(existing.handlingCost ?? 0);
                  setAdditionalCost(existing.additionalCost ?? 0);
                  setDealerPrice(existing.dealerPrice ?? 0);
                }
              }}
              className="w-full h-9 px-2.5 rounded-xl border border-[#E8E2D8] text-xs bg-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Purchase ₹</label>
            <input
              type="number"
              min={0}
              value={purchasePrice}
              onChange={(e) => setPurchasePrice(Number(e.target.value))}
              className="w-full h-9 px-2.5 rounded-xl border border-[#E8E2D8] text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Freight ₹</label>
            <input
              type="number"
              min={0}
              value={freightCost}
              onChange={(e) => setFreightCost(Number(e.target.value))}
              className="w-full h-9 px-2.5 rounded-xl border border-[#E8E2D8] text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Handling ₹</label>
            <input
              type="number"
              min={0}
              value={handlingCost}
              onChange={(e) => setHandlingCost(Number(e.target.value))}
              className="w-full h-9 px-2.5 rounded-xl border border-[#E8E2D8] text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Additional ₹</label>
            <input
              type="number"
              min={0}
              value={additionalCost}
              onChange={(e) => setAdditionalCost(Number(e.target.value))}
              className="w-full h-9 px-2.5 rounded-xl border border-[#E8E2D8] text-xs tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 bg-[#FAF8F2] rounded-2xl p-3.5 text-xs">
          <div>
            <span className="text-[10px] uppercase text-[#292929]/55 block">Landed Cost</span>
            <strong className="text-sm text-[#292929] tabular-nums">{formatCurrency(landedPreview, currencySymbol)}</strong>
          </div>
          <div>
            <span className="text-[10px] uppercase text-[#292929]/55 block">40% Markup Price</span>
            <strong className="text-sm text-[#292929] tabular-nums">{formatCurrency(markup40, currencySymbol)}</strong>
          </div>
          <div>
            <span className="text-[10px] uppercase text-[#292929]/55 block">40% Gross Margin</span>
            <strong className="text-sm text-[#292929] tabular-nums">{formatCurrency(margin40, currencySymbol)}</strong>
          </div>
          <div>
            <span className="text-[10px] uppercase text-[#292929]/55 block">After 10% Discount</span>
            <strong className="text-sm text-[#292929] tabular-nums">{formatCurrency(disc10, currencySymbol)}</strong>
          </div>
          <div>
            <span className="text-[10px] uppercase text-[#292929]/55 block">Current Live Margin</span>
            <strong className={`text-sm tabular-nums ${liveMargin < 15 ? 'text-red-600' : 'text-emerald-700'}`}>
              {liveMargin}%
            </strong>
          </div>
        </div>
      </div>

      {/* 2. Bulk Pricing Rule Builder + Before/After Preview */}
      <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F] inline-flex items-center gap-1.5">
              <BadgeIndianRupee className="w-3.5 h-3.5" /> Preview Before Applying · Full Rollback Audit
            </p>
            <h3 className="font-display text-base font-semibold text-[#292929]">
              Bulk Price Update Engine
            </h3>
          </div>
          <button
            type="button"
            disabled={applying || Boolean(preview.validationError) || preview.items.length === 0}
            onClick={handleApplyBulkRule}
            className="h-10 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <CheckCircle2 className="w-4 h-4 text-[#C5A574]" />
            {applying ? 'Applying Batch...' : `Apply to ${preview.items.filter((i) => i.newPrice !== i.oldPrice).length} Product(s)`}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Pricing Rule</label>
            <select
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as BulkPriceRuleType)}
              className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-xs bg-white"
            >
              <option value="increase_percent">Increase by %</option>
              <option value="decrease_percent">Decrease by %</option>
              <option value="increase_amount">Increase by Fixed ₹</option>
              <option value="decrease_amount">Decrease by Fixed ₹</option>
              <option value="markup_on_landed">Markup % on Landed Cost</option>
              <option value="target_gross_margin">Target Gross Margin %</option>
              <option value="discount_percent">Apply Discount %</option>
              <option value="fixed_price">Set Fixed Selling Price</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Value (% or ₹)</label>
            <input
              type="number"
              value={ruleValue}
              onChange={(e) => setRuleValue(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Rounding Rule</label>
            <select
              value={rounding}
              onChange={(e) => setRounding(Number(e.target.value) as PriceRoundingInterval)}
              className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-xs bg-white"
            >
              <option value={1}>Exact ₹1</option>
              <option value={10}>Nearest ₹10</option>
              <option value={50}>Nearest ₹50</option>
              <option value={99}>Psychological ₹99</option>
              <option value={100}>Nearest ₹100</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Scope</label>
            <select
              value={scopeType}
              onChange={(e) => {
                setScopeType(e.target.value as BulkPriceRule['scopeType']);
                setScopeValue('');
              }}
              className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-xs bg-white"
            >
              <option value="all">All Active Products</option>
              <option value="category">By Category</option>
              <option value="brand">By Brand</option>
              <option value="catalogue">By Catalogue</option>
              <option value="collection">By Collection</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">Target Filter</label>
            {scopeType === 'all' ? (
              <input
                disabled
                value="All published/active SKUs"
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs text-[#292929]/60"
              />
            ) : (
              <select
                value={scopeValue}
                onChange={(e) => setScopeValue(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-xs bg-white"
              >
                <option value="">Select target...</option>
                {scopeType === 'category' &&
                  physicalCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                {scopeType === 'brand' &&
                  brands.map((b) => (
                    <option key={b.id} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                {scopeType === 'catalogue' &&
                  catalogues.map((cat) => (
                    <option key={cat.id} value={cat.title}>
                      {cat.title}
                    </option>
                  ))}
                {scopeType === 'collection' &&
                  collections.map((col) => (
                    <option key={col.id} value={col.name}>
                      {col.name}
                    </option>
                  ))}
              </select>
            )}
          </div>
        </div>

        {preview.validationError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2 inline-flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            {preview.validationError}
          </p>
        )}

        {/* Before vs After Preview Table */}
        <div className="overflow-x-auto border border-[#EDE6DB] rounded-2xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAF8F2] border-b border-[#EDE6DB] text-[11px] uppercase text-[#292929]/60">
              <tr>
                <th className="py-2.5 px-3">SKU</th>
                <th className="py-2.5 px-3">Product</th>
                <th className="py-2.5 px-3">Landed Cost</th>
                <th className="py-2.5 px-3">Current Price</th>
                <th className="py-2.5 px-3">New Price</th>
                <th className="py-2.5 px-3">Change</th>
                <th className="py-2.5 px-3">Margin / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE6DB]">
              {preview.items.slice(0, 25).map((item) => (
                <tr key={item.productId}>
                  <td className="py-2 px-3 font-semibold text-[#292929]">{item.code}</td>
                  <td className="py-2 px-3 truncate max-w-[180px]">{item.name}</td>
                  <td className="py-2 px-3 tabular-nums text-[#8C6D3F]">
                    {item.landedCost !== undefined ? formatCurrency(item.landedCost, currencySymbol) : '—'}
                  </td>
                  <td className="py-2 px-3 tabular-nums">{formatCurrency(item.oldPrice, currencySymbol)}</td>
                  <td className="py-2 px-3 tabular-nums font-semibold text-[#292929]">
                    {formatCurrency(item.newPrice, currencySymbol)}
                  </td>
                  <td
                    className={`py-2 px-3 tabular-nums font-semibold ${
                      item.deltaAmount > 0
                        ? 'text-emerald-700'
                        : item.deltaAmount < 0
                          ? 'text-amber-700'
                          : 'text-[#292929]/50'
                    }`}
                  >
                    {item.deltaAmount >= 0 ? '+' : ''}
                    {item.deltaPercent}%
                  </td>
                  <td className="py-2 px-3 text-[11px]">
                    {item.warning ? (
                      <span className="text-red-700 font-medium">{item.warning}</span>
                    ) : item.projectedMarginPercent !== undefined ? (
                      <span className="text-emerald-700 font-semibold">{item.projectedMarginPercent}% gross</span>
                    ) : (
                      <span className="text-[#292929]/50">OK</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Price Change History & 1-Click Rollback */}
      <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-3">
        <h3 className="font-display text-base font-semibold text-[#292929] inline-flex items-center gap-2">
          <History className="w-4 h-4 text-[#8C6D3F]" />
          Price Change History &amp; Controlled Rollback ({batchGroups.length} batches)
        </h3>
        {batchGroups.length === 0 ? (
          <p className="text-xs text-[#292929]/55">
            No bulk price batches recorded yet. Every applied bulk update is logged here for instant rollback.
          </p>
        ) : (
          <div className="space-y-2">
            {batchGroups.map((batch) => (
              <div
                key={batch.batchId}
                className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#292929]">
                    {batch.ruleSummary}{' '}
                    <span className="text-[#8C6D3F]">({batch.records.length} SKU{batch.records.length === 1 ? '' : 's'})</span>
                  </p>
                  <p className="text-[11px] text-[#292929]/55">
                    Batch {batch.batchId} · By {batch.actorEmail} · {batch.createdAt.slice(0, 16).replace('T', ' ')}
                  </p>
                </div>
                {batch.rolledBack ? (
                  <span className="px-2.5 py-1 rounded-lg bg-[#EDE6DB] text-[#292929]/65 text-[11px] font-semibold">
                    Rolled Back
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={rollingBackId === batch.batchId}
                    onClick={() => handleRollbackBatch(batch.batchId)}
                    className="h-8 px-3 rounded-xl bg-white border border-[#C5A574] hover:bg-[#EDE6DB] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#8C6D3F]" />
                    {rollingBackId === batch.batchId ? 'Restoring...' : 'Rollback Batch'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
