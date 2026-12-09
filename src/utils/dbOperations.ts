import { db, Drug, Sale } from "../db";
import { ensureStringId, generateId } from "./id";
import { daysUntilExpiry, isExpired, parseExpiryDate } from "./expiry";
import {
  DEFAULT_LOW_STOCK_BOXES,
  getStripsPerBox,
  isLowStock,
  type SaleUnit,
} from "./units";

export { generateId };

// ── Drug CRUD ────────────────────────────────────────────────────────────────

export const addDrug = async (
  drug: Omit<Drug, "id" | "createdAt">,
): Promise<string> => {
  const newDrug: Drug = { ...drug, id: generateId(), createdAt: new Date() };
  await db.drugs.add(newDrug);
  return newDrug.id;
};

export const updateDrug = async (id: string, updates: Partial<Drug>) =>
  db.drugs.update(id, updates);

export const deleteDrug = async (id: string) => db.drugs.delete(id);

export const getDrugByBarcode = async (barcode: string) =>
  db.drugs.where("barcode").equals(barcode).first();

export const getDrugsByBarcode = async (barcode: string): Promise<Drug[]> =>
  db.drugs.where("barcode").equals(barcode).toArray();

export const getDrugById = async (id: string) => db.drugs.get(id);

export const searchDrugs = async (query: string): Promise<Drug[]> => {
  const q = query.toLowerCase();
  return db.drugs
    .filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.activeIngredient.toLowerCase().includes(q) ||
        d.company.toLowerCase().includes(q) ||
        d.barcode.includes(query) ||
        (d.nameAr ?? "").toLowerCase().includes(q),
    )
    .toArray();
};

export const getAllDrugs = async () => db.drugs.toArray();

/** Drugs at or below `thresholdBoxes` boxes (stock is stored in strips). */
export const getLowStockDrugs = async (thresholdBoxes = DEFAULT_LOW_STOCK_BOXES) =>
  (await db.drugs.toArray()).filter((d) => isLowStock(d, thresholdBoxes));

export const getExpiringSoonDrugs = async (daysAhead = 30): Promise<Drug[]> => {
  const all = await db.drugs.toArray();
  return all.filter((d) => {
    const days = daysUntilExpiry(d.expiryDate);
    return days !== null && days >= 0 && days <= daysAhead;
  });
};

export const getExpiredDrugs = async (): Promise<Drug[]> => {
  const all = await db.drugs.toArray();
  return all.filter((d) => {
    const days = daysUntilExpiry(d.expiryDate);
    return days !== null && days < 0;
  });
};

// ── Sales ────────────────────────────────────────────────────────────────────

export type SaleLineInput = {
  drugId: string;
  drugName: string;
  quantity: number;
  unitPrice: number;
  saleUnit?: SaleUnit;
  stripsPerBox?: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Records every line in ONE transaction: either the whole cart is sold or nothing is.
 * Stock is tracked per drug across all lines, so a cart holding 1 box + 1 strip of the
 * same drug cannot oversell what each line alone would allow.
 */
export const recordSales = async (lines: SaleLineInput[]): Promise<void> => {
  if (lines.length === 0) return;
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) {
      throw new Error("Quantity must be a positive whole number");
    }
    if (!Number.isFinite(l.unitPrice) || l.unitPrice < 0) {
      throw new Error("Unit price must be a valid number");
    }
  }

  await db.transaction("rw", db.drugs, db.sales, async () => {
    const remaining = new Map<string, number>();
    const soldAt = new Date();

    for (const line of lines) {
      const drug = await db.drugs.get(line.drugId);
      if (!drug) throw new Error("Drug not found");
      if (isExpired(drug.expiryDate, soldAt)) throw new Error(`Drug expired: ${drug.name}`);

      const spb = line.stripsPerBox ?? getStripsPerBox(drug);
      const saleUnit = line.saleUnit ?? "box";
      const stripsNeeded = saleUnit === "box" ? line.quantity * spb : line.quantity;

      const left = remaining.get(drug.id) ?? drug.stock;
      if (left < stripsNeeded) throw new Error("Insufficient stock");
      remaining.set(drug.id, left - stripsNeeded);

      const boxCost = drug.costPrice ?? 0;
      const unitCost = saleUnit === "strip" && spb > 0 ? boxCost / spb : boxCost;

      const sale: Sale = {
        id: generateId(),
        drugId: line.drugId,
        drugName: line.drugName,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        unitCost,
        saleUnit,
        stripsDeducted: stripsNeeded,
        totalPrice: round2(line.quantity * line.unitPrice),
        soldAt,
      };
      await db.sales.add(sale);
    }

    for (const [drugId, stock] of remaining) {
      await db.drugs.update(drugId, { stock });
    }
  });
};

/** Single-line convenience wrapper (kept for backwards compatibility). */
export const recordSale = async (
  drugId: string,
  drugName: string,
  quantity: number,
  unitPrice: number,
  opts?: { saleUnit?: SaleUnit; stripsPerBox?: number },
) =>
  recordSales([
    { drugId, drugName, quantity, unitPrice, saleUnit: opts?.saleUnit, stripsPerBox: opts?.stripsPerBox },
  ]);

/** Another drug (not `excludeId`) that already uses this barcode (and optional expiryDate), if any. */
export const findOtherDrugWithBarcode = async (
  barcode: string,
  excludeId?: string,
  expiryDate?: string,
) => {
  const code = barcode.trim();
  if (!code) return undefined;
  const exp = expiryDate?.trim();
  return (await db.drugs.where("barcode").equals(code).toArray()).find(
    (d) => d.id !== excludeId && (exp === undefined || d.expiryDate.trim() === exp),
  );
};

