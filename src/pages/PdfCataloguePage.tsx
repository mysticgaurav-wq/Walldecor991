import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ExternalLink,
  Printer,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ASSETS } from '../data/assets';
import { t } from '../data/i18n';
import { CatalogueDocument } from '../types';
import { getPublishedProductsForCatalogue } from '../utils/catalogueImportEngine';
import { formatCurrency } from '../utils/materialCalculator';
import { ImageWithFallback } from '../components/ImageWithFallback';

export function PdfCataloguePage() {
  const { language, products, collections, categories, brands, catalogues, settings, navigate } = useApp();

  const [selectedCatalogueId, setSelectedCatalogueId] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedBrand, setSelectedBrand] = useState<string>('ALL');
  const [selectedCollection, setSelectedCollection] = useState<string>('ALL');
  const [selectedRoom, setSelectedRoom] = useState<string>('ALL');
  const [selectedMaterial, setSelectedMaterial] = useState<string>('ALL');
  const [selectedColor, setSelectedColor] = useState<string>('ALL');
  const [selectedDesign, setSelectedDesign] = useState<string>('ALL');
  const [selectedStyle, setSelectedStyle] = useState<string>('ALL');
  const [showFilters, setShowFilters] = useState<boolean>(false);

  const publicProducts = useMemo(
    () => products.filter((p) => p.published !== false && !p.archived),
    [products]
  );

  // Strictly only published catalogues (never exposes private supplierId or private sourcePdfStoragePath)
  const publishedCatalogues = useMemo(
    () => catalogues.filter((c) => c.published !== false && c.status !== 'archived'),
    [catalogues]
  );

  const facets = useMemo(() => {
    const rooms = new Set<string>();
    const materials = new Set<string>();
    const colors = new Set<string>();
    const designs = new Set<string>();
    const styles = new Set<string>();
    for (const p of publicProducts) {
      (p.rooms || []).forEach((r) => rooms.add(r));
      if (p.material) materials.add(p.material);
      if (p.color) colors.add(p.color);
      (p.colors || []).forEach((c) => colors.add(c.name));
      if (p.design) designs.add(p.design);
      if (p.style) styles.add(p.style);
      (p.styleTags || []).forEach((s) => styles.add(s));
    }
    return {
      rooms: Array.from(rooms).sort(),
      materials: Array.from(materials).sort(),
      colors: Array.from(colors).sort(),
      designs: Array.from(designs).sort(),
      styles: Array.from(styles).sort(),
    };
  }, [publicProducts]);

  const countDesignsForCatalogue = (catDoc: CatalogueDocument) =>
    getPublishedProductsForCatalogue(catDoc, publicProducts).length;

  const activeCatalogue = publishedCatalogues.find((c) => c.id === selectedCatalogueId) || null;
  const activeCatalogueProductIds = useMemo(() => {
    if (!activeCatalogue) return null;
    return new Set(getPublishedProductsForCatalogue(activeCatalogue, publicProducts).map((p) => p.id));
  }, [activeCatalogue, publicProducts]);

  const filteredProducts = useMemo(() => {
    return publicProducts.filter((p) => {
      if (activeCatalogueProductIds && !activeCatalogueProductIds.has(p.id)) {
        return false;
      }
      if (selectedCategory !== 'ALL' && p.categoryId !== selectedCategory) return false;
      if (selectedBrand !== 'ALL' && p.brand !== selectedBrand) return false;
      if (selectedCollection !== 'ALL' && p.collection !== selectedCollection) return false;
      if (selectedRoom !== 'ALL' && !(p.rooms || []).includes(selectedRoom)) return false;
      if (selectedMaterial !== 'ALL' && p.material !== selectedMaterial) return false;
      if (
        selectedColor !== 'ALL' &&
        p.color !== selectedColor &&
        !(p.colors || []).some((c) => c.name === selectedColor)
      ) {
        return false;
      }
      if (selectedDesign !== 'ALL' && p.design !== selectedDesign) return false;
      if (
        selectedStyle !== 'ALL' &&
        p.style !== selectedStyle &&
        !(p.styleTags || []).includes(selectedStyle)
      ) {
        return false;
      }
      return true;
    });
  }, [
    publicProducts,
    activeCatalogueProductIds,
    selectedCategory,
    selectedBrand,
    selectedCollection,
    selectedRoom,
    selectedMaterial,
    selectedColor,
    selectedDesign,
    selectedStyle,
  ]);

  const activeFilterCount = [
    selectedCatalogueId,
    selectedCategory,
    selectedBrand,
    selectedCollection,
    selectedRoom,
    selectedMaterial,
    selectedColor,
    selectedDesign,
    selectedStyle,
  ].filter((v) => v !== 'ALL').length;

  const resetAllFilters = () => {
    setSelectedCatalogueId('ALL');
    setSelectedCategory('ALL');
    setSelectedBrand('ALL');
    setSelectedCollection('ALL');
    setSelectedRoom('ALL');
    setSelectedMaterial('ALL');
    setSelectedColor('ALL');
    setSelectedDesign('ALL');
    setSelectedStyle('ALL');
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] overflow-hidden shrink-0">
            <ImageWithFallback
              src={ASSETS.tools.catalogue}
              alt="Digital Catalogue"
              priority
              className="w-full h-full object-cover"
            />
          </div>
          <div>
            <p className="text-xs font-medium text-[#8C6D3F]">
              Curated Digital Lookbooks &amp; Surface Library
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#292929] mt-0.5">
              {t(language, 'toolCatalogue')}
            </h1>
            <p className="text-xs sm:text-sm text-[#292929]/60 mt-0.5">
              Explore published interior collections by catalogue, brand, room, material, colour, or architectural style.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="h-11 px-4 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-2 cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4 text-[#8C6D3F]" />
            Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4 text-[#C5A574]" />
            Print / Save Sheet
          </button>
        </div>
      </div>

      {/* Published Digital Catalogue Cards */}
      {publishedCatalogues.length > 0 && (
        <section className="space-y-3 no-print">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base sm:text-lg font-semibold text-[#292929]">
              Digital Lookbook Collections ({publishedCatalogues.length})
            </h2>
            {selectedCatalogueId !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedCatalogueId('ALL')}
                className="text-xs font-semibold text-[#8C6D3F] hover:text-[#292929] cursor-pointer"
              >
                Show All Catalogues
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {publishedCatalogues.map((catDoc) => {
              const designCount = countDesignsForCatalogue(catDoc);
              const catMeta = categories.find((c) => c.id === catDoc.categoryId);
              const isSelected = selectedCatalogueId === catDoc.id;
              // Strictly expose View/Download PDF ONLY when admin explicitly enabled public PDF + confirmed publishing rights
              const canShowPublicPdf = Boolean(
                catDoc.isPublicPdf === true &&
                  catDoc.rightsConfirmed === true &&
                  catDoc.pdfUrl &&
                  !catDoc.pdfUrl.startsWith('data:')
              );

              return (
                <div
                  key={catDoc.id}
                  className={`bg-white rounded-3xl border overflow-hidden flex flex-col transition-all ${
                    isSelected ? 'border-[#C5A574] ring-2 ring-[#C5A574]/25' : 'border-[#E8E2D8]'
                  }`}
                >
                  <div className="h-40 bg-[#FAF8F2] relative overflow-hidden">
                    <ImageWithFallback
                      src={catDoc.coverImage || ASSETS.hero.livingRoom}
                      alt={catDoc.title}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-white/90 backdrop-blur-xs text-[11px] font-semibold text-[#292929]">
                      {catMeta?.name || catDoc.collectionName || 'Architectural Series'}
                    </div>
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                    <div>
                      <p className="text-[11px] font-semibold text-[#8C6D3F] uppercase tracking-wider">
                        {catDoc.brand || catDoc.collectionName || 'WALLDECOR99 Curated'}{' '}
                        {catDoc.year ? `· ${catDoc.year}` : ''}
                      </p>
                      <h3 className="font-display text-base font-semibold text-[#292929] mt-0.5 leading-snug">
                        {catDoc.title}
                      </h3>
                      <p className="text-xs text-[#292929]/60 mt-1 tabular-nums">
                        {designCount} published design{designCount === 1 ? '' : 's'}
                        {typeof catDoc.pageCount === 'number' && catDoc.pageCount > 0
                          ? ` · ${catDoc.pageCount} pages`
                          : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-2 border-t border-[#EDE6DB]">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCatalogueId(isSelected ? 'ALL' : catDoc.id);
                          document
                            .getElementById('catalogue-designs-grid')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className={`flex-1 h-9 px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#292929] text-white'
                            : 'bg-[#FAF8F2] hover:bg-[#EDE6DB] text-[#292929]'
                        }`}
                      >
                        {isSelected ? 'Viewing Collection' : 'View Collection'}
                        <ArrowRight className="w-3.5 h-3.5 text-[#8C6D3F]" />
                      </button>
                      {canShowPublicPdf && (
                        <a
                          href={catDoc.pdfUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="h-9 px-3 rounded-xl border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-1.5 shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-[#8C6D3F]" />
                          PDF
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Multi-Facet Customer Filter Bar (Category, Brand, Collection, Room, Material, Colour, Design, Style) */}
      {showFilters && (
        <section className="bg-white rounded-3xl p-5 border border-[#E8E2D8] space-y-3 no-print">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#292929]">
              Refine Digital Catalogue Specifications
            </h3>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="text-xs font-semibold text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset All
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <select
              aria-label="Filter by category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Categories</option>
              {categories
                .filter((c) => c.id !== 'all-products')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <select
              aria-label="Filter by brand"
              value={selectedBrand}
              onChange={(e) => setSelectedBrand(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Brands</option>
              {brands.map((b) => (
                <option key={b.id} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by collection"
              value={selectedCollection}
              onChange={(e) => setSelectedCollection(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Collections</option>
              {collections.map((col) => (
                <option key={col.id} value={col.name}>
                  {col.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by room"
              value={selectedRoom}
              onChange={(e) => setSelectedRoom(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Rooms</option>
              {facets.rooms.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by material"
              value={selectedMaterial}
              onChange={(e) => setSelectedMaterial(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Materials</option>
              {facets.materials.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by colour"
              value={selectedColor}
              onChange={(e) => setSelectedColor(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Colours</option>
              {facets.colors.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by design"
              value={selectedDesign}
              onChange={(e) => setSelectedDesign(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Designs</option>
              {facets.designs.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by style"
              value={selectedStyle}
              onChange={(e) => setSelectedStyle(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] text-xs"
            >
              <option value="ALL">All Styles</option>
              {facets.styles.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}

      {/* Quick Collection Strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar no-print">
        <button
          type="button"
          onClick={() => setSelectedCollection('ALL')}
          className={`px-4 py-2 rounded-xl text-xs font-medium whitespace-nowrap cursor-pointer ${
            selectedCollection === 'ALL'
              ? 'bg-[#292929] text-white'
              : 'bg-white border border-[#E8E2D8] text-[#292929]/75'
          }`}
        >
          Complete Edition ({publicProducts.length})
        </button>
        {collections.map((col) => (
          <button
            key={col.id}
            type="button"
            onClick={() => setSelectedCollection(col.name)}
            className={`px-4 py-2 rounded-xl text-xs font-medium whitespace-nowrap cursor-pointer ${
              selectedCollection === col.name
                ? 'bg-[#292929] text-white'
                : 'bg-white border border-[#E8E2D8] text-[#292929]/75'
            }`}
          >
            {col.name}
          </button>
        ))}
      </div>

      {/* Printable Architectural Lookbook Sheet */}
      <div
        id="catalogue-designs-grid"
        className="bg-white rounded-3xl p-6 sm:p-10 border border-[#E8E2D8] space-y-8"
      >
        <div className="pb-6 border-b border-[#EDE6DB] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="font-display text-2xl font-bold tracking-tight text-[#292929]">
              WALLDECOR<span className="text-[#8C6D3F]">99</span>
            </p>
            <p className="text-xs text-[#292929]/60 mt-1">
              {settings.tagline} · Architectural Surface Catalogue 2026
            </p>
          </div>
          <div className="text-left sm:text-right text-xs text-[#292929]/65">
            <p className="font-semibold text-[#292929]">
              {activeCatalogue
                ? activeCatalogue.title
                : selectedCollection === 'ALL'
                  ? 'Complete Published Edition'
                  : selectedCollection}
            </p>
            <p className="tabular-nums">{filteredProducts.length} Published Specifications</p>
          </div>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <p className="text-sm font-semibold text-[#292929]">No published designs match the current filters.</p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="h-9 px-4 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-xs font-semibold text-[#292929] cursor-pointer"
            >
              Clear All Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {filteredProducts.map((prod) => {
              const cat = categories.find((c) => c.id === prod.categoryId);
              return (
                <div
                  key={prod.id}
                  className="flex gap-4 pb-6 border-b border-[#EDE6DB] break-inside-avoid"
                >
                  <button
                    type="button"
                    onClick={() => navigate('product-detail', { productId: prod.id })}
                    className="w-28 h-28 sm:w-32 sm:h-32 rounded-2xl overflow-hidden bg-[#FAF8F2] shrink-0 cursor-pointer"
                  >
                    <ImageWithFallback
                      src={prod.thumbnailImage || prod.images[0]}
                      alt={prod.name}
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#8C6D3F] tabular-nums">
                      {prod.code} · {cat?.name ?? prod.categoryId}
                    </p>
                    <button
                      type="button"
                      onClick={() => navigate('product-detail', { productId: prod.id })}
                      className="text-left font-display text-sm sm:text-base font-semibold text-[#292929] hover:text-[#8C6D3F] leading-snug cursor-pointer"
                    >
                      {prod.name}
                    </button>
                    <p className="text-xs text-[#292929]/65">
                      {prod.brand} · {prod.material}
                    </p>
                    <p className="text-xs text-[#292929]/60">{prod.dimensions}</p>
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <span className="font-display text-sm font-semibold text-[#292929] tabular-nums">
                        {formatCurrency(prod.price, settings.currencySymbol)}{' '}
                        <span className="text-[11px] font-normal text-[#292929]/55">{prod.unit}</span>
                      </span>
                      <div className="flex items-center gap-1">
                        {prod.colors.slice(0, 3).map((c) => (
                          <span
                            key={c.name}
                            title={c.name}
                            className="w-3.5 h-3.5 rounded-full border border-[#292929]/20"
                            style={{ backgroundColor: c.hex }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="pt-2 flex items-center justify-between text-xs text-[#292929]/55">
          <span className="inline-flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-[#8C6D3F]" />
            WALLDECOR99 Digital Lookbook
          </span>
          <span>WhatsApp: +{settings.whatsappNumber}</span>
        </div>
      </div>
    </div>
  );
}
