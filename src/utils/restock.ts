import { Drug } from '../db';
import { buildCsv } from './csv';
import { DEFAULT_LOW_STOCK_BOXES, isLowStock, stockInBoxes } from './units';

export type ReorderLine = {
  drug: Drug;
  /** Raw stock in strips (the stored unit). */
  currentStock: number;
  /** Stock expressed in boxes (can be fractional, e.g. 2.5). */
  currentBoxes: number;
  /** Suggested order quantity, in BOXES. */
  suggestedQty: number;
};

/**
 * Boxes to order so stock reaches `targetStock` boxes (never less than `threshold`
 * boxes, rounded up to whole boxes). `stockBoxes` and the result are in boxes.
 */
export function suggestedReorderQty(
  stockBoxes: number,
  threshold = DEFAULT_LOW_STOCK_BOXES,
  targetStock = 30,
): number {
  if (stockBoxes <= 0) return targetStock;
  return Math.ceil(Math.max(targetStock - stockBoxes, threshold));
}

/** Drugs at or below `threshold` boxes, most urgent first. Quantities are in boxes. */
export function getReorderLines(
  drugs: Drug[],
  threshold = DEFAULT_LOW_STOCK_BOXES,
  targetStock = 30,
): ReorderLine[] {
  return drugs
    .filter((d) => isLowStock(d, threshold))
    .map((drug) => {
      const currentBoxes = stockInBoxes(drug);
      return {
        drug,
        currentStock: drug.stock,
        currentBoxes,
        suggestedQty: suggestedReorderQty(currentBoxes, threshold, targetStock),
      };
    })
    .sort(
      (a, b) =>
        a.currentBoxes - b.currentBoxes || a.drug.name.localeCompare(b.drug.name),
    );
}

/** Stock in boxes for display/export: whole numbers stay whole, otherwise 1 decimal. */
export function formatBoxes(boxes: number): string {
  return Number.isInteger(boxes) ? String(boxes) : (Math.round(boxes * 10) / 10).toString();
}

export function buildReorderCsv(
  lines: Array<{ drug: Drug; orderQty: number }>,
  header: string,
): string {
  const rows = buildCsv(
    lines.map(({ drug, orderQty }) => [
      drug.name,
      drug.company,
      drug.barcode,
      formatBoxes(stockInBoxes(drug)),
      orderQty,
    ]),
  );
  return rows ? `${header}\r\n${rows}` : header;
}
