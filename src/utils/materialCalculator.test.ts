import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalculatorShareSummary,
  buildWhatsAppEnquiryUrl,
  calculateAreaMaterial,
  calculateBlindsRequirement,
  calculateFlooringRequirement,
  calculateFullCostBreakdown,
  calculateMaterialRequirement,
  calculatePanelRequirement,
  calculateQuotationTotals,
  calculateWallpaperPanelCombination,
  calculateWallpaperRolls,
  convertMeasurementUnit,
  estimateCoverageFromDimensions,
  formatCurrency,
  parseProductDimensionsToFeet,
  toFeet,
} from './materialCalculator';

test('legacy calculateMaterialRequirement calculates wallpaper rolls with deductions and 10% wastage', () => {
  const result = calculateMaterialRequirement({
    width: 14,
    height: 10,
    unitSystem: 'ft',
    deductionsSqFt: 15,
    wastagePercent: 10,
    coveragePerUnitSqFt: 57,
    unitPrice: 3850,
    priceUnit: 'per roll',
    installationRatePerSqFt: 15,
  });

  assert.equal(result.grossAreaSqFt, 140);
  assert.equal(result.netAreaSqFt, 125);
  assert.equal(result.billableAreaSqFt, 137.5);
  assert.equal(result.unitsRequired, 3);
  assert.equal(result.estimatedMaterialCost, 11550);
  assert.equal(result.estimatedInstallationCost, 1875);
  assert.equal(result.estimatedTotalCost, 13425);
});

test('converts feet, inches, meters, centimeters, sq.ft, and running feet accurately', () => {
  assert.equal(toFeet(120, 'in'), 10);
  assert.ok(Math.abs(toFeet(3.048, 'm') - 10) < 0.01);
  assert.ok(Math.abs(toFeet(304.8, 'cm') - 10) < 0.01);

  const fromMeters = convertMeasurementUnit(3, 'm', 10);
  assert.ok(Math.abs(fromMeters.feet - 9.84) < 0.02);
  assert.ok(Math.abs(fromMeters.squareFeet - 98.43) < 0.05);
  assert.equal(fromMeters.runningFeet, fromMeters.feet);

  const fromSqFt = convertMeasurementUnit(120, 'sqft', 10);
  assert.equal(fromSqFt.squareFeet, 120);
  assert.equal(fromSqFt.runningFeet, 12);
  assert.equal(fromSqFt.feet, 12);
});

test('parses architectural product dimension strings into feet and coverage sq.ft', () => {
  const pvc = parseProductDimensionsToFeet('10 in × 10 ft');
  assert.equal(pvc.parsed, true);
  assert.ok(Math.abs(pvc.widthFt - 0.8333) < 0.001);
  assert.equal(pvc.heightFt, 10);
  assert.equal(pvc.coverageSqFt, 8.33);

  const wpc = parseProductDimensionsToFeet('6 in × 10 ft');
  assert.equal(wpc.widthFt, 0.5);
  assert.equal(wpc.heightFt, 10);
  assert.equal(wpc.coverageSqFt, 5);

  const uv = parseProductDimensionsToFeet('4 ft × 8 ft');
  assert.equal(uv.coverageSqFt, 32);

  const metric = estimateCoverageFromDimensions('1220 mm × 2440 mm', 1);
  assert.ok(metric >= 32 && metric <= 32.1);
});

test('wallpaper calculator computes exact strips, pattern repeat, trimming allowance, and rolls', () => {
  // Wall 14 ft × 10 ft; roll 1.75 ft (21") × 33 ft; 4" trim + 21" (1.75 ft) pattern repeat
  // Strips across 14 ft = 14 / 1.75 = 8 strips
  // Drop with trim = 10 + 0.333 = 10.333 ft; rounded up to 1.75 ft repeat = 6 * 1.75 = 10.5 ft
  // Usable strips per 33 ft roll = floor(33 / 10.5) = 3 strips/roll
  // Rolls needed = ceil(8 / 3) = 3 rolls
  const res = calculateWallpaperRolls({
    wallWidth: 14,
    wallHeight: 10,
    unit: 'ft',
    rollWidthFt: 1.75,
    rollLengthFt: 33,
    patternRepeatInches: 21,
    trimAllowanceInches: 4,
    extraWastagePercent: 0,
    unitPrice: 4000,
    labourRatePerSqFt: 15,
    accessoriesCost: 500,
    transportationCost: 300,
    discountPercent: 10,
  });

  assert.equal(res.stripsNeeded, 8);
  assert.equal(res.effectiveStripDropFt, 10.5);
  assert.equal(res.usableStripsPerRoll, 3);
  assert.equal(res.rollsRequired, 3);
  assert.equal(res.breakdown.materialCost, 12000);
  assert.equal(res.breakdown.labourCost, 2100);
  assert.equal(res.breakdown.accessoriesCost, 500);
  assert.equal(res.breakdown.transportationCost, 300);
  // Subtotal = 14900; 10% discount = 1490; Total = 13410
  assert.equal(res.breakdown.discountAmount, 1490);
  assert.equal(res.breakdown.totalEstimatedCost, 13410);
});

