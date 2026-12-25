'use client';

import { ROLE_LABELS, ROLES, type Role } from '@easy/agri-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, RefreshCw } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { FormError, QueryState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api, ApiError, patch, post } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useAuth } from '@/providers/auth';

interface UserRow {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

interface SuiteStatus {
  companyId: string;
  receives: string[];
  outbox: { hubConfigured: boolean; pending: number; published: number; failed: number; oldestPendingAt: string | null; lastError: string | null };
  inbox: {
    hubConfigured: boolean;
    applied: number;
    ignored: number;
    rejected: number;
    failed: number;
    lastSeq: number;
    lastReceivedAt: string | null;
    lastPollAt: string | null;
    lastPollError: string | null;
    problems: { eventId: string; topic: string; subject: string; status: string; error: string | null; receivedAt: string }[];
  };
}

const TOPIC_LABELS: Record<string, string> = {
  'rh.employee.upserted': 'Salariés (EasyRH)',
  'paie.period.approved': 'Coût de paie par cycle (EasyRH & Paie)',
  'stock.movement.posted': 'Intrants imputés aux cycles (EasyStock)',
  'compta.document.status': 'Retour comptable (EasyCompta)',
  'compta.payment.matched': 'Encaissements (EasyCompta)',
};

/** Mot de passe provisoire lisible, à remettre en main propre. */
function tempPassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const a = crypto.getRandomValues(new Uint32Array(12));
  const s = Array.from(a, (x) => chars[x % chars.length]).join('');
  return /\d/.test(s) && /[a-z]/i.test(s) ? s : tempPassword();
}

function UserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ email: '', fullName: '', role: 'CHEF_CULTURE' as Role, temporaryPassword: '' });
  useEffect(() => {
    if (open) setF({ email: '', fullName: '', role: 'CHEF_CULTURE', temporaryPassword: tempPassword() });
  }, [open]);
  const m = useMutation({
    mutationFn: () => post('/users', f),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      toast.success(`Compte créé. Mot de passe provisoire : ${f.temporaryPassword}`, { duration: 30_000 });
      onClose();
    },
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Nouveau compte"
      description="La personne devra choisir son mot de passe à la première connexion."
      footer={
        <Button type="submit" form="user" loading={m.isPending}>
          Créer
        </Button>
      }
    >
      <form id="user" className="space-y-4" onSubmit={(e: FormEvent) => (e.preventDefault(), m.mutate())}>
        <FormError error={m.error} />
        <Field label="Nom complet" htmlFor="u-n" required error={errors.fullName}>
          <Input id="u-n" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        </Field>
        <Field label="E-mail" htmlFor="u-e" required error={errors.email}>
          <Input id="u-e" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Rôle" htmlFor="u-r" required>
          <Select id="u-r" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Mot de passe provisoire" htmlFor="u-p" required error={errors.temporaryPassword} hint="À noter et remettre en main propre.">
          <Input id="u-p" className="font-mono" value={f.temporaryPassword} onChange={(e) => setF({ ...f, temporaryPassword: e.target.value })} />
        </Field>
      </form>
    </Dialog>
  );
}

