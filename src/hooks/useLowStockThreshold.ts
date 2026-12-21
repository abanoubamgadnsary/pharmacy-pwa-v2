import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { DEFAULT_LOW_STOCK_BOXES } from '../utils/units';

const SETTING_KEY = 'low_stock_threshold_boxes';

export function useLowStockThreshold(): number {
  const setting = useLiveQuery(() => db.settings.get(SETTING_KEY), []);
  const value = Number(setting?.value);
  return Number.isInteger(value) && value >= 0 && value <= 10000
    ? value
    : DEFAULT_LOW_STOCK_BOXES;
}
