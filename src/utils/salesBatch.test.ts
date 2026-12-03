import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { sampleDrugInput } from '../test/fixtures';
import { addDrug, clearAllData, exportData, getAllSales, importData, recordSales } from './dbOperations';
import { buildCsv, csvCell } from './csv';
import { buildReorderCsv } from './restock';

beforeEach(async () => {
  await clearAllData();
});

describe('recordSales (cart checkout)', () => {
  it('is all-or-nothing: a failing line rolls back the lines before it', async () => {
    const a = await addDrug(sampleDrugInput({ barcode: 'A', stock: 10 }));
    const b = await addDrug(sampleDrugInput({ barcode: 'B', stock: 1 }));

    await expect(
      recordSales([
        { drugId: a, drugName: 'A', quantity: 2, unitPrice: 25, saleUnit: 'strip' },
        { drugId: b, drugName: 'B', quantity: 5, unitPrice: 25, saleUnit: 'strip' }, // too many
      ]),
    ).rejects.toThrow('Insufficient stock');

    expect((await db.drugs.get(a))!.stock).toBe(10); // untouched
    expect(await getAllSales()).toHaveLength(0);
  });

  it('cannot oversell when the same drug is in the cart as box + strip', async () => {
    // 10 strips in stock, 10 strips per box: 1 box (10) + 1 strip (1) = 11 > 10.
    const id = await addDrug(sampleDrugInput({ stock: 10, stripsPerBox: 10 }));

    await expect(
      recordSales([
        { drugId: id, drugName: 'X', quantity: 1, unitPrice: 25, saleUnit: 'box' },
        { drugId: id, drugName: 'X', quantity: 1, unitPrice: 2.5, saleUnit: 'strip' },
      ]),
    ).rejects.toThrow('Insufficient stock');

    expect((await db.drugs.get(id))!.stock).toBe(10);
    expect(await getAllSales()).toHaveLength(0);
  });

  it('sells several lines and deducts stock once per drug', async () => {
    const id = await addDrug(sampleDrugInput({ stock: 30, stripsPerBox: 10 }));
    await recordSales([
      { drugId: id, drugName: 'X', quantity: 1, unitPrice: 25, saleUnit: 'box' },
      { drugId: id, drugName: 'X', quantity: 3, unitPrice: 2.5, saleUnit: 'strip' },
    ]);
    expect((await db.drugs.get(id))!.stock).toBe(17);
    expect(await getAllSales()).toHaveLength(2);
  });
});

describe('backup round-trip', () => {
  it('restores drugs that were saved without an expiry date', async () => {
    await addDrug(sampleDrugInput({ barcode: 'NOEXP', expiryDate: '' }));
    const json = await exportData();
    await clearAllData();
    await importData(json);
    expect((await db.drugs.toArray()).map((d) => d.barcode)).toEqual(['NOEXP']);
  });
});

describe('CSV', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('Panadol, 500 mg')).toBe('"Panadol, 500 mg"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });

  it('neutralises spreadsheet formulas but leaves numbers alone', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(-5)).toBe('-5');
  });

  it('builds restock rows that survive commas in drug names', () => {
    const csv = buildReorderCsv(
      [{ drug: { ...sampleDrugInput({ name: 'A, B' }), id: '1', createdAt: new Date() }, orderQty: 3 }],
      'Name,Company,Barcode,Stock,Qty',
    );
    expect(csv.split('\r\n')[1]).toBe('"A, B",EIPICO,6281000000001,100,3');
    expect(buildCsv([['a', 1]])).toBe('a,1');
  });
});