export const getAllSales = async () =>
  db.sales.orderBy("soldAt").reverse().toArray();

export const getSalesByDateRange = async (start: Date, end: Date) =>
  db.sales.where("soldAt").between(start, end, true, true).toArray();

export const getTodaySales = async () => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return getSalesByDateRange(today, tomorrow);
};

export const voidSale = async (saleId: string) => {
  await db.transaction("rw", db.drugs, db.sales, async () => {
    const sale = await db.sales.get(saleId);
    if (!sale) throw new Error("Sale not found");

    const drug = await db.drugs.get(sale.drugId);
    if (drug) {
      const restore = sale.stripsDeducted ?? sale.quantity;
      await db.drugs.update(sale.drugId, { stock: drug.stock + restore });
    }
    await db.sales.delete(saleId);
  });
};

// ── Backup / Restore ─────────────────────────────────────────────────────────

export const exportData = async () => {
  const drugs = await getAllDrugs();
  const sales = await getAllSales();
  return JSON.stringify(
    { drugs, sales, exportedAt: new Date().toISOString() },
    null,
    2,
  );
};

const isValidDateString = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim() !== "" &&
  parseExpiryDate(value) !== null;

const parseDate = (value: unknown, fallback = new Date()): Date => {
  const date = value instanceof Date ? value : new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? fallback : date;
};

const normalizeDrug = (value: unknown): Drug => {
  if (!value || typeof value !== "object")
    throw new Error("Invalid drug record");
  const item = value as Partial<Drug>;
  const price = item.price;
  const stock = item.stock;
  const costPrice = item.costPrice;
  const stripsPerBox = item.stripsPerBox;
  const stripPrice = item.stripPrice;

  if (
    typeof item.barcode !== "string" ||
    typeof item.name !== "string" ||
    typeof item.activeIngredient !== "string" ||
    typeof item.company !== "string" ||
    typeof price !== "number" ||
    !Number.isFinite(price) ||
    typeof stock !== "number" ||
    !Number.isInteger(stock) ||
    stock < 0 ||
    typeof item.expiryDate !== "string" ||
    (item.expiryDate.trim() !== "" && !isValidDateString(item.expiryDate))
  ) {
    throw new Error("Invalid drug record");
  }

  if (
    costPrice != null &&
    (typeof costPrice !== "number" ||
      !Number.isFinite(costPrice) ||
      costPrice < 0)
  ) {
    throw new Error("Invalid drug record");
  }

  if (
    stripsPerBox != null &&
    (typeof stripsPerBox !== "number" ||
      !Number.isInteger(stripsPerBox) ||
      stripsPerBox < 1)
  ) {
    throw new Error("Invalid drug record");
  }

  if (
    stripPrice != null &&
    (typeof stripPrice !== "number" ||
      !Number.isFinite(stripPrice) ||
      stripPrice < 0)
  ) {
    throw new Error("Invalid drug record");
  }

  return {
    id: ensureStringId(item.id),
    barcode: item.barcode.trim(),
    name: item.name.trim(),
    nameAr: typeof item.nameAr === "string" ? item.nameAr.trim() : "",
    activeIngredient: item.activeIngredient.trim(),
    company: item.company.trim(),
    price,
    costPrice: costPrice ?? 0,
    stripsPerBox: stripsPerBox ?? 1,
    stripPrice: stripPrice ?? undefined,
    stock,
    expiryDate: item.expiryDate.trim(),
    createdAt: parseDate(item.createdAt),
  };
};

const normalizeSale = (value: unknown): Sale => {
  if (!value || typeof value !== "object")
    throw new Error("Invalid sale record");
  const item = value as Partial<Sale>;
  const quantity = item.quantity;
  const unitPrice = item.unitPrice;
  const totalPrice = item.totalPrice;
  const unitCost = item.unitCost;

  if (
    typeof item.drugId !== "string" ||
    typeof item.drugName !== "string" ||
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity <= 0 ||
    typeof unitPrice !== "number" ||
    !Number.isFinite(unitPrice) ||
    unitPrice < 0 ||
    typeof totalPrice !== "number" ||
    !Number.isFinite(totalPrice)
  ) {
    throw new Error("Invalid sale record");
  }

  if (
    unitCost != null &&
    (typeof unitCost !== "number" || !Number.isFinite(unitCost) || unitCost < 0)
  ) {
    throw new Error("Invalid sale record");
  }

  return {
    id: ensureStringId(item.id),
    drugId: item.drugId,
    drugName: item.drugName,
    quantity,
    unitPrice,
    unitCost: unitCost ?? undefined,
    saleUnit:
      item.saleUnit === "strip" || item.saleUnit === "box"
        ? item.saleUnit
        : undefined,
    stripsDeducted:
      typeof item.stripsDeducted === "number" && item.stripsDeducted > 0
        ? item.stripsDeducted
        : undefined,
    totalPrice,
    soldAt: parseDate(item.soldAt),
  };
};

export const importData = async (jsonData: string) => {
  const data = JSON.parse(jsonData) as { drugs?: unknown; sales?: unknown };
  const drugs = Array.isArray(data.drugs) ? data.drugs.map(normalizeDrug) : [];
  const sales = Array.isArray(data.sales) ? data.sales.map(normalizeSale) : [];

  await db.transaction("rw", db.drugs, db.sales, async () => {
    if (drugs.length > 0) await db.drugs.bulkPut(drugs);
    if (sales.length > 0) await db.sales.bulkPut(sales);
  });
};

export const clearAllData = async () => {
  await db.transaction("rw", db.drugs, db.sales, async () => {
    await db.drugs.clear();
    await db.sales.clear();
  });
};
