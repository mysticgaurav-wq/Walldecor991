import React, { useMemo } from 'react';
import { FileText, Heart, MessageCircle, ShoppingBag } from 'lucide-react';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { useApp } from '../context/AppContext';
import { t } from '../data/i18n';
import { buildWhatsAppEnquiryUrl, formatCurrency } from '../utils/materialCalculator';
import { ProductCard } from '../components/ProductCard';

export function WishlistPage() {
  const {
    authUser,
    language,
    products,
    wishlistIds,
    settings,
    selectedLocation,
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

  const whatsappUrl = useMemo(() => {
    const itemsList = savedProducts
      .map(
        (p, i) =>
          `${i + 1}. ${p.code} — ${p.name} (${formatCurrency(p.price, settings.currencySymbol)} ${p.unit})`
      )
      .join('\n');
    const msg = `Hello WALLDECOR99 (${selectedLocation}),\nI have shortlisted the following saved products and would like pricing & sample availability:\n${itemsList}`;
    return buildWhatsAppEnquiryUrl(settings.whatsappNumber, msg);
  }, [savedProducts, selectedLocation, settings.currencySymbol, settings.whatsappNumber]);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-[#292929]">
            {language === 'hi' ? 'सहेजे गए उत्पाद' : 'Saved Products'}
          </h1>
          <p className="text-xs sm:text-sm text-[#292929]/60 mt-1 tabular-nums">
            {savedProducts.length} curated material{savedProducts.length === 1 ? '' : 's'}{' '}
            {authUser ? 'synced to your cloud account' : 'saved locally in this browser'}
          </p>
        </div>

        {savedProducts.length > 0 && (
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleMoveAllToBag}
              className="h-10 px-4 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4 text-[#8C6D3F]" />
              Add All to Bag
            </button>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 rounded-xl bg-[#C5A574] hover:bg-[#B49360] text-xs font-semibold text-[#292929] inline-flex items-center gap-2 transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp Enquiry ({savedProducts.length})
            </a>
            {FEATURE_FLAGS.advancedBilling && (
              <button
                type="button"
                onClick={handleQuoteAll}
                className="h-10 px-4 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#C5A574]" />
                Build Quotation ({savedProducts.length})
              </button>
            )}
          </div>
        )}
      </div>

      {savedProducts.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#E8E2D8] p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#FAF8F2] flex items-center justify-center mx-auto">
            <Heart className="w-6 h-6 text-[#8C6D3F]" />
          </div>
          <h2 className="font-display text-lg font-semibold text-[#292929]">
            No Saved Products Yet
          </h2>
          <p className="text-sm text-[#292929]/60 max-w-md mx-auto">
            Tap the heart icon on any wallpaper, fluted panel, flooring, or marble sheet to save it
            here for quick comparison, calculation, and WhatsApp enquiry.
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
