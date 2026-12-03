import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { db } from '../db';
import { loadCatalog, lookupCatalogByBarcode, isCatalogLoaded } from './catalogLoader';

const version = /const CATALOG_VERSION\s*=\s*["']([^"']+)["']/.exec(
  readFileSync(join(__dirname, 'catalogLoader.ts'), 'utf8'),
)![1];
const bundled = readFileSync(join(__dirname, `../../public/catalog/catalog-${version}.bin`));

const store: Record<string, string> = {};
const calls: string[] = [];

beforeEach(async () => {
  for (const k of Object.keys(store)) delete store[k];
  calls.length = 0;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  });
  await db.open();
  await db.catalog.clear();
});

afterEach(() => vi.unstubAllGlobals());

const stubFetch = (handler: (url: string) => Response) =>
  vi.stubGlobal('fetch', async (url: string) => { calls.push(url); return handler(url); });

const rawRows = Array.from({ length: 1200 }, (_, i) => ({
  name: `Remote ${i}`, arabic: 'ع', active: 'X', company: 'C', price: '10.00.', barcode: `R${i}`,
}));

describe('loadCatalog', () => {
  it('loads the catalog bundled with the app, without touching the network fallback', async () => {
    stubFetch(() => new Response(new Uint8Array(bundled)));

    await loadCatalog(() => {});

    expect(await db.catalog.count()).toBeGreaterThan(20000);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(`/catalog/catalog-${version}.bin`);
    expect(await isCatalogLoaded()).toBe(true);
    expect((await lookupCatalogByBarcode('6221000000010'))?.commercial_name_en).toContain('one two three');
  });

  it('falls back to the remote file when the bundled one is missing (SPA host returns HTML)', async () => {
    stubFetch((url) =>
      url.includes('/catalog/')
        ? new Response('<!doctype html><html></html>', { status: 200 })
        : new Response(JSON.stringify(rawRows)),
    );

    await loadCatalog(() => {});

    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('raw.githubusercontent.com');
    expect(await db.catalog.count()).toBe(1200);
  });

  it('keeps the existing catalog when everything fails', async () => {
    await db.catalog.add({
      commercial_name_en: 'Old', commercial_name_ar: '', scientific_composition: '',
      manufacturer: '', drug_class: '', route: '', price_egp: 1, barcode: 'OLD',
    });
    stubFetch(() => new Response('boom', { status: 500 }));

    const seen: string[] = [];
    await expect(loadCatalog((p) => seen.push(p.stage))).rejects.toThrow();

    expect(seen[seen.length - 1]).toBe('error');
    expect(await db.catalog.count()).toBe(1);
    expect(store['catalog_version']).toBeUndefined();
  });
});
