import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMaterialRequirement,
  calculateQuotationTotals,
  formatCurrency,
} from './materialCalculator';

test('calculates wallpaper rolls correctly with deductions and 10% wastage', () => {
  // Wall 14ft x 10ft = 140 sqft; minus 15 sqft window = 125 sqft; +10% wastage = 137.5 sqft; 57 sqft/roll => 3 rolls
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

test('converts meters to sq.ft accurately', () => {
  const result = calculateMaterialRequirement({
    width: 3,
    height: 3,
    unitSystem: 'm',
    deductionsSqFt: 0,
    wastagePercent: 0,
    coveragePerUnitSqFt: 1,
    unitPrice: 200,
    priceUnit: 'per sqft',
  });

  // 9 sqm * 10.7639 = 96.88 sqft -> 97 units
  assert.ok(result.grossAreaSqFt > 96.8 && result.grossAreaSqFt < 97.0);
  assert.equal(result.unitsRequired, 97);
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

  // Subtotal = 12000; Discount 10% = 1200; After discount = 10800; Install 10% = 1080; GST base = 11880; GST 18% = 2138; Grand = 14018
  assert.equal(totals.subtotal, 12000);
  assert.equal(totals.discountAmount, 1200);
  assert.equal(totals.installationCost, 1080);
  assert.equal(totals.gstAmount, 2138);
  assert.equal(totals.grandTotal, 14018);
});

test('formats INR currency cleanly', () => {
  assert.equal(formatCurrency(125000), '₹1,25,000');
});
