import React, { useMemo } from 'react';
import { FileText, Heart, ShoppingBag } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { ProductCard } from '../components/ProductCard';

export function WishlistPage() {
  const {
    language,
    products,
    wishlistIds,
    navigate,
    setDraftQuoteItems,
    addToCart,
    showToast,
  } = useApp();

  const savedProducts = useMemo(
    () => products.filter((p) => wishlistIds.includes(p.id)),
    [products, wishlistIds]
  );

  const handleQuoteAll = () => {
    setDraftQuoteItems(
      savedProducts.map((p) => ({
        productId: p.id,
        productCode: p.code,
        productName: p.name,
        unit: p.unit,
        unitPrice: p.price,
        quantity: 1,
        selectedColor: p.colors[0]?.name,
      }))
    );
    navigate('quotation');
  };

  const handleMoveAllToBag = () => {
    for (const p of savedProducts) {
      addToCart(p.id, 1, p.colors[0]?.name);
    }
    showToast(`Added ${savedProducts.length} saved items to Shopping Bag`);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#292929]">
            {t(language, 'navWishlist')}
          </h1>
          <p className="text-xs sm:text-sm text-[#292929]/60 mt-1 tabular-nums">
            {savedProducts.length} curated materials saved locally in this browser
          </p>
        </div>

        {savedProducts.length > 0 && (
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleMoveAllToBag}
              className="h-10 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#EDE6DB] text-xs font-semibold text-[#292929] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4 text-[#8C6D3F]" />
              Add All to Bag
            </button>
            <button
              type="button"
              onClick={handleQuoteAll}
              className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <FileText className="w-4 h-4 text-[#C5A574]" />
              Build Quotation ({savedProducts.length})
            </button>
          </div>
        )}
      </div>

      {savedProducts.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#E8E2D8] p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#FAF8F2] flex items-center justify-center mx-auto">
            <Heart className="w-6 h-6 text-[#8C6D3F]" />
          </div>
          <h2 className="font-display text-lg font-semibold text-[#292929]">
            Your Wishlist is Empty
          </h2>
          <p className="text-sm text-[#292929]/60 max-w-md mx-auto">
            Tap the heart icon on any wallpaper, fluted panel, flooring, or marble sheet to save it
            here for easy room comparisons and quotations.
          </p>
          <button
            type="button"
            onClick={() => navigate('products', { categoryId: 'all-products', query: '' })}
            className="px-6 py-3 rounded-xl bg-[#292929] text-white text-xs font-semibold cursor-pointer"
          >
            {t(language, 'exploreCollections')}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
          {savedProducts.map((product) => (
            <ProductCard key={product.id} product={product} viewMode="grid" />
          ))}
        </div>
      )}
    </div>
  );
}
