import { readSheet } from 'read-excel-file/universal';
import writeXlsxFile, { type SheetData } from 'write-excel-file/universal';

/**
 * Safe, zero-SheetJS spreadsheet parser & exporter for WALLDECOR99.
 * Replaces vulnerable `xlsx@0.18.5` with maintained `read-excel-file` + `write-excel-file`
 * for `.xlsx` workbooks and a pure RFC-4180 CSV parser/serializer for `.csv` files.
 */

const FORBIDDEN_HEADER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, string>[];
}

function sanitizeHeaderName(raw: unknown, fallbackIndex: number): string {
  const trimmed = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return `Column_${fallbackIndex + 1}`;
  if (FORBIDDEN_HEADER_KEYS.has(trimmed)) {
    return `col_${fallbackIndex + 1}`;
  }
  return trimmed;
}

function stringifyCellValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  return String(value);
}

/**
 * Parses RFC-4180 CSV text (including UTF-8 BOM, quoted fields, escaped quotes,
 * embedded commas, and embedded newlines) into headers and stringified row maps.
 */
export function parseCsvText(csvText: string): ParsedSpreadsheet {
  const clean = csvText.replace(/^\uFEFF/, '');
  const table: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      table.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      table.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    table.push(row);
  }

  // Drop trailing completely empty lines
  const nonEmpty = table.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmpty.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmpty[0].map((h, idx) => sanitizeHeaderName(h, idx));
  const rows: Record<string, string>[] = [];

  for (let rIdx = 1; rIdx < nonEmpty.length; rIdx += 1) {
    const rawRow = nonEmpty[rIdx];
    const record: Record<string, string> = Object.create(null);
    for (let cIdx = 0; cIdx < headers.length; cIdx += 1) {
      record[headers[cIdx]] = (rawRow[cIdx] ?? '').trim();
    }
    rows.push({ ...record });
  }

  return { headers, rows };
}

function escapeCsvCell(value: string): string {
  const str = String(value ?? '');
  // Guard against spreadsheet formula injection when exporting arbitrary strings
  const neutralized = /^[=+\-@\t\r]/.test(str) && !/^\+\d/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function buildCsvText(
  headers: readonly string[],
  rows: Array<Record<string, string>>
): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) =>
    headers.map((h) => escapeCsvCell(row[h] ?? '')).join(',')
  );
  return [headerLine, ...dataLines].join('\r\n');
}

export async function buildXlsxBlob(
  headers: readonly string[],
  rows: Array<Record<string, string>>,
  sheetName = 'WALLDECOR99_Products'
): Promise<Blob> {
  const sheetData: SheetData = [
    headers.map((h) => ({ value: h, type: String, fontWeight: 'bold' as const })),
    ...rows.map((row) =>
      headers.map((h) => ({
        value: String(row[h] ?? ''),
        type: String,
      }))
    ),
  ];

  const safeSheetName = sheetName.slice(0, 31) || 'Sheet1';
  return writeXlsxFile(sheetData, { sheet: safeSheetName }).toBlob();
}

export async function parseXlsxBuffer(input: Blob | ArrayBuffer): Promise<ParsedSpreadsheet> {
  const rawTable = await readSheet(input);
  const nonEmpty = rawTable.filter((r) =>
    r.some((cell) => stringifyCellValue(cell).trim() !== '')
  );
  if (nonEmpty.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmpty[0].map((cell, idx) => sanitizeHeaderName(stringifyCellValue(cell), idx));
  const rows: Record<string, string>[] = [];

  for (let rIdx = 1; rIdx < nonEmpty.length; rIdx += 1) {
    const rawRow = nonEmpty[rIdx];
    const record: Record<string, string> = Object.create(null);
    for (let cIdx = 0; cIdx < headers.length; cIdx += 1) {
      record[headers[cIdx]] = stringifyCellValue(rawRow[cIdx]);
    }
    rows.push({ ...record });
  }

  return { headers, rows };
}

export async function parseSpreadsheetFile(
  file: Pick<File, 'name' | 'arrayBuffer'> & Partial<Pick<File, 'text'>>
): Promise<ParsedSpreadsheet> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const text =
      typeof file.text === 'function'
        ? await file.text()
        : new TextDecoder('utf-8').decode(await file.arrayBuffer());
    return parseCsvText(text);
  }

  if (lowerName.endsWith('.xls') && !lowerName.endsWith('.xlsx')) {
    throw new Error(
      'Legacy binary .xls format is disabled for security. Please save your spreadsheet as .xlsx or .csv and upload again.'
    );
  }

  const buffer = await file.arrayBuffer();
  return parseXlsxBuffer(buffer);
}
