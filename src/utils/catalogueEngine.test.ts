import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_CATEGORIES, SEED_PRODUCTS } from '../data/seedData';
import {
  buildSearchSuggestions,
  DEFAULT_FILTERS,
  filterAndPaginateProducts,
} from './catalogueEngine';

test('filters products by category accurately', () => {
  const res = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, categoryId: 'wall-panels' },
    SEED_CATEGORIES
  );
  assert.ok(res.totalItems >= 2);
  assert.ok(res.items.every((p) => p.categoryId === 'wall-panels'));
});

test('ranks exact product code search first', () => {
  const res = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, query: 'WD-UV-601' },
    SEED_CATEGORIES
  );
  assert.equal(res.totalItems, 1);
  assert.equal(res.items[0].code, 'WD-UV-601');
});

test('filters by price range and sorts ascending', () => {
  const res = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, minPrice: 100, maxPrice: 1500, sortBy: 'price-asc' },
    SEED_CATEGORIES
  );
  assert.ok(res.items.length > 0);
  for (let i = 1; i < res.items.length; i++) {
    assert.ok(res.items[i].price >= res.items[i - 1].price);
  }
  assert.ok(res.items.every((p) => p.price >= 100 && p.price <= 1500));
});

test('pagination splits results cleanly across pages', () => {
  const p1 = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, page: 1, pageSize: 5 },
    SEED_CATEGORIES
  );
  const p2 = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, page: 2, pageSize: 5 },
    SEED_CATEGORIES
  );
  assert.equal(p1.items.length, 5);
  assert.ok(p1.totalPages >= 3);
  assert.notEqual(p1.items[0].id, p2.items[0].id);
});

test('builds relevant suggestions for colour, category, and product matches', () => {
  const suggestions = buildSearchSuggestions('marble', SEED_PRODUCTS, SEED_CATEGORIES);
  assert.ok(suggestions.length > 0);
  assert.ok(suggestions.some((s) => s.type === 'category' || s.type === 'product'));
});

test('filters products accurately by room collection', () => {
  const res = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, room: 'Kitchen' },
    SEED_CATEGORIES
  );
  assert.ok(res.totalItems >= 1);
  assert.ok(res.items.every((p) => (p.rooms ?? []).includes('Kitchen')));
});

test('filters products accurately by material or style tag', () => {
  const res = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, styleTag: 'Marble' },
    SEED_CATEGORIES
  );
  assert.ok(res.totalItems >= 2);
  assert.ok(res.items.every((p) => (p.styleTags ?? []).includes('Marble')));
});

test('includes Artificial Plants category with populated products', () => {
  const res = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, categoryId: 'artificial-plants' },
    SEED_CATEGORIES
  );
  assert.ok(res.totalItems >= 2);
  assert.ok(res.items.every((p) => p.categoryId === 'artificial-plants'));
});

test('includes all 56 extracted FERROLI wallpapers with unique codes and searchability', () => {
  const ferroli = SEED_PRODUCTS.filter((p) => p.brand === 'FERROLI');
  assert.equal(ferroli.length, 56);
  assert.equal(new Set(ferroli.map((p) => p.id)).size, 56);
  assert.equal(new Set(ferroli.map((p) => p.code)).size, 56);
  assert.ok(ferroli.every((p) => p.categoryId === 'wallpaper'));
  assert.ok(ferroli.every((p) => p.images[0].startsWith('/images/ferroli/')));
  assert.ok(ferroli.every((p) => p.images.length === 2));

  const codeMatch = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, query: 'HTK-3035' },
    SEED_CATEGORIES
  );
  assert.equal(codeMatch.totalItems, 1);
  assert.equal(codeMatch.items[0].code, 'HTK-3035');

  const floralMatch = filterAndPaginateProducts(
    SEED_PRODUCTS,
    { ...DEFAULT_FILTERS, query: 'HTK-3045' },
    SEED_CATEGORIES
  );
  assert.equal(floralMatch.totalItems, 1);
  assert.equal(floralMatch.items[0].brand, 'FERROLI');
});

