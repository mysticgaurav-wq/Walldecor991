import { PriceUnit, QuotationItem } from '../types';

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

const SQM_TO_SQFT = 10.7639;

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
