/**
 * Conversion des cellules lues (Excel ou CSV) vers des valeurs propres : formats français acceptés
 * (31/12/2026, 1 234,500, oui/non), messages d'erreur en français.
 */

export type Cell = string | number | boolean | Date | null;

export type ColumnType = 'text' | 'code' | 'int' | 'decimal' | 'date' | 'bool' | 'enum' | 'email' | 'list';

export interface Column {
  /** Nom du champ dans la ligne convertie. */
  key: string;
  /** Titre de la colonne dans le modèle Excel. */
  header: string;
  type: ColumnType;
  required?: boolean;
  /** enum : valeurs acceptées (forme canonique). */
  values?: readonly string[];
  /** enum : libellés acceptés aussi (« Saisonnier » pour SAISONNIER). */
  labels?: Readonly<Record<string, string>>;
  /** decimal : nombre de décimales au plus (3 par défaut, le millime). */
  decimals?: number;
  /** int, decimal : bornes. */
  min?: number;
  max?: number;
  /** text, code, list : longueur maximale d'une valeur. */
  maxLength?: number;
  /** Exemple affiché dans la feuille « Aide ». */
  example?: string;
  /** Explication affichée dans la feuille « Aide ». */
  help?: string;
  /** Autres titres reconnus (exports de l'ancien ERP). */
  aliases?: readonly string[];
}

export type Value = string | number | boolean | string[] | null;

export class CellError extends Error {}

/** Minuscules, sans accents ni ponctuation : « Date d'embauche * » → « datedembauche ». */
export function normalizeLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\*/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** Texte affiché d'une cellule (pour le rapport). */
export function display(v: Cell): string {
  if (v == null) return '';
  if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  return String(v);
}

export function isEmpty(v: Cell): boolean {
  return v == null || (typeof v === 'string' && v.trim() === '');
}

const pad = (n: number) => String(n).padStart(2, '0');

function isoDay(y: number, m: number, d: number): string {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) throw new CellError('date inexistante');
  if (y < 1900 || y > 2100) throw new CellError('année hors limites');
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Date au format AAAA-MM-JJ. Excel (date ou numéro de série), JJ/MM/AAAA, JJ-MM-AAAA, JJ.MM.AAAA, AAAA-MM-JJ. */
export function toDay(v: Cell): string {
  if (v instanceof Date) {
    if (isNaN(v.getTime())) throw new CellError('date invalide');
    // Excel stocke une date sans fuseau ; exceljs la rend à minuit UTC. Une heure parasite (23:59:59.999) arrondit au jour suivant.
    const t = new Date(v.getTime() + 500);
    return isoDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 1 || v > 80000) throw new CellError('date invalide');
    const t = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return isoDay(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return isoDay(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?: .*)?$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return isoDay(y, +m[2], +m[1]);
  }
  throw new CellError('date attendue au format JJ/MM/AAAA');
}

/**
 * Nombre décimal en texte (« 1234.5 »). Accepte 1 234,500 · 1.234,500 · 1,234.500 · 850 · 850.000.
 * Le séparateur décimal est le dernier rencontré quand il y en a deux.
 */
export function toDecimal(v: Cell, decimals = 3): string {
  let n: string;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new CellError('nombre attendu');
    // Les nombres d'Excel sont des flottants : on arrondit au nombre de décimales permis.
    n = v.toFixed(decimals);
  } else {
    let s = String(v).trim().replace(/[\s\u00a0\u202f']/g, '').replace(/(DT|TND|EUR|€|USD|\$)$/i, '');
    const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (comma >= 0) {
      if ((s.match(/,/g) ?? []).length > 1) throw new CellError('nombre illisible');
      s = s.replace(',', '.');
    } else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, '');
    if (!/^-?\d+(\.\d+)?$/.test(s)) throw new CellError('nombre attendu');
    const [, frac = ''] = s.split('.');
    if (frac.replace(/0+$/, '').length > decimals) throw new CellError(`${decimals} décimale(s) au plus`);
    n = s;
  }
  const neg = n.startsWith('-');
  let [int, frac = ''] = n.replace('-', '').split('.');
  int = int.replace(/^0+(?=\d)/, '');
  frac = frac.replace(/0+$/, '');
  const out = frac ? `${int}.${frac}` : int;
  return neg && out !== '0' ? `-${out}` : out;
}

