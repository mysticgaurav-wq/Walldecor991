import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { AvailabilityStatus, Product } from '../types';
import { defaultSearchAdapter } from '../firebase/searchAdapter';
import {
  extractFacetOptions,
  filterAndPaginateProducts,
  SortOption,
} from '../utils/catalogueEngine';
import { ProductCardSkeleton } from '../components/ImageWithFallback';
import { ProductCard } from '../components/ProductCard';
import { SearchBar } from '../components/SearchBar';

export function ProductListingPage() {
  const {
    language,
    products,
    categories,
    filters,
    setFilters,
    resetFilters,
    catalogueSource,
    loadingCatalogue,
    hasMoreFirestoreProducts,
    loadingMoreProducts,
    loadMoreFirestoreProducts,
  } = useApp();
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [cloudSearchHits, setCloudSearchHits] = useState<Product[] | null>(null);
  const [searchingCloud, setSearchingCloud] = useState(false);

  const visibleProducts = useMemo(
    () => products.filter((p) => p.published !== false && !p.archived),
    [products]
  );

  // Debounced Firestore prefix & keyword search when live Firestore catalogue is active
  useEffect(() => {
    const q = filters.query.trim();
    if (catalogueSource !== 'firestore' || q.length < 2) {
      setCloudSearchHits(null);
      setSearchingCloud(false);
      return;
    }
    let cancelled = false;
    setSearchingCloud(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await defaultSearchAdapter.searchProducts({
          term: q,
          categoryId: filters.categoryId,
          pageSize: 24,
        });
        if (!cancelled) {
          setCloudSearchHits(res.items.length > 0 ? res.items : null);
        }
      } catch {
        if (!cancelled) setCloudSearchHits(null);
      } finally {
        if (!cancelled) setSearchingCloud(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [catalogueSource, filters.query, filters.categoryId]);

  useEffect(() => {
    setIsTransitioning(true);
    const timer = window.setTimeout(() => setIsTransitioning(false), 140);
    return () => window.clearTimeout(timer);
  }, [filters.categoryId, filters.room, filters.styleTag, filters.page]);

  const activeCategory = useMemo(
    () => categories.find((c) => c.id === filters.categoryId),
    [categories, filters.categoryId]
  );

  // Scope facet options dynamically by selected category (or all products)
  const categoryScopedProducts = useMemo(() => {
    if (!filters.categoryId || filters.categoryId === 'all-products') return visibleProducts;
    return visibleProducts.filter((p) => p.categoryId === filters.categoryId);
  }, [visibleProducts, filters.categoryId]);

  const facets = useMemo(
    () => extractFacetOptions(categoryScopedProducts.length ? categoryScopedProducts : visibleProducts),
    [categoryScopedProducts, visibleProducts]
  );

  const effectiveSourceProducts = useMemo(() => {
    if (!cloudSearchHits || cloudSearchHits.length === 0) return visibleProducts;
    const merged = new Map<string, Product>();
    for (const p of cloudSearchHits) merged.set(p.id, p);
    for (const p of visibleProducts) {
      if (!merged.has(p.id)) merged.set(p.id, p);
    }
    return Array.from(merged.values());
  }, [cloudSearchHits, visibleProducts]);

  const paginated = useMemo(
    () => filterAndPaginateProducts(effectiveSourceProducts, filters, categories),
    [effectiveSourceProducts, filters, categories]
  );

  // Clamp page cleanly if active filters shrink totalPages
  useEffect(() => {
    if (filters.page > paginated.totalPages && paginated.totalPages >= 1) {
      setFilters((prev) => ({ ...prev, page: paginated.totalPages }));
    }
  }, [filters.page, paginated.totalPages, setFilters]);

  const pageNumbers = useMemo(() => {
    const total = paginated.totalPages;
    const current = paginated.currentPage;
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const pages: Array<number | 'ellipsis'> = [1];
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    if (start > 2) pages.push('ellipsis');
    for (let p = start; p <= end; p++) pages.push(p);
    if (end < total - 1) pages.push('ellipsis');
    pages.push(total);
    return pages;
  }, [paginated.totalPages, paginated.currentPage]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.categoryId && filters.categoryId !== 'all-products') count++;
    if (filters.subcategory) count++;
    if (filters.room) count++;
    if (filters.styleTag) count++;
    if (filters.color) count++;
    if (filters.design) count++;
    if (filters.material) count++;
    if (filters.brand) count++;
    if (filters.collection) count++;
    if (filters.minPrice !== null || filters.maxPrice !== null) count++;
    if (filters.availability) count++;
    return count;
  }, [filters]);

  const updateFilter = <K extends keyof typeof filters>(key: K, value: (typeof filters)[K]) => {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
      ...(key === 'categoryId' ? { subcategory: '' } : {}),
      page: 1,
    }));
  };

  const renderFilterControls = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between pb-2 border-b border-[#EDE6DB]">
        <h2 className="font-display text-sm font-semibold text-[#292929]">
          {t(language, 'filters')}
          {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
        </h2>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={() => resetFilters(false)}
            className="text-xs font-medium text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            {t(language, 'clearFilters')}
          </button>
        )}
      </div>

      {/* Category */}
      <div>
        <label htmlFor="filter-category" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Category
        </label>
        <select
          id="filter-category"
          value={filters.categoryId}
          onChange={(e) => updateFilter('categoryId', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="all-products">All Products</option>
          {categories
            .filter((c) => c.id !== 'all-products')
            .map((cat) => (
              <option key={cat.id} value={cat.id}>
                {language === 'hi' ? cat.nameHi : cat.name}
              </option>
            ))}
        </select>
      </div>

      {/* Room */}
      <div>
        <label htmlFor="filter-room" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Room
        </label>
        <select
          id="filter-room"
          value={filters.room}
          onChange={(e) => updateFilter('room', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">All Rooms</option>
          {facets.rooms.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>

      {/* Material & Style */}
      <div>
        <label htmlFor="filter-style-tag" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Material / Style
        </label>
        <select
          id="filter-style-tag"
          value={filters.styleTag}
          onChange={(e) => updateFilter('styleTag', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">All Styles & Finishes</option>
          {facets.styleTags.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>

      {/* Subcategory */}
      <div>
        <label htmlFor="filter-subcategory" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Subcategory
        </label>
        <select
          id="filter-subcategory"
          value={filters.subcategory}
          onChange={(e) => updateFilter('subcategory', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">All Subcategories</option>
          {facets.subcategories.map((sub) => (
            <option key={sub} value={sub}>
              {sub}
            </option>
          ))}
        </select>
      </div>

      {/* Colour */}
      <div>
        <label htmlFor="filter-color" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Colour
        </label>
        <select
          id="filter-color"
          value={filters.color}
          onChange={(e) => updateFilter('color', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/10 text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">All Colours</option>
          {facets.colors.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Design */}
      <div>
        <label htmlFor="filter-design" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Design
        </label>
        <select
          id="filter-design"
          value={filters.design}
          onChange={(e) => updateFilter('design', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/10 text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">All Designs</option>
          {facets.designs.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>

      {/* Material */}
      <div>
        <label htmlFor="filter-material" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Material
        </label>
        <select
          id="filter-material"
          value={filters.material}
          onChange={(e) => updateFilter('material', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/10 text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">All Materials</option>
          {facets.materials.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      {/* Brand */}
      <div>
        <label htmlFor="filter-brand" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Brand
        </label>
        <select
          id="filter-brand"
          value={filters.brand}
          onChange={(e) => updateFilter('brand', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/10 text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">All Brands</option>
          {facets.brands.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </div>

      {/* Collection */}
      <div>
        <label htmlFor="filter-collection" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Collection
        </label>
        <select
          id="filter-collection"
          value={filters.collection}
          onChange={(e) => updateFilter('collection', e.target.value)}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/10 text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">All Collections</option>
          {facets.collections.map((col) => (
            <option key={col} value={col}>
              {col}
            </option>
          ))}
        </select>
      </div>

      {/* Price Range */}
      <div>
        <p className="text-xs font-medium text-[#292929]/70 mb-1.5">Price Range (₹)</p>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            min={0}
            aria-label="Minimum price"
            placeholder="Min ₹"
            value={filters.minPrice ?? ''}
            onChange={(e) =>
              updateFilter('minPrice', e.target.value ? Number(e.target.value) : null)
            }
            className="h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/10 text-xs text-[#292929] focus:outline-none focus:border-[#C5A574] tabular-nums"
          />
          <input
            type="number"
            min={0}
            aria-label="Maximum price"
            placeholder="Max ₹"
            value={filters.maxPrice ?? ''}
            onChange={(e) =>
              updateFilter('maxPrice', e.target.value ? Number(e.target.value) : null)
            }
            className="h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/10 text-xs text-[#292929] focus:outline-none focus:border-[#C5A574] tabular-nums"
          />
        </div>
      </div>

      {/* Availability */}
      <div>
        <label htmlFor="filter-availability" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
          Availability
        </label>
        <select
          id="filter-availability"
          value={filters.availability}
          onChange={(e) => updateFilter('availability', e.target.value as AvailabilityStatus | '')}
          className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#292929]/10 text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
        >
          <option value="">Any Availability</option>
          <option value="In Stock">In Stock</option>
          <option value="Low Stock">Low Stock</option>
          <option value="Made to Order">Made to Order</option>
        </select>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Category Header */}
      <div className="bg-white rounded-3xl p-4 sm:p-6 border border-[#E8E2D8] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 sm:gap-4">
          {activeCategory && (
            <img
              src={activeCategory.iconImage}
              alt=""
              className="w-13 h-13 sm:w-16 sm:h-16 rounded-2xl object-cover bg-[#FAF8F2] border border-[#E8E2D8] shrink-0"
            />
          )}
          <div>
            <h1 className="font-display text-lg sm:text-2xl font-semibold text-[#292929]">
              {filters.room
                ? `${filters.room} Collection`
                : filters.styleTag
                  ? `${filters.styleTag} Finishes & Designs`
                  : filters.collection
                    ? filters.collection
                    : activeCategory
                      ? language === 'hi'
                        ? activeCategory.nameHi
                        : activeCategory.name
                      : 'All Products'}
            </h1>
            <p className="text-xs sm:text-sm text-[#292929]/60 mt-0.5">
              {activeCategory?.shortDesc ??
                'Explore our architectural wallpapers, panels, flooring, blinds & surfaces.'}
            </p>
          </div>
        </div>

        <div className="w-full md:w-80 lg:w-96">
          <SearchBar
            compact
            initialValue={filters.query}
            onSearchSubmit={(q) => updateFilter('query', q)}
          />
        </div>
      </div>

      {/* Category Quick Switch Bar (Interactive Filter Tabs) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        <button
          type="button"
          onClick={() => updateFilter('categoryId', 'all-products')}
          className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            filters.categoryId === 'all-products' || !filters.categoryId
              ? 'bg-[#292929] text-white'
              : 'bg-white text-[#292929]/75 border border-[#E8E2D8] hover:border-[#C5A574]'
          }`}
        >
          {language === 'hi' ? 'सभी उत्पाद' : 'All Products'}
        </button>
        {categories
          .filter((c) => c.id !== 'all-products')
          .map((cat) => {
            const active = filters.categoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => updateFilter('categoryId', cat.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#292929] text-white'
                    : 'bg-white text-[#292929]/75 border border-[#E8E2D8] hover:border-[#C5A574]'
                }`}
              >
                {language === 'hi' ? cat.nameHi : cat.name}
              </button>
            );
          })}
      </div>

      {/* Active Contextual Filters Strip (Removable) */}
      {(filters.room || filters.styleTag || filters.collection) && (
        <div className="flex flex-wrap items-center gap-2">
          {filters.room && (
            <button
              type="button"
              onClick={() => updateFilter('room', '')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#C5A574] text-xs font-medium text-[#292929] cursor-pointer"
            >
              Room: {filters.room}
              <X className="w-3.5 h-3.5 text-[#8C6D3F]" />
            </button>
          )}
          {filters.styleTag && (
            <button
              type="button"
              onClick={() => updateFilter('styleTag', '')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#C5A574] text-xs font-medium text-[#292929] cursor-pointer"
            >
              Style: {filters.styleTag}
              <X className="w-3.5 h-3.5 text-[#8C6D3F]" />
            </button>
          )}
          {filters.collection && (
            <button
              type="button"
              onClick={() => updateFilter('collection', '')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#C5A574] text-xs font-medium text-[#292929] cursor-pointer"
            >
              Collection: {filters.collection}
              <X className="w-3.5 h-3.5 text-[#8C6D3F]" />
            </button>
          )}
        </div>
      )}

      {/* Toolbar: Results Count, Mobile Filters Trigger, Sort & Grid/List View */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs sm:text-sm text-[#292929]/65 tabular-nums">
          {t(language, 'showingResults')}{' '}
          <span className="font-semibold text-[#292929]">
            {paginated.totalItems === 0 ? 0 : paginated.startIndex + 1}–{paginated.endIndex}
          </span>{' '}
          {t(language, 'of')}{' '}
          <span className="font-semibold text-[#292929]">{paginated.totalItems}</span>{' '}
          {t(language, 'productsLabel')}
        </p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileFilterOpen(true)}
            className="lg:hidden h-10 px-3.5 rounded-xl bg-white border border-[#292929]/12 text-xs font-medium text-[#292929] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#8C6D3F]" />
            {t(language, 'filters')}
            {activeFilterCount > 0 && ` (${activeFilterCount})`}
          </button>

          <label htmlFor="sort-products" className="sr-only">
            {t(language, 'sortBy')}
          </label>
          <select
            id="sort-products"
            value={filters.sortBy}
            onChange={(e) => updateFilter('sortBy', e.target.value as SortOption)}
            className="h-10 px-3 rounded-xl bg-white border border-[#292929]/12 text-xs font-medium text-[#292929] focus:outline-none focus:border-[#C5A574]"
          >
            <option value="featured">Sort: Featured</option>
            <option value="price-asc">Price: Low to High</option>
            <option value="price-desc">Price: High to Low</option>
            <option value="name-asc">Name: A to Z</option>
            <option value="newest">Newest Arrivals</option>
          </select>

          <div
            className="inline-flex items-center bg-white border border-[#292929]/12 rounded-xl p-1"
            role="group"
            aria-label="View layout"
          >
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-[#292929] text-white'
                  : 'text-[#292929]/60 hover:text-[#292929]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-[#292929] text-white'
                  : 'text-[#292929]/60 hover:text-[#292929]'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Listing Grid + Desktop Filter Rail */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-6 items-start">
        <aside className="hidden lg:block bg-white rounded-2xl p-5 border border-[#E8E2D8] sticky top-22 max-h-[calc(100vh-7rem)] overflow-y-auto">
          {renderFilterControls()}
        </aside>

        <div className="space-y-6">
          {isTransitioning || loadingCatalogue || searchingCloud ? (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-5">
              {Array.from({ length: 6 }).map((_, idx) => (
                <ProductCardSkeleton key={idx} />
              ))}
            </div>
          ) : paginated.items.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E8E2D8] p-12 text-center space-y-3">
              <p className="font-display text-base font-semibold text-[#292929]">
                {t(language, 'noProductsFound')}
              </p>
              <p className="text-xs sm:text-sm text-[#292929]/60">
                Try clearing one or more filters or broadening your search keywords.
              </p>
              <button
                type="button"
                onClick={() => resetFilters(false)}
                className="mt-2 px-5 py-2.5 rounded-xl bg-[#292929] text-white text-xs font-medium cursor-pointer"
              >
                {t(language, 'clearFilters')}
              </button>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-5">
              {paginated.items.map((product) => (
                <ProductCard key={product.id} product={product} viewMode="grid" />
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              {paginated.items.map((product) => (
                <ProductCard key={product.id} product={product} viewMode="list" />
              ))}
            </div>
          )}

          {/* Pagination Bar (Prepared for 10,000+ SKU Catalogue) */}
          {paginated.totalPages > 1 && (
            <nav
              aria-label="Catalogue pagination"
              className="flex items-center justify-center gap-2 pt-2"
            >
              <button
                type="button"
                disabled={paginated.currentPage <= 1}
                onClick={() =>
                  setFilters((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))
                }
                aria-label="Previous page"
                className="h-10 px-3 rounded-xl bg-white border border-[#292929]/12 text-xs font-medium text-[#292929] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Prev
              </button>

              {pageNumbers.map((item, idx) =>
                item === 'ellipsis' ? (
                  <span
                    key={`ellipsis-${idx}`}
                    aria-hidden="true"
                    className="px-1.5 text-xs text-[#292929]/45 select-none"
                  >
                    …
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setFilters((prev) => ({ ...prev, page: item }))}
                    aria-current={item === paginated.currentPage ? 'page' : undefined}
                    className={`w-10 h-10 rounded-xl text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      item === paginated.currentPage
                        ? 'bg-[#292929] text-white'
                        : 'bg-white border border-[#292929]/12 text-[#292929] hover:border-[#C5A574]'
                    }`}
                  >
                    {item}
                  </button>
                )
              )}

              <button
                type="button"
                disabled={paginated.currentPage >= paginated.totalPages}
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    page: Math.min(paginated.totalPages, prev.page + 1),
                  }))
                }
                aria-label="Next page"
                className="h-10 px-3 rounded-xl bg-white border border-[#292929]/12 text-xs font-medium text-[#292929] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
              >
                Next
                <ChevronRight className="w-4 h-4" />
              </button>
            </nav>
          )}
          {/* Firestore Cursor Pagination Trigger (Scalable for 10,000+ SKUs) */}
          {hasMoreFirestoreProducts && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMoreProducts}
                onClick={() => void loadMoreFirestoreProducts()}
                className="h-11 px-6 rounded-xl bg-white border border-[#C5A574] hover:bg-[#FAF8F2] text-xs font-semibold text-[#292929] inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                {loadingMoreProducts && <Loader2 className="w-4 h-4 animate-spin text-[#8C6D3F]" />}
                {loadingMoreProducts ? 'Loading Next Page...' : 'Load More Catalogue SKUs'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Slide-Over Filter Drawer */}
      {mobileFilterOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#292929]/45 backdrop-blur-xs flex justify-end lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Filter products"
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            className="w-[86%] max-w-sm bg-white h-full flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-[#EDE6DB]">
              <span className="font-display text-base font-semibold text-[#292929]">
                {t(language, 'filters')}
              </span>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                aria-label="Close filters"
                className="w-10 h-10 rounded-xl flex items-center justify-center text-[#292929]/70"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">{renderFilterControls()}</div>
            <div className="p-4 border-t border-[#EDE6DB] bg-[#FAF8F2]">
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="w-full h-11 rounded-xl bg-[#292929] text-white text-sm font-medium"
              >
                Show {paginated.totalItems} Products
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