export default function UsersPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserRow[]>('/users') });
  const suite = useQuery({ queryKey: ['suite'], queryFn: () => api<SuiteStatus>('/suite/status'), refetchInterval: 15_000 });
  const [open, setOpen] = useState(false);
  const sync = useMutation({
    mutationFn: () => post<{ received: { applied: number }; sent: { sent: number } }>('/suite/sync'),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['suite'] });
      void qc.invalidateQueries({ queryKey: ['employees'] });
      toast.success(`${r.received.applied} reçu(s), ${r.sent.sent} envoyé(s)`);
    },
    onError: (e) => toast.error(e.message),
  });
  const retry = useMutation({
    mutationFn: () => post('/suite/retry'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['suite'] }),
    onError: (e) => toast.error(e.message),
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => patch(`/users/${id}`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      toast.success('Compte mis à jour');
    },
    onError: (e) => toast.error(e.message),
  });
  const reset = useMutation({
    mutationFn: async (u: UserRow) => {
      const pwd = tempPassword();
      await post(`/users/${u.id}/reset-password`, { temporaryPassword: pwd });
      return pwd;
    },
    onSuccess: (pwd) => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      toast.success(`Nouveau mot de passe provisoire : ${pwd}`, { duration: 30_000 });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <PageHeader
        title="Comptes et liaison"
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus /> Nouveau compte
          </Button>
        }
      />
      <div className="space-y-5">
        <Card>
          <QueryState query={users}>
            {(d) => (
              <Table>
                <THead>
                  <tr>
                    <Th>Nom</Th>
                    <Th>Rôle</Th>
                    <Th className="hidden md:table-cell">Dernière connexion</Th>
                    <Th>État</Th>
                    <Th />
                  </tr>
                </THead>
                <TBody>
                  {d.map((u) => (
                    <Tr key={u.id}>
                      <Td>
                        <p className="font-semibold">{u.fullName}</p>
                        <p className="text-xs text-muted-foreground">{u.email}</p>
                      </Td>
                      <Td>
                        <Select
                          className="h-9 w-56"
                          value={u.role}
                          disabled={u.id === me?.id}
                          onChange={(e) => update.mutate({ id: u.id, body: { role: e.target.value } })}
                          aria-label="Rôle"
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </Select>
                      </Td>
                      <Td className="hidden text-muted-foreground md:table-cell">{fmtDateTime(u.lastLoginAt)}</Td>
                      <Td>
                        {!u.isActive ? <Badge>désactivé</Badge> : u.mustChangePassword ? <Badge tone="warning">mot de passe provisoire</Badge> : <Badge tone="success">actif</Badge>}
                      </Td>
                      <Td className="text-end">
                        {u.id !== me?.id && (
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="ghost" onClick={() => confirm(`Réinitialiser le mot de passe de ${u.fullName} ?`) && reset.mutate(u)}>
                              <KeyRound /> Réinitialiser
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => update.mutate({ id: u.id, body: { isActive: !u.isActive } })}>
                              {u.isActive ? 'Désactiver' : 'Réactiver'}
                            </Button>
                          </div>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
          </QueryState>
        </Card>
        <Card>
          <CardHeader
            title="Liaison Easy Suite (EasyHub)"
            description="EasyAgri reçoit les salariés d’EasyRH, le coût de paie d’EasyRH & Paie, les intrants d’EasyStock et les retours d’EasyCompta ; il envoie le pointage validé à la paie (EasyRH & Paie), les lots à EasyStock et EasyBI, les factures à EasyCompta et EasyBI."
            actions={
              <>
                <Button size="sm" variant="outline" loading={sync.isPending} onClick={() => sync.mutate()}>
                  <RefreshCw /> Synchroniser
                </Button>
                {suite.data && suite.data.inbox.failed > 0 && (
                  <Button size="sm" variant="ghost" loading={retry.isPending} onClick={() => retry.mutate()}>
                    Réessayer les échecs
                  </Button>
                )}
              </>
            }
          />
          <CardBody>
            <QueryState query={suite}>
              {(s) => (
                <div className="space-y-3 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    {s.outbox.hubConfigured ? <Badge tone="success">EasyHub configuré</Badge> : <Badge tone="warning">EasyHub non configuré : EasyAgri fonctionne seul</Badge>}
                    <span>
                      Société <span className="font-mono">{s.companyId}</span>
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-border p-3">
                      <p className="font-semibold">Reçu</p>
                      <p>
                        {s.inbox.applied} appliqué(s) · {s.inbox.ignored} ignoré(s)
                        {s.inbox.rejected > 0 && <span className="text-danger"> · {s.inbox.rejected} rejeté(s)</span>}
                        {s.inbox.failed > 0 && <span className="font-semibold text-danger"> · {s.inbox.failed} en échec</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">Dernière réception : {fmtDateTime(s.inbox.lastReceivedAt)}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Abonné à : {s.receives.map((t) => TOPIC_LABELS[t] ?? t).join(', ')}</p>
                      {s.inbox.lastPollError && <p className="mt-1 text-xs text-danger">Erreur : {s.inbox.lastPollError}</p>}
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <p className="font-semibold">Envoyé</p>
                      <p>
                        {s.outbox.published} envoyé(s)
                        <span className={s.outbox.pending ? 'text-amber-700' : ''}> · {s.outbox.pending} en attente</span>
                        {s.outbox.failed > 0 && <span className="font-semibold text-danger"> · {s.outbox.failed} en échec</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">Journées validées → paie · lots et décisions qualité → EasyStock, EasyBI · factures → EasyCompta, EasyBI.</p>
                      {s.outbox.lastError && <p className="mt-1 text-xs text-danger">Dernière erreur : {s.outbox.lastError}</p>}
                    </div>
                  </div>
                  {s.inbox.problems.length > 0 && (
                    <ul className="space-y-1 text-xs">
                      {s.inbox.problems.map((p) => (
                        <li key={p.eventId} className="text-danger">
                          {fmtDateTime(p.receivedAt)} · {p.topic} · {p.subject} · {p.status} — {p.error}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </QueryState>
          </CardBody>
        </Card>
      </div>
      <UserDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}
