import { AvailabilityStatus, Category, Product } from '../types';

export type SortOption = 'featured' | 'price-asc' | 'price-desc' | 'name-asc' | 'newest';

export interface ProductFilterState {
  query: string;
  categoryId: string; // '' or 'all-products' means all
  subcategory: string;
  room: string;
  styleTag: string;
  color: string;
  design: string;
  material: string;
  brand: string;
  collection: string;
  minPrice: number | null;
  maxPrice: number | null;
  availability: AvailabilityStatus | '';
  sortBy: SortOption;
  page: number;
  pageSize: number;
}

export const DEFAULT_FILTERS: ProductFilterState = {
  query: '',
  categoryId: 'all-products',
  subcategory: '',
  room: '',
  styleTag: '',
  color: '',
  design: '',
  material: '',
  brand: '',
  collection: '',
  minPrice: null,
  maxPrice: null,
  availability: '',
  sortBy: 'featured',
  page: 1,
  pageSize: 12,
};

export interface PaginatedResult<T> {
  items: T[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
}

export interface SearchSuggestion {
  type: 'product' | 'category' | 'material' | 'color';
  label: string;
  sublabel: string;
  value: string;
  productId?: string;
  categoryId?: string;
}

export function scoreProductSearch(product: Product, rawQuery: string, categoryName = ''): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;

  const tokens = q.split(/\s+/).filter(Boolean);
  let totalScore = 0;

  for (const token of tokens) {
    let tokenScore = 0;
    const code = product.code.toLowerCase();
    const name = product.name.toLowerCase();
    const nameHi = product.nameHi.toLowerCase();
    const material = product.material.toLowerCase();
    const design = product.design.toLowerCase();
    const subcategory = product.subcategory.toLowerCase();
    const brand = product.brand.toLowerCase();
    const collection = product.collection.toLowerCase();
    const cat = categoryName.toLowerCase();
    const colorMatch = product.colors.some((c) => c.name.toLowerCase().includes(token));
    const roomMatch = (product.rooms ?? []).some((r) => r.toLowerCase().includes(token));
    const styleMatch = (product.styleTags ?? []).some((s) => s.toLowerCase().includes(token));

    if (code === token) tokenScore += 100;
    else if (code.includes(token)) tokenScore += 75;

    if (name.startsWith(token)) tokenScore += 60;
    else if (name.includes(token) || nameHi.includes(token)) tokenScore += 45;

    if (cat.includes(token)) tokenScore += 35;
    if (subcategory.includes(token)) tokenScore += 30;
    if (material.includes(token)) tokenScore += 30;
    if (colorMatch) tokenScore += 28;
    if (roomMatch) tokenScore += 24;
    if (styleMatch) tokenScore += 24;
    if (design.includes(token)) tokenScore += 22;
    if (brand.includes(token) || collection.includes(token)) tokenScore += 20;

    if (tokenScore === 0) return 0; // All tokens must match across searchable fields
    totalScore += tokenScore;
  }

  return totalScore;
}

