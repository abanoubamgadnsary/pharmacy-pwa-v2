import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { MIN_CATALOG_RECORDS, parseCatalogBytes } from './catalogParse';

const enc = (s: string) => new TextEncoder().encode(s);
const many = (make: (i: number) => object) =>
  Array.from({ length: MIN_CATALOG_RECORDS + 5 }, (_, i) => make(i));

describe('parseCatalogBytes', () => {
  const rows = many((i) => ({
    commercial_name_en: `Drug ${i}`,
    commercial_name_ar: 'دواء',
    manufacturer: 'Co',
    price_egp: 12.5,
    barcode: `62${i}`,
  }));

  it('reads a gzip-compressed catalog', async () => {
    const out = await parseCatalogBytes(gzipSync(Buffer.from(JSON.stringify(rows))));
    expect(out).toHaveLength(rows.length);
    expect(out[3]).toMatchObject({ commercial_name_en: 'Drug 3', price_egp: 12.5, barcode: '623' });
    expect(out[3].route).toBe(''); // missing fields get defaults
  });

  it('also reads plain JSON (host already decompressed it)', async () => {
    const out = await parseCatalogBytes(enc(JSON.stringify(rows)));
    expect(out).toHaveLength(rows.length);
  });

  it('maps the raw eg-drugs format and tolerates control characters', async () => {
    const raw = many((i) => ({ name: `Raw ${i}`, arabic: 'ع', active: 'X', company: 'C', price: '40.00.', barcode: `${i}` }));
    const text = JSON.stringify(raw).replace('"Raw 0"', '"Raw\n0"'); // raw newline inside a string = invalid JSON
    const out = await parseCatalogBytes(enc(text));
    expect(out[0].commercial_name_en).toBe('Raw\n0');
    expect(out[1].price_egp).toBe(40); // "40.00." -> 40
  });

  it('zeroes absurd prices (data errors)', async () => {
    const out = await parseCatalogBytes(enc(JSON.stringify(many(() => ({ name: 'X', price: 90000 })))));
    expect(out[0].price_egp).toBe(0);
  });

  it('rejects an HTML error page or a tiny file', async () => {
    await expect(parseCatalogBytes(enc('<!doctype html><html></html>'))).rejects.toThrow();
    await expect(parseCatalogBytes(enc('[{"name":"a"}]'))).rejects.toThrow('empty or invalid');
  });
});

describe('catalog bundled with the app', () => {
  it('ships a file that matches CATALOG_VERSION and parses', async () => {
    const version = /const CATALOG_VERSION\s*=\s*["']([^"']+)["']/.exec(
      readFileSync(join(__dirname, 'catalogLoader.ts'), 'utf8'),
    )![1];
    const dir = join(__dirname, '../../public/catalog');
    expect(readdirSync(dir)).toContain(`catalog-${version}.bin`);

    const out = await parseCatalogBytes(readFileSync(join(dir, `catalog-${version}.bin`)));
    expect(out.length).toBeGreaterThan(20000);
    expect(out.find((d) => d.barcode === '6221000000010')?.commercial_name_en).toContain('one two three');
  });
});
