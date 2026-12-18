import ExcelJS from 'exceljs';
import { Cell, isEmpty } from './values';

/** Fichier refusé avant toute lecture des lignes (format, feuille vide…). */
export class FileError extends Error {}

export interface Table {
  sheet: string;
  /** Numéro de la ligne des titres dans le fichier (1 = première ligne). */
  headerLine: number;
  headers: string[];
  rows: { line: number; cells: Cell[] }[];
}

const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const isPdf = (b: Uint8Array) => b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
const isOle = (b: Uint8Array) => b.length > 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

/** Feuilles du modèle qui ne contiennent pas de données. */
const HELP_SHEETS = new Set(['aide', 'help', 'lisezmoi', 'notice']);

export async function readTable(data: Uint8Array): Promise<Table> {
  if (!data.length) throw new FileError('fichier vide');
  if (isPdf(data))
    throw new FileError(
      'Un PDF ne peut pas être importé tel quel : exportez les données de l’ancien logiciel en Excel ou en CSV, ou recopiez-les dans le modèle (voir le guide de migration).',
    );
  if (isOle(data)) throw new FileError('Ancien format Excel (.xls) : ouvrez le fichier dans Excel et enregistrez-le en .xlsx, puis recommencez.');
  return isZip(data) ? readXlsx(data) : readCsv(data);
}

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v == null) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return cellValue((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ('text' in v) return String((v as { text: unknown }).text);
    if ('error' in v) return null;
  }
  return String(v);
}

async function readXlsx(data: Uint8Array): Promise<Table> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(data) as unknown as ExcelJS.Buffer);
  } catch {
    throw new FileError('Fichier Excel illisible : enregistrez-le de nouveau en .xlsx.');
  }
  const ws = wb.worksheets.find((w) => w.state === 'visible' && !HELP_SHEETS.has(w.name.toLowerCase().replace(/[^a-z]/g, '')) && w.actualRowCount > 0);
  if (!ws) throw new FileError('Aucune feuille de données dans le classeur.');
  const lines: { line: number; cells: Cell[] }[] = [];
  ws.eachRow({ includeEmpty: false }, (row, line) => {
    const cells: Cell[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cells[col - 1] = cellValue(cell.value);
    });
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = null;
    lines.push({ line, cells });
  });
  return toTable(ws.name, lines);
}

function decode(data: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(data);
  // Exports Windows (ancien ERP) : souvent en Windows-1252 ; le caractère de remplacement trahit un mauvais décodage.
  if (utf8.includes('\uFFFD')) return new TextDecoder('windows-1252').decode(data);
  return utf8.replace(/^\uFEFF/, '');
}

/** CSV : séparateur deviné (point-virgule, virgule ou tabulation), guillemets doubles, retours à la ligne entre guillemets. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const count = (c: string) => firstLine.split(c).length - 1;
  const sep = [';', '\t', ','].sort((a, b) => count(b) - count(a))[0];
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === sep) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      out.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    out.push(row);
  }
  return out;
}

function readCsv(data: Uint8Array): Table {
  const text = decode(data);
  if (/[\u0000-\u0008\u000e-\u001f]/.test(text.slice(0, 2000))) throw new FileError('Format non reconnu : fichier Excel (.xlsx) ou CSV attendu.');
  const rows = parseCsv(text).map((cells, i) => ({ line: i + 1, cells: cells.map((c) => (c.trim() === '' ? null : c)) as Cell[] }));
  return toTable('CSV', rows);
}

function toTable(sheet: string, lines: { line: number; cells: Cell[] }[]): Table {
  const nonEmpty = lines.filter((l) => l.cells.some((c) => !isEmpty(c)));
  const header = nonEmpty[0];
  if (!header) throw new FileError('Le fichier ne contient aucune ligne.');
  const headers = header.cells.map((c) => (c == null ? '' : String(c).trim()));
  return { sheet, headerLine: header.line, headers, rows: nonEmpty.slice(1) };
}