const TRUE = new Set(['oui', 'o', 'yes', 'y', 'true', 'vrai', '1', 'x']);
const FALSE = new Set(['non', 'n', 'no', 'false', 'faux', '0', '']);

export function toBool(v: Cell): boolean {
  if (typeof v === 'boolean') return v;
  const s = normalizeLabel(String(v ?? ''));
  if (TRUE.has(s)) return true;
  if (FALSE.has(s)) return false;
  throw new CellError('oui ou non attendu');
}

/** Valeur d'une colonne, ou null si la cellule est vide. Lève CellError si elle est invalide. */
export function convert(col: Column, raw: Cell): Value {
  if (isEmpty(raw)) {
    if (col.type === 'bool' && !col.required) return null;
    if (col.required) throw new CellError('obligatoire');
    return col.type === 'list' ? [] : null;
  }
  const text = () => {
    if (typeof raw === 'number' && !Number.isSafeInteger(raw) && Math.abs(raw) > 1e15)
      throw new CellError('nombre trop long pour Excel : mettez la colonne au format Texte et ressaisissez');
    const s = raw instanceof Date ? display(raw) : String(raw).replace(/\s+/g, ' ').trim();
    if (col.maxLength && s.length > col.maxLength) throw new CellError(`${col.maxLength} caractères au plus`);
    return s;
  };
  switch (col.type) {
    case 'text':
      return text();
    case 'code':
      return text().toUpperCase().replace(/\s+/g, '');
    case 'email': {
      const s = text().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new CellError('adresse e-mail invalide');
      return s;
    }
    case 'list': {
      const items = text()
        .split(/[,;|/]/)
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean);
      for (const i of items) if (col.maxLength && i.length > col.maxLength) throw new CellError(`${col.maxLength} caractères au plus par valeur`);
      if (col.required && !items.length) throw new CellError('obligatoire');
      return [...new Set(items)];
    }
    case 'int': {
      const d = toDecimal(raw, 0);
      const n = Number(d);
      if (col.min != null && n < col.min) throw new CellError(`minimum ${col.min}`);
      if (col.max != null && n > col.max) throw new CellError(`maximum ${col.max}`);
      return n;
    }
    case 'decimal': {
      const d = toDecimal(raw, col.decimals ?? 3);
      const n = Number(d);
      if (col.min != null && n < col.min) throw new CellError(col.min === 0 ? 'nombre positif attendu' : `minimum ${col.min}`);
      if (col.max != null && n > col.max) throw new CellError(`maximum ${col.max}`);
      return d;
    }
    case 'date':
      return toDay(raw);
    case 'bool':
      return toBool(raw);
    case 'enum': {
      const s = normalizeLabel(display(raw));
      for (const v of col.values ?? []) {
        if (normalizeLabel(v) === s) return v;
        const label = col.labels?.[v];
        if (label && normalizeLabel(label) === s) return v;
      }
      throw new CellError(`valeur attendue : ${enumHint(col)}`);
    }
  }
}

export function enumHint(col: Column): string {
  return (col.values ?? []).map((v) => col.labels?.[v] ?? v).join(', ');
}

export function formatHint(col: Column): string {
  switch (col.type) {
    case 'text':
      return col.maxLength ? `Texte (${col.maxLength} caractères au plus)` : 'Texte';
    case 'code':
      return 'Code : lettres et chiffres, sans espace';
    case 'email':
      return 'Adresse e-mail';
    case 'list':
      return 'Une ou plusieurs valeurs séparées par une virgule';
    case 'int':
      return 'Nombre entier';
    case 'decimal':
      return `Nombre, ${col.decimals ?? 3} décimale(s) au plus (1 234,500 accepté)`;
    case 'date':
      return 'Date JJ/MM/AAAA';
    case 'bool':
      return 'oui ou non';
    case 'enum':
      return `Une valeur parmi : ${enumHint(col)}`;
  }
}
