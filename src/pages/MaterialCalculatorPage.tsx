import React, { useEffect, useMemo, useState } from 'react';
import { BookmarkCheck, FileText } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ASSETS } from '../data/assets';
import { CalculatorMode } from '../types';
import {
  calculateMaterialRequirement,
  formatCurrency,
} from '../utils/materialCalculator';
import { ImageWithFallback } from '../components/ImageWithFallback';

interface ModeConfig {
  id: CalculatorMode;
  title: string;
  subtitle: string;
  widthLabel: string;
  heightLabel: string;
  defaultWidth: number;
  defaultHeight: number;
  defaultWastage: number;
  defaultInstallRate: number;
  categoryIds: string[];
  image: string;
  tip: string;
}

const CALCULATOR_MODES: ModeConfig[] = [
  {
    id: 'wallpaper',
    title: 'Wallpaper Calculator',
    subtitle: 'Standard 57 sq.ft rolls & bespoke murals with pattern-match wastage',
    widthLabel: 'Wall Width',
    heightLabel: 'Wall Height',
    defaultWidth: 14,
    defaultHeight: 10,
    defaultWastage: 10,
    defaultInstallRate: 15,
    categoryIds: ['wallpaper', 'customized-wallpaper'],
    image: ASSETS.categories.wallpaper,
    tip: 'Standard European rolls cover 57 sq.ft (50–52 sq.ft net with damask pattern repeat).',
  },
  {
    id: 'wall-panels',
    title: 'Wall Panel Calculator',
    subtitle: 'Fluted WPC louvers, acoustic timber slats & 4×8 ft UV marble sheets',
    widthLabel: 'Feature Wall Width',
    heightLabel: 'Feature Wall Height',
    defaultWidth: 12,
    defaultHeight: 9.5,
    defaultWastage: 8,
    defaultInstallRate: 25,
    categoryIds: ['wall-panels', 'uv-marble-sheets', 'ceiling-mouldings'],
    image: ASSETS.categories.wallPanels,
    tip: 'Standard WPC louvers are 9.5 ft tall (5 sq.ft/panel); UV Marble sheets cover 32 sq.ft each.',
  },
  {
    id: 'flooring',
    title: 'Flooring Calculator',
    subtitle: 'Herringbone SPC, engineered oak planks & balcony grass turf',
    widthLabel: 'Room Length',
    heightLabel: 'Room Width',
    defaultWidth: 16,
    defaultHeight: 12,
    defaultWastage: 10,
    defaultInstallRate: 22,
    categoryIds: ['flooring', 'artificial-grass'],
    image: ASSETS.categories.flooring,
    tip: 'Herringbone laying patterns require 10–12% cutting allowance; straight planks need 7–8%.',
  },
  {
    id: 'blinds',
    title: 'Blinds Calculator',
    subtitle: 'Motorized zebra blinds, sheer linen rollers & architectural glass film',
    widthLabel: 'Window Width',
    heightLabel: 'Window Drop / Height',
    defaultWidth: 6,
    defaultHeight: 7,
    defaultWastage: 5,
    defaultInstallRate: 12,
    categoryIds: ['blinds', 'glass-film'],
    image: ASSETS.categories.blinds,
    tip: 'Add 4–6 inches outside recess for zero light-gap overlap on bedroom blinds.',
  },
];

