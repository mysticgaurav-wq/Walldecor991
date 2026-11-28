import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  MapPin,
  MessageCircle,
  PhoneCall,
} from 'lucide-react';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { useApp } from '../context/AppContext';
import { ASSETS } from '../data/assets';
import { t } from '../data/i18n';
import { MATERIAL_STYLE_COLLECTIONS, ROOM_COLLECTIONS } from '../data/seedData';
import { buildWhatsAppEnquiryUrl } from '../utils/materialCalculator';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { ProductCard } from '../components/ProductCard';
import { SearchBar } from '../components/SearchBar';

const HERO_SLIDES = [
  {
    id: 'slide-living',
    image: ASSETS.hero.livingRoom,
    eyebrow: '2026 Architectural Surfaces',
    headline: 'Transform Your Space',
    sub: 'Wallpapers · Fluted Panels · Herringbone Flooring',
    targetCategory: 'wallpaper',
  },
  {
    id: 'slide-dining',
    image: ASSETS.hero.diningMarble,
    eyebrow: 'Calacatta Privé Edition',
    headline: 'Seamless Stone Elegance',
    sub: 'UV Marble Sheets · Motorized Blinds · Crown Cornices',
    targetCategory: 'uv-marble-sheets',
  },
  {
    id: 'slide-bedroom',
    image: ASSETS.hero.bedroomMural,
    eyebrow: 'Bespoke Canvas Murals',
    headline: 'Quiet Luxury Bedrooms',
    sub: 'Custom Wall Murals · Acoustic Oak Slats',
    targetCategory: 'customized-wallpaper',
  },
];

