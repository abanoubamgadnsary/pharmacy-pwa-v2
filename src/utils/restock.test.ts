import { describe, expect, it } from 'vitest';
import { buildReorderCsv, formatBoxes, getReorderLines, suggestedReorderQty } from './restock';
import { isLowStock, stockInBoxes } from './units';
import { Drug } from '../db';

const drug = (stock: number, stripsPerBox?: number): Drug => ({
  id: `id-${stock}`,
  barcode: '123',
  name: 'Test',
  activeIngredient: 'X',
  company: 'Co',
  price: 10,
  stock,
  stripsPerBox,
  expiryDate: '12/2027',
  createdAt: new Date(),
});

describe('suggestedReorderQty', () => {
  it('suggests target stock for out-of-stock items', () => {
    expect(suggestedReorderQty(0, 10, 30)).toBe(30);
  });

  it('suggests enough to reach target', () => {
    expect(suggestedReorderQty(8, 10, 30)).toBe(22);
  });

  it('suggests at least threshold units', () => {
    expect(suggestedReorderQty(25, 10, 30)).toBe(10);
  });
});

describe('getReorderLines', () => {
  it('returns only drugs at or below threshold sorted by stock', () => {
    const lines = getReorderLines([drug(20), drug(3), drug(0), drug(10)], 10);
    expect(lines.map((l) => l.currentStock)).toEqual([0, 3, 10]);
  });
});

describe('restock works in boxes, not strips', () => {
  it('converts strips to boxes using stripsPerBox', () => {
    expect(stockInBoxes(drug(25, 10))).toBe(2.5);
    expect(stockInBoxes(drug(7))).toBe(7); // no stripsPerBox: 1 strip = 1 box
  });

  it('flags low stock by boxes: 10 boxes is low, 11 boxes is not', () => {
    expect(isLowStock(drug(100, 10), 10)).toBe(true); // exactly 10 boxes
    expect(isLowStock(drug(110, 10), 10)).toBe(false); // 11 boxes
    // 50 strips used to look "fine" (50 > 10) although it is only 5 boxes
    expect(isLowStock(drug(50, 10), 10)).toBe(true);
  });

  it('suggests whole boxes to order', () => {
    const [line] = getReorderLines([drug(25, 10)], 10, 30); // 2.5 boxes in stock
    expect(line.currentBoxes).toBe(2.5);
    expect(line.suggestedQty).toBe(28); // ceil(30 - 2.5)
  });

  it('exports stock and order quantity in boxes', () => {
    const csv = buildReorderCsv([{ drug: drug(25, 10), orderQty: 28 }], 'H');
    expect(csv.split('\r\n')[1]).toBe('Test,Co,123,2.5,28');
    expect(formatBoxes(3)).toBe('3');
  });
});
