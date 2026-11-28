import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BookmarkCheck,
  Calculator,
  Check,
  Copy,
  FileText,
  Layers,
  MessageCircle,
  Plus,
  Ruler,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { FEATURE_FLAGS } from '../config/featureFlags';
import { ASSETS } from '../data/assets';
import { CalculatorMode, PriceUnit } from '../types';
import {
  BlindWindowItem,
  LinearUnit,
  MATERIAL_PRESETS,
  MeasurementUnit,
  buildCalculatorShareSummary,
  buildWhatsAppEnquiryUrl,
  calculateAreaMaterial,
  calculateBlindsRequirement,
  calculateFlooringRequirement,
  calculatePanelRequirement,
  calculateWallpaperPanelCombination,
  calculateWallpaperRolls,
  convertMeasurementUnit,
  formatCurrency,
  parseProductDimensionsToFeet,
  round2,
  toFeet,
} from '../utils/materialCalculator';
import { ImageWithFallback } from '../components/ImageWithFallback';

interface ModeDefinition {
  id: CalculatorMode;
  shortTitle: string;
  title: string;
  subtitle: string;
  group: 'Walls' | 'Floors & Ceilings' | 'Windows & Outdoors' | 'Tools';
  categoryIds: string[];
  defaultPresetId: string;
  defaultWidth: number;
  defaultHeight: number;
  defaultWastage: number;
  defaultLabourRate: number;
  defaultManualRate: number;
  defaultUnit: PriceUnit;
  image: string;
  tip: string;
}

const CALCULATOR_MODES: ModeDefinition[] = [
  {
    id: 'wallpaper',
    shortTitle: 'Wallpaper Rolls',
    title: 'Wallpaper Rolls Calculator',
    subtitle: 'Exact vertical strips, usable strips per roll, pattern repeat & trimming allowance',
    group: 'Walls',
    categoryIds: ['wallpaper'],
    defaultPresetId: 'wallpaper-standard',
    defaultWidth: 14,
    defaultHeight: 10,
    defaultWastage: 0,
    defaultLabourRate: 15,
    defaultManualRate: 3850,
    defaultUnit: 'per roll',
    image: ASSETS.categories.wallpaper,
    tip: 'Standard 21" × 33\' European rolls yield 3 full strips on a 10 ft wall (with 4" trim allowance).',
  },
  {
    id: 'custom-wallpaper',
    shortTitle: 'Custom Wallpaper',
    title: 'Customized Wallpaper Calculator',
    subtitle: 'Bespoke wall murals & printed canvas priced per sq.ft with edge bleed allowance',
    group: 'Walls',
    categoryIds: ['customized-wallpaper', 'wallpaper'],
    defaultPresetId: 'custom-dimensions',
    defaultWidth: 14,
    defaultHeight: 10,
    defaultWastage: 8,
    defaultLabourRate: 18,
    defaultManualRate: 195,
    defaultUnit: 'per sqft',
    image: ASSETS.categories.customWallpaper,
    tip: 'Add 2–4 inches extra on width & height (or 5–8% bleed) for seamless edge trimming.',
  },
  {
    id: 'pvc-panels',
    shortTitle: 'PVC Panels',
    title: 'PVC Wall Panels Calculator',
    subtitle: 'Columns, stock panels, cutting count & reusable offcuts (default 10" × 10\' preset)',
    group: 'Walls',
    categoryIds: ['wall-panels'],
    defaultPresetId: 'pvc-10x10',
    defaultWidth: 12,
    defaultHeight: 10,
    defaultWastage: 8,
    defaultLabourRate: 20,
    defaultManualRate: 620,
    defaultUnit: 'per panel',
    image: ASSETS.categories.wallPanels,
    tip: '10" × 10\' PVC panels cover 8.33 sq.ft each; offcuts ≥ 1.5 ft are tracked as reusable.',
  },
  {
    id: 'wpc-panels',
    shortTitle: 'WPC Fluted',
    title: 'WPC Fluted Panels Calculator',
    subtitle: 'Architectural louver columns, stock slats, trim cuts & offcuts (default 6" × 10\' preset)',
    group: 'Walls',
    categoryIds: ['wall-panels'],
    defaultPresetId: 'wpc-6x10',
    defaultWidth: 12,
    defaultHeight: 10,
    defaultWastage: 8,
    defaultLabourRate: 25,
    defaultManualRate: 950,
    defaultUnit: 'per panel',
    image: ASSETS.categories.wallPanels,
    tip: '6" × 10\' WPC fluted louvers cover 5 sq.ft per slat; 2 slats cover 1 running foot of width.',
  },
  {
    id: 'uv-marble',
    shortTitle: 'UV Marble',
    title: 'UV Marble Sheets Calculator',
    subtitle: '4\' × 8\' and 4\' × 10\' high-gloss marble sheets with column cuts & seam wastage',
    group: 'Walls',
    categoryIds: ['uv-marble-sheets'],
    defaultPresetId: 'uv-4x8',
    defaultWidth: 12,
    defaultHeight: 8,
    defaultWastage: 10,
    defaultLabourRate: 28,
    defaultManualRate: 3400,
    defaultUnit: 'per panel',
    image: ASSETS.categories.uvMarble,
    tip: 'Switch between 4\' × 8\' (32 sq.ft) and 4\' × 10\' (40 sq.ft) presets for full-height seamless joints.',
  },
  {
    id: 'wallpaper-panel-combo',
    shortTitle: 'Wallpaper + Panel',
    title: 'Wallpaper & Panel Combination',
    subtitle: 'Split feature wall estimator combining fluted panels + centre wallpaper/mural',
    group: 'Walls',
    categoryIds: ['wall-panels', 'wallpaper'],
    defaultPresetId: 'wpc-6x10',
    defaultWidth: 15,
    defaultHeight: 10,
    defaultWastage: 8,
    defaultLabourRate: 22,
    defaultManualRate: 950,
    defaultUnit: 'per panel',
    image: ASSETS.categories.interiorCombos,
    tip: 'Popular TV & headboard layout: 40% fluted WPC flanking panels + 60% centre designer wallpaper.',
  },
  {
    id: 'flooring',
    shortTitle: 'Flooring',
    title: 'Flooring Calculator',
    subtitle: 'SPC herringbone, wooden planks & laminate with sq.ft or box-based purchasing',
    group: 'Floors & Ceilings',
    categoryIds: ['flooring'],
    defaultPresetId: 'flooring-box-18-5',
    defaultWidth: 16,
    defaultHeight: 12,
    defaultWastage: 10,
    defaultLabourRate: 22,
    defaultManualRate: 210,
    defaultUnit: 'per sqft',
    image: ASSETS.categories.flooring,
    tip: 'Herringbone patterns need 10–12% cutting allowance; straight click-lock planks need 7–8%.',
  },
  {
    id: 'ceiling-panels',
    shortTitle: 'Ceiling Panels',
    title: 'Ceiling Panels Calculator',
    subtitle: 'PVC & acoustic ceiling planks with column layout, cuts & reusable offcuts',
    group: 'Floors & Ceilings',
    categoryIds: ['ceiling-mouldings', 'wall-panels'],
    defaultPresetId: 'ceiling-10x10',
    defaultWidth: 14,
    defaultHeight: 12,
    defaultWastage: 8,
    defaultLabourRate: 24,
    defaultManualRate: 680,
    defaultUnit: 'per panel',
    image: ASSETS.categories.ceilingMouldings,
    tip: 'Enter ceiling length & width to estimate panel columns, trim cuts, and perimeter profiles.',
  },
  {
    id: 'blinds',
    shortTitle: 'Blinds',
    title: 'Window Blinds Calculator',
    subtitle: 'Multiple individual window sizes with configurable minimum billing area per blind',
    group: 'Windows & Outdoors',
    categoryIds: ['blinds'],
    defaultPresetId: 'custom-dimensions',
    defaultWidth: 5,
    defaultHeight: 6,
    defaultWastage: 0,
    defaultLabourRate: 12,
    defaultManualRate: 280,
    defaultUnit: 'per sqft',
    image: ASSETS.categories.blinds,
    tip: 'Industry standard minimum billing is 15–20 sq.ft per blind. Add 4" recess overlap if outside-mounted.',
  },
  {
    id: 'glass-film',
    shortTitle: 'Glass Film',
    title: 'Glass Film Calculator',
    subtitle: 'Frosted, fluted & solar-control architectural glass films with cutting wastage',
    group: 'Windows & Outdoors',
    categoryIds: ['glass-film'],
    defaultPresetId: 'glass-film-roll',
    defaultWidth: 8,
    defaultHeight: 7,
    defaultWastage: 8,
    defaultLabourRate: 14,
    defaultManualRate: 145,
    defaultUnit: 'per sqft',
    image: ASSETS.categories.glassFilm,
    tip: 'Measure each glass pane height & total width; add 8% allowance for squeegee edge trimming.',
  },
  {
    id: 'artificial-grass',
    shortTitle: 'Artificial Grass',
    title: 'Artificial Grass Calculator',
    subtitle: 'Balcony, terrace & lawn turf area with roll-seam cutting allowance',
    group: 'Windows & Outdoors',
    categoryIds: ['artificial-grass'],
    defaultPresetId: 'artificial-grass-turf',
    defaultWidth: 15,
    defaultHeight: 8,
    defaultWastage: 8,
    defaultLabourRate: 12,
    defaultManualRate: 115,
    defaultUnit: 'per sqft',
    image: ASSETS.categories.artificialGrass,
    tip: 'Standard turf rolls come in 6.5 ft (2 m) width; add adhesive & joint tape in Accessories.',
  },
  {
    id: 'green-wall',
    shortTitle: 'Green Wall',
    title: 'Green Wall Panels Calculator',
    subtitle: 'Vertical garden foliage mats (20" × 20" / 2.78 sq.ft each or custom mat size)',
    group: 'Windows & Outdoors',
    categoryIds: ['green-walls'],
    defaultPresetId: 'green-wall-20x20',
    defaultWidth: 10,
    defaultHeight: 8,
    defaultWastage: 5,
    defaultLabourRate: 18,
    defaultManualRate: 480,
    defaultUnit: 'per piece',
    image: ASSETS.categories.greenWalls,
    tip: 'Standard 50 cm × 50 cm (20" × 20") mats snap together and cover 2.78 sq.ft each.',
  },
  {
    id: 'quick-area',
    shortTitle: 'Quick Area',
    title: 'Quick Area & Multi-Wall Calculator',
    subtitle: 'Fast sq.ft, sq.m & running-feet calculator with multi-surface addition & deductions',
    group: 'Tools',
    categoryIds: [],
    defaultPresetId: 'custom-dimensions',
    defaultWidth: 12,
    defaultHeight: 10,
    defaultWastage: 10,
    defaultLabourRate: 0,
    defaultManualRate: 150,
    defaultUnit: 'per sqft',
    image: ASSETS.tools.calculator,
    tip: 'Add multiple walls or floors to compute total gross, net, and wastage-adjusted sq.ft instantly.',
  },
  {
    id: 'unit-converter',
    shortTitle: 'Unit Converter',
    title: 'Architectural Unit Converter',
    subtitle: 'Instant conversion across feet, inches, meters, centimeters, sq.ft & running feet',
    group: 'Tools',
    categoryIds: [],
    defaultPresetId: 'custom-dimensions',
    defaultWidth: 10,
    defaultHeight: 10,
    defaultWastage: 0,
    defaultLabourRate: 0,
    defaultManualRate: 0,
    defaultUnit: 'per sqft',
    image: ASSETS.tools.calculator,
    tip: 'Use Reference Height (default 10 ft) to convert effortlessly between Running Feet (rft) and Square Feet (sq.ft).',
  },
];

