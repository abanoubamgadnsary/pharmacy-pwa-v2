import Dexie, { Table } from "dexie";
import { ensureStringId } from "../utils/id";
import type { UserRole } from "../utils/permissions";

export interface Drug {
  id: string;
  barcode: string;
  name: string;
  nameAr?: string;
  activeIngredient: string;
  company: string;
  price: number;
  costPrice?: number;
  stripsPerBox?: number;
  stripPrice?: number;
  stock: number;
  expiryDate: string;
  createdAt: Date;
}

export interface DrugBatch {
  id: string;
  drugId: string;
  quantity: number;
  expiryDate: string;
  costPrice: number;
  receivedAt: Date;
}

export interface Sale {
  id: string;
  transactionId: string;
  drugId: string;
  drugName: string;
  quantity: number;
  unitPrice: number;
  unitCost?: number;
  saleUnit?: 'box' | 'strip';
  stripsDeducted?: number;
  batchAllocations?: { batchId: string; quantity: number }[];
  totalPrice: number;
  soldAt: Date;
}

export interface SaleTransaction {
  id: string;
  soldAt: Date;
  totalPrice: number;
  lineCount: number;
}

export interface SaleReturnLine {
  saleId: string;
  quantity: number;
  stripsRestored: number;
  batchAllocations?: { batchId: string; quantity: number }[];
}

export interface SaleReturn {
  id: string;
  transactionId: string;
  returnedAt: Date;
  refundTotal: number;
  lines: SaleReturnLine[];
}

export interface DrugCatalog {
  id?: number;
  commercial_name_en: string;
  commercial_name_ar: string;
  scientific_composition: string;
  manufacturer: string;
  drug_class: string;
  route: string;
  price_egp: number;
  barcode: string;
}

export interface AppUser {
  id: string;
  name: string;
  role: UserRole;
  pinHash: string;
  active: boolean;
  createdAt: Date;
}

export interface AppSetting {
  key: string;
  value: string;
}

export interface BackupTarget {
  id: "automatic";
  handle: unknown;
}

const DB_RESET_FLAG = "pharmacy_db_reset_attempted";
const CATALOG_VERSION_KEY = "catalog_version";

export class PharmacyDB extends Dexie {
  drugs!: Table<Drug>;
  sales!: Table<Sale>;
  catalog!: Table<DrugCatalog>;
  users!: Table<AppUser>;
  settings!: Table<AppSetting>;
  batches!: Table<DrugBatch>;
  saleTransactions!: Table<SaleTransaction>;
  saleReturns!: Table<SaleReturn>;
  backupTargets!: Table<BackupTarget>;