test('WPC 6"×10\' fluted panel calculator computes columns, stock panels, cuts, and reusable offcuts', () => {
  // Feature wall 12 ft wide × 4 ft dado height with 6" × 10' WPC panels
  // Columns = 12 / 0.5 = 24 columns; each 10' panel yields floor(10 / 4) = 2 cuts with 2 ft reusable offcut!
  // Base stock panels = ceil(24 / 2) = 12 panels; with 0% extra wastage = 12 panels
  const res = calculatePanelRequirement({
    surfaceWidth: 12,
    surfaceHeight: 4,
    unit: 'ft',
    panelWidthFt: 0.5,
    panelHeightFt: 10,
    wastagePercent: 0,
    allowOffcutReuse: true,
    unitPrice: 950,
    priceUnit: 'per panel',
    labourRatePerSqFt: 25,
  });

  assert.equal(res.columnsRequired, 24);
  assert.equal(res.cutsPerStockPanel, 2);
  assert.equal(res.stockPanelsBase, 12);
  assert.equal(res.stockPanelsRequired, 12);
  assert.equal(res.offcutLengthFtEach, 2);
  assert.equal(res.reusableOffcutPieces, 12);
  assert.equal(res.breakdown.materialCost, 11400);
});

test('UV 4\'×8\' sheet calculator handles full 10 ft tall wall with extension panels and cuts', () => {
  // Wall 12 ft × 10 ft using 4'×8' UV sheets -> 3 columns, each needs 2 ft extension -> 1 stock sheet yields 4 extensions -> 3 + 1 = 4 sheets
  const res = calculatePanelRequirement({
    surfaceWidth: 12,
    surfaceHeight: 10,
    unit: 'ft',
    panelWidthFt: 4,
    panelHeightFt: 8,
    wastagePercent: 0,
    allowOffcutReuse: true,
    unitPrice: 3200,
    priceUnit: 'per panel',
  });

  assert.equal(res.columnsRequired, 3);
  assert.equal(res.stockPanelsBase, 4);
  assert.equal(res.stockPanelsRequired, 4);
  assert.equal(res.totalCutsRequired, 3);
  assert.equal(res.breakdown.materialCost, 12800);
});

test('flooring calculator supports both sq.ft and box-based purchasing accurately', () => {
  // 16 ft × 12 ft = 192 sq.ft; +10% wastage = 211.2 sq.ft
  // Box mode at 18.5 sq.ft/box -> ceil(211.2 / 18.5) = 12 boxes -> 222 sq.ft supplied
  const boxMode = calculateFlooringRequirement({
    roomLength: 16,
    roomWidth: 12,
    unit: 'ft',
    wastagePercent: 10,
    purchaseMode: 'box',
    sqFtPerBox: 18.5,
    unitPrice: 200,
    priceIsPerSqFt: true,
    labourRatePerSqFt: 20,
  });

  assert.equal(boxMode.grossAreaSqFt, 192);
  assert.equal(boxMode.boxesRequired, 12);
  assert.equal(boxMode.suppliedAreaSqFt, 222);
  assert.equal(boxMode.breakdown.materialCost, 44400);

  const sqftMode = calculateFlooringRequirement({
    roomLength: 16,
    roomWidth: 12,
    unit: 'ft',
    wastagePercent: 10,
    purchaseMode: 'sqft',
    sqFtPerBox: 18.5,
    unitPrice: 200,
    labourRatePerSqFt: 20,
  });

  assert.equal(sqftMode.requiredQuantity, 212);
  assert.equal(sqftMode.breakdown.materialCost, 42400);
});

test('blinds calculator handles multiple windows and enforces minimum billing area per blind', () => {
  // Window 1: 3 ft × 4 ft = 12 sq.ft (< 15 sq.ft min -> billed 15 sq.ft) × 2 = 30 sq.ft
  // Window 2: 6 ft × 7 ft = 42 sq.ft (>= 15 sq.ft min -> billed 42 sq.ft) × 1 = 42 sq.ft
  // Total actual = 66 sq.ft, Total billable = 72 sq.ft, Min billing delta = 6 sq.ft
  const res = calculateBlindsRequirement({
    windows: [
      { id: 'w1', label: 'Kitchen Small', width: 3, height: 4, quantity: 2 },
      { id: 'w2', label: 'Living Balcony', width: 6, height: 7, quantity: 1 },
    ],
    unit: 'ft',
    minBillableSqFtPerBlind: 15,
    unitPricePerSqFt: 300,
    motorCostPerBlind: 4000,
  });

  assert.equal(res.totalBlindsCount, 3);
  assert.equal(res.actualAreaSqFt, 66);
  assert.equal(res.billableAreaSqFt, 72);
  assert.equal(res.minBillingDeltaSqFt, 6);
  assert.equal(res.windowResults[0].minApplied, true);
  assert.equal(res.windowResults[1].minApplied, false);
  assert.equal(res.breakdown.materialCost, 21600);
  assert.equal(res.motorTotalCost, 12000);
  assert.equal(res.breakdown.accessoriesCost, 12000);
});

