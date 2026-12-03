import { db, DrugCatalog, readyDb } from "../db";
import { parseCatalogBytes } from "./catalogParse";

/** Remote fallback, only used if the catalog bundled with the app cannot be read. */
const REMOTE_CATALOG_URL =
  "https://raw.githubusercontent.com/mahmoudfalous/eg-drugs/main/data/eg_drugs.json";

const CATALOG_VERSION_KEY = "catalog_version";
// Bump this AND run `npm run build:catalog` to ship a new catalog with the app.
const CATALOG_VERSION = "2026-07";

/** Catalog bundled with the app (built by scripts/build-catalog.cjs, precached by the service worker). */
const LOCAL_CATALOG_URL = `${import.meta.env.BASE_URL}catalog/catalog-${CATALOG_VERSION}.bin`;

export type LoadProgress = {
  stage: "checking" | "downloading" | "saving" | "done" | "error";
  percent: number;
  message: string;
  messageAr: string;
};

type ProgressCallback = (p: LoadProgress) => void;

export async function isCatalogLoaded(): Promise<boolean> {
  if (localStorage.getItem(CATALOG_VERSION_KEY) !== CATALOG_VERSION) return false;
  await readyDb();
  return (await db.catalog.count()) > 0;
}

type Report = (percent: number, message: string, messageAr: string) => void;

/** Streams a URL into memory, reporting 15%–65% progress. */
async function fetchBytes(url: string, report: Report): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const total = Number(response.headers.get("content-length") ?? 0);
  if (!response.body) return new Uint8Array(await response.arrayBuffer());

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    const pct = total ? Math.round(15 + (received / total) * 50) : 40;
    report(pct, `Downloading… ${Math.round(received / 1024)} KB`, `جاري التحميل… ${Math.round(received / 1024)} كيلوبايت`);
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
  return merged;
}

/** Bundled catalog first (works offline); the remote file is only a fallback. */
async function readCatalogRecords(report: Report): Promise<DrugCatalog[]> {
  try {
    report(15, "Loading built-in drug database…", "جاري تحميل قاعدة الأدوية المدمجة…");
    const bytes = await fetchBytes(LOCAL_CATALOG_URL, report);
    report(68, "Parsing data…", "جاري معالجة البيانات…");
    return await parseCatalogBytes(bytes);
  } catch (localErr) {
    console.warn("[Catalog] Built-in catalog unavailable, trying remote:", localErr);
  }

  report(15, "Downloading Egyptian drug database…", "جاري تحميل قاعدة الأدوية المصرية…");
  const bytes = await fetchBytes(REMOTE_CATALOG_URL, report);
  report(68, "Parsing data…", "جاري معالجة البيانات…");
  return parseCatalogBytes(bytes);
}

export async function loadCatalog(onProgress: ProgressCallback): Promise<void> {
  try {
    await readyDb();

    onProgress({
      stage: "checking", percent: 5,
      message: "Checking catalog…",
      messageAr: "جاري التحقق من قاعدة البيانات…",
    });

    const records = await readCatalogRecords((percent, message, messageAr) =>
      onProgress({
        stage: percent >= 68 ? "saving" : "downloading",
        percent, message, messageAr,
      }),
    );

    onProgress({
      stage: "saving", percent: 72,
      message: "Saving catalog…",
      messageAr: "جاري حفظ البيانات…",
    });

    // One transaction: if saving fails half-way, the previous catalog is kept intact.
    const BATCH = 2000;
    await db.transaction("rw", db.catalog, async () => {
      await db.catalog.clear();
      for (let i = 0; i < records.length; i += BATCH) {
        await db.catalog.bulkAdd(records.slice(i, i + BATCH));
        const done = Math.min(i + BATCH, records.length);
        onProgress({
          stage: "saving", percent: Math.min(Math.round(72 + (done / records.length) * 25), 97),
          message:   `Saving… ${done.toLocaleString()} / ${records.length.toLocaleString()}`,
          messageAr: `جاري الحفظ… ${done.toLocaleString()} / ${records.length.toLocaleString()}`,
        });
      }
    });

    localStorage.setItem(CATALOG_VERSION_KEY, CATALOG_VERSION);
    onProgress({
      stage: "done", percent: 100,
      message:   `Done! ${records.length.toLocaleString()} drugs loaded.`,
      messageAr: `تم! تم تحميل ${records.length.toLocaleString()} دواء بنجاح.`,
    });
  } catch (err) {
    console.error("Catalog load error:", err);
    onProgress({
      stage: "error", percent: 0,
      message:   "Failed to load the drug catalog. Try again, or skip and add drugs manually.",
      messageAr: "فشل تحميل قاعدة الأدوية. حاول مرة أخرى أو تخطَّ وأضف الأدوية يدوياً.",
    });
    throw err;
  }
}

// ── FIX #2 & #3 — O(log n) indexed barcode lookup ───────────────────────────
export async function lookupCatalogByBarcode(
  barcode: string
): Promise<DrugCatalog | undefined> {
  const bc = barcode?.trim();
  if (!bc) return undefined;
  return db.catalog.where("barcode").equals(bc).first();
}

// ── Name / ingredient search (unchanged) ─────────────────────────────────────
export async function searchCatalog(
  query: string,
  limit = 20
): Promise<DrugCatalog[]> {
  if (!query || query.trim().length < 2) return [];
  const q = query.trim().toLowerCase();
  return db.catalog
    .filter(
      (d) =>
        d.barcode.toLowerCase().includes(q) ||
        d.commercial_name_en.toLowerCase().includes(q) ||
        d.commercial_name_ar.toLowerCase().includes(q) ||
        d.scientific_composition.toLowerCase().includes(q) ||
        d.manufacturer.toLowerCase().includes(q)
    )
    .limit(limit)
    .toArray();
}
