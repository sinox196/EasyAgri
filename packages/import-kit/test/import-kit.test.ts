import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { buildTemplate, ImportRegistry, ImportSpec, LineError, parseCsv, parseFile, toDay, toDecimal } from '../src';

const spec: ImportSpec = {
  kind: 'salaries',
  title: 'Salariés',
  description: 'Un salarié par ligne.',
  key: 'matricule',
  columns: [
    { key: 'matricule', header: 'Matricule', type: 'code', required: true, aliases: ['Mat.'] },
    { key: 'lastName', header: 'Nom', type: 'text', required: true, maxLength: 80 },
    { key: 'hiredOn', header: "Date d'embauche", type: 'date', required: true },
    { key: 'contract', header: 'Type de contrat', type: 'enum', required: true, values: ['CDI', 'SAISONNIER'], labels: { SAISONNIER: 'Saisonnier' } },
    { key: 'salary', header: 'Salaire de base', type: 'decimal' },
    { key: 'children', header: 'Enfants', type: 'int', min: 0, max: 15 },
    { key: 'headOfFamily', header: 'Chef de famille', type: 'bool' },
    { key: 'sites', header: 'Sites', type: 'list', required: true },
    { key: 'rib', header: 'RIB', type: 'text' },
  ],
};

const csv = (s: string) => new TextEncoder().encode(s);

