import { db, AppSetting, Drug, DrugBatch, Sale, SaleReturn, SaleTransaction } from "../db";
import { ensureStringId, generateId } from "./id";
import { daysUntilExpiry, isExpired, parseExpiryDate } from "./expiry";
import {
  DEFAULT_LOW_STOCK_BOXES,
  getStripsPerBox,
  isLowStock,
  type SaleUnit,
} from "./units";

export { generateId };

const DATA_CHANGED_EVENT = "medisol-data-changed";
function notifyDataChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
}

const LOW_STOCK_THRESHOLD_KEY = "low_stock_threshold_boxes";
export const getLowStockThreshold = async (): Promise<number> => {
  const value = Number((await db.settings.get(LOW_STOCK_THRESHOLD_KEY))?.value);
  return Number.isInteger(value) && value >= 0 && value <= 10000 ? value : DEFAULT_LOW_STOCK_BOXES;
};

export const saveLowStockThreshold = async (value: number): Promise<void> => {
  if (!Number.isInteger(value) || value < 0 || value > 10000) throw new Error("Threshold must be a whole number from 0 to 10000");
  await db.settings.put({ key: LOW_STOCK_THRESHOLD_KEY, value: String(value) });
  notifyDataChanged();
};

// ── Drug CRUD ────────────────────────────────────────────────────────────────

export const addDrug = async (
  drug: Omit<Drug, "id" | "createdAt">,
): Promise<string> => {
  const newDrug: Drug = { ...drug, id: generateId(), createdAt: new Date() };
  await db.transaction("rw", db.drugs, db.batches, async () => {
    await db.drugs.add(newDrug);
    if (newDrug.stock > 0) {
      await db.batches.add({
        id: generateId(), drugId: newDrug.id, quantity: newDrug.stock,
        expiryDate: newDrug.expiryDate, costPrice: newDrug.costPrice ?? 0,
        receivedAt: new Date(),
      });
    }
  });
  notifyDataChanged();
  return newDrug.id;
};

export const updateDrug = async (id: string, updates: Partial<Drug>) => {
  const { stock: _stock, expiryDate: _expiryDate, ...metadata } = updates;
  const result = await db.drugs.update(id, metadata);
  notifyDataChanged();
  return result;
};

function expiryOrder(a: DrugBatch, b: DrugBatch): number {
  const da = parseExpiryDate(a.expiryDate)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const db = parseExpiryDate(b.expiryDate)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  return da - db || a.receivedAt.getTime() - b.receivedAt.getTime();
}

async function refreshDrugStock(drugId: string): Promise<void> {
  const batches = await db.batches.where("drugId").equals(drugId).toArray();
  const active = batches.filter((batch) => batch.quantity > 0).sort(expiryOrder);
  await db.drugs.update(drugId, {
    stock: active.reduce((sum, batch) => sum + batch.quantity, 0),
    expiryDate: active[0]?.expiryDate ?? "",
  });
}

export async function receiveDrugBatch(input: {
  drugId: string; quantity: number; expiryDate: string; costPrice: number;
}): Promise<void> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new Error("Quantity must be a positive whole number");
  if (!parseExpiryDate(input.expiryDate)) throw new Error("A valid expiry date is required");
  if (!Number.isFinite(input.costPrice) || input.costPrice < 0) throw new Error("Cost must be a valid number");
  await db.transaction("rw", db.drugs, db.batches, async () => {
    const drug = await db.drugs.get(input.drugId);
    if (!drug) throw new Error("Drug not found");
    await db.batches.add({ id: generateId(), ...input, receivedAt: new Date() });
    await refreshDrugStock(input.drugId);
  });
  notifyDataChanged();
}

export const getDrugBatches = (drugId: string) =>
  db.batches.where("drugId").equals(drugId).toArray().then((rows) => rows.sort(expiryOrder));

export const deleteDrug = async (id: string) => {
  await db.transaction("rw", db.drugs, db.batches, async () => {
    await db.batches.where("drugId").equals(id).delete();
    await db.drugs.delete(id);
  });
  notifyDataChanged();
};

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
  (async () => {
    const [drugs, batches] = await Promise.all([db.drugs.toArray(), db.batches.toArray()]);
    return drugs.map((drug) => ({
      ...drug,
      stock: batches.filter((batch) => batch.drugId === drug.id && !isExpired(batch.expiryDate) && batch.quantity > 0)
        .reduce((sum, batch) => sum + batch.quantity, 0),
    })).filter((drug) => isLowStock(drug, thresholdBoxes));
  })();

