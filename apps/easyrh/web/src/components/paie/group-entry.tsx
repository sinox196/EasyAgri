'use client';

import { fromMillimes, toMillimes, type PayVariables } from '@easy/rh-shared';
import { useState } from 'react';
import type { PeriodRow } from '@/lib/paie-types';
import { dt } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/input';

export type Change = { row: PeriodRow; value: PayVariables };
const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('fr');

export function GroupEntry({ rows, team, current, close, apply, month }: {
  rows: PeriodRow[];
  team: string;
  current: (r: PeriodRow) => PayVariables;
  close: () => void;
  apply: (list: Change[]) => void;
  month: string;
}) {
  const [method, setMethod] = useState<'team' | 'paste'>('team');
  const [group, setGroup] = useState(team);
  const [kind, setKind] = useState('bonus');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [cnss, setCnss] = useState(true);
  const [taxable, setTaxable] = useState(true);
  const [text, setText] = useState('');
  const [exclude, setExclude] = useState<string[]>([]);
  const teams = Array.from(new Set(rows.map(r => r.teamCode).filter((s): s is string => !!s))).sort();
  const prime = kind === 'bonus';
  const issues: string[] = [];
  const seen = new Set<string>();
  const preview: { row: PeriodRow; amount: string; reason?: string; value: PayVariables }[] = [];
  const add = (row: PeriodRow, raw: string) => {
    const a = raw.trim().replace(',', '.');
    if (!/^\d{1,9}([.]\d{1,3})?$/.test(a) || !toMillimes(a)) {
      issues.push(row.matricule + ' · montant positif attendu, 3 décimales maximum');
      return;
    }
    const v = current(row);
    const reason = prime
      ? v.items.some(x => key(x.label) === key(label)) ? 'Prime déjà saisie'
        : v.items.length >= 30 ? 'Limite de primes atteinte'
        : key(label).includes('rendement') && Number(row.rendement) > 0 ? 'Rendement déjà transmis' : ''
      : Number(v.advance.replace(',', '.')) !== 0 ? 'Avance déjà saisie' : '';
    const value = prime
      ? { ...v, items: [...v.items, { label: label.trim(), amount: a, cnss, taxable }] }
      : { ...v, advance: a };
    preview.push({ row, amount: a, value, reason });
  };
  if (method === 'team') {
    if (amount && group) rows.filter(r => r.teamCode === group).forEach(r => add(r, amount));
  } else {
    const byCode = new Map<string, PeriodRow | null>();
    for (const row of rows) {
      const code = key(row.matricule);
      byCode.set(code, byCode.has(code) ? null : row);
    }
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const parts = line.split(/[\t;]/);
      const code = key(parts[0] ?? '');
      if (!i && code === 'matricule' && parts.length === 2 && /^(montant|prime|avance)( \(dt\))?$/.test(key(parts[1]))) return;
      const row = byCode.get(code);
      const err = parts.length !== 2 ? '2 colonnes attendues' : !row ? 'matricule inconnu ou ambigu' : seen.has(code) ? 'matricule en double' : '';
      if (err || !row) { issues.push('Ligne ' + (i + 1) + ' · ' + err); return; }
      seen.add(code);
      add(row, parts[1]);
    });
  }
  const selected = preview.filter(x => !x.reason && !exclude.includes(x.row.employeeId));
  const total = fromMillimes(selected.reduce((sum, x) => sum + toMillimes(x.amount), 0));
  const skipped = preview.length - selected.length;
  const invalid = !!issues.length || !selected.length || (prime && !label.trim());
  return (
    <Dialog open size="lg" onOpenChange={o => !o && close()} title="Saisie groupée"
      description={month + ' · Prévisualisez les montants, puis ajoutez-les au brouillon de paie.'}
      footer={<>
        <span className="me-auto text-sm font-semibold tabular-nums">{selected.length} salarié(s) · {dt(total)}</span>
        <Button variant="ghost" onClick={close}>Annuler</Button>
        <Button disabled={invalid} onClick={() => apply(selected)}>Ajouter au brouillon ({selected.length})</Button>
      </>}>
      <div className="space-y-4 text-sm">
        <div className="flex rounded-xl bg-muted p-1">
          {(['team', 'paste'] as const).map(m => <button key={m} type="button" aria-pressed={method === m}
            onClick={() => { setMethod(m); setExclude([]); }}
            className={'flex-1 rounded-lg px-2 py-2 font-medium ' + (method === m ? 'bg-surface shadow-sm' : 'text-muted-foreground')}>
            {m === 'team' ? 'Par équipe' : 'Coller depuis Excel'}
          </button>)}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Opération" htmlFor="g-kind"><Select id="g-kind" value={kind} onChange={e => setKind(e.target.value)}>
            <option value="bonus">Ajouter une prime</option><option value="advance">Saisir une avance</option>
          </Select></Field>
          {prime && <Field label="Libellé de la prime" htmlFor="g-label"><Input id="g-label" maxLength={80} value={label} placeholder="Ex. Prime de présence" onChange={e => setLabel(e.target.value)} /></Field>}
          {method === 'team' && <>
            <Field label="Équipe bénéficiaire" htmlFor="g-team"><Select id="g-team" value={group} onChange={e => { setGroup(e.target.value); setExclude([]); }}>
              <option value="">Choisir une équipe</option>
              {teams.map(t => <option key={t} value={t}>{t}</option>)}
            </Select></Field>
            <Field label="Montant par personne (DT)" htmlFor="g-amount"><Input id="g-amount" inputMode="decimal" placeholder="0,000" value={amount} onChange={e => setAmount(e.target.value)} /></Field>
          </>}
        </div>
        {prime && <div className="flex flex-wrap gap-4">
          <Checkbox label="Soumise à la CNSS" checked={cnss} onChange={e => setCnss(e.target.checked)} />
          <Checkbox label="Imposable à l’IRPP" checked={taxable} onChange={e => setTaxable(e.target.checked)} />
        </div>}
        {method === 'paste' ? <Field label="Matricule et montant en DT" htmlFor="g-paste" hint="Deux colonnes Excel, séparées par une tabulation ou un point-virgule. Conservez les zéros du matricule.">
          <Textarea id="g-paste" className="font-mono" placeholder={'ZF-001\t25,500\nZF-002\t30,000'} value={text} onChange={e => { setText(e.target.value); setExclude([]); }} />
        </Field> : <p className="text-muted-foreground">Toute l’équipe du mois est incluse, même hors filtre. Décochez les personnes à exclure.</p>}
        {issues.length > 0 && <p role="alert" className="rounded-lg bg-danger-soft p-2 text-danger">{issues.slice(0, 4).join(' • ')}{issues.length > 4 && ' …'}</p>}
        {preview.length > 0 && <div>
          <p className="mb-2 font-semibold">Aperçu · {skipped} écarté(s)</p>
          <div className="max-h-56 divide-y divide-border overflow-auto rounded-xl border border-border">
            {preview.map(({row, amount, reason}) => <label key={row.employeeId} className="flex items-center gap-3 px-3 py-2">
              <input type="checkbox" disabled={!!reason} checked={!reason && !exclude.includes(row.employeeId)}
                onChange={e => setExclude(e.target.checked ? exclude.filter(id => id !== row.employeeId) : [...exclude, row.employeeId])}/>
              <span className="flex-1">{row.displayName} <span className="text-xs text-muted-foreground">{row.matricule}</span></span>
              {reason ? <span className="text-xs text-amber-700 dark:text-warning">{reason}</span> : <span className="tabular-nums">{dt(amount)}</span>}
            </label>)}
          </div>
        </div>}
      </div>
    </Dialog>
  );
}
