/**
 * WALLDECOR99 Feature Flags
 *
 * Future/advanced capabilities remain in the codebase for clean future activation,
 * while keeping the active customer and admin workflow fast, simple, and focused on:
 * Product Catalogue Management, PDF Import, Digital Catalogues, Wishlist, WhatsApp Enquiry,
 * and the Smart Material Calculator.
 */
export const FEATURE_FLAGS = {
  aiRoomVisualizer: false,
  studio3DInterior: false,
  advancedBilling: false,
  crm: false,
  customerLedger: false,
  inventoryAndProcurement: false,
  onlinePayments: false,
} as const;

export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;

export function isFeatureEnabled(flag: FeatureFlagKey): boolean {
  return FEATURE_FLAGS[flag];
}