export function HomePage() {
  const {
    language,
    categories,
    products,
    collections,
    banners,
    recentlyViewedIds,
    selectedLocation,
    settings,
    navigate,
    openCalculatorMode,
    showToast,
  } = useApp();

  const activeBanners = useMemo(() => {
    const live = banners.filter((b) => b.active);
    return live.length > 0 ? live : HERO_SLIDES;
  }, [banners]);

  const [slideIndex, setSlideIndex] = useState(0);

  useEffect(() => {
    setSlideIndex(0);
  }, [activeBanners.length]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % activeBanners.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [activeBanners.length]);

  const publicProducts = useMemo(
    () => products.filter((p) => p.published !== false && !p.archived),
    [products]
  );

  const sortedCategories = useMemo(
    () =>
      [...categories]
        .filter((c) => c.id !== 'all-products')
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .slice(0, 12),
    [categories]
  );

  const trendingProducts = useMemo(() => {
    const flagged = publicProducts.filter((p) => p.trending || p.featured);
    return (flagged.length > 0 ? flagged : publicProducts).slice(0, 8);
  }, [publicProducts]);

  const recentlyViewedProducts = useMemo(() => {
    const map = new Map(publicProducts.map((p) => [p.id, p]));
    const resolved = recentlyViewedIds
      .map((id) => map.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    return (resolved.length > 0 ? resolved : publicProducts.slice(0, 4)).slice(0, 4);
  }, [publicProducts, recentlyViewedIds]);

  const smartTools = useMemo(
    () => [
      {
        id: 'tool-calc-wallpaper',
        title: 'Wallpaper Rolls Calculator',
        desc: 'Exact strips, pattern repeat, trimming & roll count',
        image: ASSETS.categories.wallpaper,
        onClick: () => openCalculatorMode('wallpaper'),
      },
      {
        id: 'tool-calc-panel',
        title: 'WPC & PVC Panel Calculator',
        desc: '6"×10\' WPC & 10"×10\' PVC columns, cuts & offcuts',
        image: ASSETS.categories.wallPanels,
        onClick: () => openCalculatorMode('wpc-panels'),
      },
      {
        id: 'tool-calc-uv',
        title: 'UV Marble Sheet Calculator',
        desc: '4\'×8\' and 4\'×10\' marble sheets with seam allowance',
        image: ASSETS.categories.uvMarble,
        onClick: () => openCalculatorMode('uv-marble'),
      },
      {
        id: 'tool-calc-flooring',
        title: 'Flooring Calculator',
        desc: 'Calculate SPC / wooden flooring by sq.ft or boxes',
        image: ASSETS.categories.flooring,
        onClick: () => openCalculatorMode('flooring'),
      },
      {
        id: 'tool-calc-blinds',
        title: 'Window Blinds Calculator',
        desc: 'Multi-window sizing with minimum billing sq.ft',
        image: ASSETS.categories.blinds,
        onClick: () => openCalculatorMode('blinds'),
      },
      {
        id: 'tool-catalogue',
        title: t(language, 'toolCatalogue'),
        desc: 'Browse & download printable digital lookbooks',
        image: ASSETS.tools.catalogue,
        onClick: () => navigate('catalogue-pdf'),
      },
      ...(FEATURE_FLAGS.advancedBilling
        ? [
            {
              id: 'tool-quotation',
              title: t(language, 'toolQuotation'),
              desc: 'Itemized GST estimates with WhatsApp & print export',
              image: ASSETS.tools.quotation,
              onClick: () => navigate('quotation'),
            },
            {
              id: 'tool-combinations',
              title: t(language, 'toolCombinations'),
              desc: 'Architect-matched surface palettes for complete rooms',
              image: ASSETS.categories.interiorCombos,
              onClick: () => navigate('combinations'),
            },
            {
              id: 'tool-projects',
              title: t(language, 'toolProjects'),
              desc: 'Saved room measurements, quotes & material lists',
              image: ASSETS.tools.projects,
              onClick: () => navigate('projects'),
            },
          ]
        : []),
    ],
    [language, navigate, openCalculatorMode]
  );

  const activeSlide = activeBanners[slideIndex] || activeBanners[0];
  const whatsappUrl = buildWhatsAppEnquiryUrl(
    settings.whatsappNumber,
    `Hello WALLDECOR99 Concierge (${selectedLocation}),\nI need guidance selecting interior materials and samples for my space.`
  );

  return (
    <div className="space-y-7 sm:space-y-10">
      {/* B. Rounded Search Bar with Suggestions */}
      <section aria-label="Search catalogue" className="max-w-3xl mx-auto">
        <SearchBar />
      </section>

      {/* C. Compact Premium Interior Hero Banner (minimal text so 3D categories appear quickly) */}
      <section aria-label="Featured interior collections">
        <div className="relative rounded-2xl sm:rounded-3xl overflow-hidden bg-[#292929] border border-[#E8E2D8] shadow-[0_8px_28px_rgba(41,41,41,0.08)] h-[200px] sm:h-[245px] lg:h-[290px]">
          {activeBanners.map((slide, idx) => (
            <div
              key={slide.id}
              className={`absolute inset-0 transition-opacity duration-700 ${
                idx === slideIndex ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
              }`}
            >
              <ImageWithFallback
                src={slide.image}
                alt={slide.headline}
                priority={idx === 0}
                className="w-full h-full object-cover"
              />
            </div>
          ))}

          {/* Clean contrast scrim */}
          <div className="absolute inset-0 z-20 bg-gradient-to-r from-[#1A1815]/84 via-[#1A1815]/48 to-transparent" />

          <div className="relative z-30 h-full flex flex-col justify-end sm:justify-center p-4 sm:p-8 lg:p-10 max-w-xl">
            <p className="text-[11px] sm:text-xs font-medium text-[#EDE6DB] tracking-wide mb-1">
              {activeSlide.eyebrow}
            </p>
            <h1 className="font-display text-xl sm:text-3xl lg:text-[34px] font-semibold text-white leading-tight text-balance">
              {language === 'hi' ? t(language, 'heroHeadline') : activeSlide.headline}
            </h1>
            <p className="text-[11px] sm:text-sm text-white/85 mt-1 truncate">
              {activeSlide.sub}
            </p>
            <div className="mt-3 sm:mt-4 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  navigate('products', {
                    categoryId: activeSlide.targetCategory || 'all-products',
                    query: '',
                  })
                }
                className="inline-flex items-center gap-1.5 px-4 sm:px-5 h-9 sm:h-10 rounded-full bg-[#C5A574] hover:bg-[#B69462] text-[#292929] font-semibold text-xs sm:text-sm transition-colors whitespace-nowrap cursor-pointer"
              >
                {t(language, 'exploreCollections')}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => navigate('calculator')}
                className="hidden sm:inline-flex items-center px-4 h-10 rounded-full bg-white/16 hover:bg-white/26 backdrop-blur-xs text-white font-medium text-xs sm:text-sm transition-colors whitespace-nowrap cursor-pointer"
              >
                Material Calculator
              </button>
            </div>
          </div>

          {/* Minimal Carousel Controls */}
          <div className="absolute top-3.5 right-3.5 sm:top-auto sm:bottom-4 sm:right-5 z-30 flex items-center gap-2">
            <div className="flex items-center gap-1.5">
              {activeBanners.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSlideIndex(idx)}
                  aria-label={`View slide ${idx + 1}`}
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${
                    idx === slideIndex ? 'w-5 bg-[#C5A574]' : 'w-1.5 bg-white/55 hover:bg-white/85'
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                setSlideIndex((prev) => (prev - 1 + activeBanners.length) % activeBanners.length)
              }
              aria-label="Previous hero slide"
              className="hidden sm:flex w-8 h-8 rounded-full bg-white/18 hover:bg-white/30 backdrop-blur-xs text-white items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSlideIndex((prev) => (prev + 1) % activeBanners.length)}
              aria-label="Next hero slide"
              className="hidden sm:flex w-8 h-8 rounded-full bg-white/18 hover:bg-white/30 backdrop-blur-xs text-white items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* D. Product Category Grid with 12 Photorealistic 3D Isometric Icons */}
      <section aria-labelledby="categories-heading">
        <div className="flex items-end justify-between gap-3 mb-3.5 sm:mb-4">
          <div>
            <h2
              id="categories-heading"
              className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
            >
              {t(language, 'categoriesTitle')}
            </h2>
            <p className="text-xs text-[#292929]/58 mt-0.5">
              {t(language, 'categoriesSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('products', { categoryId: 'all-products', query: '' })}
            className="text-xs font-medium text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            {t(language, 'viewAll')}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
          {sortedCategories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => navigate('products', { categoryId: cat.id, query: '' })}
              className="group bg-white rounded-2xl p-2 pb-2.5 sm:p-2.5 border border-[#E8E2D8] shadow-[0_1px_6px_rgba(41,41,41,0.025)] hover:shadow-[0_10px_22px_rgba(41,41,41,0.07)] hover:border-[#C5A574]/70 hover:-translate-y-0.5 transition-all duration-200 flex flex-col items-center text-center cursor-pointer"
            >
              <div className="w-full aspect-square rounded-xl overflow-hidden bg-[#FAF8F2]">
                <ImageWithFallback
                  src={cat.iconImage}
                  alt={cat.name}
                  className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                />
              </div>
              <span className="mt-2 font-display text-[11px] sm:text-xs font-medium text-[#292929] leading-tight line-clamp-2 min-h-[1.75rem] flex items-center justify-center px-0.5">
                {language === 'hi' ? cat.nameHi : cat.name}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* E. Shop by Room (8 Realistic Interior Room Cards) */}
      <section aria-labelledby="shop-by-room-heading">
        <div className="flex items-end justify-between gap-3 mb-3.5 sm:mb-4">
          <div>
            <h2
              id="shop-by-room-heading"
              className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
            >
              {t(language, 'shopByRoom')}
            </h2>
            <p className="text-xs text-[#292929]/58 mt-0.5">{t(language, 'shopByRoomSub')}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('products', { categoryId: 'all-products', query: '' })}
            className="text-xs font-medium text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            {t(language, 'viewAll')}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex gap-3 overflow-x-auto pb-2 no-scrollbar sm:grid sm:grid-cols-2 md:grid-cols-4 sm:overflow-visible sm:pb-0">
          {ROOM_COLLECTIONS.map((room) => (
            <button
              key={room.id}
              type="button"
              onClick={() => navigate('products', { room: room.name })}
              className="group relative min-w-[205px] sm:min-w-0 aspect-[4/3] rounded-2xl overflow-hidden border border-[#E8E2D8] bg-[#EDE6DB] text-left shrink-0 cursor-pointer"
            >
              <ImageWithFallback
                src={room.image}
                alt={room.name}
                className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#1A1815]/82 via-[#1A1815]/18 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-3 sm:p-3.5">
                <h3 className="font-display text-sm font-semibold text-white leading-tight">
                  {language === 'hi' ? room.nameHi : room.name}
                </h3>
                <p className="text-[11px] text-white/80 line-clamp-1 mt-0.5">{room.subtitle}</p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* G. Trending Designs */}
      <section aria-labelledby="trending-heading">
        <div className="flex items-end justify-between gap-3 mb-3.5 sm:mb-4">
          <div>
            <h2
              id="trending-heading"
              className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
            >
              {t(language, 'trendingTitle')}
            </h2>
            <p className="text-xs text-[#292929]/58 mt-0.5">{t(language, 'trendingSub')}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('products', { categoryId: 'all-products', query: '' })}
            className="text-xs font-medium text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            {t(language, 'viewAll')}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          {trendingProducts.map((product) => (
            <ProductCard key={product.id} product={product} viewMode="grid" />
          ))}
        </div>
      </section>

      {/* H. Latest Collections */}
      <section aria-labelledby="collections-heading">
        <div className="flex items-end justify-between gap-3 mb-3.5 sm:mb-4">
          <div>
            <h2
              id="collections-heading"
              className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
            >
              {t(language, 'latestCollections')}
            </h2>
            <p className="text-xs text-[#292929]/58 mt-0.5">
              {t(language, 'latestCollectionsSub')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('catalogue-pdf')}
            className="text-xs font-medium text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            PDF Lookbooks
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {collections.map((col) => (
            <button
              key={col.id}
              type="button"
              onClick={() => navigate('products', { collection: col.name })}
              className="group bg-white rounded-2xl border border-[#E8E2D8] overflow-hidden text-left hover:shadow-[0_10px_24px_rgba(41,41,41,0.06)] hover:border-[#C5A574]/70 transition-all cursor-pointer flex flex-col"
            >
              <div className="aspect-[16/10] bg-[#EDE6DB] overflow-hidden">
                <ImageWithFallback
                  src={col.coverImage}
                  alt={col.name}
                  className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                />
              </div>
              <div className="p-3.5 flex-1 flex flex-col justify-between">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
                    {col.season}
                  </p>
                  <h3 className="font-display text-sm font-semibold text-[#292929] mt-0.5">
                    {col.name}
                  </h3>
                  <p className="text-xs text-[#292929]/60 mt-1 line-clamp-2">{col.description}</p>
                </div>
                <span className="mt-2.5 text-xs font-medium text-[#292929] group-hover:text-[#8C6D3F] inline-flex items-center gap-1">
                  Explore collection <ArrowRight className="w-3 h-3" />
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* I. Shop by Material & Style (12 Realistic Texture Cards) */}
      <section aria-labelledby="material-style-heading">
        <div className="flex items-end justify-between gap-3 mb-3.5 sm:mb-4">
          <div>
            <h2
              id="material-style-heading"
              className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
            >
              {t(language, 'shopByMaterial')}
            </h2>
            <p className="text-xs text-[#292929]/58 mt-0.5">{t(language, 'shopByMaterialSub')}</p>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 sm:gap-3.5">
          {MATERIAL_STYLE_COLLECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate('products', { styleTag: item.name })}
              className="group bg-white rounded-2xl border border-[#E8E2D8] overflow-hidden hover:border-[#C5A574] hover:shadow-[0_8px_20px_rgba(41,41,41,0.06)] transition-all text-left cursor-pointer"
            >
              <div className="aspect-[4/3] bg-[#EDE6DB] overflow-hidden">
                <ImageWithFallback
                  src={item.image}
                  alt={item.name}
                  className="w-full h-full object-cover group-hover:scale-[1.06] transition-transform duration-300"
                />
              </div>
              <div className="px-2.5 py-2 text-center">
                <span className="font-display text-[11px] sm:text-xs font-medium text-[#292929] block truncate">
                  {language === 'hi' ? item.nameHi : item.name}
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* J. Smart Interior Tools (9 Dedicated Tools with Realistic Miniature 3D Illustrations) */}
      <section aria-labelledby="tools-heading">
        <div className="mb-3.5 sm:mb-4">
          <h2
            id="tools-heading"
            className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
          >
            {t(language, 'smartToolsTitle')}
          </h2>
          <p className="text-xs text-[#292929]/58 mt-0.5">{t(language, 'smartToolsSubtitle')}</p>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {smartTools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              onClick={tool.onClick}
              className="group bg-white rounded-2xl p-3 sm:p-4 border border-[#E8E2D8] shadow-[0_1px_8px_rgba(41,41,41,0.025)] hover:shadow-[0_10px_22px_rgba(41,41,41,0.07)] hover:border-[#C5A574]/75 transition-all duration-200 text-left flex items-center gap-3 cursor-pointer"
            >
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl overflow-hidden bg-[#FAF8F2] border border-[#E8E2D8] shrink-0">
                <ImageWithFallback
                  src={tool.image}
                  alt={tool.title}
                  className="w-full h-full object-cover group-hover:scale-[1.06] transition-transform duration-300"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <h3 className="font-display text-xs sm:text-sm font-semibold text-[#292929] leading-snug truncate">
                    {tool.title}
                  </h3>
                  <ArrowRight className="w-3.5 h-3.5 text-[#292929]/35 group-hover:text-[#8C6D3F] group-hover:translate-x-0.5 transition-all shrink-0 hidden sm:block" />
                </div>
                <p className="text-[11px] text-[#292929]/60 mt-0.5 line-clamp-2 leading-relaxed">
                  {tool.desc}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* K. Recently Viewed Products */}
      <section aria-labelledby="recent-heading">
        <div className="flex items-end justify-between gap-3 mb-3.5 sm:mb-4">
          <div>
            <h2
              id="recent-heading"
              className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
            >
              {t(language, 'recentlyViewed')}
            </h2>
            <p className="text-xs text-[#292929]/58 mt-0.5">{t(language, 'recentlyViewedSub')}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('products', { categoryId: 'all-products', query: '' })}
            className="text-xs font-medium text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            Browse All
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          {recentlyViewedProducts.map((product) => (
            <ProductCard key={product.id} product={product} viewMode="grid" />
          ))}
        </div>
      </section>

      {/* L. Contact and WhatsApp Assistance */}
      <section aria-labelledby="concierge-heading">
        <div className="bg-[#EDE6DB]/75 rounded-2xl sm:rounded-3xl p-5 sm:p-7 border border-[#E8E2D8] flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5 max-w-xl">
            <p className="text-[11px] font-semibold text-[#8C6D3F] uppercase tracking-wider inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" />
              Serving {selectedLocation} · Material Samples & Site Measurement
            </p>
            <h2
              id="concierge-heading"
              className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
            >
              {t(language, 'contactConcierge')}
            </h2>
            <p className="text-xs sm:text-sm text-[#292929]/70 leading-relaxed">
              Need physical swatch books, custom mural sizing, or contractor installation rates in{' '}
              {selectedLocation}? Connect directly with a WALLDECOR99 specialist.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors"
            >
              <MessageCircle className="w-4 h-4 text-[#C5A574]" />
              WhatsApp Specialist
            </a>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(`+${settings.whatsappNumber}`);
                showToast(`Copied concierge number +${settings.whatsappNumber}`);
              }}
              className="h-11 px-4 rounded-xl bg-white border border-[#E8E2D8] hover:border-[#C5A574] text-[#292929] text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <PhoneCall className="w-4 h-4 text-[#8C6D3F]" />
              <span className="tabular-nums">+{settings.whatsappNumber}</span>
              <Copy className="w-3.5 h-3.5 text-[#292929]/45" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
