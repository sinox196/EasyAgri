import ExcelJS from 'exceljs';
import { FileError, readTable, Table } from './table';
import { Cell, CellError, Column, convert, display, enumHint, formatHint, normalizeLabel, Value } from './values';

export { FileError, parseCsv, readTable } from './table';
export type { Table } from './table';
export { CellError, convert, normalizeLabel, toBool, toDay, toDecimal } from './values';
export type { Cell, Column, ColumnType, Value } from './values';

/** Description d'un type de données à reprendre : colonnes du modèle, clé d'unicité. */
export interface ImportSpec {
  /** Identifiant dans l'adresse (« salaries »). */
  kind: string;
  title: string;
  description: string;
  columns: Column[];
  /** Colonne qui identifie une ligne : deux lignes ne peuvent pas avoir la même valeur. */
  key?: string;
  /** Nombre de lignes au plus (5 000 par défaut). */
  maxRows?: number;
  /** Ordre conseillé : les types de données à importer avant celui-ci. */
  after?: string[];
}

export type Row = Record<string, Value>;
export interface Line {
  line: number;
  data: Row;
}

export interface Issue {
  /** Ligne du fichier (0 = le fichier entier). */
  line: number;
  column?: string;
  value?: string;
  message: string;
}

export interface ImportReport {
  kind: string;
  title: string;
  fileName: string;
  /** Lignes de données lues. */
  total: number;
  /** Lignes sans erreur. */
  valid: number;
  issues: Issue[];
  /** Colonnes du fichier qui ne correspondent à aucune colonne du modèle (ignorées). */
  ignoredColumns: string[];
  /** true seulement si les données ont été enregistrées. */
  committed: boolean;
  created: number;
  updated: number;
  unchanged: number;
  /** Remarques sans gravité (ex. : « 3 équipes créées »). */
  notes: string[];
  /** Aperçu des premières lignes converties. */
  preview: Row[];
}

/** Lit le fichier et convertit chaque ligne. Les erreurs sont rendues, pas levées. */
export async function parseFile(spec: ImportSpec, data: Uint8Array): Promise<{ lines: Line[]; issues: Issue[]; ignoredColumns: string[]; total: number }> {
  let table: Table;
  try {
    table = await readTable(data);
  } catch (e) {
    if (e instanceof FileError) return { lines: [], issues: [{ line: 0, message: e.message }], ignoredColumns: [], total: 0 };
    throw e;
  }
  return mapTable(spec, table);
}

export function mapTable(spec: ImportSpec, table: Table): { lines: Line[]; issues: Issue[]; ignoredColumns: string[]; total: number } {
  const issues: Issue[] = [];
  const names = new Map<string, Column>();
  for (const c of spec.columns) for (const n of [c.header, c.key, ...(c.aliases ?? [])]) names.set(normalizeLabel(n), c);
  const positions = new Map<Column, number>();
  const ignoredColumns: string[] = [];
  table.headers.forEach((h, i) => {
    if (!h) return;
    const col = names.get(normalizeLabel(h));
    if (!col) ignoredColumns.push(h);
    else if (positions.has(col)) issues.push({ line: table.headerLine, column: col.header, message: 'colonne présente deux fois' });
    else positions.set(col, i);
  });
  for (const c of spec.columns)
    if (c.required && !positions.has(c)) issues.push({ line: table.headerLine, column: c.header, message: 'colonne obligatoire absente du fichier' });
  const total = table.rows.length;
  const max = spec.maxRows ?? 5000;
  if (total > max) issues.push({ line: 0, message: `${total} lignes : ${max} au plus par fichier, découpez-le` });
  if (!total) issues.push({ line: 0, message: 'aucune ligne de données sous les titres' });
  if (issues.length) return { lines: [], issues, ignoredColumns, total };

  const lines: Line[] = [];
  const seen = new Map<string, number>();
  for (const r of table.rows) {
    const data: Row = {};
    let ok = true;
    for (const c of spec.columns) {
      const pos = positions.get(c);
      const raw: Cell = pos == null ? null : (r.cells[pos] ?? null);
      try {
        data[c.key] = convert(c, raw);
      } catch (e) {
        if (!(e instanceof CellError)) throw e;
        ok = false;
        issues.push({ line: r.line, column: c.header, value: display(raw), message: e.message });
      }
    }
    if (ok && spec.key) {
      const k = String(data[spec.key] ?? '');
      const first = seen.get(k);
      if (k && first != null) {
        ok = false;
        const col = spec.columns.find((c) => c.key === spec.key)!;
        issues.push({ line: r.line, column: col.header, value: k, message: `en double : déjà ligne ${first}` });
      } else if (k) seen.set(k, r.line);
    }
    if (ok) lines.push({ line: r.line, data });
  }
  return { lines, issues, ignoredColumns, total };
}

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F5132' } };
const REQUIRED_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8A1C1C' } };