export function MaterialCalculatorPage() {
  const {
    products,
    settings,
    activeCalculatorMode,
    setActiveCalculatorMode,
    preselectedToolProductId,
    saveProject,
    addProductToQuotationDraft,
    navigate,
  } = useApp();

  const currentMode = useMemo(
    () => CALCULATOR_MODES.find((m) => m.id === activeCalculatorMode) ?? CALCULATOR_MODES[0],
    [activeCalculatorMode]
  );

  const modeProducts = useMemo(() => {
    const matched = products.filter((p) => currentMode.categoryIds.includes(p.categoryId));
    return matched.length > 0 ? matched : products;
  }, [products, currentMode]);

  const [selectedProductId, setSelectedProductId] = useState(
    preselectedToolProductId ?? modeProducts[0]?.id ?? products[0]?.id ?? ''
  );
  const [unitSystem, setUnitSystem] = useState<'ft' | 'm'>('ft');
  const [width, setWidth] = useState<number>(currentMode.defaultWidth);
  const [height, setHeight] = useState<number>(currentMode.defaultHeight);
  const [windowCount, setWindowCount] = useState<number>(1);
  const [motorizedAddon, setMotorizedAddon] = useState<boolean>(false);
  const [deductionsSqFt, setDeductionsSqFt] = useState<number>(0);
  const [wastagePercent, setWastagePercent] = useState<number>(currentMode.defaultWastage);
  const [includeInstallRate, setIncludeInstallRate] = useState<number>(currentMode.defaultInstallRate);
  const [projectTitle, setProjectTitle] = useState('Living Room Feature Wall');
  const [roomType, setRoomType] = useState('Living Room');
  const [notes, setNotes] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    if (preselectedToolProductId) {
      setSelectedProductId(preselectedToolProductId);
    }
  }, [preselectedToolProductId]);

  const handleModeSwitch = (mode: ModeConfig) => {
    setActiveCalculatorMode(mode.id);
    setWidth(mode.defaultWidth);
    setHeight(mode.defaultHeight);
    setWastagePercent(mode.defaultWastage);
    setIncludeInstallRate(mode.defaultInstallRate);
    setWindowCount(1);
    setMotorizedAddon(false);
    setDeductionsSqFt(0);
    setSavedSuccess(false);
    const matched = products.find((p) => mode.categoryIds.includes(p.categoryId));
    if (matched) setSelectedProductId(matched.id);
    setProjectTitle(`${roomType} — ${mode.title.replace(' Calculator', '')}`);
  };

  const product = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? modeProducts[0] ?? products[0],
    [products, modeProducts, selectedProductId]
  );

  const calculation = useMemo(() => {
    if (!product) return null;
    const effectiveWidth = activeCalculatorMode === 'blinds' ? width * Math.max(1, windowCount) : width;
    const base = calculateMaterialRequirement({
      width: effectiveWidth,
      height,
      unitSystem,
      deductionsSqFt: activeCalculatorMode === 'blinds' ? 0 : deductionsSqFt,
      wastagePercent,
      coveragePerUnitSqFt: product.coverageSqFt,
      unitPrice: product.price,
      priceUnit: product.unit,
      installationRatePerSqFt: includeInstallRate,
    });
    const motorCost =
      activeCalculatorMode === 'blinds' && motorizedAddon ? Math.max(1, windowCount) * 4500 : 0;
    return {
      ...base,
      motorCost,
      estimatedTotalCost: base.estimatedTotalCost + motorCost,
    };
  }, [
    product,
    width,
    height,
    windowCount,
    motorizedAddon,
    activeCalculatorMode,
    unitSystem,
    deductionsSqFt,
    wastagePercent,
    includeInstallRate,
  ]);

  const handleSaveProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!product || !calculation || calculation.unitsRequired <= 0) return;
    saveProject({
      title: projectTitle.trim() || `${roomType} — ${product.code}`,
      roomType,
      productId: product.id,
      productName: product.name,
      widthFt: unitSystem === 'm' ? Number((width * 3.28084).toFixed(1)) : width,
      heightFt: unitSystem === 'm' ? Number((height * 3.28084).toFixed(1)) : height,
      deductionsSqFt,
      wastagePercent,
      netAreaSqFt: calculation.netAreaSqFt,
      unitsRequired: calculation.unitsRequired,
      unitLabel: product.unit,
      estimatedMaterialCost: calculation.estimatedMaterialCost,
      notes:
        notes.trim() ||
        `${currentMode.title} · ${wastagePercent}% allowance${
          motorizedAddon ? ' · Motorized drive included' : ''
        }.`,
    });
    setSavedSuccess(true);
  };

  const unitPlural = product ? `${product.unit.replace('per ', '')}(s)` : 'unit(s)';
  const flooringBoxes =
    activeCalculatorMode === 'flooring' && calculation
      ? Math.ceil(calculation.billableAreaSqFt / 18.5)
      : null;

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header with Miniature 3D Tool Illustration */}
      <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden bg-[#FAF8F2] border border-[#E8E2D8] shrink-0">
          <ImageWithFallback
            src={currentMode.image}
            alt={currentMode.title}
            className="w-full h-full object-cover"
          />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#8C6D3F]">Smart Interior Calculators</p>
          <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#292929] mt-0.5">
            {currentMode.title}
          </h1>
          <p className="text-xs sm:text-sm text-[#292929]/62 mt-0.5">{currentMode.subtitle}</p>
        </div>
      </div>

      {/* Dedicated Calculator Mode Tabs (Wallpaper / Wall Panels / Flooring / Blinds) */}
      <div
        role="tablist"
        aria-label="Choose calculator type"
        className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
      >
        {CALCULATOR_MODES.map((mode) => {
          const active = mode.id === activeCalculatorMode;
          return (
            <button
              key={mode.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleModeSwitch(mode)}
              className={`flex items-center gap-2.5 p-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                active
                  ? 'bg-[#292929] border-[#292929] text-white shadow-xs'
                  : 'bg-white border-[#E8E2D8] text-[#292929] hover:border-[#C5A574]'
              }`}
            >
              <img
                src={mode.image}
                alt=""
                className="w-9 h-9 rounded-xl object-cover bg-[#FAF8F2] shrink-0"
              />
              <span className="font-display text-xs font-semibold leading-tight">
                {mode.title}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Inputs Panel */}
        <form
          onSubmit={handleSaveProject}
          className="lg:col-span-7 bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-[#E8E2D8] space-y-5"
        >
          <div>
            <label htmlFor="calc-product" className="block text-xs font-semibold text-[#292929] mb-1.5">
              Select Material for {currentMode.title}
            </label>
            <select
              id="calc-product"
              value={selectedProductId}
              onChange={(e) => {
                setSelectedProductId(e.target.value);
                setSavedSuccess(false);
              }}
              className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
            >
              <optgroup label={`Recommended for ${currentMode.title}`}>
                {modeProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name} ({formatCurrency(p.price, settings.currencySymbol)} {p.unit})
                  </option>
                ))}
              </optgroup>
              <optgroup label="All Catalogue Products">
                {products
                  .filter((p) => !modeProducts.some((mp) => mp.id === p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name} ({formatCurrency(p.price, settings.currencySymbol)} {p.unit})
                    </option>
                  ))}
              </optgroup>
            </select>
            <p className="text-[11px] text-[#292929]/55 mt-1.5">{currentMode.tip}</p>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-[#292929]">Measurement Unit</span>
            <div className="inline-flex bg-[#FAF8F2] p-1 rounded-xl border border-[#E8E2D8]">
              <button
                type="button"
                onClick={() => setUnitSystem('ft')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  unitSystem === 'ft' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
                }`}
              >
                Feet (ft)
              </button>
              <button
                type="button"
                onClick={() => setUnitSystem('m')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  unitSystem === 'm' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
                }`}
              >
                Meters (m)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="calc-width" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                {currentMode.widthLabel} ({unitSystem})
              </label>
              <input
                id="calc-width"
                type="number"
                min={0.5}
                step={0.5}
                value={width}
                onChange={(e) => {
                  setWidth(Number(e.target.value));
                  setSavedSuccess(false);
                }}
                className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm font-medium tabular-nums focus:outline-none focus:border-[#C5A574]"
              />
            </div>

            <div>
              <label htmlFor="calc-height" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                {currentMode.heightLabel} ({unitSystem})
              </label>
              <input
                id="calc-height"
                type="number"
                min={0.5}
                step={0.5}
                value={height}
                onChange={(e) => {
                  setHeight(Number(e.target.value));
                  setSavedSuccess(false);
                }}
                className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm font-medium tabular-nums focus:outline-none focus:border-[#C5A574]"
              />
            </div>
          </div>

          {activeCalculatorMode === 'blinds' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="calc-windows" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                  Number of Identical Windows
                </label>
                <input
                  id="calc-windows"
                  type="number"
                  min={1}
                  max={25}
                  value={windowCount}
                  onChange={(e) => setWindowCount(Math.max(1, Number(e.target.value)))}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm tabular-nums focus:outline-none focus:border-[#C5A574]"
                />
              </div>
              <div className="flex items-end">
                <label className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] flex items-center justify-between text-xs font-medium text-[#292929] cursor-pointer">
                  <span>Smart Rechargeable Motor (+₹4,500/window)</span>
                  <input
                    type="checkbox"
                    checked={motorizedAddon}
                    onChange={(e) => setMotorizedAddon(e.target.checked)}
                    className="accent-[#C5A574] w-4 h-4"
                  />
                </label>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="calc-deductions" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                  Doors / Windows (sq.ft)
                </label>
                <input
                  id="calc-deductions"
                  type="number"
                  min={0}
                  value={deductionsSqFt}
                  onChange={(e) => setDeductionsSqFt(Number(e.target.value))}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm tabular-nums focus:outline-none focus:border-[#C5A574]"
                />
              </div>

              <div>
                <label htmlFor="calc-wastage" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                  Wastage Allowance (%)
                </label>
                <input
                  id="calc-wastage"
                  type="number"
                  min={0}
                  max={30}
                  value={wastagePercent}
                  onChange={(e) => setWastagePercent(Number(e.target.value))}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm tabular-nums focus:outline-none focus:border-[#C5A574]"
                />
              </div>

              <div>
                <label htmlFor="calc-install" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                  Install Est. (₹/sq.ft)
                </label>
                <input
                  id="calc-install"
                  type="number"
                  min={0}
                  value={includeInstallRate}
                  onChange={(e) => setIncludeInstallRate(Number(e.target.value))}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm tabular-nums focus:outline-none focus:border-[#C5A574]"
                />
              </div>
            </div>
          )}

          <div className="pt-4 border-t border-[#E8E2D8] space-y-4">
            <h2 className="font-display text-sm font-semibold text-[#292929]">
              Save Calculation to My Projects
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="proj-title" className="block text-xs text-[#292929]/65 mb-1">
                  Project Label
                </label>
                <input
                  id="proj-title"
                  type="text"
                  value={projectTitle}
                  onChange={(e) => setProjectTitle(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm focus:outline-none focus:border-[#C5A574]"
                />
              </div>
              <div>
                <label htmlFor="proj-room" className="block text-xs text-[#292929]/65 mb-1">
                  Room Type
                </label>
                <select
                  id="proj-room"
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm bg-white focus:outline-none focus:border-[#C5A574]"
                >
                  <option value="Living Room">Living Room</option>
                  <option value="Bedroom">Bedroom</option>
                  <option value="Kids Room">Kids Room</option>
                  <option value="Kitchen">Kitchen</option>
                  <option value="Office">Office</option>
                  <option value="Drawing Room">Drawing Room</option>
                  <option value="Commercial Space">Commercial Space</option>
                  <option value="Bathroom">Bathroom</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="proj-notes" className="block text-xs text-[#292929]/65 mb-1">
                Optional Notes
              </label>
              <input
                id="proj-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Match matte brass edge profile"
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm focus:outline-none focus:border-[#C5A574]"
              />
            </div>

            <button
              type="submit"
              className="w-full sm:w-auto px-6 h-11 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <BookmarkCheck className="w-4 h-4 text-[#C5A574]" />
              Save to My Projects
            </button>

            {savedSuccess && (
              <p className="text-xs font-medium text-[#8C6D3F]">
                Calculation saved.{' '}
                <button
                  type="button"
                  onClick={() => navigate('projects')}
                  className="underline text-[#292929] cursor-pointer"
                >
                  Open My Projects →
                </button>
              </p>
            )}
          </div>
        </form>

        {/* Live Output Summary */}
        {product && calculation && (
          <div className="lg:col-span-5 bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-[#E8E2D8] space-y-5 lg:sticky lg:top-20">
            <div className="flex items-center gap-3.5 pb-4 border-b border-[#E8E2D8]">
              <div className="w-16 h-16 rounded-2xl overflow-hidden bg-[#FAF8F2] border border-[#E8E2D8] shrink-0">
                <ImageWithFallback
                  src={product.images[0]}
                  alt={product.name}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#8C6D3F] tabular-nums">{product.code}</p>
                <p className="font-display text-sm font-semibold text-[#292929] line-clamp-2">
                  {product.name}
                </p>
                <p className="text-xs text-[#292929]/55 mt-0.5 tabular-nums">
                  1 {product.unit.replace('per ', '')} covers {product.coverageSqFt} sq.ft
                </p>
              </div>
            </div>

            <div className="bg-[#FAF8F2] border border-[#E8E2D8] rounded-2xl p-5 text-center">
              <p className="text-xs font-medium text-[#292929]/60">Recommended Quantity</p>
              <p className="font-display text-4xl font-semibold text-[#292929] mt-1 tabular-nums">
                {calculation.unitsRequired}{' '}
                <span className="text-base font-medium text-[#8C6D3F]">{unitPlural}</span>
              </p>
              {flooringBoxes !== null && (
                <p className="text-xs font-semibold text-[#8C6D3F] mt-1 tabular-nums">
                  Approx. {flooringBoxes} standard boxes (18.5 sq.ft/box)
                </p>
              )}
              <p className="text-xs text-[#292929]/60 mt-1 tabular-nums">
                Covers {calculation.billableAreaSqFt} sq.ft (incl. {wastagePercent}% allowance)
              </p>
            </div>

            <dl className="divide-y divide-[#E8E2D8] text-xs sm:text-sm">
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#292929]/60">Gross Surface Area</dt>
                <dd className="font-medium tabular-nums">{calculation.grossAreaSqFt} sq.ft</dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#292929]/60">Net Area</dt>
                <dd className="font-medium tabular-nums">{calculation.netAreaSqFt} sq.ft</dd>
              </div>
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#292929]/60">Material Cost</dt>
                <dd className="font-semibold tabular-nums">
                  {formatCurrency(calculation.estimatedMaterialCost, settings.currencySymbol)}
                </dd>
              </div>
              {calculation.motorCost > 0 && (
                <div className="py-2.5 flex justify-between">
                  <dt className="text-[#292929]/60">Smart Motorization ({windowCount}×)</dt>
                  <dd className="font-medium tabular-nums">
                    {formatCurrency(calculation.motorCost, settings.currencySymbol)}
                  </dd>
                </div>
              )}
              <div className="py-2.5 flex justify-between">
                <dt className="text-[#292929]/60">Estimated Installation</dt>
                <dd className="font-medium tabular-nums">
                  {formatCurrency(calculation.estimatedInstallationCost, settings.currencySymbol)}
                </dd>
              </div>
              <div className="py-3 flex justify-between text-base">
                <dt className="font-display font-semibold text-[#292929]">Estimated Total</dt>
                <dd className="font-display font-semibold text-[#8C6D3F] tabular-nums">
                  {formatCurrency(calculation.estimatedTotalCost, settings.currencySymbol)}
                </dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={() => addProductToQuotationDraft(product, calculation.unitsRequired)}
              className="w-full h-12 rounded-xl bg-[#C5A574] hover:bg-[#B49360] text-[#292929] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              Add {calculation.unitsRequired} {unitPlural} to Instant Quotation
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
