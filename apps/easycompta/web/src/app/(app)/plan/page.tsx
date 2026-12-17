'use client';

import { ACCOUNT_CLASSES, OPERATION_CODES, OPERATIONS, type Operation } from '@easy/compta-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Fragment, Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, patch, post } from '@/lib/api';
import { dt, fmtDate, todayIso } from '@/lib/format';
import type { Account, Rule } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth';

function AccountDialog({ account, open, onClose }: { account: Account | null; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ code: '', label: '', active: true });
  useEffect(() => {
    if (open) setF(account ? { code: account.code, label: account.label, active: account.active } : { code: '', label: '', active: true });
  }, [open, account]);
  const m = useMutation({
    mutationFn: () => (account ? patch(`/accounts/${account.code}`, { label: f.label, active: f.active }) : post('/accounts', f)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['accounts'] });
      toast.success(account ? 'Compte modifié.' : 'Compte créé.');
      onClose();
    },
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={account ? `Compte ${account.code}` : 'Nouveau compte'}
      description="Comptes à 8 chiffres du système comptable tunisien. Un compte mouvementé ne se supprime pas : désactivez-le."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="account" loading={m.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="account" onSubmit={submit} className="space-y-4">
        <Field label="Numéro" htmlFor="acode" required error={errors.code}>
          <Input id="acode" value={f.code} disabled={!!account} inputMode="numeric" maxLength={8} placeholder="ex. 62510000" onChange={(e) => setF({ ...f, code: e.target.value })} required />
        </Field>
        <Field label="Intitulé" htmlFor="alabel" required error={errors.label}>
          <Input id="alabel" value={f.label} maxLength={120} onChange={(e) => setF({ ...f, label: e.target.value })} required />
        </Field>
        <Checkbox label="Compte actif (utilisable dans les écritures et les règles)" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
        <FormError error={m.error} />
      </form>
    </Dialog>
  );
}

interface RuleForm {
  operation: Operation;
  key: string;
  market: '' | 'LOCAL' | 'EXPORT';
  account: string;
  priority: string;
  validFrom: string;
  validTo: string;
  active: boolean;
}