export const getExpiringSoonDrugs = async (daysAhead = 30): Promise<Drug[]> => {
  const [all, batches] = await Promise.all([db.drugs.toArray(), db.batches.toArray()]);
  const byId = new Map(all.map((drug) => [drug.id, drug]));
  return batches.flatMap((batch) => {
    const drug = byId.get(batch.drugId);
    const days = daysUntilExpiry(batch.expiryDate);
    return drug && batch.quantity > 0 && days !== null && days >= 0 && days <= daysAhead
      ? [{ ...drug, id: `${drug.id}:${batch.id}`, stock: batch.quantity, expiryDate: batch.expiryDate }]
      : [];
  });
};

export const getExpiredDrugs = async (): Promise<Drug[]> => {
  const [all, batches] = await Promise.all([db.drugs.toArray(), db.batches.toArray()]);
  const byId = new Map(all.map((drug) => [drug.id, drug]));
  return batches.flatMap((batch) => {
    const drug = byId.get(batch.drugId);
    const days = daysUntilExpiry(batch.expiryDate);
    return drug && batch.quantity > 0 && days !== null && days < 0
      ? [{ ...drug, id: `${drug.id}:${batch.id}`, stock: batch.quantity, expiryDate: batch.expiryDate }]
      : [];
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
export const recordSales = async (lines: SaleLineInput[]): Promise<string> => {
  if (lines.length === 0) throw new Error("Cannot record an empty sale");
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) {
      throw new Error("Quantity must be a positive whole number");
    }
    if (!Number.isFinite(l.unitPrice) || l.unitPrice < 0) {
      throw new Error("Unit price must be a valid number");
    }
  }

  const transactionId = generateId();
  await db.transaction("rw", db.drugs, db.sales, db.batches, db.saleTransactions, async () => {
    const remaining = new Map<string, number>();
    const batchRows = new Map<string, DrugBatch[]>();
    const soldAt = new Date();

    for (const line of lines) {
      const drug = await db.drugs.get(line.drugId);
      if (!drug) throw new Error("Drug not found");
      const spb = line.stripsPerBox ?? getStripsPerBox(drug);
      const saleUnit = line.saleUnit ?? "box";
      const stripsNeeded = saleUnit === "box" ? line.quantity * spb : line.quantity;

      let batches = batchRows.get(drug.id);
      if (!batches) {
        batches = (await db.batches.where("drugId").equals(drug.id).toArray()).sort(expiryOrder);
        batchRows.set(drug.id, batches);
      }
      const left = remaining.get(drug.id) ?? batches
        .filter((batch) => !isExpired(batch.expiryDate, soldAt))
        .reduce((sum, batch) => sum + batch.quantity, 0);
      if (left < stripsNeeded) throw new Error("Insufficient stock");
      remaining.set(drug.id, left - stripsNeeded);

      let stripsLeft = stripsNeeded;
      let allocatedCost = 0;
      const allocations: { batchId: string; quantity: number }[] = [];
      for (const batch of batches) {
        if (stripsLeft <= 0) break;
        if (isExpired(batch.expiryDate, soldAt) || batch.quantity <= 0) continue;
        const available = batch.quantity;
        const quantity = Math.min(available, stripsLeft);
        batch.quantity -= quantity;
        stripsLeft -= quantity;
        allocatedCost += quantity * batch.costPrice / spb;
        allocations.push({ batchId: batch.id, quantity });
      }
      const perStripCost = allocatedCost / stripsNeeded;
      const unitCost = saleUnit === "box" ? perStripCost * spb : perStripCost;

      const sale: Sale = {
        id: generateId(),
        transactionId,
        drugId: line.drugId,
        drugName: line.drugName,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        unitCost,
        saleUnit,
        stripsDeducted: stripsNeeded,
        batchAllocations: allocations,
        totalPrice: round2(line.quantity * line.unitPrice),
        soldAt,
      };
      await db.sales.add(sale);
    }

    await db.saleTransactions.add({
      id: transactionId,
      soldAt,
      totalPrice: round2(lines.reduce((sum, line) => sum + round2(line.quantity * line.unitPrice), 0)),
      lineCount: lines.length,
    });

    for (const [drugId, batches] of batchRows) {
      await db.batches.bulkPut(batches);
      await refreshDrugStock(drugId);
    }
  });
  notifyDataChanged();
  return transactionId;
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

export const returnSaleTransaction = async (transactionId: string): Promise<void> => {
  await db.transaction("rw", db.drugs, db.sales, db.batches, db.saleReturns, db.saleTransactions, async () => {
    const transaction = await db.saleTransactions.get(transactionId);
    if (!transaction) throw new Error("Sale not found");
    if (await db.saleReturns.where("transactionId").equals(transactionId).count()) {
      throw new Error("This sale has already been returned");
    }
    const lines = await db.sales.where("transactionId").equals(transactionId).toArray();
    const returnLines: SaleReturn["lines"] = [];
    for (const sale of lines) {
      const restore = sale.stripsDeducted ?? sale.quantity;
      const drug = await db.drugs.get(sale.drugId);
      if (drug && sale.batchAllocations?.length) {
        for (const allocation of sale.batchAllocations) {
          const batch = await db.batches.get(allocation.batchId);
          if (batch) await db.batches.update(batch.id, { quantity: batch.quantity + allocation.quantity });
        }
        await refreshDrugStock(sale.drugId);
      } else if (drug) {
        await db.batches.add({ id: generateId(), drugId: sale.drugId, quantity: restore,
          expiryDate: drug.expiryDate, costPrice: drug.costPrice ?? 0, receivedAt: new Date() });
        await refreshDrugStock(sale.drugId);
      }
      returnLines.push({ saleId: sale.id, quantity: sale.quantity, stripsRestored: restore,
        batchAllocations: sale.batchAllocations });
    }
    await db.saleReturns.add({
      id: generateId(), transactionId, returnedAt: new Date(),
      refundTotal: transaction.totalPrice, lines: returnLines,
    });
  });
  notifyDataChanged();
};

/** Compatibility wrapper: returning any line returns its complete invoice. */
export const voidSale = async (saleId: string) => {
  const sale = await db.sales.get(saleId);
  if (!sale) throw new Error("Sale not found");
  return returnSaleTransaction(sale.transactionId);
};

// ── Backup / Restore ─────────────────────────────────────────────────────────

export const exportData = async () => {
  const drugs = await getAllDrugs();
  const sales = await getAllSales();
  const batches = await db.batches.toArray();
  const settings = await db.settings.toArray();
  const saleTransactions = await db.saleTransactions.toArray();
  const saleReturns = await db.saleReturns.toArray();
  return JSON.stringify(
    { drugs, sales, batches, settings, saleTransactions, saleReturns, exportedAt: new Date().toISOString() },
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

  const soldAt = parseDate(item.soldAt);
  return {
    id: ensureStringId(item.id),
    transactionId: typeof item.transactionId === "string" && item.transactionId
      ? item.transactionId
      : `legacy-${soldAt.getTime()}`,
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
    batchAllocations: Array.isArray(item.batchAllocations)
      ? item.batchAllocations.filter((allocation) => typeof allocation?.batchId === "string" &&
          typeof allocation.quantity === "number" && Number.isInteger(allocation.quantity) && allocation.quantity > 0)
          .map((allocation) => ({ batchId: allocation.batchId, quantity: allocation.quantity }))
      : undefined,
    totalPrice,
    soldAt,
  };
};

const normalizeSaleTransaction = (value: unknown): SaleTransaction => {
  if (!value || typeof value !== "object") throw new Error("Invalid invoice record");
  const item = value as Partial<SaleTransaction>;
  if (typeof item.id !== "string" || !item.id || typeof item.totalPrice !== "number" ||
      !Number.isFinite(item.totalPrice) || item.totalPrice < 0 ||
      typeof item.lineCount !== "number" || !Number.isInteger(item.lineCount) || item.lineCount < 1) {
    throw new Error("Invalid invoice record");
  }
  return { id: item.id, soldAt: parseDate(item.soldAt), totalPrice: item.totalPrice, lineCount: item.lineCount };
};

const normalizeSaleReturn = (value: unknown): SaleReturn => {
  if (!value || typeof value !== "object") throw new Error("Invalid return record");
  const item = value as Partial<SaleReturn>;
  if (typeof item.id !== "string" || typeof item.transactionId !== "string" ||
      typeof item.refundTotal !== "number" || !Number.isFinite(item.refundTotal) || item.refundTotal < 0 ||
      !Array.isArray(item.lines)) throw new Error("Invalid return record");
  const lines = item.lines.map((line) => {
    if (!line || typeof line.saleId !== "string" || typeof line.quantity !== "number" ||
        !Number.isInteger(line.quantity) || line.quantity <= 0 || typeof line.stripsRestored !== "number" ||
        !Number.isInteger(line.stripsRestored) || line.stripsRestored <= 0) throw new Error("Invalid return record");
    return { saleId: line.saleId, quantity: line.quantity, stripsRestored: line.stripsRestored,
      batchAllocations: line.batchAllocations };
  });
  return { id: item.id, transactionId: item.transactionId, returnedAt: parseDate(item.returnedAt),
    refundTotal: item.refundTotal, lines };
};

export const importData = async (jsonData: string) => {
  const data = JSON.parse(jsonData) as { drugs?: unknown; sales?: unknown; batches?: unknown; settings?: unknown; saleTransactions?: unknown; saleReturns?: unknown };
  const drugs = Array.isArray(data.drugs) ? data.drugs.map(normalizeDrug) : [];
  const sales = Array.isArray(data.sales) ? data.sales.map(normalizeSale) : [];
  const saleTransactions: SaleTransaction[] = Array.isArray(data.saleTransactions)
    ? data.saleTransactions.map(normalizeSaleTransaction)
    : [...sales.reduce((groups, sale) => {
        const group = groups.get(sale.transactionId) ?? [];
        group.push(sale);
        groups.set(sale.transactionId, group);
        return groups;
      }, new Map<string, Sale[]>()).entries()].map(([id, group]) => ({
        id, soldAt: group[0].soldAt, totalPrice: group.reduce((sum, sale) => sum + sale.totalPrice, 0), lineCount: group.length,
      }));
  const saleReturns: SaleReturn[] = Array.isArray(data.saleReturns) ? data.saleReturns.map(normalizeSaleReturn) : [];
  const settings = Array.isArray(data.settings)
    ? data.settings.filter((value): value is { key: string; value: string } =>
        !!value && typeof value === "object" && typeof (value as AppSetting).key === "string" && typeof (value as AppSetting).value === "string")
    : [];
  const batches: DrugBatch[] = Array.isArray(data.batches)
    ? data.batches.map((value) => {
        if (!value || typeof value !== "object") throw new Error("Invalid batch record");
        const item = value as Partial<DrugBatch>;
        if (typeof item.drugId !== "string" || typeof item.quantity !== "number" ||
            !Number.isInteger(item.quantity) || item.quantity < 0 ||
            typeof item.expiryDate !== "string" ||
            (item.expiryDate && !isValidDateString(item.expiryDate)) ||
            typeof item.costPrice !== "number" || !Number.isFinite(item.costPrice) || item.costPrice < 0) {
          throw new Error("Invalid batch record");
        }
        return { id: typeof item.id === "string" ? item.id : generateId(), drugId: item.drugId,
          quantity: item.quantity, expiryDate: item.expiryDate, costPrice: item.costPrice,
          receivedAt: parseDate(item.receivedAt) };
      })
    : drugs.filter((drug) => drug.stock > 0).map((drug) => ({
        id: generateId(), drugId: drug.id, quantity: drug.stock, expiryDate: drug.expiryDate,
        costPrice: drug.costPrice ?? 0, receivedAt: new Date(),
      }));

  await db.transaction("rw", [db.drugs, db.sales, db.batches, db.settings, db.saleTransactions, db.saleReturns], async () => {
    if (drugs.length > 0) await db.drugs.bulkPut(drugs);
    if (sales.length > 0) await db.sales.bulkPut(sales);
    if (settings.length > 0) await db.settings.bulkPut(settings);
    if (saleTransactions.length > 0) await db.saleTransactions.bulkPut(saleTransactions);
    if (saleReturns.length > 0) await db.saleReturns.bulkPut(saleReturns);
    for (const drug of drugs) await db.batches.where("drugId").equals(drug.id).delete();
    if (batches.length > 0) await db.batches.bulkPut(batches);
    for (const drug of drugs) {
      await refreshDrugStock(drug.id);
    }
  });
  notifyDataChanged();
};

export const clearAllData = async () => {
  await db.transaction("rw", db.drugs, db.sales, db.batches, db.saleTransactions, db.saleReturns, async () => {
    await db.drugs.clear();
    await db.sales.clear();
    await db.saleTransactions.clear();
    await db.saleReturns.clear();
    await db.batches.clear();
  });
};