  constructor() {
    super("PharmacyDB");

    this.on("blocked", () => {
      console.warn(
        "[PharmacyDB] Upgrade blocked — close other tabs with MEDISOL open, then refresh.",
      );
    });

    this.on("versionchange", () => {
      console.warn("[PharmacyDB] Schema updated in another tab — reloading.");
      window.location.reload();
    });

    // Keep v2 so existing users aren't wiped
    this.version(2).stores({
      drugs:   "++id, barcode, name, company, expiryDate, stock",
      sales:   "++id, drugId, soldAt",
      catalog: "++id, barcode, commercial_name_en, commercial_name_ar, manufacturer",
    });

    // v3 — barcode explicitly indexed for O(log n) catalog lookups
    this.version(3).stores({
      drugs:   "++id, barcode, name, company, expiryDate, stock",
      sales:   "++id, drugId, soldAt",
      catalog: "++id, barcode, commercial_name_en, commercial_name_ar, manufacturer",
    });

    // v4–v6 — move drugs/sales from auto-increment numeric keys to string UUID keys.
    // IndexedDB cannot change a primary key in place (Dexie throws "Not yet support
    // for changing primary key"), so the move is done in three steps:
    //   v4: create *_v4 tables with the new key and copy the data into them
    //   v5: drop the old tables (and add users)
    //   v6: recreate drugs/sales with the new key, copy back (and add settings)
    // The *_v4 tables are left empty afterwards; they are never used by the app.
    this.version(4)
      .stores({
        drugs:    "++id, barcode, name, company, expiryDate, stock",
        sales:    "++id, drugId, soldAt",
        catalog:  "++id, barcode, commercial_name_en, commercial_name_ar, manufacturer",
        drugs_v4: "id, barcode, name, company, expiryDate, stock",
        sales_v4: "id, drugId, soldAt",
      })
      .upgrade(async (tx) => {
        const drugKeyToId = new Map<string, string>();

        const existingDrugs = await tx.table("drugs").toArray();
        const migratedDrugs = existingDrugs.map((drug: Drug) => {
          const oldKey = drug.id != null ? String(drug.id) : "";
          const newId = ensureStringId(drug.id);
          if (oldKey) drugKeyToId.set(oldKey, newId);
          return { ...drug, id: newId };
        });
        if (migratedDrugs.length) await tx.table("drugs_v4").bulkPut(migratedDrugs);

        const existingSales = await tx.table("sales").toArray();
        const migratedSales = existingSales.map((sale: Sale) => ({
          ...sale,
          id: ensureStringId(sale.id),
          drugId:
            drugKeyToId.get(String(sale.drugId ?? "")) ??
            ensureStringId(sale.drugId),
        }));
        if (migratedSales.length) await tx.table("sales_v4").bulkPut(migratedSales);
      });

    // v5 — drop the old numeric-key tables; add app users (PIN login)
    this.version(5).stores({
      drugs: null,
      sales: null,
      users: "id, role, active, name",
    });

    // v6 — recreate drugs/sales with string keys, restore data; add settings table
    this.version(6)
      .stores({
        drugs:    "id, barcode, name, company, expiryDate, stock",
        sales:    "id, drugId, soldAt",
        settings: "key",
      })
      .upgrade(async (tx) => {
        const drugs = await tx.table("drugs_v4").toArray();
        if (drugs.length) await tx.table("drugs").bulkPut(drugs);
        const sales = await tx.table("sales_v4").toArray();
        if (sales.length) await tx.table("sales").bulkPut(sales);
        await tx.table("drugs_v4").clear();
        await tx.table("sales_v4").clear();
      });

    // v7 — clean up temporary v4 migration tables
    this.version(7).stores({
      drugs_v4: null,
      sales_v4: null,
    });

    // v8 — preserve the old single stock/expiry pair as an opening batch.
    this.version(8)
      .stores({ batches: "id, drugId, expiryDate, receivedAt" })
      .upgrade(async (tx) => {
        const drugs = await tx.table("drugs").toArray();
        const batches: DrugBatch[] = drugs
          .filter((drug: Drug) => drug.stock > 0)
          .map((drug: Drug) => ({
            id: `opening-${drug.id}`,
            drugId: drug.id,
            quantity: drug.stock,
            expiryDate: drug.expiryDate,
            costPrice: drug.costPrice ?? 0,
            receivedAt: drug.createdAt ?? new Date(),
          }));
        if (batches.length) await tx.table("batches").bulkPut(batches);
      });

    // v9 — group historical sale lines into durable invoices and keep return history.
    this.version(9)
      .stores({
        sales: "id, transactionId, drugId, soldAt",
        saleTransactions: "id, soldAt",
        saleReturns: "id, transactionId, returnedAt",
      })
      .upgrade(async (tx) => {
        const rows = await tx.table("sales").toArray();
        const groups = new Map<string, Sale[]>();
        for (const row of rows as Sale[]) {
          const date = row.soldAt instanceof Date ? row.soldAt : new Date(row.soldAt);
          const transactionId = `legacy-${date.getTime()}`;
          row.transactionId = transactionId;
          const group = groups.get(transactionId) ?? [];
          group.push(row);
          groups.set(transactionId, group);
        }
        const headers: SaleTransaction[] = [...groups.entries()].map(([id, group]) => ({
          id,
          soldAt: group[0].soldAt,
          totalPrice: group.reduce((sum, sale) => sum + sale.totalPrice, 0),
          lineCount: group.length,
        }));
        if (rows.length) await tx.table("sales").bulkPut(rows);
        if (headers.length) await tx.table("saleTransactions").bulkPut(headers);
      });

    // v10 — persist an optional user-selected folder handle for automatic backups.
    this.version(10).stores({ backupTargets: "id" });
  }
}

export const db = new PharmacyDB();

function logDexieError(label: string, err: unknown): void {
  if (err instanceof Dexie.DexieError) {
    console.error(`[PharmacyDB] ${label}:`, err.name, err.message, err.inner ?? "");
  } else {
    console.error(`[PharmacyDB] ${label}:`, err);
  }
}

/** Wipe local IndexedDB. Only call after explicit user confirmation. */
export async function resetDb(): Promise<void> {
  dbReady = null;
  try {
    db.close();
  } catch {
    /* already closed */
  }
  await Dexie.delete("PharmacyDB");
  localStorage.removeItem(CATALOG_VERSION_KEY);
  sessionStorage.setItem(DB_RESET_FLAG, "1");
}

export function wasDbResetThisSession(): boolean {
  return sessionStorage.getItem(DB_RESET_FLAG) === "1";
}

/** Single shared open() — avoids Dexie race when Auth + catalog init run together. */
let dbReady: Promise<void> | null = null;

/**
 * Opens the database. It NEVER deletes data on failure: a failed open is reported
 * to the UI, which lets the user retry or explicitly choose to erase local data.
 */
async function openDb(): Promise<void> {
  try {
    await db.open();
  } catch (err) {
    logDexieError("Failed to open", err);
    throw err;
  }
}

export function readyDb(): Promise<void> {
  if (!dbReady) {
    dbReady = openDb().catch((err) => {
      dbReady = null;
      throw err;
    });
  }
  return dbReady;
}