function RuleDialog({ rule, open, onClose, accounts }: { rule: Rule | null; open: boolean; onClose: () => void; accounts: Account[] }) {
  const qc = useQueryClient();
  const [f, setF] = useState<RuleForm>({ operation: 'SALE_REVENUE', key: '*', market: '', account: '', priority: '50', validFrom: '', validTo: '', active: true });
  useEffect(() => {
    if (!open) return;
    setF(
      rule
        ? { operation: rule.operation as Operation, key: rule.key, market: rule.market ?? '', account: rule.accountCode, priority: String(rule.priority), validFrom: rule.validFrom ?? '', validTo: rule.validTo ?? '', active: rule.active }
        : { operation: 'SALE_REVENUE', key: '*', market: '', account: '', priority: '50', validFrom: '', validTo: '', active: true },
    );
  }, [open, rule]);
  const body = { ...f, market: f.market || null, validFrom: f.validFrom || null, validTo: f.validTo || null };
  const m = useMutation({
    mutationFn: () => (rule ? patch(`/rules/${rule.id}`, body) : post('/rules', body)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['rules'] });
      toast.success(rule ? 'Règle modifiée.' : 'Règle ajoutée. Relancez les anomalies concernées.');
      onClose();
    },
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={rule ? 'Modifier la règle' : 'Nouvelle règle d’imputation'}
      description="La règle active de plus forte priorité gagne. Deux règles à égalité en tête sur des comptes différents bloquent la pièce."
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="rule" loading={m.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="rule" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Opération" htmlFor="op" required error={errors.operation} className="sm:col-span-2">
          <Select id="op" value={f.operation} onChange={(e) => setF({ ...f, operation: e.target.value as Operation })}>
            {OPERATION_CODES.map((o) => (
              <option key={o} value={o}>
                {OPERATIONS[o].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Clé" htmlFor="key" required error={errors.key} hint="« * » pour tout, un code exact (TC-500G), ou un préfixe suivi de * (TC-*).">
          <Input id="key" value={f.key} maxLength={40} onChange={(e) => setF({ ...f, key: e.target.value.toUpperCase() })} required />
        </Field>
        <Field label="Marché" htmlFor="market" error={errors.market}>
          <Select id="market" value={f.market} disabled={!OPERATIONS[f.operation].market} onChange={(e) => setF({ ...f, market: e.target.value as RuleForm['market'] })}>
            <option value="">Tous</option>
            <option value="LOCAL">Local</option>
            <option value="EXPORT">Export</option>
          </Select>
        </Field>
        <Field label="Compte" htmlFor="raccount" required error={errors.account}>
          <Select id="raccount" value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })} required>
            <option value="">— choisir —</option>
            {accounts
              .filter((a) => a.active || a.code === f.account)
              .map((a) => (
                <option key={a.code} value={a.code}>
                  {a.code} · {a.label}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Priorité" htmlFor="prio" error={errors.priority} hint="0 à 1000 ; un code exact passe d’ordinaire avant « * ».">
          <Input id="prio" type="number" min={0} max={1000} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} />
        </Field>
        <Field label="Valable du" htmlFor="vfrom" error={errors.validFrom}>
          <Input id="vfrom" type="date" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} />
        </Field>
        <Field label="Au" htmlFor="vto" error={errors.validTo}>
          <Input id="vto" type="date" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} />
        </Field>
        {rule && <Checkbox label="Règle active" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />}
        <div className="sm:col-span-2">
          <FormError error={m.error} />
        </div>
      </form>
    </Dialog>
  );
}

function Tester() {
  const [f, setF] = useState({ operation: 'SALE_REVENUE' as Operation, key: '', market: '', day: todayIso() });
  const [run, setRun] = useState<typeof f | null>(null);
  const q = useQuery({
    queryKey: ['resolve', run],
    queryFn: () => api<{ ok: boolean; account?: string; code?: string; message?: string }>(`/rules/resolve?${new URLSearchParams(Object.entries(run!).filter(([, v]) => v) as [string, string][])}`),
    enabled: !!run,
  });
  return (
    <Card>
      <CardHeader title="Tester l’imputation" description="Quel compte serait retenu pour une opération, une clé et une date ?" />
      <CardBody>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setRun({ ...f });
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="text-xs font-medium text-muted-foreground">
            Opération
            <Select className="mt-1 w-72" value={f.operation} onChange={(e) => setF({ ...f, operation: e.target.value as Operation })}>
              {OPERATION_CODES.map((o) => (
                <option key={o} value={o}>
                  {OPERATIONS[o].label}
                </option>
              ))}
            </Select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Clé
            <Input className="mt-1 w-36" value={f.key} placeholder="TC-500G" onChange={(e) => setF({ ...f, key: e.target.value.toUpperCase() })} required />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Marché
            <Select className="mt-1 w-28" value={f.market} onChange={(e) => setF({ ...f, market: e.target.value })}>
              <option value="">—</option>
              <option value="LOCAL">Local</option>
              <option value="EXPORT">Export</option>
            </Select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Date
            <Input className="mt-1 w-40" type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} />
          </label>
          <Button type="submit" variant="outline">
            <Search className="size-4" aria-hidden /> Tester
          </Button>
        </form>
        {q.data && (
          <p role="status" className={cn('mt-3 rounded-lg px-3 py-2 text-sm', q.data.ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger')}>
            {q.data.ok ? (
              <>
                Compte retenu :{' '}
                <Link href={`/grand-livre/${q.data.account}`} className="font-mono font-semibold underline">
                  {q.data.account}
                </Link>
              </>
            ) : (
              q.data.message
            )}
          </p>
        )}
      </CardBody>
    </Card>
  );
}

function Plan() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useAuth();
  const tab = sp.get('onglet') === 'regles' ? 'regles' : 'comptes';
  const manage = can('rules.manage');
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => api<Rule[]>('/rules'), enabled: tab === 'regles' });
  const [acc, setAcc] = useState<{ open: boolean; account: Account | null }>({ open: false, account: null });
  const [rule, setRule] = useState<{ open: boolean; rule: Rule | null }>({ open: false, rule: null });
  const [filter, setFilter] = useState('');
  return (
    <>
      <PageHeader
        title="Plan comptable et imputations"
        description="Les comptes et les règles qui transforment les pièces des autres logiciels en écritures."
        actions={
          manage &&
          (tab === 'comptes' ? (
            <Button onClick={() => setAcc({ open: true, account: null })}>
              <Plus className="size-4" aria-hidden /> Nouveau compte
            </Button>
          ) : (
            <Button onClick={() => setRule({ open: true, rule: null })}>
              <Plus className="size-4" aria-hidden /> Nouvelle règle
            </Button>
          ))
        }
      />
      <div role="tablist" aria-label="Vue" className="mb-4 inline-flex rounded-lg border border-border bg-surface p-1">
        {(
          [
            ['comptes', 'Comptes'],
            ['regles', 'Règles d’imputation'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => router.replace(k === 'regles' ? '/plan?onglet=regles' : '/plan')}
            className={cn('rounded-md px-3 py-1.5 text-sm font-medium', tab === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'comptes' ? (
        <QueryState query={accounts}>
          {(list) => {
            const shown = list.filter((a) => !filter || a.code.startsWith(filter) || a.label.toLowerCase().includes(filter.toLowerCase()));
            const classes = [...new Set(shown.map((a) => a.code[0]))];
            return (
              <Card>
                <div className="border-b border-border p-3">
                  <Input className="max-w-sm" placeholder="Filtrer par numéro ou intitulé…" aria-label="Filtrer les comptes" value={filter} onChange={(e) => setFilter(e.target.value)} />
                </div>
                <Table>
                  <THead>
                    <Tr>
                      <Th>Compte</Th>
                      <Th className="text-end">Lignes</Th>
                      <Th className="text-end">Débit</Th>
                      <Th className="text-end">Crédit</Th>
                      <Th className="text-end">Solde</Th>
                      <Th className="text-end">
                        <span className="sr-only">Actions</span>
                      </Th>
                    </Tr>
                  </THead>
                  <TBody>
                    {classes.map((c) => (
                      <Fragment key={c}>
                        <Tr className="bg-muted/30">
                          <Td colSpan={6} className="py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            Classe {c} · {ACCOUNT_CLASSES[c] ?? ''}
                          </Td>
                        </Tr>
                        {shown
                          .filter((a) => a.code[0] === c)
                          .map((a) => (
                            <Tr key={a.code} className={a.active ? undefined : 'text-muted-foreground'}>
                              <Td>
                                <Link href={`/grand-livre/${a.code}`} className="font-mono text-xs text-primary hover:underline">
                                  {a.code}
                                </Link>
                                <span className="ms-2">{a.label}</span>
                                {!a.active && (
                                  <Badge tone="neutral" className="ms-2">
                                    désactivé
                                  </Badge>
                                )}
                              </Td>
                              <Td className="text-end tabular-nums">{a.lines || ''}</Td>
                              <Td className="text-end tabular-nums">{Number(a.debit) ? dt(a.debit, false) : ''}</Td>
                              <Td className="text-end tabular-nums">{Number(a.credit) ? dt(a.credit, false) : ''}</Td>
                              <Td className="whitespace-nowrap text-end tabular-nums">
                                {Number(a.balance) ? `${dt(Math.abs(Number(a.balance)), false)} ${Number(a.balance) > 0 ? 'D' : 'C'}` : ''}
                              </Td>
                              <Td className="text-end">
                                {manage && (
                                  <Button size="sm" variant="ghost" aria-label={`Modifier ${a.code}`} onClick={() => setAcc({ open: true, account: a })}>
                                    <Pencil className="size-4" aria-hidden />
                                  </Button>
                                )}
                              </Td>
                            </Tr>
                          ))}
                      </Fragment>
                    ))}
                  </TBody>
                </Table>
              </Card>
            );
          }}
        </QueryState>
      ) : (
        <div className="space-y-5">
          <Tester />
          <QueryState query={rules}>
            {(list) => (
              <Card>
                <Table>
                  <THead>
                    <Tr>
                      <Th>Clé</Th>
                      <Th>Marché</Th>
                      <Th>Compte</Th>
                      <Th className="text-end">Priorité</Th>
                      <Th>Validité</Th>
                      <Th className="text-end">
                        <span className="sr-only">Actions</span>
                      </Th>
                    </Tr>
                  </THead>
                  <TBody>
                    {OPERATION_CODES.filter((o) => list.some((r) => r.operation === o)).map((o) => (
                      <Fragment key={o}>
                        <Tr className="bg-muted/30">
                          <Td colSpan={6} className="py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {OPERATIONS[o].label}
                          </Td>
                        </Tr>
                        {list
                          .filter((r) => r.operation === o)
                          .map((r) => (
                            <Tr key={r.id} className={r.active ? undefined : 'text-muted-foreground line-through'}>
                              <Td className="font-mono text-xs">{r.key}</Td>
                              <Td>{r.market === 'EXPORT' ? 'Export' : r.market === 'LOCAL' ? 'Local' : 'Tous'}</Td>
                              <Td>
                                <span className="font-mono text-xs">{r.accountCode}</span> <span className="text-sm">{r.accountLabel}</span>
                              </Td>
                              <Td className="text-end tabular-nums">{r.priority}</Td>
                              <Td className="text-xs">{r.validFrom || r.validTo ? `${r.validFrom ? fmtDate(r.validFrom) : '…'} → ${r.validTo ? fmtDate(r.validTo) : '…'}` : 'toujours'}</Td>
                              <Td className="text-end">
                                {manage && (
                                  <Button size="sm" variant="ghost" aria-label={`Modifier la règle ${r.key}`} onClick={() => setRule({ open: true, rule: r })}>
                                    <Pencil className="size-4" aria-hidden />
                                  </Button>
                                )}
                              </Td>
                            </Tr>
                          ))}
                      </Fragment>
                    ))}
                  </TBody>
                </Table>
              </Card>
            )}
          </QueryState>
        </div>
      )}
      <AccountDialog open={acc.open} account={acc.account} onClose={() => setAcc({ open: false, account: null })} />
      <RuleDialog open={rule.open} rule={rule.rule} accounts={accounts.data ?? []} onClose={() => setRule({ open: false, rule: null })} />
    </>
  );
}

export default function PlanPage() {
  return (
    <Suspense>
      <Plan />
    </Suspense>
  );
}
