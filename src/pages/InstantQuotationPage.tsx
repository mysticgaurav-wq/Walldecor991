import React, { useMemo, useState } from 'react';
import { FileCheck2, MessageCircle, Plus, Printer, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ASSETS } from '../data/assets';
import { t } from '../data/i18n';
import { QuotationItem } from '../types';
import { ImageWithFallback } from '../components/ImageWithFallback';
import {
  buildWhatsAppEnquiryUrl,
  calculateQuotationTotals,
  formatCurrency,
} from '../utils/materialCalculator';

export function InstantQuotationPage() {
  const {
    language,
    products,
    settings,
    draftQuoteItems,
    setDraftQuoteItems,
    saveQuotation,
    quotations,
  } = useApp();

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [projectTitle, setProjectTitle] = useState('Residence Interior Renovation');
  const [projectAddress, setProjectAddress] = useState('');
  const [selectedAddProductId, setSelectedAddProductId] = useState(products[0]?.id ?? '');
  const [addQty, setAddQty] = useState(2);
  const [includeInstallation, setIncludeInstallation] = useState(true);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [formError, setFormError] = useState('');
  const [lastSavedQuoteNo, setLastSavedQuoteNo] = useState<string | null>(null);

  const items: QuotationItem[] = draftQuoteItems;

  const totals = useMemo(
    () =>
      calculateQuotationTotals(items, {
        discountPercent,
        includeInstallation,
        installationRatePercent: settings.defaultInstallationPercent,
        gstPercent: settings.defaultGstPercent,
      }),
    [items, discountPercent, includeInstallation, settings]
  );

  const handleAddItem = () => {
    const product = products.find((p) => p.id === selectedAddProductId);
    if (!product || addQty <= 0) return;
    setDraftQuoteItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === product.id);
      if (idx >= 0) {
        return prev.map((item, i) =>
          i === idx ? { ...item, quantity: item.quantity + addQty } : item
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          productCode: product.code,
          productName: product.name,
          unit: product.unit,
          unitPrice: product.price,
          quantity: addQty,
          selectedColor: product.colors[0]?.name,
        },
      ];
    });
  };

  const handleUpdateQty = (productId: string, qty: number) => {
    setDraftQuoteItems((prev) =>
      prev.map((i) => (i.productId === productId ? { ...i, quantity: Math.max(1, qty) } : i))
    );
  };

  const handleRemoveItem = (productId: string) => {
    setDraftQuoteItems((prev) => prev.filter((i) => i.productId !== productId));
  };

  const handleSaveQuotation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !customerPhone.trim()) {
      setFormError('Please enter client name and phone number to generate a formal quotation.');
      return;
    }
    if (items.length === 0) {
      setFormError('Please add at least one product to the quotation.');
      return;
    }
    setFormError('');
    const created = saveQuotation({
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      projectTitle: projectTitle.trim() || 'WALLDECOR99 Estimate',
      projectAddress: projectAddress.trim() || 'Client Site',
      items,
      includeInstallation,
      installationRatePercent: settings.defaultInstallationPercent,
      gstPercent: settings.defaultGstPercent,
      discountPercent,
      subtotal: totals.subtotal,
      installationCost: totals.installationCost,
      gstAmount: totals.gstAmount,
      grandTotal: totals.grandTotal,
      status: 'Draft',
    });
    setLastSavedQuoteNo(created.quoteNumber);
  };

  const whatsappSummary = useMemo(() => {
    const lines = [
      `WALLDECOR99 Instant Quotation`,
      projectTitle ? `Project: ${projectTitle}` : '',
      customerName ? `Client: ${customerName}` : '',
      '',
      ...items.map(
        (i) =>
          `• ${i.productCode} ${i.productName} × ${i.quantity} (${i.unit}) = ${formatCurrency(
            i.unitPrice * i.quantity,
            settings.currencySymbol
          )}`
      ),
      '',
      `Subtotal: ${formatCurrency(totals.subtotal, settings.currencySymbol)}`,
      includeInstallation
        ? `Installation (${settings.defaultInstallationPercent}%): ${formatCurrency(
            totals.installationCost,
            settings.currencySymbol
          )}`
        : '',
      `GST (${settings.defaultGstPercent}%): ${formatCurrency(
        totals.gstAmount,
        settings.currencySymbol
      )}`,
      `Grand Total: ${formatCurrency(totals.grandTotal, settings.currencySymbol)}`,
    ].filter(Boolean);
    return lines.join('\n');
  }, [items, totals, projectTitle, customerName, includeInstallation, settings]);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] overflow-hidden shrink-0">
            <ImageWithFallback
              src={ASSETS.tools.quotation}
              alt="Instant Quotation"
              priority
              className="w-full h-full object-cover"
            />
          </div>
          <div>
            <p className="text-xs font-medium text-[#8C6D3F]">Itemized Estimate Generator</p>
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#292929] mt-0.5">
              {t(language, 'toolQuotation')}
            </h1>
            <p className="text-xs sm:text-sm text-[#292929]/60 mt-0.5">
              Assemble materials, compute GST and installation, print a clean quotation, or share via
              WhatsApp.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="h-11 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] border border-[#E8E2D8] text-xs font-semibold text-[#292929] inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <Printer className="w-4 h-4 text-[#8C6D3F]" />
          Print Quote
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Builder Form */}
        <form
          onSubmit={handleSaveQuotation}
          className="lg:col-span-7 bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-6"
        >
          {/* Add Material Line */}
          <div className="space-y-3 no-print">
            <h2 className="font-display text-sm font-semibold text-[#292929]">
              Add Material to Estimate
            </h2>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <select
                aria-label="Select product to add"
                value={selectedAddProductId}
                onChange={(e) => setSelectedAddProductId(e.target.value)}
                className="flex-1 h-11 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/12 text-xs sm:text-sm focus:outline-none focus:border-[#C5A574]"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name} ({formatCurrency(p.price, settings.currencySymbol)} {p.unit})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                aria-label="Quantity"
                value={addQty}
                onChange={(e) => setAddQty(Math.max(1, Number(e.target.value)))}
                className="w-full sm:w-22 h-11 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/12 text-sm text-center tabular-nums"
              />
              <button
                type="button"
                onClick={handleAddItem}
                className="h-11 px-4 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#3D3D3D] cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 text-[#C5A574]" />
                Add Line
              </button>
            </div>
          </div>

          {/* Line Items Table */}
          <div className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#292929]">
              Selected Line Items ({items.length})
            </h2>
            {items.length === 0 ? (
              <div className="rounded-2xl bg-[#FAF8F2] p-6 text-center text-xs sm:text-sm text-[#292929]/60">
                No items added yet. Select a material above or click "Get Quotation" on any product.
              </div>
            ) : (
              <div className="divide-y divide-[#EDE6DB] border border-[#EDE6DB] rounded-2xl overflow-hidden">
                {items.map((item) => (
                  <div
                    key={item.productId}
                    className="p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 bg-white"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-medium text-[#8C6D3F] tabular-nums">
                        {item.productCode}
                      </p>
                      <p className="text-xs sm:text-sm font-semibold text-[#292929] truncate">
                        {item.productName}
                      </p>
                      <p className="text-[11px] text-[#292929]/55 tabular-nums">
                        {formatCurrency(item.unitPrice, settings.currencySymbol)} {item.unit}
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <input
                        type="number"
                        min={1}
                        aria-label={`Quantity for ${item.productName}`}
                        value={item.quantity}
                        onChange={(e) => handleUpdateQty(item.productId, Number(e.target.value))}
                        className="w-16 h-9 px-2 rounded-lg border border-[#292929]/15 text-xs text-center font-semibold tabular-nums"
                      />
                      <span className="text-sm font-semibold text-[#292929] tabular-nums w-22 text-right">
                        {formatCurrency(item.unitPrice * item.quantity, settings.currencySymbol)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.productId)}
                        aria-label={`Remove ${item.productName}`}
                        className="p-1.5 text-[#292929]/45 hover:text-red-600 no-print cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Client & Terms */}
          <div className="pt-4 border-t border-[#EDE6DB] space-y-4">
            <h2 className="font-display text-sm font-semibold text-[#292929]">
              Client &amp; Project Details
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="quote-name" className="block text-xs text-[#292929]/65 mb-1">
                  Client Name *
                </label>
                <input
                  id="quote-name"
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. Meera Sharma"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/12 text-sm focus:outline-none focus:border-[#C5A574]"
                />
              </div>
              <div>
                <label htmlFor="quote-phone" className="block text-xs text-[#292929]/65 mb-1">
                  Phone / WhatsApp *
                </label>
                <input
                  id="quote-phone"
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="+91 98XXX XXXXX"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/12 text-sm focus:outline-none focus:border-[#C5A574]"
                />
              </div>
              <div>
                <label htmlFor="quote-project" className="block text-xs text-[#292929]/65 mb-1">
                  Project Title
                </label>
                <input
                  id="quote-project"
                  type="text"
                  value={projectTitle}
                  onChange={(e) => setProjectTitle(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/12 text-sm focus:outline-none focus:border-[#C5A574]"
                />
              </div>
              <div>
                <label htmlFor="quote-address" className="block text-xs text-[#292929]/65 mb-1">
                  Site City / Address
                </label>
                <input
                  id="quote-address"
                  type="text"
                  value={projectAddress}
                  onChange={(e) => setProjectAddress(e.target.value)}
                  placeholder="e.g. Gurugram, Sector 42"
                  className="w-full h-10 px-3 rounded-xl border border-[#292929]/12 text-sm focus:outline-none focus:border-[#C5A574]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#292929] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInstallation}
                  onChange={(e) => setIncludeInstallation(e.target.checked)}
                  className="w-4 h-4 accent-[#C5A574]"
                />
                Include Installation ({settings.defaultInstallationPercent}%)
              </label>

              <div className="flex items-center gap-2">
                <label htmlFor="quote-discount" className="text-xs text-[#292929]/65">
                  Trade Discount (%)
                </label>
                <input
                  id="quote-discount"
                  type="number"
                  min={0}
                  max={40}
                  value={discountPercent}
                  onChange={(e) => setDiscountPercent(Math.max(0, Number(e.target.value)))}
                  className="w-18 h-9 px-2.5 rounded-lg border border-[#292929]/12 text-xs text-center tabular-nums"
                />
              </div>
            </div>

            {formError && <p className="text-xs text-red-600">{formError}</p>}

            <button
              type="submit"
              className="w-full sm:w-auto px-6 h-11 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer no-print"
            >
              <FileCheck2 className="w-4 h-4 text-[#C5A574]" />
              Save Formal Quotation
            </button>

            {lastSavedQuoteNo && (
              <p className="text-xs font-medium text-[#8C6D3F] tabular-nums">
                Saved as {lastSavedQuoteNo} (synced to My Projects &amp; Admin Dashboard).
              </p>
            )}
          </div>
        </form>

        {/* Live Totals Card */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-4">
            <div className="pb-3 border-b border-[#EDE6DB]">
              <p className="font-display text-base font-bold text-[#292929]">
                WALLDECOR<span className="text-[#8C6D3F]">99</span> Estimate Summary
              </p>
              <p className="text-xs text-[#292929]/55 mt-0.5">{projectTitle}</p>
            </div>

            <dl className="divide-y divide-[#EDE6DB] text-xs sm:text-sm">
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#292929]/60">Materials Subtotal</dt>
                <dd className="font-medium tabular-nums">
                  {formatCurrency(totals.subtotal, settings.currencySymbol)}
                </dd>
              </div>
              {totals.discountAmount > 0 && (
                <div className="py-2.5 flex justify-between text-[#8C6D3F]">
                  <dt>Trade Discount ({discountPercent}%)</dt>
                  <dd className="font-medium tabular-nums">
                    -{formatCurrency(totals.discountAmount, settings.currencySymbol)}
                  </dd>
                </div>
              )}
              {includeInstallation && (
                <div className="py-2.5 flex justify-between">
                  <dt className="text-[#292929]/60">
                    Installation ({settings.defaultInstallationPercent}%)
                  </dt>
                  <dd className="font-medium tabular-nums">
                    {formatCurrency(totals.installationCost, settings.currencySymbol)}
                  </dd>
                </div>
              )}
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#292929]/60">GST ({settings.defaultGstPercent}%)</dt>
                <dd className="font-medium tabular-nums">
                  {formatCurrency(totals.gstAmount, settings.currencySymbol)}
                </dd>
              </div>
              <div className="py-3 flex justify-between text-lg">
                <dt className="font-display font-semibold text-[#292929]">Grand Total</dt>
                <dd className="font-display font-semibold text-[#8C6D3F] tabular-nums">
                  {formatCurrency(totals.grandTotal, settings.currencySymbol)}
                </dd>
              </div>
            </dl>

            <a
              href={buildWhatsAppEnquiryUrl(settings.whatsappNumber, whatsappSummary)}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full h-11 rounded-xl bg-[#C5A574] hover:bg-[#B49360] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors no-print"
            >
              <MessageCircle className="w-4 h-4" />
              Share Quotation on WhatsApp
            </a>
          </div>

          {quotations.length > 0 && (
            <div className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-3 no-print">
              <h2 className="font-display text-sm font-semibold text-[#292929]">
                Recent Saved Quotations ({quotations.length})
              </h2>
              <div className="space-y-2.5">
                {quotations.slice(0, 4).map((q) => (
                  <div
                    key={q.id}
                    className="p-3 rounded-2xl bg-[#FAF8F2] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#292929] tabular-nums">
                        {q.quoteNumber} · {q.status}
                      </p>
                      <p className="text-xs text-[#292929]/60 truncate">
                        {q.customerName} — {q.projectTitle}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[#8C6D3F] tabular-nums shrink-0">
                      {formatCurrency(q.grandTotal, settings.currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
