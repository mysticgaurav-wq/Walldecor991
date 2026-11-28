import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './config';
import {
  AuditActor,
  appendAuditLog,
  buildFirestoreProductPayload,
} from './firestoreService';
import { OperationType, handleFirestoreError } from './errorHandler';
import {
  DEFAULT_ADMIN_SETTINGS,
  SEED_BRANDS,
  SEED_CATEGORIES,
  SEED_COLLECTIONS,
  SEED_PRODUCTS,
  SEED_SUBCATEGORIES,
} from '../data/seedData';
import { ASSETS } from '../data/assets';
import { FERROLI_CATALOGUE_DOC } from '../data/ferroliWallpapers';
import { Banner, CatalogueDocument, MigrationResult } from '../types';

export const SEED_BANNERS: Banner[] = [
  {
    id: 'banner-living-1',
    eyebrow: '2026 ARCHITECTURAL SURFACES',
    headline: 'Transform Your Space',
    sub: 'Wallpapers · Fluted Panels · Herringbone Flooring',
    image: ASSETS.hero.livingRoom,
    targetCategory: 'wallpaper',
    sortOrder: 1,
    active: true,
    isDemoData: true,
  },
  {
    id: 'banner-panels-2',
    eyebrow: 'CALACATTA PRIVÉ EDITION',
    headline: 'Seamless Stone Elegance',
    sub: 'UV Marble Sheets · Motorized Blinds · Crown Cornices',
    image: ASSETS.hero.diningMarble,
    targetCategory: 'uv-marble-sheets',
    sortOrder: 2,
    active: true,
    isDemoData: true,
  },
  {
    id: 'banner-flooring-3',
    eyebrow: 'BESPOKE CANVAS MURALS',
    headline: 'Quiet Luxury Bedrooms',
    sub: 'Custom Wall Murals · Acoustic Oak Slats',
    image: ASSETS.hero.bedroomMural,
    targetCategory: 'customized-wallpaper',
    sortOrder: 3,
    active: true,
    isDemoData: true,
  },
];

export const SEED_CATALOGUES: CatalogueDocument[] = [
  FERROLI_CATALOGUE_DOC,
  {
    id: 'catdoc-wallpaper-2026',
    title: 'Atelier Milano — Silk & Botanical Wallcoverings 2026',
    categoryId: 'wallpaper',
    collectionName: 'Ivory Heritage 2026',
    coverImage: ASSETS.studio.wallpaper,
    pageCount: 48,
    status: 'active',
    published: true,
    isDemoData: true,
  },
  {
    id: 'catdoc-panels-2026',
    title: 'Nordik Timber — Acoustic Fluted Louvers & Slats',
    categoryId: 'wall-panels',
    collectionName: 'Nordic Warmth',
    coverImage: ASSETS.studio.marblePanel,
    pageCount: 36,
    status: 'active',
    published: true,
    isDemoData: true,
  },
  {
    id: 'catdoc-marble-2026',
    title: 'Verdant Studio — Green Walls & Balcony Surfaces',
    categoryId: 'artificial-plants-green-walls',
    collectionName: 'Botanical Retreat',
    coverImage: ASSETS.studio.greenBalcony,
    pageCount: 28,
    status: 'active',
    published: true,
    isDemoData: true,
  },
];

