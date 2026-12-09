/** Safe CSV building for Excel: quotes cells, blocks formula injection, adds a UTF-8 BOM. */
import { saveFileWithPicker } from './saveFile';

export type CsvCell = string | number | null | undefined;

export function csvCell(value: CsvCell): string {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = value;
  // A cell starting with = + - @ would be run as a formula by Excel/Sheets.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildCsv(rows: CsvCell[][]): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

/** Prompts where to save (or downloads). The BOM makes Excel read Arabic text correctly. */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  void saveFileWithPicker(blob, {
    suggestedName: filename,
    mimeType: 'text/csv',
    description: 'CSV File',
    extensions: ['.csv'],
  });
}
