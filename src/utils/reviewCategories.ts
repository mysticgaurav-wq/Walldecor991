// Store IDs stay intact for Firestore. Only Smart Review uses parser IDs.
export const reviewCategories = [
  'wallpaper', 'wall-panels', 'uv-marble-sheets', 'flooring', 'blinds',
  'glass-film', 'artificial-grass', 'green-walls', 'artificial-plants',
  'ceiling', 'customized-wallpaper', 'curtains', 'mosaic-tiles',
] as const;

export function reviewCategory(raw: unknown) {
  const id = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (id === 'artificial-plants-green-walls') return 'green-walls';
  return reviewCategories.find(value => value === id);
}
