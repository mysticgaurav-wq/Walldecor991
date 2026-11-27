import React from 'react';
import { BookmarkPlus, FileText, ShoppingBag } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ASSETS } from '../data/assets';
import { t } from '../data/i18n';
import { formatCurrency } from '../utils/materialCalculator';
import { ImageWithFallback } from '../components/ImageWithFallback';

export function DesignCombinationsPage() {
  const {
    language,
    combinations,
    products,
    settings,
    navigate,
    addToCart,
    setDraftQuoteItems,
    saveProject,
    showToast,
  } = useApp();

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] flex items-center gap-4">
        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] overflow-hidden shrink-0">
          <ImageWithFallback
            src={ASSETS.categories.interiorCombos}
            alt="Design Combinations"
            priority
            className="w-full h-full object-cover"
          />
        </div>
        <div>
          <p className="text-xs font-medium text-[#8C6D3F]">Curated Room Palettes</p>
          <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#292929] mt-0.5">
            {t(language, 'toolCombinations')}
          </h1>
          <p className="text-xs sm:text-sm text-[#292929]/60 mt-0.5">
            Harmonized pairings of wallpaper, wall panels, UV marble, flooring, and blinds styled by
            our architectural team.
          </p>
        </div>
      </div>

      <div className="space-y-6">
        {combinations.map((combo) => {
          const comboProducts = combo.productIds
            .map((id) => products.find((p) => p.id === id))
            .filter((p): p is NonNullable<typeof p> => Boolean(p));

          const handleQuoteBundle = () => {
            setDraftQuoteItems(
              comboProducts.map((p) => ({
                productId: p.id,
                productCode: p.code,
                productName: p.name,
                unit: p.unit,
                unitPrice: p.price,
                quantity: 2,
                selectedColor: p.colors[0]?.name,
              }))
            );
            navigate('quotation');
          };

          const handleBagBundle = () => {
            for (const p of comboProducts) {
              addToCart(p.id, 1, p.colors[0]?.name);
            }
            showToast(`Added "${combo.title}" palette to Bag`);
          };

          const handleSaveCombination = () => {
            const wallpaper = comboProducts.find((p) => p.categoryId === 'wallpaper' || p.categoryId === 'customized-wallpaper');
            const panel = comboProducts.find((p) => p.categoryId === 'wall-panels' || p.categoryId === 'uv-marble-sheets');
            const flooring = comboProducts.find((p) => p.categoryId === 'flooring');
            const estTotal = comboProducts.reduce((sum, p) => sum + p.price * 2, 0);
            saveProject({
              title: combo.title,
              roomType: combo.roomType,
              productId: comboProducts[0]?.id,
              productName: comboProducts.map((p) => p.name).slice(0, 2).join(' + '),
              widthFt: Math.round(Math.sqrt(combo.estimatedSqFt || 144)),
              heightFt: 10,
              deductionsSqFt: 0,
              wastagePercent: 10,
              netAreaSqFt: combo.estimatedSqFt || 144,
              unitsRequired: comboProducts.length,
              unitLabel: 'per piece',
              estimatedMaterialCost: estTotal,
              selectedWallpaperId: wallpaper?.id,
              selectedWallPanelId: panel?.id,
              selectedFlooringId: flooring?.id,
              combinationId: combo.id,
              aiPreviewStatus: 'none',
              notes: `${combo.style} curated combination (${comboProducts.length} surfaces)`,
            });
          };

          return (
            <article
              key={combo.id}
              className="bg-white rounded-3xl border border-[#E8E2D8] overflow-hidden grid grid-cols-1 lg:grid-cols-12"
            >
              <div className="lg:col-span-5 aspect-[16/10] lg:aspect-auto bg-[#EDE6DB]">
                <ImageWithFallback
                  src={combo.heroImage}
                  alt={combo.title}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="lg:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-5">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#8C6D3F]">
                    {combo.roomType} <span aria-hidden="true">·</span> {combo.style}{' '}
                    <span aria-hidden="true">·</span> ~{combo.estimatedSqFt} sq.ft
                  </p>
                  <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#292929]">
                    {combo.title}
                  </h2>
                  <p className="text-sm text-[#292929]/70 leading-relaxed">{combo.description}</p>
                </div>

                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-[#292929]">
                    Materials in this Combination ({comboProducts.length})
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {comboProducts.map((prod) => (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => navigate('product-detail', { productId: prod.id })}
                        className="flex items-center gap-3 p-2.5 rounded-2xl bg-[#FAF8F2] hover:bg-[#EDE6DB]/80 text-left transition-colors cursor-pointer"
                      >
                        <div className="w-12 h-12 rounded-xl overflow-hidden bg-white shrink-0">
                          <ImageWithFallback
                            src={prod.images[0]}
                            alt={prod.name}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium text-[#8C6D3F] tabular-nums">
                            {prod.code}
                          </p>
                          <p className="text-xs font-semibold text-[#292929] truncate">
                            {prod.name}
                          </p>
                          <p className="text-[11px] text-[#292929]/60 tabular-nums">
                            {formatCurrency(prod.price, settings.currencySymbol)} {prod.unit}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2.5 pt-2 border-t border-[#EDE6DB]">
                  <button
                    type="button"
                    onClick={handleBagBundle}
                    className="h-11 px-5 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <ShoppingBag className="w-4 h-4 text-[#C5A574]" />
                    Add All Materials to Bag
                  </button>
                  <button
                    type="button"
                    onClick={handleQuoteBundle}
                    className="h-11 px-5 rounded-xl border border-[#292929]/15 hover:border-[#292929] text-[#292929] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-[#8C6D3F]" />
                    Quote This Room
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCombination}
                    className="h-11 px-4 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <BookmarkPlus className="w-4 h-4 text-[#8C6D3F]" />
                    Save to Projects
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
