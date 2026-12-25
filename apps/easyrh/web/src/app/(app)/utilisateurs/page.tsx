'use client';

import { ROLE_LABELS, ROLES, type Role } from '@easy/rh-shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus } from 'lucide-react';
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
  ledTeams: { id: string; name: string }[];
}

interface SuiteStatus {
  companyId: string;
  outbox: { hubConfigured: boolean; pending: number; published: number; failed: number; oldestPendingAt: string | null; lastError: string | null };
}

/** Mot de passe provisoire lisible, à remettre en main propre. */
function tempPassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const a = crypto.getRandomValues(new Uint32Array(12));
  const s = Array.from(a, (x) => chars[x % chars.length]).join('');
  return /\d/.test(s) && /[a-z]/i.test(s) ? s : tempPassword();
}

function UserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ email: '', fullName: '', role: 'RH_AGENT' as Role, temporaryPassword: '' });
  useEffect(() => {
    if (open) setF({ email: '', fullName: '', role: 'RH_AGENT', temporaryPassword: tempPassword() });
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
                          className="h-9 w-44"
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
                        {u.ledTeams.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{u.ledTeams.map((t) => t.name).join(', ')}</p>}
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
          <CardHeader title="Liaison Easy Suite" description="Les dossiers salariés partent vers EasyAgri et la paie approuvée vers EasyCompta via EasyHub (sans CIN ni coordonnées) ; le pointage validé arrive d’EasyAgri." />
          <CardBody>
            <QueryState query={suite}>
              {(s) => (
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  {s.outbox.hubConfigured ? <Badge tone="success">EasyHub configuré</Badge> : <Badge tone="warning">EasyHub non configuré</Badge>}
                  <span>
                    Société <span className="font-mono">{s.companyId}</span>
                  </span>
                  <span>· {s.outbox.published} envoyé(s)</span>
                  <span className={s.outbox.pending ? 'text-amber-700' : ''}>· {s.outbox.pending} en attente</span>
                  <span className={s.outbox.failed ? 'font-semibold text-danger' : ''}>· {s.outbox.failed} en échec</span>
                  {s.outbox.lastError && <p className="w-full text-xs text-danger">Dernière erreur : {s.outbox.lastError}</p>}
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
