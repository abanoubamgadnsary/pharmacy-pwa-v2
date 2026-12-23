import React, { useState, useCallback, useRef, useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Camera, Search, Minus, Plus, Trash2, Pencil, Check,
  ShoppingBag, BookOpen, X, Receipt,
  Loader2, CheckCircle, AlertTriangle, Package, Layers,
} from 'lucide-react';
import { BarcodeScanner }    from '../components/BarcodeScanner';
import { CatalogSearch }     from '../components/CatalogSearch';
import { ReceiptModal, CompletedReceipt } from '../components/ReceiptModal';
import { ExpiryAlertsBanner } from '../components/ExpiryAlertsBanner';
import { SaleUnitPicker, SalePick } from '../components/SaleUnitPicker';
import { getDrugByBarcode, getDrugsByBarcode, searchDrugs, recordSales, addDrug } from '../utils/dbOperations';
import { isExpired, parseExpiryDate } from '../utils/expiry';
import { lookupCatalogByBarcode }                              from '../services/catalogLoader';
import { formatEgp }         from '../utils/format';
import { db, Drug, DrugCatalog } from '../db';
import { useLang }           from '../contexts/LanguageContext';
import { useAuth }           from '../contexts/AuthContext';
import { setAppUpdateBlocked } from '../utils/appUpdateSafety';
import {
  getStripsPerBox,
  getUnitPrice,
  hasStripBoxChoice,
  isLowStock,
  maxBoxesGivenStrips,
  maxSellQty,
  maxStripsGivenBoxes,
  stripsToDeduct,
  SaleUnit,
} from '../utils/units';

type CartLine = {
  drug: Drug;
  qty: number;
  saleUnit: SaleUnit;
  unitPrice: number;
  lineKey: string;
};
type Flash    = { type: 'success' | 'error' | 'info'; text: string };
type QuickAdd = {
  barcode: string;
  catalog: DrugCatalog;
  stock: string;
  costPrice: string;
  stripsPerBox: string;
  expiryDate: string;
  price: string;
};

