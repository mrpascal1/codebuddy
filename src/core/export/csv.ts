/** Table cell value; undefined and null become empty cells. */
export type Cell = string | number | boolean | undefined | null;

export interface CsvTable {
  /** File name inside the ZIP, e.g. `module-metrics.csv`. */
  name: string;
  /** Shown in the export dialog. */
  title: string;
  headers: string[];
  rows: Cell[][];
}

/** UTF-8 byte order mark, so Excel reads non-ASCII names correctly. */
export const BOM = '﻿';

/** One CSV field (RFC 4180). Text that a spreadsheet would run as a formula gets a leading apostrophe. */
export function csvField(v: Cell): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : '';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A whole CSV document: BOM, header row, CRLF line ends. */
export function toCsv(headers: string[], rows: Cell[][]): string {
  const lines = [headers.map(csvField).join(',')];
  for (const r of rows) lines.push(r.map(csvField).join(','));
  return BOM + lines.join('\r\n') + '\r\n';
}
