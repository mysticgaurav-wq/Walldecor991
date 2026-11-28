import { CalculatorMode, PriceUnit, QuotationItem } from '../types';

// ============================================================================
// 1. Legacy & Shared Types (Preserved for Backward Compatibility)
// ============================================================================
export interface MaterialCalcInput {
  width: number;
  height: number;
  unitSystem: 'ft' | 'm';
  deductionsSqFt: number;
  wastagePercent: number;
  coveragePerUnitSqFt: number;
  unitPrice: number;
  priceUnit: PriceUnit;
  installationRatePerSqFt?: number;
}

export interface MaterialCalcOutput {
  grossAreaSqFt: number;
  netAreaSqFt: number;
  billableAreaSqFt: number;
  unitsRequired: number;
  estimatedMaterialCost: number;
  estimatedInstallationCost: number;
  estimatedTotalCost: number;
}

export type LinearUnit = 'ft' | 'in' | 'm' | 'cm';
export type MeasurementUnit = LinearUnit | 'sqft' | 'rft';

export interface MaterialPreset {
  id: string;
  label: string;
  shortLabel: string;
  modes: CalculatorMode[];
  widthFt: number;
  heightFt: number;
  widthDisplay: string;
  heightDisplay: string;
  coverageSqFt: number;
  unit: PriceUnit;
  defaultWastagePercent: number;
  defaultLabourRatePerSqFt: number;
  defaultSqFtPerBox?: number;
  notes: string;
}

export interface CostBreakdownInput {
  materialCost: number;
  netAreaSqFt: number;
  labourRatePerSqFt: number;
  labourFlatOverride?: number;
  accessoriesCost: number;
  transportationCost: number;
  discountPercent?: number;
  discountFlat?: number;
}

export interface CostBreakdownResult {
  materialCost: number;
  labourCost: number;
  accessoriesCost: number;
  transportationCost: number;
  subtotalBeforeDiscount: number;
  discountAmount: number;
  totalEstimatedCost: number;
}

export interface WallpaperRollCalcInput {
  wallWidth: number;
  wallHeight: number;
  unit: LinearUnit;
  deductionsSqFt?: number;
  rollWidthFt: number;
  rollLengthFt: number;
  patternRepeatInches?: number;
  trimAllowanceInches?: number;
  extraWastagePercent?: number;
  unitPrice: number;
  labourRatePerSqFt?: number;
  accessoriesCost?: number;
  transportationCost?: number;
  discountPercent?: number;
  discountFlat?: number;
}

export interface WallpaperRollCalcOutput {
  wallWidthFt: number;
  wallHeightFt: number;
  grossAreaSqFt: number;
  netAreaSqFt: number;
  stripsNeeded: number;
  effectiveStripDropFt: number;
  usableStripsPerRoll: number;
  rollsBeforeWastage: number;
  rollsRequired: number;
  suppliedCoverageSqFt: number;
  wastageSqFt: number;
  wastagePercentActual: number;
  breakdown: CostBreakdownResult;
}

export interface PanelCalcInput {
  surfaceWidth: number;
  surfaceHeight: number;
  unit: LinearUnit;
  deductionsSqFt?: number;
  panelWidthFt: number;
  panelHeightFt: number;
  wastagePercent?: number;
  allowOffcutReuse?: boolean;
  unitPrice: number;
  priceUnit?: PriceUnit;
  labourRatePerSqFt?: number;
  accessoriesCost?: number;
  transportationCost?: number;
  discountPercent?: number;
  discountFlat?: number;
}

export interface PanelCalcOutput {
  surfaceWidthFt: number;
  surfaceHeightFt: number;
  grossAreaSqFt: number;
  netAreaSqFt: number;
  panelCoverageSqFt: number;
  columnsRequired: number;
  panelsPerColumn: number;
  cutsPerStockPanel: number;
  stockPanelsBase: number;
  stockPanelsRequired: number;
  totalCutsRequired: number;
  reusableOffcutPieces: number;
  offcutLengthFtEach: number;
  suppliedCoverageSqFt: number;
  wastageSqFt: number;
  wastagePercentActual: number;
  breakdown: CostBreakdownResult;
}

export interface FlooringCalcInput {
  roomLength: number;
  roomWidth: number;
  unit: MeasurementUnit;
  directAreaSqFt?: number;
  deductionsSqFt?: number;
  wastagePercent: number;
  purchaseMode: 'sqft' | 'box';
  sqFtPerBox: number;
  unitPrice: number; // per sq.ft if purchaseMode === 'sqft', or per box if purchaseMode === 'box' (or auto-converted via priceIsPerSqFt)
  priceIsPerSqFt?: boolean;
  labourRatePerSqFt?: number;
  accessoriesCost?: number;
  transportationCost?: number;
  discountPercent?: number;
  discountFlat?: number;
}

export interface FlooringCalcOutput {
  grossAreaSqFt: number;
  netAreaSqFt: number;
  billableAreaSqFt: number;
  wastageSqFt: number;
  boxesRequired: number;
  suppliedAreaSqFt: number;
  requiredQuantity: number;
  quantityUnitLabel: string;
  breakdown: CostBreakdownResult;
}

export interface BlindWindowItem {
  id: string;
  label: string;
  width: number;
  height: number;
  quantity: number;
}

export interface BlindsCalcInput {
  windows: BlindWindowItem[];
  unit: LinearUnit;
  minBillableSqFtPerBlind: number;
  overlapInches?: number;
  unitPricePerSqFt: number;
  motorCostPerBlind?: number;
  labourRatePerSqFt?: number;
  accessoriesCost?: number;
  transportationCost?: number;
  discountPercent?: number;
  discountFlat?: number;
}

export interface BlindWindowResult {
  id: string;
  label: string;
  quantity: number;
  widthFt: number;
  heightFt: number;
  actualSqFtEach: number;
  billableSqFtEach: number;
  totalBillableSqFt: number;
  minApplied: boolean;
}

export interface BlindsCalcOutput {
  windowResults: BlindWindowResult[];
  totalBlindsCount: number;
  actualAreaSqFt: number;
  billableAreaSqFt: number;
  minBillingDeltaSqFt: number;
  motorTotalCost: number;
  breakdown: CostBreakdownResult;
}

