#!/usr/bin/env node
/**
 * Builds the catalog that ships INSIDE the app (public/catalog/catalog-<version>.bin).
 *
 *   npm run build:catalog                 # reads ./eg_drugs.json
 *   npm run build:catalog -- path/to.json # custom source
 *
 * The output is a gzip-compressed JSON array holding only the fields the app uses.
 * The version comes from CATALOG_VERSION in src/services/catalogLoader.ts, so
 * bumping that constant and re-running this script ships (and forces a reload of)
 * a new catalog.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.resolve(__dirname, '..');
const source = path.resolve(process.argv[2] || path.join(root, 'eg_drugs.json'));

const loaderSrc = fs.readFileSync(path.join(root, 'src/services/catalogLoader.ts'), 'utf8');
const version = /const CATALOG_VERSION\s*=\s*["']([^"']+)["']/.exec(loaderSrc)?.[1];
if (!version) throw new Error('CATALOG_VERSION not found in catalogLoader.ts');

// Same tolerant parsing the app uses for the raw GitHub file: it contains raw control
// characters inside strings, which strict JSON.parse rejects.
function sanitizeJsonText(text) {
  let inString = false, escaped = false, out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (!inString) { out += ch; if (ch === '"') inString = true; continue; }
    if (escaped) { out += ch; escaped = false; continue; }
    if (ch === '\\') { out += ch; escaped = true; continue; }
    if (ch === '"') { out += ch; inString = false; continue; }
    const code = ch.charCodeAt(0);
    if (code === 10) { out += '\\n'; continue; }
    if (code === 13) { out += '\\r'; continue; }
    if (code === 9) { out += '\\t'; continue; }
    if (code < 32) { out += `\\u${code.toString(16).padStart(4, '0')}`; continue; }
    out += ch;
  }
  return out;
}

const str = (v) => (v ?? '').toString().trim();
const price = (v) => {
  const n = parseFloat(str(v).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 && n <= 50000 ? n : 0; // >50k EGP = bad data
};

const raw = JSON.parse(sanitizeJsonText(fs.readFileSync(source, 'utf8')));
const records = raw
  .map((r) => ({
    commercial_name_en: str(r.commercial_name_en ?? r.name_en ?? r.name),
    commercial_name_ar: str(r.commercial_name_ar ?? r.name_ar ?? r.arabic),
    scientific_composition: str(r.scientific_composition ?? r.active_ingredient ?? r.active),
    manufacturer: str(r.manufacturer ?? r.company),
    drug_class: str(r.drug_class ?? r.category),
    route: str(r.route),
    price_egp: price(r.price_egp ?? r.price),
    barcode: str(r.barcode),
  }))
  .filter((r) => r.commercial_name_en || r.commercial_name_ar);

// Drop empty fields to keep the file small; the app fills the defaults back in.
const slim = records.map((r) =>
  Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '' && v !== 0)),
);

const json = JSON.stringify(slim);
const gz = zlib.gzipSync(Buffer.from(json), { level: 9 });

const outDir = path.join(root, 'public', 'catalog');
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) {
  if (/^catalog-.*\.bin$/.test(f)) fs.unlinkSync(path.join(outDir, f)); // keep only the current one
}
const outFile = path.join(outDir, `catalog-${version}.bin`);
fs.writeFileSync(outFile, gz);

const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
console.log(`source:   ${path.relative(root, source)} (${raw.length} rows)`);
console.log(`records:  ${records.length}`);
console.log(`json:     ${mb(json.length)}`);
console.log(`gzip:     ${mb(gz.length)} -> ${path.relative(root, outFile)}`);