describe('valeurs au format français', () => {
  it('lit les dates', () => {
    expect(toDay('31/12/2026')).toBe('2026-12-31');
    expect(toDay('1-2-27')).toBe('2027-02-01');
    expect(toDay('2026-03-05')).toBe('2026-03-05');
    expect(toDay(46022)).toBe('2025-12-31');
    expect(toDay(new Date(Date.UTC(2026, 0, 15)))).toBe('2026-01-15');
    expect(() => toDay('31/02/2026')).toThrow('date inexistante');
    expect(() => toDay('demain')).toThrow('JJ/MM/AAAA');
  });

  it('lit les nombres', () => {
    expect(toDecimal('1 234,500')).toBe('1234.5');
    expect(toDecimal('1.234,5')).toBe('1234.5');
    expect(toDecimal('1,234.5')).toBe('1234.5');
    expect(toDecimal('850.000 DT')).toBe('850');
    expect(toDecimal(0.1 + 0.2)).toBe('0.3');
    expect(toDecimal('-12,25')).toBe('-12.25');
    expect(() => toDecimal('12,3456')).toThrow('3 décimale');
    expect(() => toDecimal('douze')).toThrow('nombre attendu');
  });

  it('découpe un CSV au point-virgule avec guillemets', () => {
    expect(parseCsv('a;b\n"x;y";"dit ""oui"""\r\n')).toEqual([['a', 'b'], ['x;y', 'dit "oui"']]);
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('lecture d’un fichier', () => {
  it('convertit chaque ligne et signale les erreurs avec leur ligne et leur colonne', async () => {
    const file = csv(
      [
        'Mat.;Nom;Date d’embauche;Type de contrat;Salaire de base;Enfants;Chef de famille;Sites;Colonne inutile',
        'zf-001;Ben Salah;01/09/2026;saisonnier;22,500;2;oui;ferme;x',
        'ZF-002;Trabelsi;31/02/2026;CDD;abc;20;peut-être;;',
        ';;;;;;;;',
        'ZF-001;Doublon;01/01/2026;CDI;;;;FERME, STATION;',
      ].join('\n'),
    );
    const r = await parseFile(spec, file);
    expect(r.total).toBe(3);
    expect(r.ignoredColumns).toEqual(['Colonne inutile']);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toEqual({
      line: 2,
      data: { matricule: 'ZF-001', lastName: 'Ben Salah', hiredOn: '2026-09-01', contract: 'SAISONNIER', salary: '22.5', children: 2, headOfFamily: true, sites: ['FERME'], rib: null },
    });
    const msg = r.issues.map((i) => `${i.line}|${i.column}|${i.message}`);
    expect(msg).toEqual([
      "3|Date d'embauche|date inexistante",
      '3|Type de contrat|valeur attendue : CDI, Saisonnier',
      '3|Salaire de base|nombre attendu',
      '3|Enfants|maximum 15',
      '3|Chef de famille|oui ou non attendu',
      '3|Sites|obligatoire',
      '5|Matricule|en double : déjà ligne 2',
    ]);
  });

  it('refuse un fichier sans colonne obligatoire, un PDF et un .xls', async () => {
    const r = await parseFile(spec, csv('Matricule;Nom\nZF-1;A'));
    expect(r.issues.map((i) => i.column)).toEqual(["Date d'embauche", 'Type de contrat', 'Sites']);
    expect((await parseFile(spec, csv('%PDF-1.7 ...'))).issues[0].message).toMatch(/PDF/);
    expect((await parseFile(spec, new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).issues[0].message).toMatch(/\.xls/);
  });

  it('lit un export Windows-1252', async () => {
    const bytes = new Uint8Array([...csv('Matricule;Nom;Date d'), 0xe9, ...csv("mbauche;Type de contrat;Sites\nA1;H"), 0xe9, ...csv('di;01/01/2027;CDI;FERME')]);
    const r = await parseFile({ ...spec, columns: spec.columns.map((c) => (c.key === 'hiredOn' ? { ...c, header: 'Date démbauche', aliases: ["Date d'embauche"] } : c)) }, bytes);
    expect(r.issues).toEqual([]);
    expect(r.lines[0].data.lastName).toBe('Hédi');
  });
});

describe('modèle Excel', () => {
  it('produit un modèle qui, rempli, se relit sans perte', async () => {
    const buf = await buildTemplate(spec, 'EasyRH');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Données', 'Aide']);
    const ws = wb.getWorksheet('Données')!;
    expect(ws.getRow(1).values).toEqual([undefined, 'Matricule *', 'Nom *', "Date d'embauche *", 'Type de contrat *', 'Salaire de base', 'Enfants', 'Chef de famille', 'Sites *', 'RIB']);
    ws.addRow(['ZF-9', 'Gharbi', new Date(Date.UTC(2019, 4, 2)), 'CDI', 1050.5, 0, 'non', 'FERME,STATION', '12345678901234567890']);
    const filled = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await parseFile(spec, filled);
    expect(r.issues).toEqual([]);
    expect(r.lines[0].data).toMatchObject({ matricule: 'ZF-9', hiredOn: '2019-05-02', salary: '1050.5', headOfFamily: false, sites: ['FERME', 'STATION'], rib: '12345678901234567890' });
  });

  it('signale un RIB saisi comme nombre (chiffres perdus par Excel)', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Feuil1');
    ws.addRow(['Matricule', 'Nom', "Date d'embauche", 'Type de contrat', 'Sites', 'RIB']);
    ws.addRow(['ZF-9', 'Gharbi', '02/05/2019', 'CDI', 'FERME', 12345678901234567890]);
    const r = await parseFile(spec, Buffer.from(await wb.xlsx.writeBuffer()));
    expect(r.issues[0]).toMatchObject({ line: 2, column: 'RIB' });
    expect(r.issues[0].message).toMatch(/format Texte/);
  });
});

describe('registre', () => {
  const file = csv("Matricule;Nom;Date d'embauche;Type de contrat;Sites\nZF-1;A;01/01/2027;CDI;FERME\nZF-2;B;01/01/2027;CDI;USINE");

  it('vérifie sans écrire, puis importe seulement si tout est correct', async () => {
    const commit = vi.fn(async () => ({ created: 2, notes: ['ok'] }));
    const reg = new ImportRegistry<{ user: string }>('EasyRH').register({
      spec,
      check: async (lines) => lines.filter((l) => !(l.data.sites as string[]).includes('FERME')).map((l) => ({ line: l.line, column: 'Sites', message: 'site inconnu' })),
      commit,
    });
    const checked = await reg.run('salaries', file, 'a.csv', 'importer', { user: 'u' });
    expect(checked).toMatchObject({ total: 2, valid: 1, committed: false, issues: [{ line: 3, column: 'Sites', message: 'site inconnu' }] });
    expect(commit).not.toHaveBeenCalled();

    const ok = csv("Matricule;Nom;Date d'embauche;Type de contrat;Sites\nZF-1;A;01/01/2027;CDI;FERME");
    expect(await reg.run('salaries', ok, 'a.csv', 'verifier', { user: 'u' })).toMatchObject({ valid: 1, committed: false });
    expect(commit).not.toHaveBeenCalled();
    expect(await reg.run('salaries', ok, 'a.csv', 'importer', { user: 'u' })).toMatchObject({ committed: true, created: 2, notes: ['ok'] });
    expect(reg.list()[0].columns[0]).toMatchObject({ header: 'Matricule', required: true });
    expect((await reg.template('salaries')).fileName).toBe('modele-easyrh-salaries.xlsx');
  });

  it('annule tout si une ligne est refusée pendant l’enregistrement', async () => {
    const reg = new ImportRegistry('EasyRH').register({
      spec,
      commit: async () => {
        throw new LineError(2, 'matricule déjà pris par un autre salarié', 'Matricule');
      },
    });
    const ok = csv("Matricule;Nom;Date d'embauche;Type de contrat;Sites\nZF-1;A;01/01/2027;CDI;FERME");
    expect(await reg.run('salaries', ok, 'a.csv', 'importer', undefined)).toMatchObject({
      committed: false,
      valid: 0,
      issues: [{ line: 2, column: 'Matricule', message: 'matricule déjà pris par un autre salarié' }],
    });
  });
});

describe('contrôles en base', () => {
  it('signalent aussi les lignes lisibles quand d’autres lignes ont des erreurs de saisie', async () => {
    const reg = new ImportRegistry<null>('Test');
    reg.register({
      spec: { kind: 'k', title: 'K', description: '', key: 'code', columns: [{ key: 'code', header: 'Code', type: 'code', required: true }, { key: 'n', header: 'N', type: 'int', required: true }] },
      check: async (lines) => lines.filter((l) => l.data.code === 'INCONNU').map((l) => ({ line: l.line, column: 'Code', message: 'code inconnu' })),
      commit: async () => ({ created: 1 }),
    });
    const r = await reg.run('k', new TextEncoder().encode('Code;N\nA;douze\nINCONNU;3\nB;4'), 'f.csv', 'importer', null);
    expect(r.committed).toBe(false);
    expect(r.issues.map((i) => `${i.line}:${i.column}`)).toEqual(['2:N', '3:Code']);
    expect(r.valid).toBe(1);
  });
});
