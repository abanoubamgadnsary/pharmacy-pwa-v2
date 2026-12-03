import type { DrugCatalog } from "../db";

/** A real catalog has tens of thousands of rows; fewer means we got an error page or junk. */
export const MIN_CATALOG_RECORDS = 1000;

/** The raw GitHub file contains control characters inside strings; escape them. */
export function sanitizeJsonText(text: string): string {
  let inString = false;
  let escaped = false;
  let result = "";
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (!inString) { result += char; if (char === '"') inString = true; continue; }
    if (escaped)   { result += char; escaped = false; continue; }
    if (char === "\\") { result += char; escaped = true; continue; }
    if (char === '"')  { result += char; inString = false; continue; }
    const code = char.charCodeAt(0);
    if (code === 10) { result += "\\n"; continue; }
    if (code === 13) { result += "\\r"; continue; }
    if (code === 9)  { result += "\\t"; continue; }
    if (code < 32)   { result += `\\u${code.toString(16).padStart(4, "0")}`; continue; }
    result += char;
  }
  return result;
}

const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;

/**
 * Bytes -> text. Gzip is detected by its magic bytes rather than by file name or
 * headers, so it also works when a host already decompressed the file in transit.
 */
export async function decodeCatalogBytes(bytes: Uint8Array): Promise<string> {
  if (!isGzip(bytes)) return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot decompress the built-in catalog");
  }
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

function cleanPrice(v: unknown): number {
  const n = parseFloat((v ?? "0").toString().replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n > 50_000) return 0; // hospital drugs / data errors: cashier enters the price manually
  return n;
}

const str = (v: unknown) => (v ?? "").toString().trim();

/** Maps both our compact format and the raw eg-drugs format to DrugCatalog rows. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapCatalogRecords(raw: any[]): DrugCatalog[] {
  return raw.map((r) => ({
    commercial_name_en: str(r.commercial_name_en ?? r.name_en ?? r.name),
    commercial_name_ar: str(r.commercial_name_ar ?? r.name_ar ?? r.arabic),
    scientific_composition: str(r.scientific_composition ?? r.active_ingredient ?? r.active),
    manufacturer: str(r.manufacturer ?? r.company),
    drug_class: str(r.drug_class ?? r.category),
    route: str(r.route),
    price_egp: cleanPrice(r.price_egp ?? r.price),
    barcode: str(r.barcode),
  }));
}

export async function parseCatalogBytes(bytes: Uint8Array): Promise<DrugCatalog[]> {
  const text = await decodeCatalogBytes(bytes);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = JSON.parse(sanitizeJsonText(text)); // slower path, only for the raw GitHub file
  }
  if (!Array.isArray(raw) || raw.length < MIN_CATALOG_RECORDS) {
    throw new Error("Catalog file is empty or invalid");
  }
  return mapCatalogRecords(raw);
}
