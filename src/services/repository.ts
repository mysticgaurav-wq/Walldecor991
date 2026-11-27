import {
  DEFAULT_ADMIN_SETTINGS,
  SEED_BRANDS,
  SEED_CATEGORIES,
  SEED_COLLECTIONS,
  SEED_COMBINATIONS,
  SEED_CUSTOMERS,
  SEED_ORDERS,
  SEED_PRODUCTS,
  SEED_PROJECTS,
  SEED_QUOTATIONS,
  SEED_SUBCATEGORIES,
} from '../data/seedData';
import {
  AdminSettings,
  Brand,
  CartItem,
  Category,
  Collection,
  CustomerRecord,
  DesignCombination,
  Language,
  OrderEnquiry,
  Product,
  Quotation,
  SavedProject,
  Subcategory,
} from '../types';

/**
 * Decoupled Data Access Layer for WALLDECOR99.
 * Currently backed by browser localStorage with deterministic sample data.
 * Designed so every method maps 1:1 to Cloud Firestore collections and
 * Firebase Storage/Auth when backend integration is enabled.
 */
export interface StorageCollectionsSchema {
  products: 'products';
  categories: 'categories';
  subcategories: 'subcategories';
  brands: 'brands';
  collections: 'collections';
  combinations: 'design_combinations';
  quotations: 'quotations';
  projects: 'customer_projects';
  customers: 'customers';
  orders: 'orders_enquiries';
  settings: 'app_settings';
}

export const FIRESTORE_COLLECTIONS: StorageCollectionsSchema = {
  products: 'products',
  categories: 'categories',
  subcategories: 'subcategories',
  brands: 'brands',
  collections: 'collections',
  combinations: 'design_combinations',
  quotations: 'quotations',
  projects: 'customer_projects',
  customers: 'customers',
  orders: 'orders_enquiries',
  settings: 'app_settings',
};

const STORAGE_PREFIX = 'walldecor99_v1_';

function readKey<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeKey<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Storage quota exceeded or restricted browsing mode
  }
}

export interface StoreSnapshot {
  products: Product[];
  categories: Category[];
  subcategories: Subcategory[];
  brands: Brand[];
  collections: Collection[];
  combinations: DesignCombination[];
  wishlistIds: string[];
  recentlyViewedIds: string[];
  selectedLocation: string;
  cart: CartItem[];
  quotations: Quotation[];
  projects: SavedProject[];
  customers: CustomerRecord[];
  orders: OrderEnquiry[];
  settings: AdminSettings;
  language: Language;
}

function hydrateProducts(stored: Product[]): Product[] {
  const seedMap = new Map(SEED_PRODUCTS.map((p) => [p.id, p]));
  const enriched = stored.map((item) => {
    const seed = seedMap.get(item.id);
    if (!seed) return item;
    return {
      ...item,
      rooms: item.rooms && item.rooms.length > 0 ? item.rooms : seed.rooms,
      styleTags: item.styleTags && item.styleTags.length > 0 ? item.styleTags : seed.styleTags,
      trending: item.trending ?? seed.trending,
    };
  });
  // Ensure new Artificial Plants seed items appear for upgraded sessions
  const existingIds = new Set(enriched.map((p) => p.id));
  for (const seedProd of SEED_PRODUCTS) {
    if (seedProd.categoryId === 'artificial-plants' && !existingIds.has(seedProd.id)) {
      enriched.push(seedProd);
    }
  }
  return enriched;
}

function hydrateCategories(stored: Category[]): Category[] {
  const seedMap = new Map(SEED_CATEGORIES.map((c) => [c.id, c]));
  const hasArtificialPlants = stored.some((c) => c.id === 'artificial-plants');
  const upgraded = stored
    .filter((c) => c.id !== 'all-products')
    .map((c) => {
      const seed = seedMap.get(c.id);
      if (!seed) return c;
      return {
        ...c,
        name: seed.name,
        nameHi: seed.nameHi,
        iconImage: seed.iconImage,
        sortOrder: seed.sortOrder,
      };
    });
  if (!hasArtificialPlants) {
    const plantsSeed = seedMap.get('artificial-plants');
    if (plantsSeed) upgraded.push(plantsSeed);
  }
  return upgraded.sort((a, b) => a.sortOrder - b.sortOrder);
}

export const CatalogueRepository = {
  loadAll(): StoreSnapshot {
    const rawProducts = readKey<Product[]>('products', SEED_PRODUCTS);
    const rawCategories = readKey<Category[]>('categories', SEED_CATEGORIES);
    return {
      products: hydrateProducts(rawProducts),
      categories: hydrateCategories(rawCategories),
      subcategories: readKey<Subcategory[]>('subcategories', SEED_SUBCATEGORIES),
      brands: readKey<Brand[]>('brands', SEED_BRANDS),
      collections: readKey<Collection[]>('collections', SEED_COLLECTIONS),
      combinations: readKey<DesignCombination[]>('combinations', SEED_COMBINATIONS),
      wishlistIds: readKey<string[]>('wishlist', ['prod-101', 'prod-601']),
      recentlyViewedIds: readKey<string[]>('recently_viewed', ['prod-101', 'prod-201', 'prod-601', 'prod-851']),
      selectedLocation: readKey<string>('location', 'New Delhi'),
      cart: readKey<CartItem[]>('cart', []),
      quotations: readKey<Quotation[]>('quotations', SEED_QUOTATIONS),
      projects: readKey<SavedProject[]>('projects', SEED_PROJECTS),
      customers: readKey<CustomerRecord[]>('customers', SEED_CUSTOMERS),
      orders: readKey<OrderEnquiry[]>('orders', SEED_ORDERS),
      settings: readKey<AdminSettings>('settings', DEFAULT_ADMIN_SETTINGS),
      language: readKey<Language>('language', 'en'),
    };
  },

  saveProducts(products: Product[]) {
    writeKey('products', products);
  },

  saveCategories(categories: Category[]) {
    writeKey('categories', categories);
  },

  saveSubcategories(subcategories: Subcategory[]) {
    writeKey('subcategories', subcategories);
  },

  saveBrands(brands: Brand[]) {
    writeKey('brands', brands);
  },

  saveCollections(collections: Collection[]) {
    writeKey('collections', collections);
  },

  saveWishlist(ids: string[]) {
    writeKey('wishlist', ids);
  },

  saveRecentlyViewed(ids: string[]) {
    writeKey('recently_viewed', ids);
  },

  saveLocation(location: string) {
    writeKey('location', location);
  },

  saveCart(cart: CartItem[]) {
    writeKey('cart', cart);
  },

  saveQuotations(quotations: Quotation[]) {
    writeKey('quotations', quotations);
  },

  saveProjects(projects: SavedProject[]) {
    writeKey('projects', projects);
  },

  saveCustomers(customers: CustomerRecord[]) {
    writeKey('customers', customers);
  },

  saveOrders(orders: OrderEnquiry[]) {
    writeKey('orders', orders);
  },

  saveSettings(settings: AdminSettings) {
    writeKey('settings', settings);
  },

  saveLanguage(language: Language) {
    writeKey('language', language);
  },

  resetAllToSample(): StoreSnapshot {
    if (typeof window !== 'undefined') {
      const keys = Object.keys(window.localStorage);
      for (const k of keys) {
        if (k.startsWith(STORAGE_PREFIX)) {
          window.localStorage.removeItem(k);
        }
      }
    }
    return this.loadAll();
  },
};
