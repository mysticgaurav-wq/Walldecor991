import React from 'react';
import { Eye, Heart } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { Product } from '../types';
import { formatCurrency } from '../utils/materialCalculator';
import { ImageWithFallback } from './ImageWithFallback';

interface ProductCardProps {
  product: Product;
  viewMode?: 'grid' | 'list';
}

export function ProductCard({ product, viewMode = 'grid' }: ProductCardProps) {
  const {
    language,
    settings,
    isWishlisted,
    toggleWishlist,
    setQuickPreviewProduct,
    navigate,
  } = useApp();

  const saved = isWishlisted(product.id);
  const displayName = language === 'hi' ? product.nameHi : product.name;

  if (viewMode === 'list') {
    return (
      <article className="group bg-white rounded-2xl border border-[#E8E2D8] shadow-[0_1px_8px_rgba(41,41,41,0.03)] hover:shadow-[0_10px_28px_rgba(41,41,41,0.07)] transition-all duration-200 overflow-hidden flex flex-col sm:flex-row">
        <button
          type="button"
          onClick={() => navigate('product-detail', { productId: product.id })}
          className="relative sm:w-56 md:w-64 aspect-[4/3] sm:aspect-auto sm:h-auto shrink-0 bg-[#EDE6DB]/45 overflow-hidden text-left cursor-pointer"
          aria-label={`View details for ${product.name}`}
        >
          <ImageWithFallback
            src={product.images[0]}
            alt={product.name}
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
          />
        </button>

        <div className="flex-1 p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-[#8C6D3F] font-medium tabular-nums">
                  {product.code} <span aria-hidden="true">·</span> {product.brand}
                </p>
                <h3 className="font-display text-base sm:text-lg font-semibold text-[#292929] mt-0.5 leading-snug">
                  <button
                    type="button"
                    onClick={() => navigate('product-detail', { productId: product.id })}
                    className="text-left hover:text-[#8C6D3F] transition-colors cursor-pointer"
                  >
                    {displayName}
                  </button>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => toggleWishlist(product.id)}
                aria-label={saved ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
                className="min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center bg-[#FAF8F2] hover:bg-[#EDE6DB] text-[#292929] transition-colors shrink-0 cursor-pointer"
              >
                <Heart
                  className={`w-4.5 h-4.5 ${saved ? 'fill-[#C5A574] text-[#C5A574]' : 'text-[#292929]/70'}`}
                />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-[#292929]/65 mt-1.5">
              {product.material} <span aria-hidden="true">·</span> {product.availability}
            </p>
            <p className="text-xs sm:text-sm text-[#292929]/70 mt-2 line-clamp-2 hidden sm:block">
              {product.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E8E2D8]">
            <div>
              <span className="font-display text-lg font-semibold text-[#292929] tabular-nums">
                {formatCurrency(product.price, settings.currencySymbol)}
              </span>
              <span className="text-xs text-[#292929]/60 ml-1.5">{product.unit}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setQuickPreviewProduct(product)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#292929] bg-[#FAF8F2] hover:bg-[#EDE6DB] rounded-xl transition-colors whitespace-nowrap cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                {t(language, 'quickPreview')}
              </button>
              <button
                type="button"
                onClick={() => navigate('product-detail', { productId: product.id })}
                className="px-4 py-2 text-xs font-medium text-white bg-[#292929] hover:bg-[#3D3D3D] rounded-xl transition-colors whitespace-nowrap cursor-pointer"
              >
                {t(language, 'viewDetails')}
              </button>
            </div>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className="group bg-white rounded-2xl border border-[#E8E2D8] shadow-[0_1px_8px_rgba(41,41,41,0.025)] hover:shadow-[0_12px_26px_rgba(41,41,41,0.07)] hover:-translate-y-0.5 transition-all duration-200 overflow-hidden flex flex-col">
      <div className="relative aspect-[4/3] bg-[#EDE6DB]/45 overflow-hidden">
        <button
          type="button"
          onClick={() => navigate('product-detail', { productId: product.id })}
          className="block w-full h-full cursor-pointer"
          aria-label={`View details for ${product.name}`}
        >
          <ImageWithFallback
            src={product.images[0]}
            alt={product.name}
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
          />
        </button>

        <button
          type="button"
          onClick={() => toggleWishlist(product.id)}
          aria-label={saved ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
          className="absolute top-2 right-2 min-h-[36px] min-w-[36px] rounded-full bg-white/92 backdrop-blur-sm flex items-center justify-center shadow-xs hover:bg-white transition-colors cursor-pointer"
        >
          <Heart
            className={`w-4 h-4 ${saved ? 'fill-[#C5A574] text-[#C5A574]' : 'text-[#292929]/75'}`}
          />
        </button>

        <button
          type="button"
          onClick={() => setQuickPreviewProduct(product)}
          aria-label={`Quick preview ${product.name}`}
          className="absolute bottom-2 right-2 min-h-[32px] px-2.5 py-1 rounded-xl bg-white/92 backdrop-blur-sm text-[#292929] text-[11px] font-medium inline-flex items-center gap-1 shadow-xs hover:bg-white transition-colors cursor-pointer"
        >
          <Eye className="w-3.5 h-3.5 text-[#8C6D3F]" />
          <span className="hidden sm:inline">{t(language, 'quickPreview')}</span>
        </button>
      </div>

      <div className="p-3 sm:p-3.5 flex-1 flex flex-col justify-between gap-2">
        <div>
          <p className="text-[10px] sm:text-[11px] text-[#8C6D3F] font-medium tabular-nums truncate">
            {product.code} <span aria-hidden="true">·</span> {product.availability}
          </p>
          <h3 className="font-display text-[13px] sm:text-[14px] font-semibold text-[#292929] mt-0.5 leading-snug line-clamp-2 min-h-[2.25rem]">
            <button
              type="button"
              onClick={() => navigate('product-detail', { productId: product.id })}
              className="text-left hover:text-[#8C6D3F] transition-colors cursor-pointer"
            >
              {displayName}
            </button>
          </h3>
          <p className="text-[11px] text-[#292929]/58 mt-0.5 truncate">
            {product.material}
          </p>
        </div>

        <div className="pt-2 border-t border-[#E8E2D8] space-y-2">
          <div className="flex items-baseline justify-between gap-1.5">
            <div className="min-w-0 flex items-baseline gap-1">
              <span className="font-display text-[14px] sm:text-[15px] font-semibold text-[#292929] tabular-nums leading-none">
                {formatCurrency(product.price, settings.currencySymbol)}
              </span>
              <span className="text-[10px] sm:text-[11px] text-[#292929]/55 truncate">
                {product.unit}
              </span>
            </div>
            <button
              type="button"
              onClick={() => navigate('product-detail', { productId: product.id })}
              className="text-[11px] font-medium text-[#292929]/75 hover:text-[#8C6D3F] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {language === 'hi' ? 'विवरण →' : 'Details →'}
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