/** Modèle Excel à remplir : feuille « Données » (titres, listes déroulantes, formats) et feuille « Aide ». */
export async function buildTemplate(spec: ImportSpec, appName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = `Easy Suite · ${appName}`;
  wb.created = new Date();
  const ws = wb.addWorksheet('Données', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = spec.columns.map((c) => ({
    header: c.required ? `${c.header} *` : c.header,
    key: c.key,
    width: Math.min(Math.max(c.header.length + 4, c.type === 'date' ? 13 : 12, (c.example ?? '').length + 2), 45),
    style: ['text', 'code', 'list', 'email'].includes(c.type) ? { numFmt: '@' } : c.type === 'date' ? { numFmt: 'dd/mm/yyyy' } : {},
  }));
  const head = ws.getRow(1);
  head.height = 30;
  spec.columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = c.required ? REQUIRED_FILL : HEADER_FILL;
    cell.alignment = { vertical: 'middle', wrapText: true };
    cell.note = [formatHint(c), c.help].filter(Boolean).join('\n');
  });
  const lastRow = (spec.maxRows ?? 5000) + 1;
  spec.columns.forEach((c, i) => {
    const letter = ws.getColumn(i + 1).letter;
    const list = c.type === 'enum' ? (c.values ?? []).map((v) => c.labels?.[v] ?? v) : c.type === 'bool' ? ['oui', 'non'] : null;
    if (list && list.join(',').length < 250 && !list.some((x) => x.includes(',') || x.includes('"')))
      (ws as unknown as { dataValidations: { add(ref: string, v: ExcelJS.DataValidation): void } }).dataValidations.add(`${letter}2:${letter}${lastRow}`, {
        type: 'list',
        allowBlank: !c.required,
        formulae: [`"${list.join(',')}"`],
        showErrorMessage: true,
        errorTitle: c.header,
        error: `Valeur attendue : ${enumHint(c) || 'oui, non'}`,
      });
  });

  const help = wb.addWorksheet('Aide');
  help.columns = [
    { header: 'Colonne', key: 'col', width: 30 },
    { header: 'Obligatoire', key: 'req', width: 12 },
    { header: 'Format', key: 'fmt', width: 48 },
    { header: 'Exemple', key: 'ex', width: 26 },
    { header: 'Explication', key: 'help', width: 70 },
  ];
  help.spliceRows(1, 0, [`${appName} — ${spec.title}`], [spec.description], [
    'Remplir la feuille « Données » : une ligne par élément, sans changer les titres. Les colonnes rouges sont obligatoires. ' +
      'Puis, dans le logiciel : menu « Reprise des données » → Vérifier → Importer.',
  ], []);
  help.getRow(1).font = { bold: true, size: 14 };
  for (const r of [2, 3]) help.getRow(r).alignment = { wrapText: true };
  help.mergeCells('A2:E2');
  help.mergeCells('A3:E3');
  help.getRow(2).height = 32;
  help.getRow(3).height = 32;
  const titles = help.getRow(5);
  titles.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  titles.eachCell((cell) => (cell.fill = HEADER_FILL));
  for (const c of spec.columns) {
    const r = help.addRow({ col: c.header, req: c.required ? 'oui' : 'non', fmt: formatHint(c), ex: c.example ?? '', help: c.help ?? '' });
    r.alignment = { vertical: 'top', wrapText: true };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export interface Outcome {
  created?: number;
  updated?: number;
  unchanged?: number;
  notes?: string[];
}

/** Ce qu'un logiciel déclare pour un type de données : contrôles en base et enregistrement. */
export interface ImportHandler<Ctx> {
  spec: ImportSpec;
  /** Contrôles qui demandent la base (code inconnu, compte absent…). Aucune écriture. */
  check?: (lines: Line[], ctx: Ctx) => Promise<Issue[]>;
  /** Enregistrement (appelé seulement si aucune erreur). Création ou mise à jour selon la clé : relancer le même fichier ne duplique rien. */
  commit: (lines: Line[], ctx: Ctx) => Promise<Outcome>;
}

export type ImportMode = 'verifier' | 'importer';

export interface ImportKindInfo {
  kind: string;
  title: string;
  description: string;
  after: string[];
  columns: { header: string; required: boolean; format: string; example: string; help: string }[];
}

/** Ensemble des imports d'un logiciel. */
export class ImportRegistry<Ctx> {
  private readonly handlers = new Map<string, ImportHandler<Ctx>>();

  constructor(readonly appName: string) {}

  register(h: ImportHandler<Ctx>): this {
    if (this.handlers.has(h.spec.kind)) throw new Error(`import ${h.spec.kind} déclaré deux fois`);
    this.handlers.set(h.spec.kind, h);
    return this;
  }

  has(kind: string): boolean {
    return this.handlers.has(kind);
  }

  list(): ImportKindInfo[] {
    return [...this.handlers.values()].map(({ spec }) => ({
      kind: spec.kind,
      title: spec.title,
      description: spec.description,
      after: spec.after ?? [],
      columns: spec.columns.map((c) => ({ header: c.header, required: !!c.required, format: formatHint(c), example: c.example ?? '', help: c.help ?? '' })),
    }));
  }

  /** Nom de fichier et contenu du modèle Excel. */
  async template(kind: string): Promise<{ fileName: string; content: Buffer }> {
    const h = this.get(kind);
    const app = this.appName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return { fileName: `modele-${app}-${h.spec.kind}.xlsx`, content: await buildTemplate(h.spec, this.appName) };
  }

  /** « verifier » : lit et contrôle sans rien écrire. « importer » : contrôle puis enregistre si tout est correct. */
  async run(kind: string, data: Uint8Array, fileName: string, mode: ImportMode, ctx: Ctx): Promise<ImportReport> {
    const h = this.get(kind);
    const parsed = await parseFile(h.spec, data);
    const issues = [...parsed.issues];
    // Contrôles en base sur les lignes lisibles, même si d'autres lignes ont des erreurs de saisie :
    // l'utilisateur voit tout d'un coup. Une erreur de structure (colonne absente…) ne laisse aucune ligne.
    if (parsed.lines.length && h.check) issues.push(...(await h.check(parsed.lines, ctx)));
    issues.sort((a, b) => a.line - b.line);
    const bad = new Set(issues.map((i) => i.line));
    const report: ImportReport = {
      kind,
      title: h.spec.title,
      fileName,
      total: parsed.total,
      valid: parsed.lines.filter((l) => !bad.has(l.line)).length,
      issues: issues.slice(0, 500),
      ignoredColumns: parsed.ignoredColumns,
      committed: false,
      created: 0,
      updated: 0,
      unchanged: 0,
      notes: issues.length > 500 ? [`${issues.length} erreurs : seules les 500 premières sont affichées`] : [],
      preview: parsed.lines.slice(0, 10).map((l) => l.data),
    };
    if (mode === 'importer' && !issues.length && parsed.lines.length) {
      try {
        const out = await h.commit(parsed.lines, ctx);
        Object.assign(report, { committed: true, created: out.created ?? 0, updated: out.updated ?? 0, unchanged: out.unchanged ?? 0 });
        report.notes.push(...(out.notes ?? []));
      } catch (e) {
        if (!(e instanceof LineError)) throw e;
        report.issues.push({ line: e.line, column: e.column, message: e.message });
        report.valid = Math.max(0, report.valid - 1);
        report.notes.push('Rien n’a été enregistré : corrigez la ligne signalée puis relancez.');
      }
    }
    return report;
  }

  private get(kind: string): ImportHandler<Ctx> {
    const h = this.handlers.get(kind);
    if (!h) throw new UnknownImportError(kind);
    return h;
  }
}

export class UnknownImportError extends Error {
  constructor(readonly kind: string) {
    super(`type d'import inconnu : ${kind}`);
  }
}

/** Erreur d'une ligne détectée pendant l'enregistrement : l'import entier est annulé. */
export class LineError extends Error {
  constructor(
    readonly line: number,
    message: string,
    readonly column?: string,
  ) {
    super(message);
  }
}

/** Raccourci : erreur rattachée à une ligne et une colonne. */
export const issue = (line: number, column: string | undefined, message: string, value?: unknown): Issue => ({
  line,
  column,
  message,
  ...(value == null || value === '' ? {} : { value: Array.isArray(value) ? value.join(', ') : String(value) }),
});