export interface AreaMaterialCalcInput {
  width: number;
  height: number;
  unit: MeasurementUnit;
  directAreaSqFt?: number;
  runningFeet?: number;
  runningHeightFt?: number;
  deductionsSqFt?: number;
  wastagePercent: number;
  coveragePerUnitSqFt: number;
  unitPrice: number;
  priceUnit: PriceUnit;
  labourRatePerSqFt?: number;
  accessoriesCost?: number;
  transportationCost?: number;
  discountPercent?: number;
  discountFlat?: number;
}

export interface AreaMaterialCalcOutput {
  grossAreaSqFt: number;
  netAreaSqFt: number;
  billableAreaSqFt: number;
  wastageSqFt: number;
  unitsRequired: number;
  unitLabel: string;
  breakdown: CostBreakdownResult;
}

export interface ComboWallCalcInput {
  totalWallWidth: number;
  totalWallHeight: number;
  unit: LinearUnit;
  panelSharePercent: number; // e.g., 40% fluted panels, 60% wallpaper
  rollWidthFt: number;
  rollLengthFt: number;
  patternRepeatInches?: number;
  trimAllowanceInches?: number;
  wallpaperUnitPrice: number;
  panelWidthFt: number;
  panelHeightFt: number;
  panelUnitPrice: number;
  panelPriceUnit?: PriceUnit;
  wastagePercent?: number;
  labourRatePerSqFt?: number;
  accessoriesCost?: number;
  transportationCost?: number;
  discountPercent?: number;
  discountFlat?: number;
}

export interface ComboWallCalcOutput {
  totalAreaSqFt: number;
  wallpaperZoneWidthFt: number;
  panelZoneWidthFt: number;
  wallpaperResult: WallpaperRollCalcOutput;
  panelResult: PanelCalcOutput;
  totalWastageSqFt: number;
  breakdown: CostBreakdownResult;
}

// ============================================================================
// 2. Unit Conversion Constants & Pure Converters
// ============================================================================
const SQM_TO_SQFT = 10.7639104;
const FT_PER_METER = 3.2808399;
const FT_PER_CM = 0.032808399;
const FT_PER_INCH = 1 / 12;

