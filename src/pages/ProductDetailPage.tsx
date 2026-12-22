import {searchSnippet} from '../utils/listing135';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calculator,
  ChevronLeft,
  ChevronRight,
  FileText,
  Heart,
  Info,
  MessageCircle,
  ShoppingBag,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { buildWhatsAppEnquiryUrl, formatCurrency } from '../utils/materialCalculator';
import { ImageWithFallback } from '../components/ImageWithFallback';
import { ProductCard } from '../components/ProductCard';

export function ProductDetailPage() {
  const {
    activeProductId,
    products,
    categories,
    recentlyViewedIds,
    selectedLocation,
    language,
    settings,
    authUser,
    userProfile,
    navigate,
    isWishlisted,
    toggleWishlist,
    addToCart,
    openProductInCalculator,
    addProductToQuotationDraft,
    submitProductEnquiry,
    showToast,
  } = useApp();

  const product = useMemo(
    () => products.find((p) => p.id === activeProductId) ?? products[0],
    [products, activeProductId]
  );

  useEffect(()=>{
    if(!product||product.id!==activeProductId)return;
    const original=document.title, previous=document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const tag=previous||document.createElement('meta'), old=tag.content;
    const snippet=searchSnippet(product.name,product.description);
    document.title=snippet.title;
    if(!previous){tag.name='description';document.head.appendChild(tag)}
    tag.content=snippet.summary;
    return ()=>{document.title=original;if(previous)tag.content=old;else tag.remove()};
  },[product,activeProductId]);

  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [selectedColor, setSelectedColor] = useState('');
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1.5);
  const [whatsappPreviewOpen, setWhatsappPreviewOpen] = useState(false);
  const [enquiryName, setEnquiryName] = useState(userProfile?.displayName || '');
  const [enquiryPhone, setEnquiryPhone] = useState(userProfile?.phone || '');
  const [submittingEnquiry, setSubmittingEnquiry] = useState(false);

  // Touch swipe state for gallery
  const touchStartX = useRef<number | null>(null);
  // Pinch-to-zoom state for full-screen lightbox
  const pinchStartDistance = useRef<number | null>(null);
  const pinchStartScale = useRef<number>(1.5);

  useEffect(() => {
    setActiveImageIdx(0);
    setSelectedColor(product?.colors[0]?.name ?? 'Standard');
  }, [product]);

  const relatedProducts = useMemo(() => {
    if (!product) return [];
    const sameCategory = products.filter(
      (p) => p.categoryId === product.categoryId && p.id !== product.id
    );
    const others = products.filter(
      (p) => p.categoryId !== product.categoryId && p.id !== product.id
    );
    return [...sameCategory, ...others].slice(0, 4);
  }, [products, product]);

  const recentlyViewed = useMemo(() => {
    if (!product) return [];
    const map = new Map(products.map((p) => [p.id, p]));
    return recentlyViewedIds
      .filter((id) => id !== product.id)
      .map((id) => map.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .slice(0, 4);
  }, [products, recentlyViewedIds, product]);

  if (!product) return null;

  const category = categories.find((c) => c.id === product.categoryId);
  const saved = isWishlisted(product.id);
  const displayName = language === 'hi' ? product.nameHi : product.name;
  const totalImages = product.images.length;

  const goPrevImage = () =>
    setActiveImageIdx((prev) => (prev - 1 + totalImages) % totalImages);
  const goNextImage = () =>
    setActiveImageIdx((prev) => (prev + 1) % totalImages);

  const handleGalleryTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      touchStartX.current = e.touches[0].clientX;
    }
  };

  const handleGalleryTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || totalImages <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    if (Math.abs(delta) > 40) {
      if (delta < 0) goNextImage();
      else goPrevImage();
    }
    touchStartX.current = null;
  };

  const getTouchDistance = (t1: React.Touch, t2: React.Touch) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  const handleLightboxTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      pinchStartDistance.current = getTouchDistance(e.touches[0], e.touches[1]);
      pinchStartScale.current = zoomScale;
    }
  };

  const handleLightboxTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartDistance.current) {
      const currentDist = getTouchDistance(e.touches[0], e.touches[1]);
      const ratio = currentDist / pinchStartDistance.current;
      const nextScale = Math.min(3, Math.max(1, Number((pinchStartScale.current * ratio).toFixed(2))));
      setZoomScale(nextScale);
    }
  };

  const handleLightboxTouchEnd = () => {
    pinchStartDistance.current = null;
  };


  const whatsappMessage = `Hello WALLDECOR99 Concierge (${selectedLocation}),\nI would like to enquire about:\n• Product: ${product.name}\n• Code: ${product.code}\n• Selected Colour: ${selectedColor}\n• Price: ${formatCurrency(product.price, settings.currencySymbol)} ${product.unit}\nPlease share sample availability and installation timeline.`;

  const whatsappUrl = buildWhatsAppEnquiryUrl(settings.whatsappNumber, whatsappMessage);

  return (
    <div className="space-y-8 sm:space-y-10 pb-8 lg:pb-0">
      {/* Breadcrumb & Back */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigate('products', { categoryId: product.categoryId })}
          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#292929]/75 hover:text-[#292929] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to {category ? (language === 'hi' ? category.nameHi : category.name) : 'Products'}
        </button>
        <p className="text-xs text-[#292929]/55 tabular-nums">
          {product.collection} <span aria-hidden="true">/</span> {product.code}
        </p>
      </div>

      {/* Main Split: Swipeable Gallery Left + Details & Actions Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-9 items-start">
        {/* Swipeable Image Gallery */}
        <div className="lg:col-span-7 space-y-3 lg:sticky lg:top-20">
          <div
            onTouchStart={handleGalleryTouchStart}
            onTouchEnd={handleGalleryTouchEnd}
            className="relative rounded-2xl sm:rounded-3xl overflow-hidden bg-white border border-[#E8E2D8] aspect-[4/3] group select-none"
          >
            <ImageWithFallback
              src={product.images[activeImageIdx] ?? product.images[0]}
              alt={product.name}
              priority
              className="w-full h-full object-cover"
            />

            {totalImages > 1 && (
              <>
                <button
                  type="button"
                  onClick={goPrevImage}
                  aria-label="Previous product image"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 hover:bg-white text-[#292929] flex items-center justify-center shadow-sm transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4.5 h-4.5" />
                </button>
                <button
                  type="button"
                  onClick={goNextImage}
                  aria-label="Next product image"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 hover:bg-white text-[#292929] flex items-center justify-center shadow-sm transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4.5 h-4.5" />
                </button>
                <span className="absolute bottom-3.5 left-3.5 px-2.5 py-1 rounded-full bg-[#292929]/75 text-white text-[11px] font-medium tabular-nums">
                  {activeImageIdx + 1} / {totalImages}
                </span>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setZoomScale(1.5);
                setZoomOpen(true);
              }}
              aria-label="Full screen zoom preview"
              className="absolute bottom-3.5 right-3.5 h-9 px-3.5 rounded-full bg-white/92 backdrop-blur-sm text-xs font-medium text-[#292929] inline-flex items-center gap-1.5 shadow-sm hover:bg-white transition-colors cursor-pointer"
            >
              <ZoomIn className="w-4 h-4 text-[#8C6D3F]" />
              Full Screen
            </button>
          </div>

          {totalImages > 1 && (
            <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar">
              {product.images.map((img, idx) => (
                <button
                  key={`${img}-${idx}`}
                  type="button"
                  onClick={() => setActiveImageIdx(idx)}
                  aria-label={`View image ${idx + 1} of ${product.name}`}
                  className={`w-20 h-16 sm:w-24 sm:h-20 rounded-xl overflow-hidden border-2 shrink-0 transition-all cursor-pointer ${
                    idx === activeImageIdx
                      ? 'border-[#C5A574]'
                      : 'border-[#E8E2D8] opacity-70 hover:opacity-100'
                  }`}
                >
                  <ImageWithFallback
                    src={img}
                    alt={`${product.name} angle ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Details & Smart Actions Module */}
        <div className="lg:col-span-5 bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-[#E8E2D8] space-y-5">
          <div>
            <p className="text-xs font-medium text-[#8C6D3F] tabular-nums">
              {product.code} <span aria-hidden="true">·</span> {product.brand}{' '}
              <span aria-hidden="true">·</span> {product.availability}
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#292929] mt-1 leading-snug">
              {displayName}
            </h1>
            <div className="mt-2.5 flex items-baseline flex-wrap gap-2">
              <span className="font-display text-2xl sm:text-[28px] font-semibold text-[#292929] tabular-nums">
                {formatCurrency(product.price, settings.currencySymbol)}
              </span>
              {product.mrp && product.mrp > product.price && (
                <span className="text-sm text-[#292929]/45 line-through tabular-nums">
                  {formatCurrency(product.mrp, settings.currencySymbol)}
                </span>
              )}
              {product.discountPercent && product.discountPercent > 0 && (
                <span className="text-xs font-semibold text-[#8C6D3F] bg-[#FAF8F2] border border-[#E8E2D8] px-2 py-0.5 rounded-lg tabular-nums">
                  {product.discountPercent}% OFF
                </span>
              )}
              <span className="text-xs sm:text-sm text-[#292929]/60">{product.unit}</span>
            </div>
          </div>

          {/* Colour & Design Variants */}
          <div>
            <p className="text-xs font-medium text-[#292929]/65 mb-2">
              {t(language, 'availableColors')}:{' '}
              <span className="text-[#292929] font-semibold">{selectedColor}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {product.colors.map((c) => {
                const active = selectedColor === c.name;
                return (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => setSelectedColor(c.name)}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-[#292929] bg-[#FAF8F2] text-[#292929]'
                        : 'border-[#E8E2D8] text-[#292929]/75 hover:border-[#C5A574]'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-[#292929]/15 shrink-0"
                      style={{ backgroundColor: c.hex }}
                    />
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary Purchase & Smart Actions */}
          <div className="space-y-2.5">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => addToCart(product.id, 1, selectedColor)}
                className="flex-1 h-11 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" />
                {t(language, 'addToBag')}
              </button>
              <button
                type="button"
                onClick={() => toggleWishlist(product.id)}
                aria-label={saved ? t(language, 'savedToWishlist') : t(language, 'addToWishlist')}
                className={`px-4 h-11 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  saved
                    ? 'border-[#C5A574] bg-[#FAF8F2] text-[#8C6D3F]'
                    : 'border-[#E8E2D8] text-[#292929] hover:border-[#C5A574]'
                }`}
              >
                <Heart className={`w-4 h-4 ${saved ? 'fill-[#C5A574] text-[#C5A574]' : ''}`} />
                <span className="hidden sm:inline">
                  {saved ? 'Saved' : 'Wishlist'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => openProductInCalculator(product.id)}
                className="h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5 text-[#8C6D3F] shrink-0" />
                <span className="truncate">{t(language, 'calculateReq')}</span>
              </button>

              <button
                type="button"
                onClick={() => setWhatsappPreviewOpen(true)}
                className="h-10 px-3 rounded-xl bg-[#C5A574] hover:bg-[#B49360] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">WhatsApp Enquiry</span>
              </button>
            </div>

            {FEATURE_FLAGS.advancedBilling && (
              <button
                type="button"
                onClick={() => addProductToQuotationDraft(product, 1, selectedColor)}
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] hover:border-[#292929] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-[#8C6D3F] shrink-0" />
                <span className="truncate">Request Quotation</span>
              </button>
            )}
          </div>

          {/* Transparent Integration Status Note */}
          <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-3 flex items-start gap-2.5 text-[11px] text-[#292929]/70 leading-relaxed">
            <Info className="w-4 h-4 text-[#8C6D3F] shrink-0 mt-0.5" />
            <p>
              <strong className="text-[#292929]">Connected to Firebase:</strong> Real-time
              catalogue, cloud-synced wishlist &amp; projects (when signed in), tracked enquiries,
              instant quotation builder &amp; WhatsApp concierge.
            </p>
          </div>

          {/* Specifications Table */}
          <div className="pt-3 border-t border-[#E8E2D8] space-y-2.5">
            <h2 className="font-display text-sm font-semibold text-[#292929]">
              {t(language, 'materialSpecs')}
            </h2>
            <dl className="divide-y divide-[#E8E2D8]/80 text-xs sm:text-sm">
              <div className="py-2 flex justify-between gap-4">
                <dt className="text-[#292929]/55">{t(language, 'dimensions')}</dt>
                <dd className="font-medium text-[#292929] text-right">{product.dimensions}</dd>
              </div>
              <div className="py-2 flex justify-between gap-4">
                <dt className="text-[#292929]/55">Material</dt>
                <dd className="font-medium text-[#292929] text-right">{product.material}</dd>
              </div>
              {product.thickness && (
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#292929]/55">Thickness / Weight</dt>
                  <dd className="font-medium text-[#292929] text-right">{product.thickness}</dd>
                </div>
              )}
              <div className="py-2 flex justify-between gap-4">
                <dt className="text-[#292929]/55">Surface Finish</dt>
                <dd className="font-medium text-[#292929] text-right">{product.finish}</dd>
              </div>
              <div className="py-2 flex justify-between gap-4">
                <dt className="text-[#292929]/55">Design Pattern</dt>
                <dd className="font-medium text-[#292929] text-right">{product.design}</dd>
              </div>
              <div className="py-2 flex justify-between gap-4">
                <dt className="text-[#292929]/55">Coverage per Unit</dt>
                <dd className="font-medium text-[#292929] text-right tabular-nums">
                  {product.coverageSqFt} sq.ft ({product.unit})
                </dd>
              </div>
              {product.rooms && product.rooms.length > 0 && (
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-[#292929]/55">Recommended Spaces</dt>
                  <dd className="font-medium text-[#292929] text-right">
                    {product.rooms.join(', ')}
                  </dd>
                </div>
              )}
              {product.attributes &&
                Object.entries(product.attributes).map(([attrKey, attrVal]) => (
                  <div key={attrKey} className="py-2 flex justify-between gap-4">
                    <dt className="text-[#292929]/55 capitalize">
                      {attrKey.replace(/([A-Z])/g, ' $1').trim()}
                    </dt>
                    <dd className="font-medium text-[#292929] text-right">{String(attrVal)}</dd>
                  </div>
                ))}
            </dl>
          </div>
        </div>
      </div>

      {/* Product Description & Installation Details */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
        <section className="bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-2">
          <h2 className="font-display text-base font-semibold text-[#292929]">
            {t(language, 'description')}
          </h2>
          <p className="text-xs sm:text-sm text-[#292929]/75 leading-relaxed">
            {product.description}
          </p>
        </section>

        <section className="bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-2">
          <h2 className="font-display text-base font-semibold text-[#292929]">
            {t(language, 'installationInfo')}
          </h2>
          <p className="text-xs sm:text-sm text-[#292929]/75 leading-relaxed">
            {product.installationInfo}
          </p>
        </section>
      </div>

      {/* Related Designs */}
      <section aria-labelledby="related-heading" className="space-y-3.5">
        <h2
          id="related-heading"
          className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
        >
          {t(language, 'relatedProducts')}
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          {relatedProducts.map((rel) => (
            <ProductCard key={rel.id} product={rel} viewMode="grid" />
          ))}
        </div>
      </section>

      {/* Recently Viewed Products */}
      {recentlyViewed.length > 0 && (
        <section aria-labelledby="detail-recent-heading" className="space-y-3.5">
          <h2
            id="detail-recent-heading"
            className="font-display text-lg sm:text-xl font-semibold text-[#292929]"
          >
            {t(language, 'recentlyViewed')}
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            {recentlyViewed.map((rv) => (
              <ProductCard key={rv.id} product={rv} viewMode="grid" />
            ))}
          </div>
        </section>
      )}

      {/* Fixed Bottom Action Bar on Mobile */}
      <div
        aria-label="Product quick actions"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/96 backdrop-blur-md border-t border-[#E8E2D8] px-3 py-2.5 pb-safe no-print"
      >
        <div className="max-w-lg mx-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => toggleWishlist(product.id)}
            aria-label={saved ? 'Remove from wishlist' : 'Save to wishlist'}
            className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer ${
              saved
                ? 'border-[#C5A574] bg-[#FAF8F2] text-[#C5A574]'
                : 'border-[#E8E2D8] text-[#292929]'
            }`}
          >
            <Heart className={`w-4.5 h-4.5 ${saved ? 'fill-[#C5A574]' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => openProductInCalculator(product.id)}
            aria-label="Material Calculator"
            className="w-11 h-11 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] flex items-center justify-center text-[#8C6D3F] shrink-0 cursor-pointer"
          >
            <Calculator className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={() => setWhatsappPreviewOpen(true)}
            className="flex-1 h-11 rounded-xl bg-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap px-2"
          >
            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
            WhatsApp
          </button>
          <button
            type="button"
            onClick={() => addToCart(product.id, 1, selectedColor)}
            className="flex-1 h-11 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap px-2"
          >
            <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
            {t(language, 'addToBag')}
          </button>
        </div>
      </div>

      {/* Full-Screen Image Preview with Pinch-to-Zoom & Zoom Controls */}
      {zoomOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#1B1917]/92 backdrop-blur-sm flex flex-col p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Full screen product image preview"
        >
          <div className="flex items-center justify-between text-white pb-3 gap-2">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-medium truncate">
                {product.name} · {product.code}
              </p>
              <p className="text-[11px] text-white/60">
                Pinch or use +/- buttons to zoom · {activeImageIdx + 1}/{totalImages}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setZoomScale((s) => Math.max(1, Number((s - 0.35).toFixed(2))))}
                aria-label="Zoom out"
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs tabular-nums w-11 text-center">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoomScale((s) => Math.min(3, Number((s + 0.35).toFixed(2))))}
                aria-label="Zoom in"
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoomOpen(false)}
                aria-label="Close full screen view"
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            onTouchStart={handleLightboxTouchStart}
            onTouchMove={handleLightboxTouchMove}
            onTouchEnd={handleLightboxTouchEnd}
            className="relative flex-1 overflow-auto flex items-center justify-center rounded-2xl touch-pinch-zoom"
          >
            {totalImages > 1 && (
              <>
                <button
                  type="button"
                  onClick={goPrevImage}
                  aria-label="Previous image"
                  className="fixed left-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={goNextImage}
                  aria-label="Next image"
                  className="fixed right-4 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
            <img
              src={product.images[activeImageIdx] ?? product.images[0]}
              alt={product.name}
              style={{ transform: `scale(${zoomScale})` }}
              className="max-h-[78vh] max-w-full object-contain transition-transform duration-150 origin-center rounded-xl"
            />
          </div>
        </div>
      )}

      {/* WhatsApp Enquiry Modal */}
      {whatsappPreviewOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#292929]/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="whatsapp-modal-title"
          onClick={() => setWhatsappPreviewOpen(false)}
        >
          <div
            className="bg-white w-full max-w-md rounded-3xl p-6 space-y-4 shadow-2xl border border-[#E8E2D8]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3
                  id="whatsapp-modal-title"
                  className="font-display text-lg font-semibold text-[#292929]"
                >
                  WhatsApp Concierge Enquiry
                </h3>
                <p className="text-xs text-[#292929]/60 mt-0.5">
                  Direct to +{settings.whatsappNumber} · {selectedLocation}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWhatsappPreviewOpen(false)}
                aria-label="Close WhatsApp modal"
                className="w-8 h-8 rounded-full hover:bg-[#FAF8F2] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <pre className="whitespace-pre-wrap font-sans text-xs text-[#292929]/80 bg-[#FAF8F2] rounded-2xl p-4 border border-[#E8E2D8]">
              {whatsappMessage}
            </pre>

            {/* Optional Tracked Cloud Enquiry Submission */}
            <div className="pt-2 border-t border-[#EDE6DB] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
                Save Tracked Enquiry to Your Account
              </p>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={enquiryName}
                  onChange={(e) => setEnquiryName(e.target.value)}
                  placeholder="Your Name"
                  className="h-9 px-3 rounded-xl border border-[#E8E2D8] text-xs"
                />
                <input
                  type="tel"
                  value={enquiryPhone}
                  onChange={(e) => setEnquiryPhone(e.target.value)}
                  placeholder="Phone / WhatsApp"
                  className="h-9 px-3 rounded-xl border border-[#E8E2D8] text-xs"
                />
              </div>
              <button
                type="button"
                disabled={submittingEnquiry}
                onClick={async () => {
                  setSubmittingEnquiry(true);
                  const created = await submitProductEnquiry({
                    customerName: enquiryName || authUser?.displayName || 'Customer',
                    customerPhone: enquiryPhone || '0000000000',
                    productId: product.id,
                    productName: product.name,
                    message: `Enquiry for ${product.code} (${selectedColor}) in ${selectedLocation}.`,
                  });
                  setSubmittingEnquiry(false);
                  if (created) setWhatsappPreviewOpen(false);
                }}
                className="w-full h-10 rounded-xl bg-[#FAF8F2] border border-[#C5A574] text-xs font-semibold text-[#292929] hover:bg-[#EDE6DB] transition-colors cursor-pointer"
              >
                {submittingEnquiry ? 'Saving Enquiry...' : 'Submit Tracked Enquiry (Firestore)'}
              </button>
            </div>

            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(whatsappMessage);
                  showToast('Enquiry message copied');
                }}
                className="flex-1 h-11 rounded-xl border border-[#E8E2D8] text-xs font-semibold text-[#292929] hover:bg-[#FAF8F2] cursor-pointer"
              >
                Copy Message
              </button>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 h-11 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-[#3D3D3D]"
              >
                <MessageCircle className="w-4 h-4 text-[#C5A574]" />
                Open WhatsApp
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