const ALL_UNITS: Array<{ id: MeasurementUnit; label: string }> = [
  { id: 'ft', label: 'Feet (ft)' },
  { id: 'in', label: 'Inches (in)' },
  { id: 'm', label: 'Meters (m)' },
  { id: 'cm', label: 'Centimeters (cm)' },
  { id: 'sqft', label: 'Sq. Feet (sq.ft)' },
  { id: 'rft', label: 'Running Feet (rft)' },
];

const LINEAR_UNITS: Array<{ id: LinearUnit; label: string }> = [
  { id: 'ft', label: 'ft' },
  { id: 'in', label: 'in' },
  { id: 'm', label: 'm' },
  { id: 'cm', label: 'cm' },
];

function normalizeModeId(mode: CalculatorMode): CalculatorMode {
  if (mode === 'wall-panels') return 'wpc-panels';
  return mode;
}

export function MaterialCalculatorPage() {
  const {
    products,
    settings,
    selectedLocation,
    activeCalculatorMode,
    setActiveCalculatorMode,
    preselectedToolProductId,
    saveProject,
    addProductToQuotationDraft,
    navigate,
    showToast,
  } = useApp();

  const normalizedMode = normalizeModeId(activeCalculatorMode);

  const currentMode = useMemo(
    () => CALCULATOR_MODES.find((m) => m.id === normalizedMode) ?? CALCULATOR_MODES[0],
    [normalizedMode]
  );

  const publishedProducts = useMemo(
    () => products.filter((p) => p.published !== false && !p.archived),
    [products]
  );

  const modeProducts = useMemo(() => {
    if (currentMode.categoryIds.length === 0) return publishedProducts;
    const matched = publishedProducts.filter((p) => currentMode.categoryIds.includes(p.categoryId));
    return matched.length > 0 ? matched : publishedProducts;
  }, [publishedProducts, currentMode]);

  // Product selection or manual mode
  const [useManualProduct, setUseManualProduct] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<string>(
    preselectedToolProductId ?? modeProducts[0]?.id ?? ''
  );
  const [manualProductName, setManualProductName] = useState('Custom Material');
  const [manualRate, setManualRate] = useState<number>(currentMode.defaultManualRate);
  const [manualUnit, setManualUnit] = useState<PriceUnit>(currentMode.defaultUnit);

  // Editable material preset & dimensions
  const [activePresetId, setActivePresetId] = useState<string>(currentMode.defaultPresetId);
  const [matWidthFt, setMatWidthFt] = useState<number>(1.75);
  const [matHeightFt, setMatHeightFt] = useState<number>(33);
  const [matCoverageSqFt, setMatCoverageSqFt] = useState<number>(57);

  // Wall / room measurements
  const [unit, setUnit] = useState<MeasurementUnit>('ft');
  const [width, setWidth] = useState<number>(currentMode.defaultWidth);
  const [height, setHeight] = useState<number>(currentMode.defaultHeight);
  const [directAreaSqFt, setDirectAreaSqFt] = useState<number>(140);
  const [runningFeet, setRunningFeet] = useState<number>(14);
  const [runningHeightFt, setRunningHeightFt] = useState<number>(10);
  const [deductionsSqFt, setDeductionsSqFt] = useState<number>(0);
  const [wastagePercent, setWastagePercent] = useState<number>(currentMode.defaultWastage);

  // Wallpaper specifics
  const [patternRepeatInches, setPatternRepeatInches] = useState<number>(0);
  const [trimAllowanceInches, setTrimAllowanceInches] = useState<number>(4);

  // Panel specifics
  const [allowOffcutReuse, setAllowOffcutReuse] = useState<boolean>(true);

  // Flooring specifics
  const [flooringPurchaseMode, setFlooringPurchaseMode] = useState<'sqft' | 'box'>('box');
  const [sqFtPerBox, setSqFtPerBox] = useState<number>(18.5);
  const [flooringPriceMode, setFlooringPriceMode] = useState<'per_sqft' | 'per_box'>('per_sqft');

  // Blinds specifics (multi-window + minimum billing area)
  const [blindWindows, setBlindWindows] = useState<BlindWindowItem[]>([
    { id: 'win-1', label: 'Living Window 1', width: 5, height: 6, quantity: 1 },
    { id: 'win-2', label: 'Bedroom Window', width: 3.5, height: 4, quantity: 1 },
  ]);
  const [minBillableSqFtPerBlind, setMinBillableSqFtPerBlind] = useState<number>(15);
  const [blindOverlapInches, setBlindOverlapInches] = useState<number>(4);
  const [blindMotorPerWindow, setBlindMotorPerWindow] = useState<number>(0);

  // Wallpaper + Panel Combo specifics
  const [comboPanelShare, setComboPanelShare] = useState<number>(40);
  const [comboWallpaperProductId, setComboWallpaperProductId] = useState<string>(
    publishedProducts.find((p) => p.categoryId === 'wallpaper')?.id || ''
  );
  const [comboWallpaperRate, setComboWallpaperRate] = useState<number>(3850);
  const [comboPanelRate, setComboPanelRate] = useState<number>(950);

  // Quick Area multi-wall list
  const [quickWalls, setQuickWalls] = useState<
    Array<{ id: string; label: string; width: number; height: number }>
  >([
    { id: 'qw-1', label: 'Main Feature Wall', width: 14, height: 10 },
    { id: 'qw-2', label: 'Side Accent Wall', width: 10, height: 10 },
  ]);

  // Unit Converter state
  const [convValue, setConvValue] = useState<number>(10);
  const [convUnit, setConvUnit] = useState<MeasurementUnit>('ft');
  const [convRefHeightFt, setConvRefHeightFt] = useState<number>(10);

  // Full Cost Breakdown optional fields
  const [labourRatePerSqFt, setLabourRatePerSqFt] = useState<number>(currentMode.defaultLabourRate);
  const [accessoriesCost, setAccessoriesCost] = useState<number>(0);
  const [transportationCost, setTransportationCost] = useState<number>(0);
  const [discountPercent, setDiscountPercent] = useState<number>(0);

  // Save to My Projects & Copy Feedback
  const [projectTitle, setProjectTitle] = useState('Living Room Estimate');
  const [roomType, setRoomType] = useState('Living Room');
  const [notes, setNotes] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [copiedJustNow, setCopiedJustNow] = useState(false);

  const selectedProduct = useMemo(
    () =>
      useManualProduct
        ? null
        : publishedProducts.find((p) => p.id === selectedProductId) ?? modeProducts[0] ?? null,
    [useManualProduct, publishedProducts, modeProducts, selectedProductId]
  );

  // Sync preselected product from ProductDetailPage
  useEffect(() => {
    if (preselectedToolProductId) {
      setUseManualProduct(false);
      setSelectedProductId(preselectedToolProductId);
    }
  }, [preselectedToolProductId]);

  // When selected catalogue product changes, pull real Firestore dimensions, coverage, price & unit
  useEffect(() => {
    if (useManualProduct || !selectedProduct) return;
    const presetFallback =
      MATERIAL_PRESETS.find((p) => p.id === currentMode.defaultPresetId) ?? MATERIAL_PRESETS[0];
    const parsed = parseProductDimensionsToFeet(
      selectedProduct.dimensions,
      presetFallback.widthFt,
      presetFallback.heightFt
    );
    setManualRate(selectedProduct.price);
    setManualUnit(selectedProduct.unit);
    if (parsed.parsed) {
      setMatWidthFt(parsed.widthFt);
      setMatHeightFt(parsed.heightFt);
      setMatCoverageSqFt(selectedProduct.coverageSqFt > 0 ? selectedProduct.coverageSqFt : parsed.coverageSqFt);
    } else {
      setMatWidthFt(presetFallback.widthFt);
      setMatHeightFt(presetFallback.heightFt);
      setMatCoverageSqFt(
        selectedProduct.coverageSqFt > 0 ? selectedProduct.coverageSqFt : presetFallback.coverageSqFt
      );
    }
  }, [selectedProduct, useManualProduct, currentMode.defaultPresetId]);

  const applyPreset = (presetId: string) => {
    setActivePresetId(presetId);
    const preset = MATERIAL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setMatWidthFt(preset.widthFt);
    setMatHeightFt(preset.heightFt);
    setMatCoverageSqFt(preset.coverageSqFt);
    if (preset.defaultSqFtPerBox) setSqFtPerBox(preset.defaultSqFtPerBox);
    if (presetId === 'custom-dimensions') {
      setUseManualProduct(true);
    }
  };

  const handleModeSwitch = (mode: ModeDefinition) => {
    setActiveCalculatorMode(mode.id);
    setWidth(mode.defaultWidth);
    setHeight(mode.defaultHeight);
    setDirectAreaSqFt(round2(mode.defaultWidth * mode.defaultHeight));
    setRunningFeet(mode.defaultWidth);
    setRunningHeightFt(mode.defaultHeight);
    setWastagePercent(mode.defaultWastage);
    setLabourRatePerSqFt(mode.defaultLabourRate);
    setAccessoriesCost(0);
    setTransportationCost(0);
    setDiscountPercent(0);
    setDeductionsSqFt(0);
    setSavedSuccess(false);

    // Ensure linear unit for linear-only modes
    if (
      mode.id === 'wallpaper' ||
      mode.id === 'pvc-panels' ||
      mode.id === 'wpc-panels' ||
      mode.id === 'uv-marble' ||
      mode.id === 'ceiling-panels' ||
      mode.id === 'blinds' ||
      mode.id === 'wallpaper-panel-combo'
    ) {
      if (unit === 'sqft' || unit === 'rft') setUnit('ft');
    }

    const preset = MATERIAL_PRESETS.find((p) => p.id === mode.defaultPresetId) ?? MATERIAL_PRESETS[0];
    setActivePresetId(preset.id);
    setMatWidthFt(preset.widthFt);
    setMatHeightFt(preset.heightFt);
    setMatCoverageSqFt(preset.coverageSqFt);

    const matched =
      mode.categoryIds.length > 0
        ? publishedProducts.find((p) => mode.categoryIds.includes(p.categoryId))
        : null;
    if (matched) {
      setUseManualProduct(false);
      setSelectedProductId(matched.id);
    } else {
      setUseManualProduct(true);
      setManualProductName(mode.shortTitle);
      setManualRate(mode.defaultManualRate);
      setManualUnit(mode.defaultUnit);
    }
    setProjectTitle(`${roomType} — ${mode.shortTitle}`);
  };

  const linearUnit: LinearUnit = unit === 'sqft' || unit === 'rft' ? 'ft' : unit;
  const activeRate = useManualProduct ? manualRate : selectedProduct?.price ?? manualRate;
  const activeUnit: PriceUnit = useManualProduct ? manualUnit : selectedProduct?.unit ?? manualUnit;
  const activeProductLabel = useManualProduct
    ? `${manualProductName || currentMode.shortTitle} (Manual)`
    : selectedProduct
      ? `${selectedProduct.code} — ${selectedProduct.name}`
      : currentMode.shortTitle;

  const isPanelMode =
    normalizedMode === 'pvc-panels' ||
    normalizedMode === 'wpc-panels' ||
    normalizedMode === 'uv-marble' ||
    normalizedMode === 'ceiling-panels';

  const isAreaMode =
    normalizedMode === 'custom-wallpaper' ||
    normalizedMode === 'glass-film' ||
    normalizedMode === 'artificial-grass' ||
    normalizedMode === 'green-wall';

  // Run the decoupled calculation engine for the active mode
  const wallpaperResult = useMemo(() => {
    if (normalizedMode !== 'wallpaper') return null;
    return calculateWallpaperRolls({
      wallWidth: width,
      wallHeight: height,
      unit: linearUnit,
      deductionsSqFt,
      rollWidthFt: matWidthFt,
      rollLengthFt: matHeightFt,
      patternRepeatInches,
      trimAllowanceInches,
      extraWastagePercent: wastagePercent,
      unitPrice: activeRate,
      labourRatePerSqFt,
      accessoriesCost,
      transportationCost,
      discountPercent,
    });
  }, [
    normalizedMode,
    width,
    height,
    linearUnit,
    deductionsSqFt,
    matWidthFt,
    matHeightFt,
    patternRepeatInches,
    trimAllowanceInches,
    wastagePercent,
    activeRate,
    labourRatePerSqFt,
    accessoriesCost,
    transportationCost,
    discountPercent,
  ]);

  const panelResult = useMemo(() => {
    if (!isPanelMode) return null;
    return calculatePanelRequirement({
      surfaceWidth: width,
      surfaceHeight: height,
      unit: linearUnit,
      deductionsSqFt,
      panelWidthFt: matWidthFt,
      panelHeightFt: matHeightFt,
      wastagePercent,
      allowOffcutReuse,
      unitPrice: activeRate,
      priceUnit: activeUnit,
      labourRatePerSqFt,
      accessoriesCost,
      transportationCost,
      discountPercent,
    });
  }, [
    isPanelMode,
    width,
    height,
    linearUnit,
    deductionsSqFt,
    matWidthFt,
    matHeightFt,
    wastagePercent,
    allowOffcutReuse,
    activeRate,
    activeUnit,
    labourRatePerSqFt,
    accessoriesCost,
    transportationCost,
    discountPercent,
  ]);

  const flooringResult = useMemo(() => {
    if (normalizedMode !== 'flooring') return null;
    return calculateFlooringRequirement({
      roomLength: width,
      roomWidth: height,
      unit,
      directAreaSqFt,
      deductionsSqFt,
      wastagePercent,
      purchaseMode: flooringPurchaseMode,
      sqFtPerBox,
      unitPrice: activeRate,
      priceIsPerSqFt: flooringPriceMode === 'per_sqft',
      labourRatePerSqFt,
      accessoriesCost,
      transportationCost,
      discountPercent,
    });
  }, [
    normalizedMode,
    width,
    height,
    unit,
    directAreaSqFt,
    deductionsSqFt,
    wastagePercent,
    flooringPurchaseMode,
    sqFtPerBox,
    activeRate,
    flooringPriceMode,
    labourRatePerSqFt,
    accessoriesCost,
    transportationCost,
    discountPercent,
  ]);

  const blindsResult = useMemo(() => {
    if (normalizedMode !== 'blinds') return null;
    return calculateBlindsRequirement({
      windows: blindWindows,
      unit: linearUnit,
      minBillableSqFtPerBlind,
      overlapInches: blindOverlapInches,
      unitPricePerSqFt: activeRate,
      motorCostPerBlind: blindMotorPerWindow,
      labourRatePerSqFt,
      accessoriesCost,
      transportationCost,
      discountPercent,
    });
  }, [
    normalizedMode,
    blindWindows,
    linearUnit,
    minBillableSqFtPerBlind,
    blindOverlapInches,
    activeRate,
    blindMotorPerWindow,
    labourRatePerSqFt,
    accessoriesCost,
    transportationCost,
    discountPercent,
  ]);

  const areaResult = useMemo(() => {
    if (!isAreaMode) return null;
    return calculateAreaMaterial({
      width,
      height,
      unit,
      directAreaSqFt,
      runningFeet,
      runningHeightFt,
      deductionsSqFt,
      wastagePercent,
      coveragePerUnitSqFt: activeUnit === 'per sqft' ? 1 : matCoverageSqFt,
      unitPrice: activeRate,
      priceUnit: activeUnit,
      labourRatePerSqFt,
      accessoriesCost,
      transportationCost,
      discountPercent,
    });
  }, [
    isAreaMode,
    width,
    height,
    unit,
    directAreaSqFt,
    runningFeet,
    runningHeightFt,
    deductionsSqFt,
    wastagePercent,
    activeUnit,
    matCoverageSqFt,
    activeRate,
    labourRatePerSqFt,
    accessoriesCost,
    transportationCost,
    discountPercent,
  ]);

  const comboResult = useMemo(() => {
    if (normalizedMode !== 'wallpaper-panel-combo') return null;
    const wpProd = publishedProducts.find((p) => p.id === comboWallpaperProductId);
    return calculateWallpaperPanelCombination({
      totalWallWidth: width,
      totalWallHeight: height,
      unit: linearUnit,
      panelSharePercent: comboPanelShare,
      rollWidthFt: 1.75,
      rollLengthFt: 33,
      patternRepeatInches,
      trimAllowanceInches,
      wallpaperUnitPrice: wpProd ? wpProd.price : comboWallpaperRate,
      panelWidthFt: matWidthFt,
      panelHeightFt: matHeightFt,
      panelUnitPrice: activeRate || comboPanelRate,
      panelPriceUnit: activeUnit,
      wastagePercent,
      labourRatePerSqFt,
      accessoriesCost,
      transportationCost,
      discountPercent,
    });
  }, [
    normalizedMode,
    publishedProducts,
    comboWallpaperProductId,
    width,
    height,
    linearUnit,
    comboPanelShare,
    patternRepeatInches,
    trimAllowanceInches,
    comboWallpaperRate,
    matWidthFt,
    matHeightFt,
    activeRate,
    comboPanelRate,
    activeUnit,
    wastagePercent,
    labourRatePerSqFt,
    accessoriesCost,
    transportationCost,
    discountPercent,
  ]);

  const quickAreaSummary = useMemo(() => {
    if (normalizedMode !== 'quick-area') return null;
    const grossSqFt = round2(
      quickWalls.reduce((sum, w) => sum + toFeet(w.width, linearUnit) * toFeet(w.height, linearUnit), 0)
    );
    const netSqFt = round2(Math.max(0, grossSqFt - deductionsSqFt));
    const withWastageSqFt = round2(netSqFt * (1 + wastagePercent / 100));
    const totalRunningFt = round2(quickWalls.reduce((sum, w) => sum + toFeet(w.width, linearUnit), 0));
    return {
      grossSqFt,
      netSqFt,
      withWastageSqFt,
      wastageSqFt: round2(withWastageSqFt - netSqFt),
      netSqM: round2(netSqFt / 10.7639104),
      totalRunningFt,
    };
  }, [normalizedMode, quickWalls, linearUnit, deductionsSqFt, wastagePercent]);

  const conversionResult = useMemo(() => {
    if (normalizedMode !== 'unit-converter') return null;
    return convertMeasurementUnit(convValue, convUnit, convRefHeightFt);
  }, [normalizedMode, convValue, convUnit, convRefHeightFt]);

  // Unified summary card model for display, Copy Estimate & WhatsApp Enquiry
  const unifiedSummary = useMemo(() => {
    if (wallpaperResult) {
      return {
        totalAreaSqFt: wallpaperResult.netAreaSqFt,
        grossAreaSqFt: wallpaperResult.grossAreaSqFt,
        requiredQtyNumber: wallpaperResult.rollsRequired,
        requiredQtyText: `${wallpaperResult.rollsRequired} roll(s)`,
        wastageText: `${wallpaperResult.wastageSqFt} sq.ft (${wallpaperResult.wastagePercentActual}%)`,
        detailLine: `${wallpaperResult.stripsNeeded} strips needed · ${wallpaperResult.usableStripsPerRoll} strip(s)/roll · ${wallpaperResult.effectiveStripDropFt} ft cut drop`,
        breakdown: wallpaperResult.breakdown,
      };
    }
    if (panelResult) {
      return {
        totalAreaSqFt: panelResult.netAreaSqFt,
        grossAreaSqFt: panelResult.grossAreaSqFt,
        requiredQtyNumber: panelResult.stockPanelsRequired,
        requiredQtyText: `${panelResult.stockPanelsRequired} panel(s) / sheet(s)`,
        wastageText: `${panelResult.wastageSqFt} sq.ft (${panelResult.wastagePercentActual}%)`,
        detailLine: `${panelResult.columnsRequired} column(s) · ${panelResult.totalCutsRequired} cut(s) · ${panelResult.reusableOffcutPieces} reusable offcut(s) (${panelResult.offcutLengthFtEach} ft each)`,
        breakdown: panelResult.breakdown,
      };
    }
    if (flooringResult) {
      return {
        totalAreaSqFt: flooringResult.netAreaSqFt,
        grossAreaSqFt: flooringResult.grossAreaSqFt,
        requiredQtyNumber: flooringResult.requiredQuantity,
        requiredQtyText: `${flooringResult.requiredQuantity} ${flooringResult.quantityUnitLabel}`,
        wastageText: `${flooringResult.wastageSqFt} sq.ft (${wastagePercent}%)`,
        detailLine:
          flooringPurchaseMode === 'box'
            ? `${flooringResult.boxesRequired} boxes × ${sqFtPerBox} sq.ft = ${flooringResult.suppliedAreaSqFt} sq.ft supplied`
            : `${flooringResult.billableAreaSqFt} sq.ft billable (${flooringResult.boxesRequired} std boxes)`,
        breakdown: flooringResult.breakdown,
      };
    }
    if (blindsResult) {
      return {
        totalAreaSqFt: blindsResult.billableAreaSqFt,
        grossAreaSqFt: blindsResult.actualAreaSqFt,
        requiredQtyNumber: Math.ceil(blindsResult.billableAreaSqFt),
        requiredQtyText: `${blindsResult.billableAreaSqFt} billable sq.ft (${blindsResult.totalBlindsCount} blind${blindsResult.totalBlindsCount === 1 ? '' : 's'})`,
        wastageText:
          blindsResult.minBillingDeltaSqFt > 0
            ? `+${blindsResult.minBillingDeltaSqFt} sq.ft min-billing adjustment`
            : '0 sq.ft (all windows ≥ min area)',
        detailLine: `${blindsResult.windowResults.length} window group(s) · Actual ${blindsResult.actualAreaSqFt} sq.ft · Min ${minBillableSqFtPerBlind} sq.ft/blind`,
        breakdown: blindsResult.breakdown,
      };
    }
    if (areaResult) {
      return {
        totalAreaSqFt: areaResult.netAreaSqFt,
        grossAreaSqFt: areaResult.grossAreaSqFt,
        requiredQtyNumber: areaResult.unitsRequired,
        requiredQtyText: `${areaResult.unitsRequired} ${areaResult.unitLabel}(s)`,
        wastageText: `${areaResult.wastageSqFt} sq.ft (${wastagePercent}%)`,
        detailLine: `Billable area ${areaResult.billableAreaSqFt} sq.ft`,
        breakdown: areaResult.breakdown,
      };
    }
    if (comboResult) {
      return {
        totalAreaSqFt: comboResult.totalAreaSqFt,
        grossAreaSqFt: comboResult.totalAreaSqFt,
        requiredQtyNumber:
          comboResult.panelResult.stockPanelsRequired + comboResult.wallpaperResult.rollsRequired,
        requiredQtyText: `${comboResult.panelResult.stockPanelsRequired} panels + ${comboResult.wallpaperResult.rollsRequired} rolls`,
        wastageText: `${comboResult.totalWastageSqFt} sq.ft combined`,
        detailLine: `Panel zone ${comboResult.panelZoneWidthFt} ft (${comboPanelShare}%) + Wallpaper zone ${comboResult.wallpaperZoneWidthFt} ft (${100 - comboPanelShare}%)`,
        breakdown: comboResult.breakdown,
      };
    }
    return null;
  }, [
    wallpaperResult,
    panelResult,
    flooringResult,
    blindsResult,
    areaResult,
    comboResult,
    wastagePercent,
    flooringPurchaseMode,
    sqFtPerBox,
    minBillableSqFtPerBlind,
    comboPanelShare,
  ]);

  const shareText = useMemo(() => {
    if (unifiedSummary) {
      return buildCalculatorShareSummary({
        calculatorTitle: currentMode.title,
        productLabel: activeProductLabel,
        location: selectedLocation,
        totalAreaSqFt: unifiedSummary.totalAreaSqFt,
        requiredQuantityText: unifiedSummary.requiredQtyText,
        wastageText: unifiedSummary.wastageText,
        detailLine: unifiedSummary.detailLine,
        breakdown: unifiedSummary.breakdown,
        currencySymbol: settings.currencySymbol,
      });
    }
    if (quickAreaSummary) {
      return [
        `Hello WALLDECOR99 (${selectedLocation}),`,
        `Quick Area Calculation:`,
        `• Gross Area: ${quickAreaSummary.grossSqFt} sq.ft`,
        `• Net Area: ${quickAreaSummary.netSqFt} sq.ft (${quickAreaSummary.netSqM} sq.m)`,
        `• With ${wastagePercent}% Wastage: ${quickAreaSummary.withWastageSqFt} sq.ft`,
        `• Total Running Width: ${quickAreaSummary.totalRunningFt} rft`,
        `Please help suggest suitable materials & pricing.`,
      ].join('\n');
    }
    return `Hello WALLDECOR99 (${selectedLocation}), I need help estimating interior materials for my space.`;
  }, [
    unifiedSummary,
    quickAreaSummary,
    currentMode.title,
    activeProductLabel,
    selectedLocation,
    settings.currencySymbol,
    wastagePercent,
  ]);

  const whatsappShareUrl = useMemo(
    () => buildWhatsAppEnquiryUrl(settings.whatsappNumber, shareText),
    [settings.whatsappNumber, shareText]
  );

  const handleCopyEstimate = () => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(shareText);
    }
    setCopiedJustNow(true);
    showToast('Itemized material estimate copied to clipboard');
    window.setTimeout(() => setCopiedJustNow(false), 2200);
  };

  const handleSaveProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!unifiedSummary || unifiedSummary.requiredQtyNumber <= 0) return;
    saveProject({
      title: projectTitle.trim() || `${roomType} — ${currentMode.shortTitle}`,
      roomType,
      productId: selectedProduct?.id,
      productName: activeProductLabel,
      widthFt: round2(toFeet(width, linearUnit)),
      heightFt: round2(toFeet(height, linearUnit)),
      deductionsSqFt,
      wastagePercent,
      netAreaSqFt: unifiedSummary.totalAreaSqFt,
      unitsRequired: unifiedSummary.requiredQtyNumber,
      unitLabel: activeUnit,
      estimatedMaterialCost: unifiedSummary.breakdown.totalEstimatedCost,
      notes: notes.trim() || `${currentMode.title} · ${unifiedSummary.detailLine}`,
    });
    setSavedSuccess(true);
  };

  // Presets relevant to the current mode
  const relevantPresets = useMemo(
    () =>
      MATERIAL_PRESETS.filter(
        (p) => p.modes.includes(normalizedMode) || p.id === 'custom-dimensions'
      ),
    [normalizedMode]
  );

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-[#E8E2D8] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl overflow-hidden bg-[#FAF8F2] border border-[#E8E2D8] shrink-0">
            <ImageWithFallback
              src={currentMode.image}
              alt={currentMode.title}
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
              Smart Material Estimator · No Sign-In Required
            </p>
            <h1 className="font-display text-lg sm:text-2xl font-semibold text-[#292929] mt-0.5 leading-snug">
              {currentMode.title}
            </h1>
            <p className="text-xs sm:text-sm text-[#292929]/62 mt-0.5">{currentMode.subtitle}</p>
          </div>
        </div>
        <a
          href={whatsappShareUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="h-10 px-4 rounded-xl bg-[#C5A574] hover:bg-[#B49360] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors shrink-0"
        >
          <MessageCircle className="w-4 h-4" />
          Share on WhatsApp
        </a>
      </div>

      {/* 14 Dedicated Calculator Mode Selector (Clean Horizontal Scroll on Mobile, Compact Grid on Desktop) */}
      <div
        role="tablist"
        aria-label="Choose smart material calculator"
        className="flex gap-2 overflow-x-auto pb-1 no-scrollbar sm:grid sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-7 sm:overflow-visible"
      >
        {CALCULATOR_MODES.map((mode) => {
          const active = mode.id === normalizedMode;
          return (
            <button
              key={mode.id}
              type="button"
              role="tab"
              aria-selected={active}
              ref={(el) => {
                if (active && el && typeof window !== 'undefined' && window.innerWidth < 640) {
                  el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
                }
              }}
              onClick={() => handleModeSwitch(mode)}
              className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition-all shrink-0 sm:shrink cursor-pointer ${
                active
                  ? 'bg-[#292929] border-[#292929] text-white shadow-xs'
                  : 'bg-white border-[#E8E2D8] text-[#292929] hover:border-[#C5A574]'
              }`}
            >
              <img
                src={mode.image}
                alt=""
                className="w-6 h-6 rounded-lg object-cover bg-[#FAF8F2] shrink-0"
              />
              <span className="font-display text-[11px] font-semibold leading-tight whitespace-nowrap sm:whitespace-normal">
                {mode.shortTitle}
              </span>
            </button>
          );
        })}
      </div>

      {/* MODE: UNIT CONVERTER */}
      {normalizedMode === 'unit-converter' && conversionResult ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-5">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-[#8C6D3F]" />
              <h2 className="font-display text-base font-semibold text-[#292929]">
                Enter Measurement to Convert
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="conv-value" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                  Value
                </label>
                <input
                  id="conv-value"
                  type="number"
                  min={0}
                  step={0.1}
                  value={convValue}
                  onChange={(e) => setConvValue(Number(e.target.value))}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm font-semibold tabular-nums focus:outline-none focus:border-[#C5A574]"
                />
              </div>
              <div>
                <label htmlFor="conv-unit" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                  Source Unit
                </label>
                <select
                  id="conv-unit"
                  value={convUnit}
                  onChange={(e) => setConvUnit(e.target.value as MeasurementUnit)}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
                >
                  {ALL_UNITS.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="conv-ref-h" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                Reference Wall / Panel Height (ft) for Sq.ft ↔ Running Feet
              </label>
              <input
                id="conv-ref-h"
                type="number"
                min={1}
                step={0.5}
                value={convRefHeightFt}
                onChange={(e) => setConvRefHeightFt(Math.max(0.5, Number(e.target.value)))}
                className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm tabular-nums focus:outline-none focus:border-[#C5A574]"
              />
              <p className="text-[11px] text-[#292929]/55 mt-1.5">{currentMode.tip}</p>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-4">
            <h2 className="font-display text-base font-semibold text-[#292929]">
              Converted Measurements
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[
                { label: 'Feet (ft)', val: `${conversionResult.feet} ft` },
                { label: 'Inches (in)', val: `${conversionResult.inches} in` },
                { label: 'Meters (m)', val: `${conversionResult.meters} m` },
                { label: 'Centimeters (cm)', val: `${conversionResult.centimeters} cm` },
                { label: 'Square Feet', val: `${conversionResult.squareFeet} sq.ft` },
                { label: 'Running Feet', val: `${conversionResult.runningFeet} rft` },
              ].map((cell) => (
                <div
                  key={cell.label}
                  className="rounded-2xl bg-[#FAF8F2] border border-[#E8E2D8] p-3.5"
                >
                  <p className="text-[11px] text-[#292929]/55">{cell.label}</p>
                  <p className="font-display text-lg font-semibold text-[#292929] mt-1 tabular-nums">
                    {cell.val}
                  </p>
                </div>
              ))}
            </div>
            <p className="text-xs text-[#292929]/60 tabular-nums">
              Metric Area Equivalent: <strong>{conversionResult.squareMeters} sq.m</strong> (at{' '}
              {convRefHeightFt} ft height)
            </p>
          </div>
        </div>
      ) : normalizedMode === 'quick-area' && quickAreaSummary ? (
        /* MODE: QUICK AREA CALCULATOR */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Ruler className="w-4 h-4 text-[#8C6D3F]" />
                <h2 className="font-display text-base font-semibold text-[#292929]">
                  Surfaces &amp; Walls ({quickWalls.length})
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex bg-[#FAF8F2] p-1 rounded-xl border border-[#E8E2D8]">
                  {LINEAR_UNITS.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setUnit(u.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                        linearUnit === u.id ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
                      }`}
                    >
                      {u.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setQuickWalls((prev) => [
                      ...prev,
                      {
                        id: `qw-${Date.now()}`,
                        label: `Surface ${prev.length + 1}`,
                        width: 10,
                        height: 10,
                      },
                    ])
                  }
                  className="h-9 px-3 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#C5A574]" />
                  Add Wall
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {quickWalls.map((wall, idx) => (
                <div
                  key={wall.id}
                  className="grid grid-cols-12 gap-2 items-end bg-[#FAF8F2] rounded-2xl p-3 border border-[#E8E2D8]"
                >
                  <div className="col-span-12 sm:col-span-5">
                    <label className="block text-[11px] text-[#292929]/60 mb-1">Label</label>
                    <input
                      type="text"
                      value={wall.label}
                      onChange={(e) =>
                        setQuickWalls((prev) =>
                          prev.map((w) => (w.id === wall.id ? { ...w, label: e.target.value } : w))
                        )
                      }
                      className="w-full h-9 px-3 rounded-xl bg-white border border-[#E8E2D8] text-xs"
                    />
                  </div>
                  <div className="col-span-5 sm:col-span-3">
                    <label className="block text-[11px] text-[#292929]/60 mb-1">
                      Width ({linearUnit})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={wall.width}
                      onChange={(e) =>
                        setQuickWalls((prev) =>
                          prev.map((w) =>
                            w.id === wall.id ? { ...w, width: Number(e.target.value) } : w
                          )
                        )
                      }
                      className="w-full h-9 px-2.5 rounded-xl bg-white border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div className="col-span-5 sm:col-span-3">
                    <label className="block text-[11px] text-[#292929]/60 mb-1">
                      Height ({linearUnit})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={wall.height}
                      onChange={(e) =>
                        setQuickWalls((prev) =>
                          prev.map((w) =>
                            w.id === wall.id ? { ...w, height: Number(e.target.value) } : w
                          )
                        )
                      }
                      className="w-full h-9 px-2.5 rounded-xl bg-white border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      disabled={quickWalls.length <= 1}
                      onClick={() => setQuickWalls((prev) => prev.filter((w) => w.id !== wall.id))}
                      aria-label={`Remove surface ${idx + 1}`}
                      className="w-9 h-9 rounded-xl border border-[#E8E2D8] bg-white text-[#292929]/55 hover:text-red-600 flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                  Door / Window Deductions (sq.ft)
                </label>
                <input
                  type="number"
                  min={0}
                  value={deductionsSqFt}
                  onChange={(e) => setDeductionsSqFt(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                  Wastage Allowance (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={35}
                  value={wastagePercent}
                  onChange={(e) => setWastagePercent(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 border border-[#E8E2D8] space-y-5">
            <div className="bg-[#FAF8F2] border border-[#E8E2D8] rounded-2xl p-5 text-center">
              <p className="text-xs font-medium text-[#292929]/60">Total Area (with {wastagePercent}% Wastage)</p>
              <p className="font-display text-4xl font-semibold text-[#292929] mt-1 tabular-nums">
                {quickAreaSummary.withWastageSqFt}{' '}
                <span className="text-base font-medium text-[#8C6D3F]">sq.ft</span>
              </p>
              <p className="text-xs text-[#292929]/60 mt-1 tabular-nums">
                Net {quickAreaSummary.netSqFt} sq.ft · {quickAreaSummary.netSqM} sq.m ·{' '}
                {quickAreaSummary.totalRunningFt} rft width
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleCopyEstimate}
                className="h-11 rounded-xl border border-[#E8E2D8] bg-[#FAF8F2] hover:border-[#C5A574] text-xs font-semibold text-[#292929] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedJustNow ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4 text-[#8C6D3F]" />}
                {copiedJustNow ? 'Copied' : 'Copy Area'}
              </button>
              <a
                href={whatsappShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-11 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <MessageCircle className="w-4 h-4 text-[#C5A574]" />
                WhatsApp
              </a>
            </div>
          </div>
        </div>
      ) : (
        /* ALL MATERIAL ESTIMATION MODES */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: Inputs & Presets */}
          <form
            onSubmit={handleSaveProject}
            className="lg:col-span-7 bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-[#E8E2D8] space-y-5"
          >
            {/* 1. Product Selection from Firestore Catalogue OR Manual Entry */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="calc-product" className="text-xs font-semibold text-[#292929]">
                  Catalogue Product or Manual Entry
                </label>
                <button
                  type="button"
                  onClick={() => setUseManualProduct((v) => !v)}
                  className="text-xs font-semibold text-[#8C6D3F] hover:text-[#292929] inline-flex items-center gap-1 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {useManualProduct ? 'Pick from Firestore Catalogue' : 'Switch to Manual Rate & Size'}
                </button>
              </div>

              {!useManualProduct ? (
                <select
                  id="calc-product"
                  value={selectedProduct?.id || ''}
                  onChange={(e) => {
                    setSelectedProductId(e.target.value);
                    setSavedSuccess(false);
                  }}
                  className="w-full h-11 pl-3.5 pr-9 truncate rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs sm:text-sm text-[#292929] focus:outline-none focus:border-[#C5A574]"
                >
                  <optgroup label={`Matching ${currentMode.shortTitle} Catalogue SKUs`}>
                    {modeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name} ({formatCurrency(p.price, settings.currencySymbol)}{' '}
                        {p.unit} · {p.dimensions})
                      </option>
                    ))}
                  </optgroup>
                  {publishedProducts.length > modeProducts.length && (
                    <optgroup label="All Other Live Catalogue Products">
                      {publishedProducts
                        .filter((p) => !modeProducts.some((mp) => mp.id === p.id))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name} ({formatCurrency(p.price, settings.currencySymbol)}{' '}
                            {p.unit})
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FAF8F2] p-3.5 rounded-2xl border border-[#E8E2D8]">
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Material / Product Name
                    </label>
                    <input
                      type="text"
                      value={manualProductName}
                      onChange={(e) => setManualProductName(e.target.value)}
                      placeholder="Custom Material"
                      className="w-full h-9 px-3 rounded-xl bg-white border border-[#E8E2D8] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Selling Rate ({settings.currencySymbol})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={manualRate}
                      onChange={(e) => setManualRate(Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-xl bg-white border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Rate Unit
                    </label>
                    <select
                      value={manualUnit}
                      onChange={(e) => setManualUnit(e.target.value as PriceUnit)}
                      className="w-full h-9 px-2.5 rounded-xl bg-white border border-[#E8E2D8] text-xs"
                    >
                      <option value="per roll">per roll</option>
                      <option value="per panel">per panel</option>
                      <option value="per sqft">per sqft</option>
                      <option value="per piece">per piece</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Wallpaper + Panel Combo second product selector */}
              {normalizedMode === 'wallpaper-panel-combo' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#FAF8F2] p-3.5 rounded-2xl border border-[#E8E2D8]">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#292929] mb-1">
                      Centre Wallpaper Design
                    </label>
                    <select
                      value={comboWallpaperProductId}
                      onChange={(e) => {
                        setComboWallpaperProductId(e.target.value);
                        const found = publishedProducts.find((p) => p.id === e.target.value);
                        if (found) setComboWallpaperRate(found.price);
                      }}
                      className="w-full h-9 px-2.5 rounded-xl bg-white border border-[#E8E2D8] text-xs"
                    >
                      <option value="">Manual Wallpaper Rate</option>
                      {publishedProducts
                        .filter((p) => p.categoryId === 'wallpaper')
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name} ({formatCurrency(p.price, settings.currencySymbol)}/roll)
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#292929] mb-1">
                      Panel Coverage Share: {comboPanelShare}% Panels / {100 - comboPanelShare}% Wallpaper
                    </label>
                    <input
                      type="range"
                      min={15}
                      max={85}
                      step={5}
                      value={comboPanelShare}
                      onChange={(e) => setComboPanelShare(Number(e.target.value))}
                      className="w-full accent-[#C5A574] mt-2"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 2. Editable Material Dimension Presets */}
            {(normalizedMode === 'wallpaper' ||
              isPanelMode ||
              normalizedMode === 'wallpaper-panel-combo' ||
              normalizedMode === 'green-wall') && (
              <div className="space-y-2.5 pt-2 border-t border-[#EDE6DB]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#292929]">
                    Material Dimension Presets (Editable)
                  </span>
                  <span className="text-[11px] text-[#8C6D3F] tabular-nums">
                    1 unit ≈ {round2(matWidthFt * matHeightFt)} sq.ft
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {relevantPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                        activePresetId === preset.id
                          ? 'bg-[#292929] text-white border-[#292929]'
                          : 'bg-[#FAF8F2] text-[#292929]/80 border-[#E8E2D8] hover:border-[#C5A574]'
                      }`}
                    >
                      {preset.shortLabel}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="preset-w" className="block text-[11px] text-[#292929]/65 mb-1">
                      Material Width (ft)
                    </label>
                    <input
                      id="preset-w"
                      type="number"
                      min={0.1}
                      step={0.05}
                      value={matWidthFt}
                      onChange={(e) => {
                        const w = Number(e.target.value);
                        setMatWidthFt(w);
                        setMatCoverageSqFt(round2(w * matHeightFt));
                      }}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs font-medium tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="preset-h" className="block text-[11px] text-[#292929]/65 mb-1">
                      {normalizedMode === 'wallpaper' ? 'Roll Length (ft)' : 'Material Length / Ht (ft)'}
                    </label>
                    <input
                      id="preset-h"
                      type="number"
                      min={0.5}
                      step={0.5}
                      value={matHeightFt}
                      onChange={(e) => {
                        const h = Number(e.target.value);
                        setMatHeightFt(h);
                        setMatCoverageSqFt(round2(matWidthFt * h));
                      }}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs font-medium tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="preset-rate" className="block text-[11px] text-[#292929]/65 mb-1">
                      Rate ({settings.currencySymbol} {activeUnit})
                    </label>
                    <input
                      id="preset-rate"
                      type="number"
                      min={0}
                      value={activeRate}
                      onChange={(e) => {
                        setUseManualProduct(true);
                        if (selectedProduct && manualProductName === 'Custom Material') {
                          setManualProductName(selectedProduct.name);
                        }
                        setManualRate(Number(e.target.value));
                      }}
                      className="w-full h-9 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs font-medium tabular-nums"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 3. Measurement Unit Selector */}
            <div className="space-y-3 pt-2 border-t border-[#EDE6DB]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#292929]">Measurement Unit</span>
                <div className="flex flex-wrap gap-1 bg-[#FAF8F2] p-1 rounded-xl border border-[#E8E2D8]">
                  {(isAreaMode || normalizedMode === 'flooring' ? ALL_UNITS : LINEAR_UNITS).map(
                    (u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => setUnit(u.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          unit === u.id ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
                        }`}
                      >
                        {u.id}
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* BLINDS MULTI-WINDOW INPUTS */}
              {normalizedMode === 'blinds' ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#292929]">
                      Individual Windows ({blindWindows.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setBlindWindows((prev) => [
                          ...prev,
                          {
                            id: `win-${Date.now()}`,
                            label: `Window ${prev.length + 1}`,
                            width: 4,
                            height: 5,
                            quantity: 1,
                          },
                        ])
                      }
                      className="h-8 px-3 rounded-xl bg-[#292929] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#C5A574]" />
                      Add Window
                    </button>
                  </div>

                  <div className="space-y-2">
                    {blindWindows.map((win) => (
                      <div
                        key={win.id}
                        className="grid grid-cols-12 gap-2 items-end bg-[#FAF8F2] rounded-2xl p-2.5 border border-[#E8E2D8]"
                      >
                        <div className="col-span-12 sm:col-span-4">
                          <label className="block text-[10px] text-[#292929]/60 mb-0.5">Window</label>
                          <input
                            type="text"
                            value={win.label}
                            onChange={(e) =>
                              setBlindWindows((prev) =>
                                prev.map((w) =>
                                  w.id === win.id ? { ...w, label: e.target.value } : w
                                )
                              )
                            }
                            className="w-full h-9 px-2.5 rounded-xl bg-white border border-[#E8E2D8] text-xs"
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-3">
                          <label className="block text-[10px] text-[#292929]/60 mb-0.5">
                            Width ({linearUnit})
                          </label>
                          <input
                            type="number"
                            min={0.5}
                            step={0.5}
                            value={win.width}
                            onChange={(e) =>
                              setBlindWindows((prev) =>
                                prev.map((w) =>
                                  w.id === win.id ? { ...w, width: Number(e.target.value) } : w
                                )
                              )
                            }
                            className="w-full h-9 px-2.5 rounded-xl bg-white border border-[#E8E2D8] text-xs tabular-nums"
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-2">
                          <label className="block text-[10px] text-[#292929]/60 mb-0.5">
                            Drop ({linearUnit})
                          </label>
                          <input
                            type="number"
                            min={0.5}
                            step={0.5}
                            value={win.height}
                            onChange={(e) =>
                              setBlindWindows((prev) =>
                                prev.map((w) =>
                                  w.id === win.id ? { ...w, height: Number(e.target.value) } : w
                                )
                              )
                            }
                            className="w-full h-9 px-2.5 rounded-xl bg-white border border-[#E8E2D8] text-xs tabular-nums"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-2">
                          <label className="block text-[10px] text-[#292929]/60 mb-0.5">Qty</label>
                          <input
                            type="number"
                            min={1}
                            value={win.quantity}
                            onChange={(e) =>
                              setBlindWindows((prev) =>
                                prev.map((w) =>
                                  w.id === win.id
                                    ? { ...w, quantity: Math.max(1, Number(e.target.value)) }
                                    : w
                                )
                              )
                            }
                            className="w-full h-9 px-2 rounded-xl bg-white border border-[#E8E2D8] text-xs tabular-nums"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            disabled={blindWindows.length <= 1}
                            onClick={() =>
                              setBlindWindows((prev) => prev.filter((w) => w.id !== win.id))
                            }
                            aria-label={`Remove ${win.label}`}
                            className="w-9 h-9 rounded-xl border border-[#E8E2D8] bg-white text-[#292929]/55 hover:text-red-600 flex items-center justify-center disabled:opacity-35 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                        Min Billing / Blind (sq.ft)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={minBillableSqFtPerBlind}
                        onChange={(e) => setMinBillableSqFtPerBlind(Number(e.target.value))}
                        className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                        Recess Overlap (in)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={12}
                        value={blindOverlapInches}
                        onChange={(e) => setBlindOverlapInches(Number(e.target.value))}
                        className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                        Motorization ({settings.currencySymbol}/blind)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={blindMotorPerWindow}
                        onChange={(e) => setBlindMotorPerWindow(Number(e.target.value))}
                        placeholder="0 for manual"
                        className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              ) : unit === 'sqft' ? (
                <div>
                  <label htmlFor="calc-direct-sqft" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                    Total Surface Area (sq.ft)
                  </label>
                  <input
                    id="calc-direct-sqft"
                    type="number"
                    min={1}
                    value={directAreaSqFt}
                    onChange={(e) => setDirectAreaSqFt(Number(e.target.value))}
                    className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm font-medium tabular-nums"
                  />
                </div>
              ) : unit === 'rft' ? (
                <div className="grid grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                      Total Running Feet (rft)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={runningFeet}
                      onChange={(e) => setRunningFeet(Number(e.target.value))}
                      className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm font-medium tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                      Height / Width (ft)
                    </label>
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      value={runningHeightFt}
                      onChange={(e) => setRunningHeightFt(Number(e.target.value))}
                      className="w-full h-11 px-3.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-sm font-medium tabular-nums"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="calc-width" className="block text-xs font-medium text-[#292929]/70 mb-1.5">
                      {normalizedMode === 'flooring' || normalizedMode === 'ceiling-panels'
                        ? `Length (${linearUnit})`
                        : `Width (${linearUnit})`}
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
                      {normalizedMode === 'flooring' || normalizedMode === 'ceiling-panels'
                        ? `Width (${linearUnit})`
                        : `Height (${linearUnit})`}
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
              )}

              {/* Category-Specific Technical Options */}
              {normalizedMode === 'wallpaper' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="calc-repeat" className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Pattern Repeat (inches)
                    </label>
                    <input
                      id="calc-repeat"
                      type="number"
                      min={0}
                      max={48}
                      value={patternRepeatInches}
                      onChange={(e) => setPatternRepeatInches(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="calc-trim" className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Trimming Allowance (inches)
                    </label>
                    <input
                      id="calc-trim"
                      type="number"
                      min={0}
                      max={18}
                      value={trimAllowanceInches}
                      onChange={(e) => setTrimAllowanceInches(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="calc-deductions" className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Door / Window Deduct (sq.ft)
                    </label>
                    <input
                      id="calc-deductions"
                      type="number"
                      min={0}
                      value={deductionsSqFt}
                      onChange={(e) => setDeductionsSqFt(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                </div>
              )}

              {isPanelMode && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Deductions (sq.ft)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={deductionsSqFt}
                      onChange={(e) => setDeductionsSqFt(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Cutting Wastage (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={wastagePercent}
                      onChange={(e) => setWastagePercent(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div className="flex items-end">
                    <label className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] flex items-center justify-between text-xs font-medium text-[#292929] cursor-pointer">
                      <span>Reuse Offcuts</span>
                      <input
                        type="checkbox"
                        checked={allowOffcutReuse}
                        onChange={(e) => setAllowOffcutReuse(e.target.checked)}
                        className="accent-[#C5A574] w-4 h-4"
                      />
                    </label>
                  </div>
                </div>
              )}

              {normalizedMode === 'flooring' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Purchase Basis
                    </label>
                    <div className="grid grid-cols-2 gap-1 bg-[#FAF8F2] p-1 rounded-xl border border-[#E8E2D8] h-10">
                      <button
                        type="button"
                        onClick={() => setFlooringPurchaseMode('box')}
                        className={`rounded-lg text-[11px] font-semibold cursor-pointer ${
                          flooringPurchaseMode === 'box' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
                        }`}
                      >
                        By Box
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlooringPurchaseMode('sqft')}
                        className={`rounded-lg text-[11px] font-semibold cursor-pointer ${
                          flooringPurchaseMode === 'sqft' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
                        }`}
                      >
                        By Sq.ft
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Coverage / Box (sq.ft)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={0.5}
                      value={sqFtPerBox}
                      onChange={(e) => setSqFtPerBox(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Wastage (%) · Rate Basis
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={30}
                        value={wastagePercent}
                        onChange={(e) => setWastagePercent(Number(e.target.value))}
                        className="w-16 h-10 px-2 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                      />
                      <select
                        value={flooringPriceMode}
                        onChange={(e) => setFlooringPriceMode(e.target.value as 'per_sqft' | 'per_box')}
                        className="flex-1 h-10 px-2 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-[11px]"
                      >
                        <option value="per_sqft">Rate / sq.ft</option>
                        <option value="per_box">Rate / box</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {(isAreaMode || normalizedMode === 'wallpaper-panel-combo') && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Deductions (sq.ft)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={deductionsSqFt}
                      onChange={(e) => setDeductionsSqFt(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#292929]/70 mb-1">
                      Wastage Allowance (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={wastagePercent}
                      onChange={(e) => setWastagePercent(Number(e.target.value))}
                      className="w-full h-10 px-3 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                    />
                  </div>
                </div>
              )}

              <p className="text-[11px] text-[#292929]/55">{currentMode.tip}</p>
            </div>

            {/* 4. Labour, Accessories, Transportation & Discount */}
            <div className="space-y-3 pt-3 border-t border-[#EDE6DB]">
              <h2 className="font-display text-xs font-semibold uppercase tracking-wider text-[#8C6D3F]">
                Installation, Accessories, Delivery &amp; Discount
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="calc-labour" className="block text-[11px] text-[#292929]/65 mb-1">
                    Labour ({settings.currencySymbol}/sq.ft)
                  </label>
                  <input
                    id="calc-labour"
                    type="number"
                    min={0}
                    value={labourRatePerSqFt}
                    onChange={(e) => setLabourRatePerSqFt(Number(e.target.value))}
                    className="w-full h-10 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="calc-acc" className="block text-[11px] text-[#292929]/65 mb-1">
                    Accessories ({settings.currencySymbol})
                  </label>
                  <input
                    id="calc-acc"
                    type="number"
                    min={0}
                    step={100}
                    value={accessoriesCost}
                    onChange={(e) => setAccessoriesCost(Number(e.target.value))}
                    placeholder="Adhesive / Trim"
                    className="w-full h-10 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="calc-trans" className="block text-[11px] text-[#292929]/65 mb-1">
                    Transport ({settings.currencySymbol})
                  </label>
                  <input
                    id="calc-trans"
                    type="number"
                    min={0}
                    step={100}
                    value={transportationCost}
                    onChange={(e) => setTransportationCost(Number(e.target.value))}
                    className="w-full h-10 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="calc-disc" className="block text-[11px] text-[#292929]/65 mb-1">
                    Discount (%)
                  </label>
                  <input
                    id="calc-disc"
                    type="number"
                    min={0}
                    max={60}
                    value={discountPercent}
                    onChange={(e) => setDiscountPercent(Number(e.target.value))}
                    className="w-full h-10 px-2.5 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] text-xs tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Optional Save Estimate */}
            <div className="pt-3 border-t border-[#EDE6DB] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={projectTitle}
                  onChange={(e) => setProjectTitle(e.target.value)}
                  placeholder="Estimate label (optional)"
                  aria-label="Estimate label"
                  className="h-10 px-3 rounded-xl border border-[#E8E2D8] text-xs"
                />
                <select
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value)}
                  aria-label="Room type"
                  className="h-10 px-3 rounded-xl border border-[#E8E2D8] text-xs bg-white"
                >
                  <option value="Living Room">Living Room</option>
                  <option value="Bedroom">Bedroom</option>
                  <option value="Dining Room">Dining Room</option>
                  <option value="Office">Office</option>
                  <option value="Balcony / Terrace">Balcony / Terrace</option>
                  <option value="Commercial Space">Commercial Space</option>
                </select>
                <button
                  type="submit"
                  className="h-10 px-4 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BookmarkCheck className="w-3.5 h-3.5 text-[#8C6D3F]" />
                  Save Estimate
                </button>
              </div>
              {savedSuccess && (
                <p className="text-xs font-medium text-[#8C6D3F]">
                  Saved locally (syncs automatically if signed in).{' '}
                  <button
                    type="button"
                    onClick={() => navigate('projects')}
                    className="underline text-[#292929] cursor-pointer"
                  >
                    View Saved Estimates →
                  </button>
                </p>
              )}
            </div>
          </form>

          {/* RIGHT: Live Cost Breakdown & Share Panel */}
          {unifiedSummary && (
            <div className="lg:col-span-5 bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-[#E8E2D8] space-y-4 lg:sticky lg:top-20">
              <div className="flex items-center gap-3 pb-3.5 border-b border-[#E8E2D8]">
                <div className="w-14 h-14 rounded-2xl overflow-hidden bg-[#FAF8F2] border border-[#E8E2D8] shrink-0 flex items-center justify-center">
                  {selectedProduct?.images[0] ? (
                    <ImageWithFallback
                      src={selectedProduct.images[0]}
                      alt={selectedProduct.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Calculator className="w-6 h-6 text-[#8C6D3F]" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-[#8C6D3F] uppercase tracking-wide">
                    {useManualProduct ? 'Custom Material' : selectedProduct?.code}
                  </p>
                  <p className="font-display text-sm font-semibold text-[#292929] truncate">
                    {useManualProduct ? manualProductName : selectedProduct?.name}
                  </p>
                  <p className="text-xs text-[#292929]/55 tabular-nums">
                    {formatCurrency(activeRate, settings.currencySymbol)} {activeUnit}
                  </p>
                </div>
              </div>

              {/* Primary Quantity Hero Tile */}
              <div className="bg-[#FAF8F2] border border-[#E8E2D8] rounded-2xl p-4 text-center space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#292929]/55">
                  Required Material Quantity
                </p>
                <p className="font-display text-3xl sm:text-4xl font-semibold text-[#292929] tabular-nums">
                  {unifiedSummary.requiredQtyText}
                </p>
                <p className="text-xs text-[#8C6D3F] font-medium tabular-nums">
                  {unifiedSummary.detailLine}
                </p>
              </div>

              {/* Category-Specific Technical Callout */}
              {wallpaperResult && (
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-2.5">
                    <p className="text-[10px] text-[#292929]/55">Strips Needed</p>
                    <p className="font-display text-sm font-semibold tabular-nums">
                      {wallpaperResult.stripsNeeded}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-2.5">
                    <p className="text-[10px] text-[#292929]/55">Strips / Roll</p>
                    <p className="font-display text-sm font-semibold tabular-nums">
                      {wallpaperResult.usableStripsPerRoll}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-2.5">
                    <p className="text-[10px] text-[#292929]/55">Cut Drop</p>
                    <p className="font-display text-sm font-semibold tabular-nums">
                      {wallpaperResult.effectiveStripDropFt} ft
                    </p>
                  </div>
                </div>
              )}

              {panelResult && (
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-2.5">
                    <p className="text-[10px] text-[#292929]/55">Columns</p>
                    <p className="font-display text-sm font-semibold tabular-nums">
                      {panelResult.columnsRequired}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-2.5">
                    <p className="text-[10px] text-[#292929]/55">Cuts Needed</p>
                    <p className="font-display text-sm font-semibold tabular-nums">
                      {panelResult.totalCutsRequired}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-2.5">
                    <p className="text-[10px] text-[#292929]/55">Reusable Offcuts</p>
                    <p className="font-display text-sm font-semibold tabular-nums">
                      {panelResult.reusableOffcutPieces} ({panelResult.offcutLengthFtEach} ft)
                    </p>
                  </div>
                </div>
              )}

              {blindsResult && blindsResult.windowResults.length > 0 && (
                <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-3 space-y-1.5 text-xs">
                  <p className="text-[11px] font-semibold text-[#8C6D3F]">
                    Per-Window Billing Summary
                  </p>
                  {blindsResult.windowResults.map((wr) => (
                    <div key={wr.id} className="flex justify-between gap-2 tabular-nums">
                      <span className="truncate text-[#292929]/75">
                        {wr.label} ({wr.quantity}× {wr.widthFt}′×{wr.heightFt}′)
                      </span>
                      <span className="font-semibold text-[#292929] shrink-0">
                        {wr.totalBillableSqFt} sq.ft{wr.minApplied ? ' (min)' : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {comboResult && (
                <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-3 space-y-1.5 text-xs">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#8C6D3F]">
                    <Layers className="w-3.5 h-3.5" />
                    Split Wall Breakdown
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-[#292929]/75">
                      Panels ({comboResult.panelZoneWidthFt} ft wide)
                    </span>
                    <span className="font-semibold">
                      {comboResult.panelResult.stockPanelsRequired} panels ·{' '}
                      {formatCurrency(
                        comboResult.panelResult.breakdown.materialCost,
                        settings.currencySymbol
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-[#292929]/75">
                      Wallpaper ({comboResult.wallpaperZoneWidthFt} ft wide)
                    </span>
                    <span className="font-semibold">
                      {comboResult.wallpaperResult.rollsRequired} rolls ·{' '}
                      {formatCurrency(
                        comboResult.wallpaperResult.breakdown.materialCost,
                        settings.currencySymbol
                      )}
                    </span>
                  </div>
                </div>
              )}

              {/* Full Itemized Cost Breakdown */}
              <dl className="divide-y divide-[#E8E2D8] text-xs sm:text-sm">
                <div className="py-2 flex justify-between">
                  <dt className="text-[#292929]/60">Total Area</dt>
                  <dd className="font-medium tabular-nums">{unifiedSummary.totalAreaSqFt} sq.ft</dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#292929]/60">Wastage / Allowance</dt>
                  <dd className="font-medium tabular-nums">{unifiedSummary.wastageText}</dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#292929]/60">Material Cost</dt>
                  <dd className="font-semibold tabular-nums">
                    {formatCurrency(unifiedSummary.breakdown.materialCost, settings.currencySymbol)}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#292929]/60">Labour Cost</dt>
                  <dd className="font-medium tabular-nums">
                    {formatCurrency(unifiedSummary.breakdown.labourCost, settings.currencySymbol)}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#292929]/60">Accessories</dt>
                  <dd className="font-medium tabular-nums">
                    {formatCurrency(
                      unifiedSummary.breakdown.accessoriesCost,
                      settings.currencySymbol
                    )}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#292929]/60">Transportation</dt>
                  <dd className="font-medium tabular-nums">
                    {formatCurrency(
                      unifiedSummary.breakdown.transportationCost,
                      settings.currencySymbol
                    )}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#292929]/60">Discount</dt>
                  <dd className="font-medium text-emerald-700 tabular-nums">
                    {unifiedSummary.breakdown.discountAmount > 0
                      ? `-${formatCurrency(unifiedSummary.breakdown.discountAmount, settings.currencySymbol)}`
                      : formatCurrency(0, settings.currencySymbol)}
                  </dd>
                </div>
                <div className="py-3 flex justify-between text-base">
                  <dt className="font-display font-semibold text-[#292929]">
                    Total Estimated Cost
                  </dt>
                  <dd className="font-display font-semibold text-[#8C6D3F] tabular-nums">
                    {formatCurrency(
                      unifiedSummary.breakdown.totalEstimatedCost,
                      settings.currencySymbol
                    )}
                  </dd>
                </div>
              </dl>

              {/* Copy Estimate & WhatsApp Share CTAs */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleCopyEstimate}
                  className="h-11 rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] hover:border-[#C5A574] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {copiedJustNow ? (
                    <Check className="w-4 h-4 text-emerald-700" />
                  ) : (
                    <Copy className="w-4 h-4 text-[#8C6D3F]" />
                  )}
                  {copiedJustNow ? 'Copied!' : 'Copy Estimate'}
                </button>

                <a
                  href={whatsappShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-11 rounded-xl bg-[#C5A574] hover:bg-[#B49360] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  WhatsApp Enquiry
                </a>
              </div>

              {FEATURE_FLAGS.advancedBilling && selectedProduct && (
                <button
                  type="button"
                  onClick={() =>
                    addProductToQuotationDraft(selectedProduct, unifiedSummary.requiredQtyNumber)
                  }
                  className="w-full h-10 rounded-xl border border-[#292929]/15 hover:border-[#292929] text-[#292929] text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#8C6D3F]" />
                  Add to Instant Quotation
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
