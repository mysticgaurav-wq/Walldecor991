import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  where,
  QueryConstraint,
} from 'firebase/firestore';
import { db } from './config';
import { OperationType, handleFirestoreError } from './errorHandler';
import { Product } from '../types';

export interface SearchQueryOptions {
  term: string;
  categoryId?: string;
  pageSize?: number;
}

export interface SearchResult {
  items: Product[];
  engine: 'firestore-prefix-and-keywords' | 'algolia' | 'typesense' | 'meilisearch';
  note: string;
}

/**
 * Clean abstraction layer for catalogue search.
 * Cloud Firestore does not provide native full-text fuzzy search across 10,000+ SKUs.
 * This adapter executes normalized SKU/name prefix and keyword-token queries in Firestore today
 * while letting WALLDECOR99 plug in Algolia, Typesense, or Meilisearch later without changing UI code.
 */
export interface CatalogueSearchAdapter {
  readonly engineName: SearchResult['engine'];
  searchProducts(options: SearchQueryOptions): Promise<SearchResult>;
}

function mapDocToProduct(id: string, data: Record<string, unknown>): Product {
  return {
    id,
    code: String(data.code || ''),
    skuLower: typeof data.skuLower === 'string' ? data.skuLower : undefined,
    name: String(data.name || ''),
    nameLower: typeof data.nameLower === 'string' ? data.nameLower : undefined,
    nameHi: String(data.nameHi || data.name || ''),
    categoryId: String(data.categoryId || ''),
    subcategoryId: typeof data.subcategoryId === 'string' ? data.subcategoryId : undefined,
    subcategory: String(data.subcategory || ''),
    brand: String(data.brand || ''),
    collection: String(data.collection || ''),
    catalogueName: typeof data.catalogueName === 'string' ? data.catalogueName : undefined,
    material: String(data.material || ''),
    color: typeof data.color === 'string' ? data.color : undefined,
    design: String(data.design || ''),
    texture: typeof data.texture === 'string' ? data.texture : undefined,
    style: typeof data.style === 'string' ? data.style : undefined,
    price: Number(data.price || 0),
    mrp: typeof data.mrp === 'number' ? data.mrp : undefined,
    discountPercent: typeof data.discountPercent === 'number' ? data.discountPercent : undefined,
    unit: (data.unit as Product['unit']) || 'per roll',
    coverageSqFt: Number(data.coverageSqFt || 1),
    width: typeof data.width === 'string' ? data.width : undefined,
    height: typeof data.height === 'string' ? data.height : undefined,
    thickness: typeof data.thickness === 'string' ? data.thickness : undefined,
    dimensions: String(data.dimensions || ''),
    finish: String(data.finish || ''),
    colors: Array.isArray(data.colors) ? (data.colors as Product['colors']) : [],
    availability: (data.availability as Product['availability']) || 'In Stock',
    featured: Boolean(data.featured),
    trending: Boolean(data.trending),
    isNew: Boolean(data.isNew),
    published: data.published !== false,
    archived: Boolean(data.archived),
    isDemoData: Boolean(data.isDemoData),
    rooms: Array.isArray(data.rooms) ? data.rooms.map(String) : [],
    styleTags: Array.isArray(data.styleTags) ? data.styleTags.map(String) : [],
    description: String(data.description || ''),
    installationInfo: String(data.installationInfo || ''),
    mainImage: typeof data.mainImage === 'string' ? data.mainImage : undefined,
    images: Array.isArray(data.images) ? data.images.map(String) : [],
    thumbnailImage: typeof data.thumbnailImage === 'string' ? data.thumbnailImage : undefined,
    visualizerTextureImage:
      typeof data.visualizerTextureImage === 'string' ? data.visualizerTextureImage : undefined,
    searchKeywords: Array.isArray(data.searchKeywords) ? data.searchKeywords.map(String) : [],
    attributes:
      data.attributes && typeof data.attributes === 'object'
        ? (data.attributes as Record<string, string | number | boolean>)
        : undefined,
    createdAt:
      typeof data.createdAt === 'string'
        ? data.createdAt
        : (data.createdAt as { toDate?: () => Date })?.toDate?.()?.toISOString().slice(0, 10) ||
          new Date().toISOString().slice(0, 10),
    updatedAt:
      typeof data.updatedAt === 'string'
        ? data.updatedAt
        : (data.updatedAt as { toDate?: () => Date })?.toDate?.()?.toISOString().slice(0, 10),
  };
}

export class FirestoreSearchAdapter implements CatalogueSearchAdapter {
  readonly engineName = 'firestore-prefix-and-keywords' as const;

  async searchProducts(options: SearchQueryOptions): Promise<SearchResult> {
    const normalized = options.term.trim().toLowerCase();
    const maxItems = Math.min(options.pageSize || 24, 50);
    if (!normalized) {
      return {
        items: [],
        engine: this.engineName,
        note: 'Empty query',
      };
    }

    const baseConstraints: QueryConstraint[] = [
      where('published', '==', true),
      where('archived', '==', false),
    ];
    if (options.categoryId && options.categoryId !== 'all-products') {
      baseConstraints.push(where('categoryId', '==', options.categoryId));
    }

    const dedup = new Map<string, Product>();

    try {
      // 1. Keyword token match (array-contains on searchKeywords)
      const primaryToken = normalized.split(/\s+/)[0];
      const keywordQuery = query(
        collection(db, 'products'),
        ...baseConstraints,
        where('searchKeywords', 'array-contains', primaryToken),
        limit(maxItems)
      );
      const keywordSnap = await getDocs(keywordQuery);
      keywordSnap.forEach((docSnap) => {
        dedup.set(docSnap.id, mapDocToProduct(docSnap.id, docSnap.data() as Record<string, unknown>));
      });

      // 2. SKU prefix search (if looks like SKU or few keyword hits)
      if (dedup.size < maxItems) {
        const skuQuery = query(
          collection(db, 'products'),
          where('published', '==', true),
          where('archived', '==', false),
          where('skuLower', '>=', normalized),
          where('skuLower', '<=', `${normalized}\uf8ff`),
          orderBy('skuLower', 'asc'),
          limit(12)
        );
        const skuSnap = await getDocs(skuQuery);
        skuSnap.forEach((docSnap) => {
          const prod = mapDocToProduct(docSnap.id, docSnap.data() as Record<string, unknown>);
          if (!options.categoryId || options.categoryId === 'all-products' || prod.categoryId === options.categoryId) {
            dedup.set(docSnap.id, prod);
          }
        });
      }

      // 3. Name prefix search
      if (dedup.size < maxItems) {
        const nameQuery = query(
          collection(db, 'products'),
          where('published', '==', true),
          where('archived', '==', false),
          where('nameLower', '>=', normalized),
          where('nameLower', '<=', `${normalized}\uf8ff`),
          orderBy('nameLower', 'asc'),
          limit(12)
        );
        const nameSnap = await getDocs(nameQuery);
        nameSnap.forEach((docSnap) => {
          const prod = mapDocToProduct(docSnap.id, docSnap.data() as Record<string, unknown>);
          if (!options.categoryId || options.categoryId === 'all-products' || prod.categoryId === options.categoryId) {
            dedup.set(docSnap.id, prod);
          }
        });
      }

      return {
        items: Array.from(dedup.values()).slice(0, maxItems),
        engine: this.engineName,
        note: 'Indexed Firestore prefix & keyword search (pluggable adapter ready for Algolia/Typesense/Meilisearch).',
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'products');
    }
  }
}

export const defaultSearchAdapter: CatalogueSearchAdapter = new FirestoreSearchAdapter();