test('wallpaper and panel combination calculator splits wall and combines material costs', () => {
  const combo = calculateWallpaperPanelCombination({
    totalWallWidth: 15,
    totalWallHeight: 10,
    unit: 'ft',
    panelSharePercent: 40, // 6 ft panels (12 WPC panels), 9 ft wallpaper (6 strips -> 2 rolls)
    rollWidthFt: 1.75,
    rollLengthFt: 33,
    trimAllowanceInches: 4,
    wallpaperUnitPrice: 3500,
    panelWidthFt: 0.5,
    panelHeightFt: 10,
    panelUnitPrice: 900,
    wastagePercent: 0,
    labourRatePerSqFt: 20,
    transportationCost: 500,
  });

  assert.equal(combo.totalAreaSqFt, 150);
  assert.equal(combo.panelZoneWidthFt, 6);
  assert.equal(combo.wallpaperZoneWidthFt, 9);
  assert.equal(combo.panelResult.stockPanelsRequired, 12);
  assert.equal(combo.wallpaperResult.rollsRequired, 2);
  assert.equal(combo.breakdown.materialCost, 12 * 900 + 2 * 3500);
  assert.equal(combo.breakdown.labourCost, 3000);
  assert.equal(combo.breakdown.totalEstimatedCost, 12 * 900 + 2 * 3500 + 3000 + 500);
});

test('area material calculator supports running feet, green wall mats, and full cost breakdown', () => {
  const greenWall = calculateAreaMaterial({
    width: 10,
    height: 8,
    unit: 'ft',
    wastagePercent: 5,
    coveragePerUnitSqFt: 2.78,
    unitPrice: 450,
    priceUnit: 'per piece',
    labourRatePerSqFt: 18,
    accessoriesCost: 600,
    transportationCost: 400,
    discountFlat: 500,
  });

  // 80 sq.ft + 5% = 84 sq.ft -> ceil(84 / 2.78) = 31 mats
  assert.equal(greenWall.grossAreaSqFt, 80);
  assert.equal(greenWall.unitsRequired, 31);
  assert.equal(greenWall.breakdown.materialCost, 13950);
  assert.equal(greenWall.breakdown.discountAmount, 500);

  const shareText = buildCalculatorShareSummary({
    calculatorTitle: 'Green Wall Panels',
    productLabel: '20" × 20" Foliage Mat',
    location: 'Delhi NCR',
    totalAreaSqFt: greenWall.netAreaSqFt,
    requiredQuantityText: `${greenWall.unitsRequired} piece(s)`,
    wastageText: `${greenWall.wastageSqFt} sq.ft (5%)`,
    breakdown: greenWall.breakdown,
  });
  assert.ok(shareText.includes('Green Wall Panels'));
  assert.ok(shareText.includes('Total Estimated Cost'));
  assert.ok(buildWhatsAppEnquiryUrl('+91 9999009999', shareText).startsWith('https://wa.me/919999009999?text='));
});

test('calculateFullCostBreakdown caps discount safely and never returns negative totals', () => {
  const breakdown = calculateFullCostBreakdown({
    materialCost: 1000,
    netAreaSqFt: 10,
    labourRatePerSqFt: 0,
    accessoriesCost: 0,
    transportationCost: 0,
    discountFlat: 5000,
  });
  assert.equal(breakdown.discountAmount, 1000);
  assert.equal(breakdown.totalEstimatedCost, 0);
});

test('calculates quotation totals with discount, installation, and 18% GST', () => {
  const totals = calculateQuotationTotals(
    [
      {
        productId: 'p1',
        productCode: 'WD-1',
        productName: 'Marble Sheet',
        unit: 'per panel',
        unitPrice: 3000,
        quantity: 4,
      },
    ],
    {
      discountPercent: 10,
      includeInstallation: true,
      installationRatePercent: 10,
      gstPercent: 18,
    }
  );

  assert.equal(totals.subtotal, 12000);
  assert.equal(totals.discountAmount, 1200);
  assert.equal(totals.installationCost, 1080);
  assert.equal(totals.gstAmount, 2138);
  assert.equal(totals.grandTotal, 14018);
});

test('formats INR currency cleanly', () => {
  assert.equal(formatCurrency(125000), '₹1,25,000');
});
