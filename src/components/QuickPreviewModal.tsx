import React, { useEffect, useState } from 'react';
import { Calculator, Heart, ShoppingBag, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { formatCurrency } from '../utils/materialCalculator';
import { ImageWithFallback } from './ImageWithFallback';

export function QuickPreviewModal() {
  const {
    quickPreviewProduct,
    setQuickPreviewProduct,
    language,
    settings,
    isWishlisted,
    toggleWishlist,
    addToCart,
    navigate,
    openProductInCalculator,
  } = useApp();

  const [selectedColor, setSelectedColor] = useState('');

  useEffect(() => {
    if (quickPreviewProduct) {
      setSelectedColor(quickPreviewProduct.colors[0]?.name ?? 'Standard');
    }
  }, [quickPreviewProduct]);

  if (!quickPreviewProduct) return null;

  const product = quickPreviewProduct;
  const saved = isWishlisted(product.id);
  const displayName = language === 'hi' ? product.nameHi : product.name;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#292929]/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-preview-title"
      onClick={() => setQuickPreviewProduct(null)}
    >
      <div
        className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2">
          <div className="relative aspect-[4/3] sm:aspect-auto bg-[#EDE6DB]/45">
            <ImageWithFallback
              src={product.images[0]}
              alt={product.name}
              className="w-full h-full object-cover"
              priority
            />
            <button
              type="button"
              onClick={() => setQuickPreviewProduct(null)}
              aria-label="Close quick preview"
              className="sm:hidden absolute top-3 right-3 w-10 h-10 rounded-full bg-white/90 text-[#292929] flex items-center justify-center shadow"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5 sm:p-6 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-medium text-[#8C6D3F] tabular-nums">
                  {product.code} <span aria-hidden="true">·</span> {product.brand}
                </p>
                <button
                  type="button"
                  onClick={() => setQuickPreviewProduct(null)}
                  aria-label="Close quick preview"
                  className="hidden sm:flex w-8 h-8 rounded-full hover:bg-[#FAF8F2] items-center justify-center text-[#292929]/65 cursor-pointer"
                >
                  <X className="w-4.5 h-4.5" />
                </button>
              </div>

              <h2
                id="quick-preview-title"
                className="font-display text-lg font-semibold text-[#292929] mt-1 leading-snug"
              >
                {displayName}
              </h2>

              <div className="mt-2.5 flex items-baseline gap-2">
                <span className="font-display text-xl font-semibold text-[#292929] tabular-nums">
                  {formatCurrency(product.price, settings.currencySymbol)}
                </span>
                <span className="text-xs text-[#292929]/60">{product.unit}</span>
                <span className="text-xs text-[#292929]/55">
                  <span aria-hidden="true">·</span> {product.availability}
                </span>
              </div>

              <p className="text-xs text-[#292929]/70 mt-3 leading-relaxed">
                {product.description}
              </p>

              <div className="mt-4 pt-3 border-t border-[#EDE6DB] space-y-2 text-xs text-[#292929]/75">
                <div className="flex justify-between gap-2">
                  <span className="text-[#292929]/55">Material</span>
                  <span className="font-medium text-right">{product.material}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#292929]/55">Dimensions</span>
                  <span className="font-medium text-right">{product.dimensions}</span>
                </div>
              </div>

              {product.colors.length > 0 && (
                <div className="mt-4">
                  <p className="text-xs text-[#292929]/55 mb-2">
                    Colour: <span className="font-medium text-[#292929]">{selectedColor}</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {product.colors.map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => setSelectedColor(c.name)}
                        aria-label={`Select colour ${c.name}`}
                        className={`w-7 h-7 rounded-full border-2 transition-transform cursor-pointer ${
                          selectedColor === c.name
                            ? 'border-[#292929] scale-110'
                            : 'border-[#292929]/15'
                        }`}
                        style={{ backgroundColor: c.hex }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2 pt-2">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    addToCart(product.id, 1, selectedColor);
                    setQuickPreviewProduct(null);
                  }}
                  className="flex-1 h-11 rounded-xl bg-[#292929] text-white text-xs font-medium inline-flex items-center justify-center gap-2 hover:bg-[#3D3D3D] transition-colors cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4" />
                  {t(language, 'addToBag')}
                </button>
                <button
                  type="button"
                  onClick={() => toggleWishlist(product.id)}
                  aria-label={saved ? 'Remove from wishlist' : 'Add to wishlist'}
                  className="w-11 h-11 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Heart
                    className={`w-4.5 h-4.5 ${saved ? 'fill-[#C5A574] text-[#C5A574]' : 'text-[#292929]'}`}
                  />
                </button>
              </div>
              <button
                type="button"
                onClick={() => openProductInCalculator(product.id)}
                className="w-full h-10 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-[#292929] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5 text-[#8C6D3F]" />
                {t(language, 'calculateReq')}
              </button>
              <button
                type="button"
                onClick={() => navigate('product-detail', { productId: product.id })}
                className="w-full h-10 rounded-xl border border-[#E8E2D8] hover:border-[#292929] text-[#292929] text-xs font-medium transition-colors cursor-pointer"
              >
                {t(language, 'viewDetails')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