export function safePositive(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export function round2(val: number): number {
  return Math.round((Number.isFinite(val) ? val : 0) * 100) / 100;
}

export function toFeet(value: number, unit: LinearUnit): number {
  const v = safePositive(value, 0);
  if (unit === 'ft') return v;
  if (unit === 'in') return v * FT_PER_INCH;
  if (unit === 'm') return v * FT_PER_METER;
  if (unit === 'cm') return v * FT_PER_CM;
  return v;
}

export function fromFeet(feet: number, targetUnit: LinearUnit): number {
  const f = safePositive(feet, 0);
  if (targetUnit === 'ft') return f;
  if (targetUnit === 'in') return f * 12;
  if (targetUnit === 'm') return f / FT_PER_METER;
  if (targetUnit === 'cm') return f / FT_PER_CM;
  return f;
}

export interface UnitConversionResult {
  inputValue: number;
  inputUnit: MeasurementUnit;
  feet: number;
  inches: number;
  meters: number;
  centimeters: number;
  squareFeet: number;
  squareMeters: number;
  runningFeet: number;
}

/**
 * Converts between feet, inches, meters, centimeters, square feet, and running feet.
 * For sq.ft <-> linear conversions, uses optional `referenceHeightFt` (default 10 ft standard wall height).
 */
export function convertMeasurementUnit(
  value: number,
  fromUnit: MeasurementUnit,
  referenceHeightFt = 10
): UnitConversionResult {
  const v = safePositive(value, 0);
  const refH = safePositive(referenceHeightFt, 10);

  if (fromUnit === 'sqft') {
    const linearFt = v / refH;
    return {
      inputValue: v,
      inputUnit: fromUnit,
      feet: round2(linearFt),
      inches: round2(linearFt * 12),
      meters: round2(linearFt / FT_PER_METER),
      centimeters: round2(linearFt / FT_PER_CM),
      squareFeet: round2(v),
      squareMeters: round2(v / SQM_TO_SQFT),
      runningFeet: round2(linearFt),
    };
  }

  const linearFt = fromUnit === 'rft' ? v : toFeet(v, fromUnit);
  const sqFt = linearFt * refH;
  return {
    inputValue: v,
    inputUnit: fromUnit,
    feet: round2(linearFt),
    inches: round2(linearFt * 12),
    meters: round2(linearFt / FT_PER_METER),
    centimeters: round2(linearFt / FT_PER_CM),
    squareFeet: round2(sqFt),
    squareMeters: round2(sqFt / SQM_TO_SQFT),
    runningFeet: round2(linearFt),
  };
}

// ============================================================================
// 3. Editable Material Dimension Presets & Product Dimension Parser
// ============================================================================
export const MATERIAL_PRESETS: MaterialPreset[] = [
  {
    id: 'wallpaper-standard',
    label: 'Standard Wallpaper Roll (21 in × 33 ft · 57 sq.ft)',
    shortLabel: '21" × 33\' Roll',
    modes: ['wallpaper', 'wallpaper-panel-combo'],
    widthFt: round2(21 / 12), // 1.75 ft
    heightFt: 33,
    widthDisplay: '21 in',
    heightDisplay: '33 ft',
    coverageSqFt: 57,
    unit: 'per roll',
    defaultWastagePercent: 10,
    defaultLabourRatePerSqFt: 15,
    notes: 'Standard European roll (53 cm × 10 m) covering ~57 sq.ft gross.',
  },
  {
    id: 'pvc-10x10',
    label: 'PVC Wall Panel (10 in × 10 ft · 8.33 sq.ft)',
    shortLabel: '10" × 10\' PVC',
    modes: ['pvc-panels', 'wall-panels', 'ceiling-panels', 'wallpaper-panel-combo'],
    widthFt: Number((10 / 12).toFixed(4)),
    heightFt: 10,
    widthDisplay: '10 in',
    heightDisplay: '10 ft',
    coverageSqFt: 8.33,
    unit: 'per panel',
    defaultWastagePercent: 8,
    defaultLabourRatePerSqFt: 20,
    notes: 'Interlocking hollow PVC wall & ceiling cladding plank.',
  },
  {
    id: 'wpc-6x10',
    label: 'WPC Fluted Panel (6 in × 10 ft · 5 sq.ft)',
    shortLabel: '6" × 10\' WPC',
    modes: ['wpc-panels', 'wall-panels', 'wallpaper-panel-combo'],
    widthFt: 0.5,
    heightFt: 10,
    widthDisplay: '6 in',
    heightDisplay: '10 ft',
    coverageSqFt: 5,
    unit: 'per panel',
    defaultWastagePercent: 8,
    defaultLabourRatePerSqFt: 25,
    notes: 'Architectural WPC louver slat (150 mm × 3000 mm).',
  },
  {
    id: 'uv-4x8',
    label: 'UV Marble Sheet (4 ft × 8 ft · 32 sq.ft)',
    shortLabel: '4\' × 8\' UV Sheet',
    modes: ['uv-marble', 'wall-panels'],
    widthFt: 4,
    heightFt: 8,
    widthDisplay: '4 ft',
    heightDisplay: '8 ft',
    coverageSqFt: 32,
    unit: 'per panel',
    defaultWastagePercent: 10,
    defaultLabourRatePerSqFt: 28,
    notes: 'Standard 1220 mm × 2440 mm high-gloss UV marble sheet.',
  },
  {
    id: 'uv-4x10',
    label: 'UV Marble Sheet Tall (4 ft × 10 ft · 40 sq.ft)',
    shortLabel: '4\' × 10\' UV Sheet',
    modes: ['uv-marble', 'wall-panels'],
    widthFt: 4,
    heightFt: 10,
    widthDisplay: '4 ft',
    heightDisplay: '10 ft',
    coverageSqFt: 40,
    unit: 'per panel',
    defaultWastagePercent: 10,
    defaultLabourRatePerSqFt: 30,
    notes: 'Full-height seamless 4×10 ft UV sheet for 10 ft ceilings.',
  },
  {
    id: 'ceiling-10x10',
    label: 'Ceiling Panel (10 in × 10 ft · 8.33 sq.ft)',
    shortLabel: '10" × 10\' Ceiling',
    modes: ['ceiling-panels'],
    widthFt: Number((10 / 12).toFixed(4)),
    heightFt: 10,
    widthDisplay: '10 in',
    heightDisplay: '10 ft',
    coverageSqFt: 8.33,
    unit: 'per panel',
    defaultWastagePercent: 8,
    defaultLabourRatePerSqFt: 24,
    notes: 'Lightweight tongue-and-groove ceiling panel.',
  },
  {
    id: 'flooring-box-18-5',
    label: 'SPC / Wooden Flooring Box (18.5 sq.ft / box)',
    shortLabel: '18.5 sq.ft Box',
    modes: ['flooring'],
    widthFt: 1,
    heightFt: 18.5,
    widthDisplay: 'Box',
    heightDisplay: '18.5 sq.ft',
    coverageSqFt: 18.5,
    unit: 'per sqft',
    defaultWastagePercent: 10,
    defaultLabourRatePerSqFt: 22,
    defaultSqFtPerBox: 18.5,
    notes: 'Standard click-lock SPC / laminate box (8–10 planks).',
  },
  {
    id: 'green-wall-20x20',
    label: 'Green Wall Panel Mat (20 in × 20 in · 2.78 sq.ft)',
    shortLabel: '20" × 20" Mat',
    modes: ['green-wall'],
    widthFt: Number((20 / 12).toFixed(4)),
    heightFt: Number((20 / 12).toFixed(4)),
    widthDisplay: '20 in',
    heightDisplay: '20 in',
    coverageSqFt: 2.78,
    unit: 'per piece',
    defaultWastagePercent: 5,
    defaultLabourRatePerSqFt: 18,
    notes: 'Interlocking 50 cm × 50 cm UV-stabilized vertical foliage mat.',
  },
  {
    id: 'glass-film-roll',
    label: 'Architectural Glass Film (4 ft wide · billed per sq.ft)',
    shortLabel: '4\' Glass Film',
    modes: ['glass-film'],
    widthFt: 4,
    heightFt: 1,
    widthDisplay: '4 ft',
    heightDisplay: 'per sq.ft',
    coverageSqFt: 1,
    unit: 'per sqft',
    defaultWastagePercent: 8,
    defaultLabourRatePerSqFt: 14,
    notes: 'Frosted, fluted, or solar-control architectural window film.',
  },
  {
    id: 'artificial-grass-turf',
    label: 'Artificial Grass Roll (6.5 ft wide · billed per sq.ft)',
    shortLabel: '6.5\' Turf Roll',
    modes: ['artificial-grass'],
    widthFt: 6.5,
    heightFt: 1,
    widthDisplay: '6.5 ft',
    heightDisplay: 'per sq.ft',
    coverageSqFt: 1,
    unit: 'per sqft',
    defaultWastagePercent: 8,
    defaultLabourRatePerSqFt: 12,
    notes: 'High-density balcony & terrace turf (25–40 mm pile).',
  },
  {
    id: 'custom-dimensions',
    label: 'Custom Product Dimensions (Manual Entry)',
    shortLabel: 'Custom Size',
    modes: [
      'wallpaper',
      'custom-wallpaper',
      'pvc-panels',
      'wpc-panels',
      'uv-marble',
      'flooring',
      'blinds',
      'glass-film',
      'ceiling-panels',
      'artificial-grass',
      'green-wall',
      'wallpaper-panel-combo',
    ],
    widthFt: 1,
    heightFt: 10,
    widthDisplay: 'Custom',
    heightDisplay: 'Custom',
    coverageSqFt: 10,
    unit: 'per panel',
    defaultWastagePercent: 10,
    defaultLabourRatePerSqFt: 20,
    notes: 'Enter exact product width, height, coverage, and rate manually.',
  },
];

function parseSingleDimensionToFeet(rawVal: string, rawUnit?: string): number | null {
  const num = Number(rawVal);
  if (!Number.isFinite(num) || num <= 0) return null;
  const u = (rawUnit || 'ft').toLowerCase().trim();
  if (u === 'in' || u === 'inch' || u === 'inches' || u === '"') return num / 12;
  if (u === 'mm') return num / 304.8;
  if (u === 'cm') return num / 30.48;
  if (u === 'm' || u === 'meter' || u === 'meters' || u === 'metre') return num * FT_PER_METER;
  return num; // ft / feet / '
}

/**
 * Parses common architectural dimension strings stored in Firestore products such as:
 * - "10 in × 10 ft" -> { widthFt: 0.8333, heightFt: 10, coverageSqFt: 8.33 }
 * - "6 in x 9.5 ft" -> { widthFt: 0.5, heightFt: 9.5, coverageSqFt: 4.75 }
 * - "4 ft × 8 ft" -> { widthFt: 4, heightFt: 8, coverageSqFt: 32 }
 * - "0.53 m × 10.05 m" -> { widthFt: 1.74, heightFt: 32.97, coverageSqFt: 57.34 }
 * - "1220 mm × 2440 mm" -> { widthFt: 4, heightFt: 8.01, coverageSqFt: 32.02 }
 */
export function parseProductDimensionsToFeet(
  dimensionsStr?: string,
  fallbackWidthFt = 1.75,
  fallbackHeightFt = 33
): { widthFt: number; heightFt: number; coverageSqFt: number; parsed: boolean } {
  if (!dimensionsStr || !dimensionsStr.trim()) {
    return {
      widthFt: fallbackWidthFt,
      heightFt: fallbackHeightFt,
      coverageSqFt: round2(fallbackWidthFt * fallbackHeightFt),
      parsed: false,
    };
  }

  const normalized = dimensionsStr.replace(/×/g, 'x').replace(/\*/g, 'x');
  const pattern =
    /(\d+(?:\.\d+)?)\s*(mm|cm|m|meters?|metres?|in|inch(?:es)?|"|ft|feet|')?\s*x\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|meters?|metres?|in|inch(?:es)?|"|ft|feet|')?/i;
  const match = normalized.match(pattern);
  if (!match) {
    return {
      widthFt: fallbackWidthFt,
      heightFt: fallbackHeightFt,
      coverageSqFt: round2(fallbackWidthFt * fallbackHeightFt),
      parsed: false,
    };
  }

  const unit2 = match[4] || match[2] || 'ft';
  const unit1 = match[2] || unit2;
  const wFt = parseSingleDimensionToFeet(match[1], unit1);
  const hFt = parseSingleDimensionToFeet(match[3], unit2);

  if (!wFt || !hFt) {
    return {
      widthFt: fallbackWidthFt,
      heightFt: fallbackHeightFt,
      coverageSqFt: round2(fallbackWidthFt * fallbackHeightFt),
      parsed: false,
    };
  }

  return {
    widthFt: Number(wFt.toFixed(4)),
    heightFt: Number(hFt.toFixed(4)),
    coverageSqFt: round2(wFt * hFt),
    parsed: true,
  };
}

export function estimateCoverageFromDimensions(dimensionsStr?: string, fallbackSqFt = 57): number {
  const res = parseProductDimensionsToFeet(dimensionsStr, 1, fallbackSqFt);
  return res.parsed && res.coverageSqFt > 0 ? res.coverageSqFt : fallbackSqFt;
}

// ============================================================================
// 4. Unified Full Cost Breakdown Engine
// ============================================================================
export function calculateFullCostBreakdown(input: CostBreakdownInput): CostBreakdownResult {
  const materialCost = Math.round(Math.max(0, Number.isFinite(input.materialCost) ? input.materialCost : 0));
  const netArea = Math.max(0, Number.isFinite(input.netAreaSqFt) ? input.netAreaSqFt : 0);
  const labourCost =
    input.labourFlatOverride !== undefined && Number.isFinite(input.labourFlatOverride)
      ? Math.round(Math.max(0, input.labourFlatOverride))
      : Math.round(netArea * Math.max(0, Number.isFinite(input.labourRatePerSqFt) ? input.labourRatePerSqFt : 0));
  const accessoriesCost = Math.round(Math.max(0, Number.isFinite(input.accessoriesCost) ? input.accessoriesCost : 0));
  const transportationCost = Math.round(
    Math.max(0, Number.isFinite(input.transportationCost) ? input.transportationCost : 0)
  );

  const subtotalBeforeDiscount = materialCost + labourCost + accessoriesCost + transportationCost;
  const pctDiscount =
    input.discountPercent && input.discountPercent > 0
      ? Math.round((subtotalBeforeDiscount * Math.min(60, input.discountPercent)) / 100)
      : 0;
  const flatDiscount = input.discountFlat && input.discountFlat > 0 ? Math.round(input.discountFlat) : 0;
  const discountAmount = Math.min(subtotalBeforeDiscount, pctDiscount + flatDiscount);
  const totalEstimatedCost = Math.max(0, subtotalBeforeDiscount - discountAmount);

  return {
    materialCost,
    labourCost,
    accessoriesCost,
    transportationCost,
    subtotalBeforeDiscount,
    discountAmount,
    totalEstimatedCost,
  };
}

// ============================================================================
// 5. Category-Specific Smart Calculators
// ============================================================================

/**
 * Wallpaper Rolls Engine:
 * - Calculates exact vertical strips needed across wall width.
 * - Computes effective strip length including trim allowance + pattern repeat rounding.
 * - Determines usable full strips per roll, exact rolls required, wastage, and full cost breakdown.
 */
export function calculateWallpaperRolls(input: WallpaperRollCalcInput): WallpaperRollCalcOutput {
  const wallWidthFt = round2(toFeet(input.wallWidth, input.unit));
  const wallHeightFt = round2(toFeet(input.wallHeight, input.unit));
  const grossAreaSqFt = round2(wallWidthFt * wallHeightFt);
  const deductions = Math.min(grossAreaSqFt, Math.max(0, safePositive(input.deductionsSqFt, 0)));
  const netAreaSqFt = round2(Math.max(0, grossAreaSqFt - deductions));

  const rollWidthFt = Math.max(0.25, safePositive(input.rollWidthFt, 1.75));
  const rollLengthFt = Math.max(1, safePositive(input.rollLengthFt, 33));
  const trimFt = Math.max(0, safePositive(input.trimAllowanceInches, 4)) / 12;
  const repeatFt = Math.max(0, safePositive(input.patternRepeatInches, 0)) / 12;
  const extraWastagePct = Math.min(40, Math.max(0, Number.isFinite(input.extraWastagePercent) ? input.extraWastagePercent! : 0));

  if (wallWidthFt <= 0 || wallHeightFt <= 0 || netAreaSqFt <= 0) {
    return {
      wallWidthFt,
      wallHeightFt,
      grossAreaSqFt,
      netAreaSqFt: 0,
      stripsNeeded: 0,
      effectiveStripDropFt: 0,
      usableStripsPerRoll: 0,
      rollsBeforeWastage: 0,
      rollsRequired: 0,
      suppliedCoverageSqFt: 0,
      wastageSqFt: 0,
      wastagePercentActual: 0,
      breakdown: calculateFullCostBreakdown({
        materialCost: 0,
        netAreaSqFt: 0,
        labourRatePerSqFt: input.labourRatePerSqFt ?? 0,
        accessoriesCost: input.accessoriesCost ?? 0,
        transportationCost: input.transportationCost ?? 0,
        discountPercent: input.discountPercent,
        discountFlat: input.discountFlat,
      }),
    };
  }

  // Deductions reduce effective width proportionally when doors/windows remove full strips
  const deductionRatio = grossAreaSqFt > 0 ? netAreaSqFt / grossAreaSqFt : 1;
  const effectiveWidthFt = wallWidthFt * Math.max(0.2, deductionRatio);
  const stripsNeeded = Math.max(1, Math.ceil(effectiveWidthFt / rollWidthFt));

  const rawDropWithTrimFt = wallHeightFt + trimFt;
  const effectiveStripDropFt =
    repeatFt > 0
      ? round2(Math.ceil(rawDropWithTrimFt / repeatFt) * repeatFt)
      : round2(rawDropWithTrimFt);

  const usableStripsPerRoll = Math.max(1, Math.floor(rollLengthFt / Math.max(0.5, effectiveStripDropFt)));
  const rollsBeforeWastage = Math.ceil(stripsNeeded / usableStripsPerRoll);
  const rollsRequired =
    extraWastagePct > 0
      ? Math.ceil(rollsBeforeWastage * (1 + extraWastagePct / 100))
      : rollsBeforeWastage;

  const suppliedCoverageSqFt = round2(rollsRequired * rollWidthFt * rollLengthFt);
  const wastageSqFt = round2(Math.max(0, suppliedCoverageSqFt - netAreaSqFt));
  const wastagePercentActual = netAreaSqFt > 0 ? round2((wastageSqFt / netAreaSqFt) * 100) : 0;

  const materialCost = Math.round(rollsRequired * safePositive(input.unitPrice, 0));
  const breakdown = calculateFullCostBreakdown({
    materialCost,
    netAreaSqFt,
    labourRatePerSqFt: input.labourRatePerSqFt ?? 0,
    accessoriesCost: input.accessoriesCost ?? 0,
    transportationCost: input.transportationCost ?? 0,
    discountPercent: input.discountPercent,
    discountFlat: input.discountFlat,
  });

  return {
    wallWidthFt,
    wallHeightFt,
    grossAreaSqFt,
    netAreaSqFt,
    stripsNeeded,
    effectiveStripDropFt,
    usableStripsPerRoll,
    rollsBeforeWastage,
    rollsRequired,
    suppliedCoverageSqFt,
    wastageSqFt,
    wastagePercentActual,
    breakdown,
  };
}

/**
 * Panels Engine (PVC Wall Panels, WPC Fluted Panels, UV Marble Sheets, Ceiling Panels):
 * - Computes required vertical columns across surface width.
 * - Handles tall walls requiring >1 panel height vs shorter walls/dadoes where 1 stock panel yields multiple cuts.
 * - Calculates cutting counts and reusable offcut pieces & lengths.
 */
export function calculatePanelRequirement(input: PanelCalcInput): PanelCalcOutput {
  const surfaceWidthFt = round2(toFeet(input.surfaceWidth, input.unit));
  const surfaceHeightFt = round2(toFeet(input.surfaceHeight, input.unit));
  const grossAreaSqFt = round2(surfaceWidthFt * surfaceHeightFt);
  const deductions = Math.min(grossAreaSqFt, Math.max(0, safePositive(input.deductionsSqFt, 0)));
  const netAreaSqFt = round2(Math.max(0, grossAreaSqFt - deductions));

  const panelWidthFt = Math.max(0.1, safePositive(input.panelWidthFt, 0.5));
  const panelHeightFt = Math.max(0.5, safePositive(input.panelHeightFt, 10));
  const panelCoverageSqFt = round2(panelWidthFt * panelHeightFt);
  const wastagePct = Math.min(40, Math.max(0, Number.isFinite(input.wastagePercent) ? input.wastagePercent! : 8));
  const allowOffcutReuse = input.allowOffcutReuse !== false;

  if (surfaceWidthFt <= 0 || surfaceHeightFt <= 0 || netAreaSqFt <= 0) {
    return {
      surfaceWidthFt,
      surfaceHeightFt,
      grossAreaSqFt,
      netAreaSqFt: 0,
      panelCoverageSqFt,
      columnsRequired: 0,
      panelsPerColumn: 0,
      cutsPerStockPanel: 0,
      stockPanelsBase: 0,
      stockPanelsRequired: 0,
      totalCutsRequired: 0,
      reusableOffcutPieces: 0,
      offcutLengthFtEach: 0,
      suppliedCoverageSqFt: 0,
      wastageSqFt: 0,
      wastagePercentActual: 0,
      breakdown: calculateFullCostBreakdown({
        materialCost: 0,
        netAreaSqFt: 0,
        labourRatePerSqFt: input.labourRatePerSqFt ?? 0,
        accessoriesCost: input.accessoriesCost ?? 0,
        transportationCost: input.transportationCost ?? 0,
        discountPercent: input.discountPercent,
        discountFlat: input.discountFlat,
      }),
    };
  }

  const deductionRatio = grossAreaSqFt > 0 ? netAreaSqFt / grossAreaSqFt : 1;
  const effectiveWidthFt = surfaceWidthFt * Math.max(0.25, deductionRatio);
  const columnsRequired = Math.max(1, Math.ceil(effectiveWidthFt / panelWidthFt));

  let panelsPerColumn = 1;
  let cutsPerStockPanel = 1;
  let stockPanelsBase = columnsRequired;
  let totalCutsRequired = 0;
  let offcutLengthFtEach = 0;
  let reusableOffcutPieces = 0;

  if (surfaceHeightFt <= panelHeightFt) {
    cutsPerStockPanel = allowOffcutReuse ? Math.max(1, Math.floor(panelHeightFt / surfaceHeightFt)) : 1;
    stockPanelsBase = Math.ceil(columnsRequired / cutsPerStockPanel);
    const remainderFt = round2(panelHeightFt - cutsPerStockPanel * surfaceHeightFt);
    offcutLengthFtEach = remainderFt;
    // Reusable if offcut is >= 1.5 ft
    reusableOffcutPieces = remainderFt >= 1.5 ? stockPanelsBase : 0;
    // Every column cut that doesn't exactly match stock panel height requires a trim cut
    totalCutsRequired = Math.abs(panelHeightFt - surfaceHeightFt) > 0.05 ? columnsRequired : 0;
  } else {
    // Wall taller than single panel height
    const extensionNeededFt = round2(surfaceHeightFt - panelHeightFt);
    if (allowOffcutReuse && extensionNeededFt <= panelHeightFt / 2) {
      const extensionsPerStockPanel = Math.max(1, Math.floor(panelHeightFt / extensionNeededFt));
      const extraExtensionPanels = Math.ceil(columnsRequired / extensionsPerStockPanel);
      stockPanelsBase = columnsRequired + extraExtensionPanels;
      panelsPerColumn = round2(1 + 1 / extensionsPerStockPanel);
      totalCutsRequired = columnsRequired;
      const leftover = round2(panelHeightFt - extensionsPerStockPanel * extensionNeededFt);
      offcutLengthFtEach = leftover;
      reusableOffcutPieces = leftover >= 1.5 ? extraExtensionPanels : 0;
    } else {
      panelsPerColumn = Math.ceil(surfaceHeightFt / panelHeightFt);
      stockPanelsBase = columnsRequired * panelsPerColumn;
      totalCutsRequired = columnsRequired;
      const leftover = round2(panelsPerColumn * panelHeightFt - surfaceHeightFt);
      offcutLengthFtEach = leftover;
      reusableOffcutPieces = leftover >= 1.5 ? columnsRequired : 0;
    }
  }

  // Add width trim cut if last column overhangs significantly
  const widthRemainder = columnsRequired * panelWidthFt - effectiveWidthFt;
  if (widthRemainder > 0.05) {
    totalCutsRequired += 1;
  }

  const stockPanelsRequired = Math.max(
    stockPanelsBase,
    Math.ceil(stockPanelsBase * (1 + wastagePct / 100))
  );

  const suppliedCoverageSqFt = round2(stockPanelsRequired * panelCoverageSqFt);
  const wastageSqFt = round2(Math.max(0, suppliedCoverageSqFt - netAreaSqFt));
  const wastagePercentActual = netAreaSqFt > 0 ? round2((wastageSqFt / netAreaSqFt) * 100) : 0;

  const unitPrice = safePositive(input.unitPrice, 0);
  const materialCost =
    input.priceUnit === 'per sqft'
      ? Math.round(suppliedCoverageSqFt * unitPrice)
      : Math.round(stockPanelsRequired * unitPrice);

  const breakdown = calculateFullCostBreakdown({
    materialCost,
    netAreaSqFt,
    labourRatePerSqFt: input.labourRatePerSqFt ?? 0,
    accessoriesCost: input.accessoriesCost ?? 0,
    transportationCost: input.transportationCost ?? 0,
    discountPercent: input.discountPercent,
    discountFlat: input.discountFlat,
  });

  return {
    surfaceWidthFt,
    surfaceHeightFt,
    grossAreaSqFt,
    netAreaSqFt,
    panelCoverageSqFt,
    columnsRequired,
    panelsPerColumn,
    cutsPerStockPanel,
    stockPanelsBase,
    stockPanelsRequired,
    totalCutsRequired,
    reusableOffcutPieces,
    offcutLengthFtEach,
    suppliedCoverageSqFt,
    wastageSqFt,
    wastagePercentActual,
    breakdown,
  };
}

/**
 * Flooring Engine:
 * Supports both square-foot based purchasing and box-based purchasing (with configurable sq.ft/box).
 */
export function calculateFlooringRequirement(input: FlooringCalcInput): FlooringCalcOutput {
  let grossAreaSqFt = 0;
  if (input.unit === 'sqft') {
    grossAreaSqFt = round2(safePositive(input.directAreaSqFt ?? input.roomLength, 0));
  } else if (input.unit === 'rft') {
    grossAreaSqFt = round2(safePositive(input.roomLength, 0) * safePositive(input.roomWidth, 1));
  } else {
    grossAreaSqFt = round2(toFeet(input.roomLength, input.unit) * toFeet(input.roomWidth, input.unit));
  }

  const deductions = Math.min(grossAreaSqFt, Math.max(0, safePositive(input.deductionsSqFt, 0)));
  const netAreaSqFt = round2(Math.max(0, grossAreaSqFt - deductions));
  const wastagePct = Math.min(40, Math.max(0, Number.isFinite(input.wastagePercent) ? input.wastagePercent : 10));
  const billableAreaSqFt = round2(netAreaSqFt * (1 + wastagePct / 100));
  const sqFtPerBox = Math.max(1, safePositive(input.sqFtPerBox, 18.5));

  const boxesRequired = billableAreaSqFt > 0 ? Math.ceil(billableAreaSqFt / sqFtPerBox) : 0;
  const suppliedAreaSqFt =
    input.purchaseMode === 'box' ? round2(boxesRequired * sqFtPerBox) : Math.ceil(billableAreaSqFt);
  const wastageSqFt = round2(Math.max(0, suppliedAreaSqFt - netAreaSqFt));

  const unitPrice = safePositive(input.unitPrice, 0);
  let materialCost = 0;
  if (input.purchaseMode === 'box') {
    materialCost = input.priceIsPerSqFt
      ? Math.round(suppliedAreaSqFt * unitPrice)
      : Math.round(boxesRequired * unitPrice);
  } else {
    materialCost = Math.round(Math.ceil(billableAreaSqFt) * unitPrice);
  }

  const breakdown = calculateFullCostBreakdown({
    materialCost,
    netAreaSqFt,
    labourRatePerSqFt: input.labourRatePerSqFt ?? 0,
    accessoriesCost: input.accessoriesCost ?? 0,
    transportationCost: input.transportationCost ?? 0,
    discountPercent: input.discountPercent,
    discountFlat: input.discountFlat,
  });

  return {
    grossAreaSqFt,
    netAreaSqFt,
    billableAreaSqFt,
    wastageSqFt,
    boxesRequired,
    suppliedAreaSqFt,
    requiredQuantity: input.purchaseMode === 'box' ? boxesRequired : Math.ceil(billableAreaSqFt),
    quantityUnitLabel: input.purchaseMode === 'box' ? 'box(es)' : 'sq.ft',
    breakdown,
  };
}

/**
 * Blinds Engine:
 * Supports multiple independent windows with per-blind minimum billing area (e.g., 15–20 sq.ft).
 */
export function calculateBlindsRequirement(input: BlindsCalcInput): BlindsCalcOutput {
  const minArea = Math.max(0, safePositive(input.minBillableSqFtPerBlind, 15));
  const overlapFt = Math.max(0, safePositive(input.overlapInches, 0)) / 12;

  const windowResults: BlindWindowResult[] = input.windows
    .filter((w) => safePositive(w.width, 0) > 0 && safePositive(w.height, 0) > 0 && safePositive(w.quantity, 0) > 0)
    .map((w) => {
      const qty = Math.max(1, Math.round(safePositive(w.quantity, 1)));
      const widthFt = round2(toFeet(w.width, input.unit) + overlapFt);
      const heightFt = round2(toFeet(w.height, input.unit) + overlapFt);
      const actualSqFtEach = round2(widthFt * heightFt);
      const minApplied = actualSqFtEach < minArea;
      const billableSqFtEach = round2(Math.max(actualSqFtEach, minArea));
      return {
        id: w.id,
        label: w.label || 'Window',
        quantity: qty,
        widthFt,
        heightFt,
        actualSqFtEach,
        billableSqFtEach,
        totalBillableSqFt: round2(billableSqFtEach * qty),
        minApplied,
      };
    });

  const totalBlindsCount = windowResults.reduce((s, w) => s + w.quantity, 0);
  const actualAreaSqFt = round2(windowResults.reduce((s, w) => s + w.actualSqFtEach * w.quantity, 0));
  const billableAreaSqFt = round2(windowResults.reduce((s, w) => s + w.totalBillableSqFt, 0));
  const minBillingDeltaSqFt = round2(Math.max(0, billableAreaSqFt - actualAreaSqFt));

  const materialCost = Math.round(billableAreaSqFt * safePositive(input.unitPricePerSqFt, 0));
  const motorTotalCost = Math.round(totalBlindsCount * safePositive(input.motorCostPerBlind, 0));
  const totalAccessories = Math.round(safePositive(input.accessoriesCost, 0) + motorTotalCost);

  const breakdown = calculateFullCostBreakdown({
    materialCost,
    netAreaSqFt: billableAreaSqFt,
    labourRatePerSqFt: input.labourRatePerSqFt ?? 0,
    accessoriesCost: totalAccessories,
    transportationCost: input.transportationCost ?? 0,
    discountPercent: input.discountPercent,
    discountFlat: input.discountFlat,
  });

  return {
    windowResults,
    totalBlindsCount,
    actualAreaSqFt,
    billableAreaSqFt,
    minBillingDeltaSqFt,
    motorTotalCost,
    breakdown,
  };
}

/**
 * Area / Tile Material Engine (Customized Wallpaper, Glass Film, Artificial Grass, Green Wall Panels, Quick Area).
 */
export function calculateAreaMaterial(input: AreaMaterialCalcInput): AreaMaterialCalcOutput {
  let grossAreaSqFt = 0;
  if (input.unit === 'sqft') {
    grossAreaSqFt = round2(safePositive(input.directAreaSqFt ?? input.width, 0));
  } else if (input.unit === 'rft') {
    const rft = safePositive(input.runningFeet ?? input.width, 0);
    const rHeight = safePositive(input.runningHeightFt ?? input.height, 10);
    grossAreaSqFt = round2(rft * rHeight);
  } else {
    grossAreaSqFt = round2(toFeet(input.width, input.unit) * toFeet(input.height, input.unit));
  }

  const deductions = Math.min(grossAreaSqFt, Math.max(0, safePositive(input.deductionsSqFt, 0)));
  const netAreaSqFt = round2(Math.max(0, grossAreaSqFt - deductions));
  const wastagePct = Math.min(40, Math.max(0, Number.isFinite(input.wastagePercent) ? input.wastagePercent : 8));
  const billableAreaSqFt = round2(netAreaSqFt * (1 + wastagePct / 100));
  const wastageSqFt = round2(Math.max(0, billableAreaSqFt - netAreaSqFt));

  const coverage = Math.max(0.25, safePositive(input.coveragePerUnitSqFt, 1));
  const unitsRequired = billableAreaSqFt > 0 ? Math.ceil(billableAreaSqFt / coverage) : 0;
  const materialCost = Math.round(unitsRequired * safePositive(input.unitPrice, 0));

  const breakdown = calculateFullCostBreakdown({
    materialCost,
    netAreaSqFt,
    labourRatePerSqFt: input.labourRatePerSqFt ?? 0,
    accessoriesCost: input.accessoriesCost ?? 0,
    transportationCost: input.transportationCost ?? 0,
    discountPercent: input.discountPercent,
    discountFlat: input.discountFlat,
  });

  return {
    grossAreaSqFt,
    netAreaSqFt,
    billableAreaSqFt,
    wastageSqFt,
    unitsRequired,
    unitLabel: input.priceUnit.replace('per ', ''),
    breakdown,
  };
}

/**
 * Wallpaper & Panel Combination Engine:
 * Splits a feature wall into a fluted/panel flanking zone and a central wallpaper zone.
 */
export function calculateWallpaperPanelCombination(input: ComboWallCalcInput): ComboWallCalcOutput {
  const totalWidthFt = round2(toFeet(input.totalWallWidth, input.unit));
  const totalHeightFt = round2(toFeet(input.totalWallHeight, input.unit));
  const panelShare = Math.min(90, Math.max(10, Number.isFinite(input.panelSharePercent) ? input.panelSharePercent : 40));

  const panelZoneWidthFt = round2((totalWidthFt * panelShare) / 100);
  const wallpaperZoneWidthFt = round2(Math.max(0, totalWidthFt - panelZoneWidthFt));
  const totalAreaSqFt = round2(totalWidthFt * totalHeightFt);

  const wallpaperResult = calculateWallpaperRolls({
    wallWidth: wallpaperZoneWidthFt,
    wallHeight: totalHeightFt,
    unit: 'ft',
    rollWidthFt: input.rollWidthFt,
    rollLengthFt: input.rollLengthFt,
    patternRepeatInches: input.patternRepeatInches,
    trimAllowanceInches: input.trimAllowanceInches,
    extraWastagePercent: 0,
    unitPrice: input.wallpaperUnitPrice,
    labourRatePerSqFt: 0,
  });

  const panelResult = calculatePanelRequirement({
    surfaceWidth: panelZoneWidthFt,
    surfaceHeight: totalHeightFt,
    unit: 'ft',
    panelWidthFt: input.panelWidthFt,
    panelHeightFt: input.panelHeightFt,
    wastagePercent: input.wastagePercent ?? 8,
    unitPrice: input.panelUnitPrice,
    priceUnit: input.panelPriceUnit ?? 'per panel',
    labourRatePerSqFt: 0,
  });

  const combinedMaterialCost = wallpaperResult.breakdown.materialCost + panelResult.breakdown.materialCost;
  const breakdown = calculateFullCostBreakdown({
    materialCost: combinedMaterialCost,
    netAreaSqFt: totalAreaSqFt,
    labourRatePerSqFt: input.labourRatePerSqFt ?? 0,
    accessoriesCost: input.accessoriesCost ?? 0,
    transportationCost: input.transportationCost ?? 0,
    discountPercent: input.discountPercent,
    discountFlat: input.discountFlat,
  });

  return {
    totalAreaSqFt,
    wallpaperZoneWidthFt,
    panelZoneWidthFt,
    wallpaperResult,
    panelResult,
    totalWastageSqFt: round2(wallpaperResult.wastageSqFt + panelResult.wastageSqFt),
    breakdown,
  };
}

// ============================================================================
// 6. Shareable WhatsApp / Clipboard Summary Formatter
// ============================================================================
export interface CalculatorShareSummaryInput {
  calculatorTitle: string;
  productLabel: string;
  location: string;
  totalAreaSqFt: number;
  requiredQuantityText: string;
  wastageText: string;
  detailLine?: string;
  breakdown: CostBreakdownResult;
  currencySymbol?: string;
}

export function buildCalculatorShareSummary(input: CalculatorShareSummaryInput): string {
  const sym = input.currencySymbol || '₹';
  const lines = [
    `Hello WALLDECOR99 (${input.location}),`,
    `Smart Material Estimate — ${input.calculatorTitle}`,
    `• Product / Preset: ${input.productLabel}`,
    `• Total Area: ${input.totalAreaSqFt} sq.ft`,
    `• Required Quantity: ${input.requiredQuantityText}`,
    `• Wastage / Allowance: ${input.wastageText}`,
  ];
  if (input.detailLine) {
    lines.push(`• Layout Details: ${input.detailLine}`);
  }
  lines.push(
    `--- Cost Breakdown ---`,
    `• Material Cost: ${formatCurrency(input.breakdown.materialCost, sym)}`,
    `• Labour Cost: ${formatCurrency(input.breakdown.labourCost, sym)}`,
    `• Accessories: ${formatCurrency(input.breakdown.accessoriesCost, sym)}`,
    `• Transportation: ${formatCurrency(input.breakdown.transportationCost, sym)}`,
    ...(input.breakdown.discountAmount > 0
      ? [`• Discount: -${formatCurrency(input.breakdown.discountAmount, sym)}`]
      : []),
    `• Total Estimated Cost: ${formatCurrency(input.breakdown.totalEstimatedCost, sym)}`,
    `Please confirm stock availability and site installation schedule.`
  );
  return lines.join('\n');
}

// ============================================================================
// 7. Legacy Compatibility Functions (Unchanged Signatures & Behaviour)
// ============================================================================
export function calculateMaterialRequirement(input: MaterialCalcInput): MaterialCalcOutput {
  const safeWidth = Math.max(0, Number.isFinite(input.width) ? input.width : 0);
  const safeHeight = Math.max(0, Number.isFinite(input.height) ? input.height : 0);
  const safeDeductions = Math.max(0, Number.isFinite(input.deductionsSqFt) ? input.deductionsSqFt : 0);
  const safeWastage = Math.min(50, Math.max(0, Number.isFinite(input.wastagePercent) ? input.wastagePercent : 10));
  const safeCoverage = Math.max(0.5, Number.isFinite(input.coveragePerUnitSqFt) ? input.coveragePerUnitSqFt : 1);
  const safeUnitPrice = Math.max(0, Number.isFinite(input.unitPrice) ? input.unitPrice : 0);

  const rawArea = safeWidth * safeHeight;
  const grossAreaSqFt = Number((input.unitSystem === 'm' ? rawArea * SQM_TO_SQFT : rawArea).toFixed(2));
  const netAreaSqFt = Number(Math.max(0, grossAreaSqFt - safeDeductions).toFixed(2));
  const billableAreaSqFt = Number((netAreaSqFt * (1 + safeWastage / 100)).toFixed(2));

  const unitsRequired = billableAreaSqFt > 0 ? Math.ceil(billableAreaSqFt / safeCoverage) : 0;
  const estimatedMaterialCost = Math.round(unitsRequired * safeUnitPrice);
  const installRate = Math.max(0, input.installationRatePerSqFt ?? 0);
  const estimatedInstallationCost = Math.round(netAreaSqFt * installRate);
  const estimatedTotalCost = estimatedMaterialCost + estimatedInstallationCost;

  return {
    grossAreaSqFt,
    netAreaSqFt,
    billableAreaSqFt,
    unitsRequired,
    estimatedMaterialCost,
    estimatedInstallationCost,
    estimatedTotalCost,
  };
}

export interface QuotationTotals {
  subtotal: number;
  discountAmount: number;
  taxableBeforeInstall: number;
  installationCost: number;
  gstAmount: number;
  grandTotal: number;
}

export function calculateQuotationTotals(
  items: QuotationItem[],
  options: {
    discountPercent: number;
    includeInstallation: boolean;
    installationRatePercent: number;
    gstPercent: number;
  }
): QuotationTotals {
  const subtotal = Math.round(
    items.reduce((acc, item) => acc + Math.max(0, item.unitPrice) * Math.max(0, item.quantity), 0)
  );
  const discountPct = Math.min(60, Math.max(0, options.discountPercent || 0));
  const discountAmount = Math.round((subtotal * discountPct) / 100);
  const taxableBeforeInstall = Math.max(0, subtotal - discountAmount);
  const installationCost = options.includeInstallation
    ? Math.round((taxableBeforeInstall * Math.max(0, options.installationRatePercent || 0)) / 100)
    : 0;
  const gstBase = taxableBeforeInstall + installationCost;
  const gstAmount = Math.round((gstBase * Math.max(0, options.gstPercent || 0)) / 100);
  const grandTotal = gstBase + gstAmount;

  return {
    subtotal,
    discountAmount,
    taxableBeforeInstall,
    installationCost,
    gstAmount,
    grandTotal,
  };
}

export function formatCurrency(amount: number, symbol = '₹'): string {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  return `${symbol}${rounded.toLocaleString('en-IN')}`;
}

export function buildWhatsAppEnquiryUrl(phone: string, message: string): string {
  const digits = phone.replace(/[^\d]/g, '') || '919999009999';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