export function filterAndPaginateProducts(
  products: Product[],
  filters: ProductFilterState,
  categories: Category[] = []
): PaginatedResult<Product> {
  const categoryNameMap = new Map(categories.map((c) => [c.id, `${c.name} ${c.nameHi}`]));

  const scored: { product: Product; score: number }[] = [];

  for (const product of products) {
    if (filters.categoryId && filters.categoryId !== 'all-products' && product.categoryId !== filters.categoryId) {
      continue;
    }
    if (filters.subcategory && product.subcategory !== filters.subcategory) {
      continue;
    }
    if (
      filters.room &&
      !(product.rooms ?? []).some((r) => r.toLowerCase() === filters.room.toLowerCase())
    ) {
      continue;
    }
    if (
      filters.styleTag &&
      !(product.styleTags ?? []).some((s) => s.toLowerCase() === filters.styleTag.toLowerCase())
    ) {
      continue;
    }
    if (filters.color && !product.colors.some((c) => c.name.toLowerCase().includes(filters.color.toLowerCase()))) {
      continue;
    }
    if (filters.design && product.design !== filters.design) {
      continue;
    }
    if (filters.material && product.material !== filters.material) {
      continue;
    }
    if (filters.brand && product.brand !== filters.brand) {
      continue;
    }
    if (filters.collection && product.collection !== filters.collection) {
      continue;
    }
    if (filters.minPrice !== null && product.price < filters.minPrice) {
      continue;
    }
    if (filters.maxPrice !== null && product.price > filters.maxPrice) {
      continue;
    }
    if (filters.availability && product.availability !== filters.availability) {
      continue;
    }

    const catText = categoryNameMap.get(product.categoryId) ?? '';
    const score = scoreProductSearch(product, filters.query, catText);
    if (score > 0) {
      scored.push({ product, score });
    }
  }

  scored.sort((a, b) => {
    if (filters.query.trim() && b.score !== a.score) {
      return b.score - a.score;
    }
    switch (filters.sortBy) {
      case 'price-asc':
        return a.product.price - b.product.price;
      case 'price-desc':
        return b.product.price - a.product.price;
      case 'name-asc':
        return a.product.name.localeCompare(b.product.name);
      case 'newest':
        return b.product.createdAt.localeCompare(a.product.createdAt);
      case 'featured':
      default:
        if (a.product.featured !== b.product.featured) {
          return a.product.featured ? -1 : 1;
        }
        return b.product.createdAt.localeCompare(a.product.createdAt);
    }
  });

  const totalItems = scored.length;
  const pageSize = Math.max(1, filters.pageSize);
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(Math.max(1, filters.page), totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);
  const items = scored.slice(startIndex, endIndex).map((s) => s.product);

  return {
    items,
    totalItems,
    totalPages,
    currentPage,
    startIndex,
    endIndex,
  };
}

export function buildSearchSuggestions(
  query: string,
  products: Product[],
  categories: Category[],
  limit = 7
): SearchSuggestion[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const suggestions: SearchSuggestion[] = [];
  const seen = new Set<string>();

  for (const cat of categories) {
    if (cat.id === 'all-products') continue;
    if (cat.name.toLowerCase().includes(q) || cat.nameHi.toLowerCase().includes(q)) {
      const key = `cat:${cat.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        suggestions.push({
          type: 'category',
          label: cat.name,
          sublabel: 'Category',
          value: cat.name,
          categoryId: cat.id,
        });
      }
    }
  }

  for (const prod of products) {
    const score = scoreProductSearch(prod, q);
    if (score > 0) {
      const key = `prod:${prod.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        suggestions.push({
          type: 'product',
          label: prod.name,
          sublabel: `${prod.code} · ${prod.material}`,
          value: prod.code,
          productId: prod.id,
        });
      }
    }
  }

  // Also offer distinct colour / material matches
  for (const prod of products) {
    for (const c of prod.colors) {
      if (c.name.toLowerCase().includes(q)) {
        const key = `color:${c.name.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          suggestions.push({
            type: 'color',
            label: c.name,
            sublabel: 'Colour',
            value: c.name,
          });
        }
      }
    }
  }

  return suggestions.slice(0, limit);
}

export function extractFacetOptions(products: Product[]) {
  const subcategories = new Set<string>();
  const rooms = new Set<string>();
  const styleTags = new Set<string>();
  const colors = new Set<string>();
  const designs = new Set<string>();
  const materials = new Set<string>();
  const brands = new Set<string>();
  const collections = new Set<string>();

  for (const p of products) {
    if (p.subcategory) subcategories.add(p.subcategory);
    for (const r of p.rooms ?? []) rooms.add(r);
    for (const st of p.styleTags ?? []) styleTags.add(st);
    if (p.design) designs.add(p.design);
    if (p.material) materials.add(p.material);
    if (p.brand) brands.add(p.brand);
    if (p.collection) collections.add(p.collection);
    for (const c of p.colors) {
      colors.add(c.name);
    }
  }

  return {
    subcategories: Array.from(subcategories).sort(),
    rooms: Array.from(rooms).sort(),
    styleTags: Array.from(styleTags).sort(),
    colors: Array.from(colors).sort(),
    designs: Array.from(designs).sort(),
    materials: Array.from(materials).sort(),
    brands: Array.from(brands).sort(),
    collections: Array.from(collections).sort(),
  };
}
