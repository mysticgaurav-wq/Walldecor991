import type { ProductMediaGallery } from '../types/index';

// Append only customer-facing photos. Never use original, texture or thumbnail as extra slides.
export function productGallery(images: string[], media?: ProductMediaGallery): string[] {
  const result = new Set(images.filter(Boolean));
  for (const ref of [media?.lifestyle, media?.preview, media?.closeup]) {
    if (typeof ref !== 'string') continue;
    const url = ref.trim();
    if (!/^(?:https:\/\/|\/(?!\/))/i.test(url) || /[\\\r\n\t]/.test(url)) continue;
    try {
      if (/private-(drafts|catalogues)\//i.test(decodeURIComponent(url))) continue;
    } catch { continue; }
    result.add(url);
  }
  return [...result].slice(0,10);
}