export function buildCatalogueMigrationPayload(
  catDoc: CatalogueDocument
): Record<string, unknown> {
  const validStatus: 'draft' | 'active' | 'archived' =
    catDoc.status === 'draft' || catDoc.status === 'active' || catDoc.status === 'archived'
      ? catDoc.status
      : catDoc.published
        ? 'active'
        : 'draft';

  return {
    id: catDoc.id,
    title: catDoc.title,
    categoryId: catDoc.categoryId || '',
    brand: catDoc.brand || '',
    collectionName: catDoc.collectionName || '',
    coverImage: catDoc.coverImage || '',
    pdfUrl: catDoc.pdfUrl || '',
    pageCount: catDoc.pageCount || 24,
    productCount: catDoc.productCount || 0,
    status: validStatus,
    published: Boolean(catDoc.published),
    isDemoData: catDoc.isDemoData ?? true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

async function writeIfMissing(
  collectionName: string,
  docId: string,
  payload: Record<string, unknown>
): Promise<'seeded' | 'skipped'> {
  const path = `${collectionName}/${docId}`;
  const ref = doc(db, collectionName, docId);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  if (snap.exists()) {
    return 'skipped';
  }
  try {
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
  return 'seeded';
}

/**
 * Controlled, repeatable, idempotent sample data migration into Cloud Firestore.
 * - Uses stable deterministic document IDs so re-running never creates duplicate SKUs.
 * - Checks existence before writing so production edits are NEVER overwritten.
 * - Preserves all 12 custom 3D photorealistic category icon paths.
 * - Marks seeded documents with isDemoData: true for safe auditing.
 * - Never deletes any documents automatically.
 */
export async function migrateSampleCatalogueToFirestore(
  actor: AuditActor,
  onStatus?: (message: string) => void
): Promise<MigrationResult> {
  let categoriesSeeded = 0;
  let subcategoriesSeeded = 0;
  let brandsSeeded = 0;
  let collectionsSeeded = 0;
  let productsSeeded = 0;
  let bannersSeeded = 0;
  let cataloguesSeeded = 0;
  let settingsSeeded = false;
  let skippedExisting = 0;

  try {
    onStatus?.('Migrating 12 interior categories (preserving 3D icons)...');
    for (const cat of SEED_CATEGORIES) {
      const res = await writeIfMissing('categories', cat.id, {
        id: cat.id,
        slug: cat.slug,
        name: cat.name,
        nameHi: cat.nameHi,
        shortDesc: cat.shortDesc,
        iconImage: cat.iconImage,
        sortOrder: cat.sortOrder,
        isDemoData: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (res === 'seeded') categoriesSeeded++;
      else skippedExisting++;
    }

    onStatus?.('Migrating subcategories, brands & collections...');
    for (const sub of SEED_SUBCATEGORIES) {
      const res = await writeIfMissing('subcategories', sub.id, {
        id: sub.id,
        categoryId: sub.categoryId,
        name: sub.name,
        isDemoData: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (res === 'seeded') subcategoriesSeeded++;
      else skippedExisting++;
    }

    for (const brand of SEED_BRANDS) {
      const res = await writeIfMissing('brands', brand.id, {
        id: brand.id,
        name: brand.name,
        origin: brand.origin,
        specialty: brand.specialty,
        isDemoData: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (res === 'seeded') brandsSeeded++;
      else skippedExisting++;
    }

    for (const col of SEED_COLLECTIONS) {
      const res = await writeIfMissing('collections', col.id, {
        id: col.id,
        name: col.name,
        season: col.season,
        description: col.description,
        coverImage: col.coverImage,
        isDemoData: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (res === 'seeded') collectionsSeeded++;
      else skippedExisting++;
    }

    onStatus?.(`Migrating ${SEED_PRODUCTS.length} sample products with search tokens...`);
    for (const prod of SEED_PRODUCTS) {
      const payload = buildFirestoreProductPayload(
        {
          ...prod,
          published: true,
          archived: false,
          isDemoData: prod.isDemoData ?? true,
        },
        true
      );
      const res = await writeIfMissing('products', prod.id, payload);
      if (res === 'seeded') productsSeeded++;
      else skippedExisting++;
    }

    onStatus?.('Migrating hero banners, digital catalogues & public settings...');
    for (const banner of SEED_BANNERS) {
      const res = await writeIfMissing('banners', banner.id, {
        id: banner.id,
        eyebrow: banner.eyebrow || '',
        headline: banner.headline,
        sub: banner.sub || '',
        image: banner.image,
        targetCategory: banner.targetCategory || 'all-products',
        sortOrder: banner.sortOrder,
        active: banner.active,
        isDemoData: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (res === 'seeded') bannersSeeded++;
      else skippedExisting++;
    }

    for (const catDoc of SEED_CATALOGUES) {
      const res = await writeIfMissing(
        'catalogues',
        catDoc.id,
        buildCatalogueMigrationPayload(catDoc)
      );
      if (res === 'seeded') cataloguesSeeded++;
      else skippedExisting++;
    }

    const settingsRes = await writeIfMissing('appSettings', 'public', {
      brandName: DEFAULT_ADMIN_SETTINGS.brandName,
      tagline: DEFAULT_ADMIN_SETTINGS.tagline,
      whatsappNumber: DEFAULT_ADMIN_SETTINGS.whatsappNumber,
      supportEmail: DEFAULT_ADMIN_SETTINGS.supportEmail,
      defaultGstPercent: DEFAULT_ADMIN_SETTINGS.defaultGstPercent,
      defaultInstallationPercent: DEFAULT_ADMIN_SETTINGS.defaultInstallationPercent,
      currencySymbol: DEFAULT_ADMIN_SETTINGS.currencySymbol,
      showSampleDataBanner: false,
      updatedAt: serverTimestamp(),
    });
    settingsSeeded = settingsRes === 'seeded';
    if (!settingsSeeded) skippedExisting++;

    await appendAuditLog(
      actor,
      'migration.sample_catalogue',
      'system',
      'seed-migration',
      `Seeded ${productsSeeded} products, ${categoriesSeeded} categories, ${bannersSeeded} banners (skipped ${skippedExisting} existing docs).`
    );

    return {
      categoriesSeeded,
      subcategoriesSeeded,
      brandsSeeded,
      collectionsSeeded,
      productsSeeded,
      bannersSeeded,
      cataloguesSeeded,
      settingsSeeded,
      skippedExisting,
      completedAt: new Date().toISOString(),
    };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Firestore Error:')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, 'migration');
  }
}