export const SalesPage: React.FC = () => {
  const { t, isRtl } = useLang();
  const { isManager } = useAuth();
  const stockBatches = useLiveQuery(() => db.batches.toArray(), []) ?? [];
  const sellableDrug = (drug: Drug): Drug => ({
    ...drug,
    stock: stockBatches.filter((batch) => batch.drugId === drug.id && !isExpired(batch.expiryDate) && batch.quantity > 0)
      .reduce((sum, batch) => sum + batch.quantity, 0),
  });

  const [searchQuery,    setSearchQuery]    = useState('');
  const [searchResults,  setSearchResults]  = useState<Drug[]>([]);
  const [searching,      setSearching]      = useState(false);

  // FIX #6 — cart replaces single selectedDrug
  const [cart,           setCart]           = useState<CartLine[]>([]);

  const [showScanner,    setShowScanner]    = useState(false);
  const [showCatalog,    setShowCatalog]    = useState(false);
  const [scannedBarcode, setScannedBarcode] = useState('');

  // FIX #4 — quick-add panel state
  const [quickAdd,       setQuickAdd]       = useState<QuickAdd | null>(null);

  const [flash,          setFlash]          = useState<Flash | null>(null);
  const [completing,     setCompleting]     = useState(false);
  const [lookingUp,      setLookingUp]      = useState(false);
  const [completedReceipt, setCompletedReceipt] = useState<CompletedReceipt | null>(null);
  const [unitPickerDrug, setUnitPickerDrug] = useState<Drug | null>(null);
  const [editingLineKey, setEditingLineKey] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const scanTimerRef = useRef<ReturnType<typeof setTimeout>>();

  const modalOpen = Boolean(
    unitPickerDrug || showScanner || quickAdd || showCatalog || completedReceipt,
  );

  useEffect(() => {
    const blocked = cart.length > 0 || modalOpen || completing;
    setAppUpdateBlocked('sales', blocked);
  }, [cart.length, modalOpen, completing]);

  useEffect(() => () => setAppUpdateBlocked('sales', false), []);

  // Keep search input ready for immediate barcode scanning when no modal is open
  useEffect(() => {
    if (!modalOpen) searchInputRef.current?.focus();
  }, [modalOpen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpen || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const active = document.activeElement;
      if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return;
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      clearTimeout(scanTimerRef.current);
    };
  }, [modalOpen]);

  const showMsg = (type: Flash['type'], text: string) => {
    setFlash({ type, text });
    setTimeout(() => setFlash(null), 3500);
  };

  /** Expired stock must never be sold: show why, and tell the caller to stop. */
  const blockIfExpired = useCallback((drug: Drug): boolean => {
    if (stockBatches.some((batch) => batch.drugId === drug.id && !isExpired(batch.expiryDate) && batch.quantity > 0)) return false;
    if (drug.stock === 0) return false;
    showMsg('error', t.drugExpiredCannotSell(drug.name));
    return true;
  }, [stockBatches, t]);

  // ── Barcode scan ────────────────────────────────────────────────────────
  const handleBarcodeScan = useCallback(async (barcode: string) => {
    setShowScanner(false);
    setLookingUp(true);

    // 1️⃣ Check pharmacy stock first (O(log n))
    const stockMatches = await getDrugsByBarcode(barcode);
    if (stockMatches.length > 1) {
      setLookingUp(false);
      setSearchResults(stockMatches);
      return;
    }
    const stockDrug = stockMatches[0];
    if (stockDrug) {
      setLookingUp(false);
      const available = sellableDrug(stockDrug);
      if (hasStripBoxChoice(stockDrug)) {
        setSearchResults([available]);
      } else if (maxSellQty(available, 'box') >= 1) {
        addToCart(available, 1, 'box', getUnitPrice(available, 'box'));
      } else {
        showMsg('error', t.onlyInStock(stockDrug.name, 0));
      }
      return;
    }

    // FIX #4 — 2️⃣ Check catalog by barcode (O(log n) indexed)
    const catDrug = await lookupCatalogByBarcode(barcode);
    setLookingUp(false);

    if (catDrug) {
      if (!isManager) {
        showMsg('error', t.cashierNoAdd);
        return;
      }
      setQuickAdd({
        barcode, catalog: catDrug, stock: '', costPrice: '', stripsPerBox: '1', expiryDate: '',
        price: catDrug.price_egp > 0 ? String(catDrug.price_egp) : '',
      });
      showMsg('info', t.catalogFoundQuickAdd(catDrug.commercial_name_en));
    } else if (isManager) {
      setScannedBarcode(barcode);
      setShowCatalog(true);
      showMsg('info', t.barcodeNotFoundSearch(barcode));
    } else {
      showMsg('error', t.cashierNoAdd);
    }
  }, [blockIfExpired, isManager, t, stockBatches]);

  // ── Manual search & instant barcode scan ────────────────────────────────
  const handleSearch = useCallback(async (q: string) => {
    clearTimeout(scanTimerRef.current);
    setSearchQuery(q);
    const trimmed = q.trim();
    if (trimmed.length < 2) { setSearchResults([]); return; }

    // Instant match when a scanned/typed barcode matches drug(s) in stock
    if (trimmed.length >= 4 && !/\s/.test(trimmed)) {
      const exactMatches = await getDrugsByBarcode(trimmed);
      if (exactMatches.length > 1) {
        setSearchQuery('');
        setSearchResults(exactMatches);
        return;
      }
      const exactStock = exactMatches[0];
      if (exactStock) {
        setSearchQuery('');
        const available = sellableDrug(exactStock);
        if (hasStripBoxChoice(exactStock)) {
          setSearchResults([available]);
        } else if (maxSellQty(available, 'box') >= 1) {
          setSearchResults([]);
          addToCart(available, 1, 'box', getUnitPrice(available, 'box'));
        } else {
          setSearchResults([exactStock]);
          showMsg('error', t.onlyInStock(exactStock.name, 0));
        }
        return;
      }
    }

    setSearching(true);
    const hits = await searchDrugs(q);
    setSearchResults(hits);
    setSearching(false);

    // If no stock match and input looks like a scanned numeric barcode, auto-lookup catalog
    if (hits.length === 0 && trimmed.length >= 8 && /^\d+$/.test(trimmed)) {
      scanTimerRef.current = setTimeout(() => {
        setSearchQuery('');
        setSearchResults([]);
        void handleBarcodeScan(trimmed);
      }, 180);
    }
  }, [blockIfExpired, handleBarcodeScan, stockBatches]);

  // ── Quick-add: save drug from catalog + add to cart ─────────────────────
  const handleQuickAddSave = async () => {
    if (!quickAdd) return;
    const price = parseFloat(quickAdd.price);
    const stock = parseInt(quickAdd.stock, 10);
    // Same rules as the full drug form: a price, some stock and a real expiry date.
    if (!(price > 0) || !(stock > 0) || parseExpiryDate(quickAdd.expiryDate) === null) {
      showMsg('error', t.quickAddInvalid);
      return;
    }
    await addDrug({
      barcode:          quickAdd.barcode,
      name:             quickAdd.catalog.commercial_name_en,
      nameAr:           quickAdd.catalog.commercial_name_ar,
      activeIngredient: quickAdd.catalog.scientific_composition,
      company:          quickAdd.catalog.manufacturer,
      price,
      costPrice:        parseFloat(quickAdd.costPrice) || 0,
      stripsPerBox:     Math.max(1, parseInt(quickAdd.stripsPerBox, 10) || 1),
      stock,
      expiryDate:       quickAdd.expiryDate,
    });
    const drug = await getDrugByBarcode(quickAdd.barcode);
    if (drug) {
      setUnitPickerDrug(drug);
      showMsg('success', t.addedToStockAndCart(drug.name));
    }
    setQuickAdd(null);
  };

  // ── Name-search catalog fallback ─────────────────────────────────────────
  const handleCatalogSelect = async (catalogDrug: DrugCatalog) => {
    setShowCatalog(false);
    await addDrug({
      barcode:          scannedBarcode,
      name:             catalogDrug.commercial_name_en,
      nameAr:           catalogDrug.commercial_name_ar,
      activeIngredient: catalogDrug.scientific_composition,
      company:          catalogDrug.manufacturer,
      price:            catalogDrug.price_egp || 0,
      stock:            0,
      expiryDate:       '',
    });
    const newDrug = await getDrugByBarcode(scannedBarcode);
    if (newDrug) {
      setUnitPickerDrug(newDrug);
      showMsg('success', t.drugAdded(catalogDrug.commercial_name_en));
    }
    setScannedBarcode('');
  };

  const quickAddUnit = (drug: Drug, unit: SaleUnit) => {
    const available = sellableDrug(drug);
    const maxQ = maxSellQty(available, unit);
    if (maxQ < 1) {
      showMsg('error', t.onlyInStock(drug.name, maxQ));
      return;
    }
    addToCart(available, 1, unit, getUnitPrice(available, unit));
  };

  const setDrugUnitQty = (drug: Drug, unit: SaleUnit, nextQty: number) => {
    const lineKey = `${drug.id}:${unit}`;
    const otherUnit: SaleUnit = unit === 'box' ? 'strip' : 'box';
    setCart((prev) => {
      const otherQty = prev.find((l) => l.drug.id === drug.id && l.saleUnit === otherUnit)?.qty ?? 0;
      const maxForUnit =
        unit === 'box'
          ? maxBoxesGivenStrips(drug, otherQty)
          : maxStripsGivenBoxes(drug, otherQty);
      const clamped = Math.max(0, Math.min(nextQty, maxForUnit));
      const exists = prev.some((l) => l.lineKey === lineKey);
      if (clamped <= 0) {
        return prev.filter((l) => l.lineKey !== lineKey);
      }
      if (exists) {
        return prev.map((l) => (l.lineKey === lineKey ? { ...l, qty: clamped } : l));
      }
      return [
        ...prev,
        {
          drug,
          qty: clamped,
          saleUnit: unit,
          unitPrice: getUnitPrice(drug, unit),
          lineKey,
        },
      ];
    });
  };

  const addToCart = (drug: Drug, qty: number, saleUnit: SaleUnit, unitPrice: number) => {
    const lineKey = `${drug.id}:${saleUnit}`;
    setCart((prev) => {
      const available = sellableDrug(drug);
      const otherUnit: SaleUnit = saleUnit === 'box' ? 'strip' : 'box';
      const otherQty = prev.find((line) => line.drug.id === drug.id && line.saleUnit === otherUnit)?.qty ?? 0;
      const maxQ = saleUnit === 'box'
        ? maxBoxesGivenStrips(available, otherQty)
        : maxStripsGivenBoxes(available, otherQty);
      const ex = prev.find((l) => l.lineKey === lineKey);
      if (ex) {
        const merged = ex.qty + qty;
        const nextQty = Math.min(merged, maxQ);
        if (nextQty <= 0) return prev;
        return prev.map((l) =>
          l.lineKey === lineKey ? { ...l, qty: nextQty } : l,
        );
      }
      const nextQty = Math.min(qty, maxQ);
      if (nextQty <= 0) return prev;
      return [...prev, { drug: available, qty: nextQty, saleUnit, unitPrice, lineKey }];
    });
    setSearchQuery('');
    setSearchResults([]);
    showMsg('success', t.addedToCart(drug.name));
  };

  const handleUnitPickerConfirm = (items: SalePick[]) => {
    if (!unitPickerDrug) return;
    for (const item of items) {
      if (item.qty > 0) addToCart(unitPickerDrug, item.qty, item.unit, item.unitPrice);
    }
    setUnitPickerDrug(null);
  };

  const setQty = (lineKey: string, qty: number) => {
    if (qty <= 0) return setCart((p) => p.filter((l) => l.lineKey !== lineKey));
    setCart((p) =>
      p.map((l) => {
        if (l.lineKey !== lineKey) return l;
        const maxQ = maxSellQty(sellableDrug(l.drug), l.saleUnit);
        return { ...l, qty: Math.min(qty, maxQ) };
      }),
    );
  };

  const cartTotal = cart.reduce((s, l) => s + l.unitPrice * l.qty, 0);
  const cartQty   = cart.reduce((s, l) => s + l.qty, 0);

  const unitLabel = (unit: SaleUnit) =>
    unit === 'box' ? t.saleUnitBox : t.saleUnitStrip;

  // ── Complete sale ────────────────────────────────────────────────────────
  const handleSell = async () => {
    if (!cart.length) return;
    const over = cart.find((l) => {
      const need = stripsToDeduct(l.qty, l.saleUnit, l.drug);
      return need > sellableDrug(l.drug).stock;
    });
    if (over) {
      showMsg('error', t.onlyInStock(over.drug.name, maxSellQty(sellableDrug(over.drug), over.saleUnit)));
      return;
    }
    setCompleting(true);
    try {
      const soldAt = new Date();
      const receiptLines = cart.map(({ drug, qty, saleUnit, unitPrice }) => ({
        name: drug.name,
        nameAr: drug.nameAr,
        qty,
        unitPrice,
        unitLabel: unitLabel(saleUnit),
      }));
      const total = cartTotal;

      // One transaction for the whole cart: all lines are saved, or none.
      const transactionId = await recordSales(
        cart.map(({ drug, qty, saleUnit, unitPrice }) => ({
          drugId: drug.id,
          drugName: drug.name,
          quantity: qty,
          unitPrice,
          saleUnit,
          stripsPerBox: getStripsPerBox(drug),
        })),
      );

      setCompletedReceipt({ id: transactionId, lines: receiptLines, total, soldAt });
      showMsg('success', t.saleComplete(cart.length, formatEgp(total)));
      setCart([]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      showMsg(
        'error',
        msg.startsWith('Drug expired: ')
          ? t.drugExpiredCannotSell(msg.slice('Drug expired: '.length))
          : t.saleError,
      );
    }
    setCompleting(false);
  };

  const flashCls =
    flash?.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' :
    flash?.type === 'error'   ? 'border-rose-200   bg-rose-50   text-rose-800'      :
                                'border-blue-200   bg-blue-50   text-blue-800';

  return (
    <div className="page-shell" dir={isRtl ? 'rtl' : 'ltr'}>
      <div>
        <h1 className="page-title">{t.salesTitle}</h1>
        <p className="page-subtitle">{t.salesSubtitle}</p>
      </div>

      {flash && (
        <div className={`rounded-lg border px-4 py-3 text-sm font-medium ${flashCls}`}>
          {flash.text}
        </div>
      )}

      {isManager && <ExpiryAlertsBanner />}

      {/* FIX #6 — two-column POS layout on desktop */}
      <div className="flex flex-col lg:flex-row gap-5 lg:min-h-[calc(100vh-220px)]">

        {/* ── LEFT: Search + product list ── */}
        <div className="flex-1 min-w-0 flex flex-col gap-4">

          {/* Scan + Search row */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              {searching || lookingUp
                ? <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 animate-spin" />
                : <Search  className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />}
              <input
                ref={searchInputRef}
                type="text" value={searchQuery}
                autoFocus
                onChange={(e) => handleSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  clearTimeout(scanTimerRef.current);
                  const trimmed = searchQuery.trim();
                  if (searchResults.length === 1) {
                    const only = searchResults[0];
                    if (!hasStripBoxChoice(only)) {
                      quickAddUnit(only, 'box');
                    }
                  } else if (trimmed.length >= 4) {
                    setSearchQuery('');
                    setSearchResults([]);
                    void handleBarcodeScan(trimmed);
                  }
                }}
                placeholder={t.searchInStock}
                className="field-input bg-slate-50 ps-9"
              />
            </div>
            <button onClick={() => setShowScanner(true)} className="primary-btn shrink-0 px-5">
              <Camera className="w-5 h-5" />
              <span className="hidden sm:inline">{t.scanBarcode}</span>
            </button>
          </div>

          {/* FIX #4 — Quick-add panel (barcode found in catalog) */}
          {isManager && quickAdd && (
            <div className="rounded-lg border-2 border-emerald-300 bg-white overflow-hidden shadow-sm">
              <div className="flex items-center gap-2 bg-emerald-50 px-4 py-3 border-b border-emerald-200">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-sm font-bold text-emerald-800">{t.foundInDatabase}</span>
                <button onClick={() => setQuickAdd(null)} className="ms-auto text-slate-400 hover:text-slate-600">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3">
                <div className="rounded-lg bg-slate-50 p-3 text-end">
                  <p className="font-bold text-slate-900">{quickAdd.catalog.commercial_name_en}</p>
                  {quickAdd.catalog.commercial_name_ar && (
                    <p className="text-sm text-slate-500">{quickAdd.catalog.commercial_name_ar}</p>
                  )}
                  <div className="flex flex-wrap gap-2 mt-1.5 justify-end">
                    {quickAdd.catalog.manufacturer && (
                      <span className="text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full">
                        {quickAdd.catalog.manufacturer}
                      </span>
                    )}
                    {quickAdd.catalog.price_egp > 0 && (
                      <span className="text-sm font-bold text-emerald-600">
                        {formatEgp(quickAdd.catalog.price_egp)}
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1 text-end">
                    {t.quickAddPrice}
                  </label>
                  <input type="number" min="0.01" step="0.01" placeholder="0"
                    value={quickAdd.price}
                    onChange={(e) => setQuickAdd((p) => p ? { ...p, price: e.target.value } : null)}
                    className="field-input text-center"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1 text-end">
                    {t.costPriceField}
                  </label>
                  <input type="number" min="0" step="0.01" placeholder="0"
                    value={quickAdd.costPrice}
                    onChange={(e) => setQuickAdd((p) => p ? { ...p, costPrice: e.target.value } : null)}
                    className="field-input text-center"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1 text-end">
                      {t.stripsPerBoxField}
                    </label>
                    <input type="number" min="1" placeholder="1"
                      value={quickAdd.stripsPerBox}
                      onChange={(e) => setQuickAdd((p) => p ? { ...p, stripsPerBox: e.target.value } : null)}
                      className="field-input text-center"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1 text-end">
                      {t.qtyInStock}
                    </label>
                    <input type="number" min="0" placeholder="0"
                      value={quickAdd.stock}
                      onChange={(e) => setQuickAdd((p) => p ? { ...p, stock: e.target.value } : null)}
                      className="field-input text-center"
                    />
                  </div>
                </div>
                <p className="text-xs text-slate-500 text-end">{t.stockInStripsHint}</p>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1 text-end">
                    {t.expiryDateLabel}
                  </label>
                  <input type="date"
                    value={quickAdd.expiryDate}
                    onChange={(e) => setQuickAdd((p) => p ? { ...p, expiryDate: e.target.value } : null)}
                    className="field-input"
                  />
                </div>

                <button onClick={handleQuickAddSave} className="primary-btn w-full py-2.5">
                  <Plus className="w-4 h-4" /> {t.addToStockAndCart}
                </button>
              </div>
            </div>
          )}

          {/* Catalog name-search fallback */}
          {isManager && showCatalog && (
            <div className="panel-pad border-blue-200">
              <div className="flex items-center justify-between mb-3">
                <button onClick={() => setShowCatalog(false)}><X className="w-5 h-5 text-slate-400" /></button>
                <div className="flex items-center gap-2 text-blue-700">
                  <span className="font-bold text-sm">{t.searchCatalogTitle}</span>
                  <BookOpen className="w-5 h-5" />
                </div>
              </div>
              <CatalogSearch onSelect={handleCatalogSelect} autoFocus />
              <p className="text-xs text-slate-400 text-end mt-2">
                {t.barcodeLabel}: <span className="font-mono">{scannedBarcode}</span> — {t.catalogLinked}
              </p>
            </div>
          )}

          {/* Search results */}
          {searchResults.length > 0 && (
            <div className="panel overflow-hidden divide-y divide-slate-100">
              {searchResults.map((drug) => {
                const available = sellableDrug(drug);
                const multiUnit = hasStripBoxChoice(drug);
                const canBox = maxSellQty(available, 'box') >= 1;
                const canStrip = maxSellQty(available, 'strip') >= 1;
                return (
                  <div
                    key={drug.id}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3 text-start hover:bg-[#f4fbf6] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="block font-semibold text-slate-900 text-sm">{drug.name}</span>
                      {drug.nameAr && <span className="block text-xs text-slate-400">{drug.nameAr}</span>}
                      <span className={`text-xs ${isLowStock(drug) ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
                        {t.stockLabel}: {available.stock}
                        {drug.expiryDate ? ` · ${t.expShort}: ${drug.expiryDate}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={!canBox}
                        onClick={() => quickAddUnit(drug, 'box')}
                        className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        <Package className="w-3.5 h-3.5" />
                        <span>{t.saleUnitBox}</span>
                        <span>· {formatEgp(getUnitPrice(drug, 'box'))}</span>
                        <Plus className="w-3.5 h-3.5" />
                      </button>

                      {multiUnit && (
                        <button
                          type="button"
                          disabled={!canStrip}
                          onClick={() => quickAddUnit(drug, 'strip')}
                          className="flex items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-bold text-violet-700 hover:bg-violet-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>{t.saleUnitStrip}</span>
                          <span>· {formatEgp(getUnitPrice(drug, 'strip'))}</span>
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {searchResults.length === 0 && !searchQuery && !quickAdd && !showCatalog && (
            <div className="flex flex-1 flex-col items-center justify-center text-slate-300 py-16">
              <ShoppingBag className="w-12 h-12 mb-3 opacity-40" />
              <p className="text-sm font-medium">{t.searchOrScan}</p>
            </div>
          )}
        </div>

        {/* ── RIGHT: Cart / Invoice ── */}
        <div className="w-full lg:w-80 xl:w-96 shrink-0 flex flex-col panel overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-4 border-b border-slate-100">
            <Receipt className="w-4 h-4 text-slate-400" />
            <h2 className="font-bold text-slate-900 text-sm">{t.invoice}</h2>
            <span className="ms-auto text-xs text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
              {t.cartItems(cart.length)}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-50">
            {!cart.length ? (
              <div className="flex flex-col items-center justify-center h-full py-16 text-slate-300">
                <ShoppingBag className="w-10 h-10 mb-2 opacity-30" />
                <p className="text-sm">{t.cartEmpty}</p>
              </div>
            ) : cart.map(({ drug, qty, saleUnit, unitPrice, lineKey }) => {
              const available = sellableDrug(drug);
              const multiUnit = hasStripBoxChoice(drug);
              const otherUnit: SaleUnit = saleUnit === 'box' ? 'strip' : 'box';
              const boxQty = cart.find((l) => l.drug.id === drug.id && l.saleUnit === 'box')?.qty ?? 0;
              const stripQty = cart.find((l) => l.drug.id === drug.id && l.saleUnit === 'strip')?.qty ?? 0;
              const maxBoxQ = maxBoxesGivenStrips(available, stripQty);
              const maxStripQ = maxStripsGivenBoxes(available, boxQty);
              const maxQ = saleUnit === 'box' ? maxBoxQ : maxStripQ;
              const hasOtherInCart = cart.some((l) => l.drug.id === drug.id && l.saleUnit === otherUnit);
              const canAddOther = otherUnit === 'box' ? maxBoxQ >= 1 : maxStripQ >= 1;
              const isEditing = editingLineKey === lineKey;

              return (
              <div key={lineKey} className="px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 truncate">{drug.name}</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {formatEgp(unitPrice)} × {qty} · {unitLabel(saleUnit)}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingLineKey(isEditing ? null : lineKey)}
                        className={`transition-colors ${isEditing ? 'text-[#0d493a]' : 'text-slate-300 hover:text-[#0d493a]'}`}
                        title={t.editDrug}
                      >
                        {isEditing ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) setEditingLineKey(null);
                          setCart((p) => p.filter((l) => l.lineKey !== lineKey));
                        }}
                        className="text-slate-300 hover:text-rose-400 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <span className="text-sm font-bold text-emerald-600">
                      {formatEgp(unitPrice * qty)}
                    </span>
                  </div>
                </div>

                {isEditing ? (
                  <div className="mt-2.5 space-y-2 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <Package className="w-3.5 h-3.5 text-emerald-600" />
                        {t.saleUnitBox} · {formatEgp(getUnitPrice(drug, 'box'))}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => setDrugUnitQty(drug, 'box', boxQty - 1)} disabled={boxQty <= 0}
                          className="rounded-lg border border-slate-200 bg-white p-1 hover:bg-slate-50 disabled:opacity-40">
                          <Minus className="w-3 h-3 text-slate-600" />
                        </button>
                        <input type="number" value={boxQty} min={0} max={maxBoxQ}
                          onChange={(e) => setDrugUnitQty(drug, 'box', parseInt(e.target.value, 10) || 0)}
                          className="w-10 text-center text-xs font-bold border border-slate-200 rounded-lg py-1 bg-white" />
                        <button type="button" onClick={() => setDrugUnitQty(drug, 'box', boxQty + 1)} disabled={boxQty >= maxBoxQ}
                          className="rounded-lg border border-slate-200 bg-white p-1 hover:bg-slate-50 disabled:opacity-40">
                          <Plus className="w-3 h-3 text-slate-600" />
                        </button>
                      </div>
                    </div>

                    {multiUnit && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                          <Layers className="w-3.5 h-3.5 text-violet-600" />
                          {t.saleUnitStrip} · {formatEgp(getUnitPrice(drug, 'strip'))}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button type="button" onClick={() => setDrugUnitQty(drug, 'strip', stripQty - 1)} disabled={stripQty <= 0}
                            className="rounded-lg border border-slate-200 bg-white p-1 hover:bg-slate-50 disabled:opacity-40">
                            <Minus className="w-3 h-3 text-slate-600" />
                          </button>
                          <input type="number" value={stripQty} min={0} max={maxStripQ}
                            onChange={(e) => setDrugUnitQty(drug, 'strip', parseInt(e.target.value, 10) || 0)}
                            className="w-10 text-center text-xs font-bold border border-slate-200 rounded-lg py-1 bg-white" />
                          <button type="button" onClick={() => setDrugUnitQty(drug, 'strip', stripQty + 1)} disabled={stripQty >= maxStripQ}
                            className="rounded-lg border border-slate-200 bg-white p-1 hover:bg-slate-50 disabled:opacity-40">
                            <Plus className="w-3 h-3 text-slate-600" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    <button onClick={() => setQty(lineKey, qty - 1)}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 hover:bg-slate-50">
                      <Minus className="w-3.5 h-3.5 text-slate-600" />
                    </button>
                    <input type="number" value={qty} min={1} max={maxQ}
                      onChange={(e) => setQty(lineKey, parseInt(e.target.value) || 1)}
                      className="w-12 text-center text-sm font-bold border border-slate-200 rounded-lg py-1
                        focus:outline-none focus:ring-2 focus:ring-[#0d493a]" />
                    <button onClick={() => setQty(lineKey, qty + 1)} disabled={qty >= maxQ}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 hover:bg-slate-50
                        disabled:opacity-40 disabled:cursor-not-allowed">
                      <Plus className="w-3.5 h-3.5 text-slate-600" />
                    </button>

                    {multiUnit && !hasOtherInCart && (
                      <button
                        type="button"
                        disabled={!canAddOther}
                        onClick={() => setDrugUnitQty(drug, otherUnit, 1)}
                        className="ms-auto flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3 h-3" />
                        <span>{otherUnit === 'box' ? t.saleUnitBox : t.saleUnitStrip}</span>
                      </button>
                    )}

                    {qty >= maxQ && maxQ > 0 && (
                      <span className="flex items-center gap-1 text-xs text-rose-500">
                        <AlertTriangle className="w-3 h-3" /> {t.maxStock(maxQ)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );})}
          </div>

          {/* Summary + Checkout */}
          <div className="border-t border-slate-100 p-5 space-y-4 bg-slate-50">
            {cart.length > 0 && (
              <div className="space-y-1">
                {cart.map(({ drug, qty, unitPrice, saleUnit, lineKey }) => (
                  <div key={lineKey} className="flex justify-between text-xs text-slate-500">
                    <span>{formatEgp(unitPrice * qty)}</span>
                    <span className="truncate max-w-[180px] text-end">
                      {drug.name} ({unitLabel(saleUnit)})
                    </span>
                  </div>
                ))}
                <div className="flex justify-between items-end pt-2 border-t border-dashed border-slate-200">
                  <div className="text-xs text-slate-400">{t.cartItems(cartQty)}</div>
                  <div className="text-2xl font-bold text-slate-900">{formatEgp(cartTotal)}</div>
                </div>
              </div>
            )}

            <button onClick={handleSell} disabled={!cart.length || completing}
              className="primary-btn w-full py-3 text-base">
              {completing
                ? <><Loader2 className="w-5 h-5 animate-spin" /> {t.saving}</>
                : <><ShoppingBag className="w-5 h-5" /> {t.completeSale} — {formatEgp(cartTotal)}</>}
            </button>

            {cart.length > 0 && (
              <button onClick={() => setCart([])}
                className="flex w-full items-center justify-center gap-1.5 py-1.5
                  text-xs text-slate-400 hover:text-rose-400 transition-colors">
                <Trash2 className="w-3.5 h-3.5" /> {t.clearCart}
              </button>
            )}
          </div>
        </div>
      </div>

      {showScanner && (
        <BarcodeScanner onScan={handleBarcodeScan} onClose={() => setShowScanner(false)} />
      )}

      {unitPickerDrug && (
        <SaleUnitPicker
          drug={unitPickerDrug}
          onConfirm={handleUnitPickerConfirm}
          onClose={() => setUnitPickerDrug(null)}
        />
      )}

      {completedReceipt && (
        <ReceiptModal
          receipt={completedReceipt}
          onClose={() => setCompletedReceipt(null)}
        />
      )}
    </div>
  );
};
