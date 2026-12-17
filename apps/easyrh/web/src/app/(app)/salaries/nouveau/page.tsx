'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { AssignmentFields } from '@/components/employees/assignment-fields';
import { ContractDraft, ContractFields, contractPayload, emptyContract } from '@/components/employees/contract-fields';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { ApiError, post } from '@/lib/api';
import { todayIso } from '@/lib/format';
import type { Employee } from '@/lib/types';

export default function NewEmployeePage() {
  const router = useRouter();
  const qc = useQueryClient();
  const today = todayIso();
  const [form, setForm] = useState({ firstName: '', lastName: '', matricule: '', hiredOn: today });
  const [teamId, setTeamId] = useState('');
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [contract, setContract] = useState<ContractDraft>(emptyContract(today));
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const fields = error instanceof ApiError ? error.fields : {};
  const contractErrors = Object.fromEntries(Object.entries(fields).filter(([k]) => k.startsWith('contract.')).map(([k, v]) => [k.slice(9), v]));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await post<Employee>('/employees', {
        ...form,
        matricule: form.matricule || undefined,
        teamId: teamId || null,
        siteIds,
        contract: contractPayload(contract),
      });
      await qc.invalidateQueries({ queryKey: ['employees'] });
      toast.success(`Dossier ${created.matricule} créé`);
      router.push(`/salaries/${created.id}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <PageHeader
        title="Nouveau salarié"
        description="Le matricule et le badge sont attribués automatiquement."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/salaries">Annuler</Link>
            </Button>
            <Button type="submit" loading={busy}>
              Créer le dossier
            </Button>
          </>
        }
      />
      <FormError error={error} />
      <Card>
        <CardHeader title="Identité" />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <Field label="Nom" htmlFor="ln" required error={fields.lastName}>
            <Input id="ln" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
          </Field>
          <Field label="Prénom" htmlFor="fn" required error={fields.firstName}>
            <Input id="fn" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
          </Field>
          <Field label="Date d’embauche" htmlFor="hired" required error={fields.hiredOn}>
            <Input id="hired" type="date" value={form.hiredOn} onChange={(e) => setForm({ ...form, hiredOn: e.target.value })} />
          </Field>
          <Field label="Matricule" htmlFor="mat" hint="Laisser vide : ZF-00001, ZF-00002…">
            <Input id="mat" value={form.matricule} onChange={(e) => setForm({ ...form, matricule: e.target.value })} />
          </Field>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Affectation" />
        <CardBody>
          <AssignmentFields teamId={teamId} siteIds={siteIds} onTeam={setTeamId} onSites={setSiteIds} errors={fields} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Premier contrat" />
        <CardBody>
          <ContractFields value={contract} onChange={setContract} errors={contractErrors} />
        </CardBody>
      </Card>
    </form>
  );
}
