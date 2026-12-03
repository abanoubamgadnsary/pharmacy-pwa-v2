import { beforeEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';

const CATALOG = 'barcode, commercial_name_en, commercial_name_ar, manufacturer';

async function freshDbModule() {
  vi.resetModules();
  return import('../db');
}

beforeEach(async () => {
  await Dexie.delete('PharmacyDB');
});

describe('PharmacyDB upgrades', () => {
  it('keeps data when upgrading from legacy v3 (numeric ids)', async () => {
    const old = new Dexie('PharmacyDB');
    old.version(3).stores({
      drugs: `++id, barcode, name, company, expiryDate, stock`,
      sales: '++id, drugId, soldAt',
      catalog: `++id, ${CATALOG}`,
    });
    await old.open();
    const d1 = await old.table('drugs').add({
      barcode: '111', name: 'Panadol', activeIngredient: 'x', company: 'GSK',
      price: 30, stock: 20, expiryDate: '12/2027', createdAt: new Date(),
    });
    const d2 = await old.table('drugs').add({
      barcode: '222', name: 'Augmentin', activeIngredient: 'y', company: 'GSK',
      price: 90, stock: 5, expiryDate: '01/2028', createdAt: new Date(),
    });
    await old.table('sales').add({
      drugId: d2, drugName: 'Augmentin', quantity: 1, unitPrice: 90,
      totalPrice: 90, soldAt: new Date(),
    });
    expect(d1).not.toBe(d2);
    old.close();

    const { db, readyDb } = await freshDbModule();
    await readyDb();

    const drugs = await db.drugs.toArray();
    expect(drugs).toHaveLength(2);
    expect(drugs.every((d) => typeof d.id === 'string' && d.id.length > 10)).toBe(true);

    const augmentin = drugs.find((d) => d.name === 'Augmentin')!;
    const sales = await db.sales.toArray();
    expect(sales).toHaveLength(1);
    expect(sales[0].drugId).toBe(augmentin.id); // sale still points at its drug
    expect(await db.users.count()).toBe(0);
    db.close();
  });

  it('creates a fresh database', async () => {
    const { db, readyDb } = await freshDbModule();
    await readyDb();
    expect(await db.drugs.count()).toBe(0);
    await db.drugs.add({
      id: 'a', barcode: '1', name: 'n', activeIngredient: 'i', company: 'c',
      price: 1, stock: 1, expiryDate: '', createdAt: new Date(),
    });
    expect(await db.drugs.count()).toBe(1);
    db.close();
  });

  it('opens an existing v6 database (already string ids) without losing data', async () => {
    const cur = new Dexie('PharmacyDB');
    cur.version(6).stores({
      drugs: 'id, barcode, name, company, expiryDate, stock',
      sales: 'id, drugId, soldAt',
      catalog: `++id, ${CATALOG}`,
      users: 'id, role, active, name',
      settings: 'key',
    });
    await cur.open();
    await cur.table('drugs').add({
      id: 'keep-me', barcode: '9', name: 'Keep', activeIngredient: 'i', company: 'c',
      price: 5, stock: 3, expiryDate: '01/2030', createdAt: new Date(),
    });
    cur.close();

    const { db, readyDb } = await freshDbModule();
    await readyDb();
    expect((await db.drugs.get('keep-me'))?.name).toBe('Keep');
    db.close();
  });
});
