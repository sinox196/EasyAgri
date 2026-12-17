'use client';

import { useMutation } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { PageHeader } from '@/components/shell/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { ApiError, post } from '@/lib/api';
import { todayIso } from '@/lib/format';

export default function NewEmployeePage() {
  const router = useRouter();
  const [f, setF] = useState({ matricule: '', displayName: '', contractType: 'SAISONNIER', payRegime: 'AGRICOLE', sites: '', teamCode: '', hiredOn: todayIso() });
  const m = useMutation({
    mutationFn: () =>
      post<{ id: string }>('/employees', {
        matricule: f.matricule.trim().toUpperCase(),
        displayName: f.displayName,
        contractType: f.contractType,
        payRegime: f.payRegime,
        siteCodes: f.sites
          .split(/[,\s]+/)
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
        teamCode: f.teamCode.trim().toUpperCase() || null,
        hiredOn: f.hiredOn,
      }),
    onSuccess: (e) => router.replace(`/salaries/${e.id}`),
  });
  const errors = m.error instanceof ApiError ? m.error.fields : {};
  return (
    <>
      <Link href="/salaries" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Salariés
      </Link>
      <PageHeader title="Saisie manuelle d’un salarié" description="À utiliser seulement si EasyRH n’est pas relié. Quand il l’est, créez le salarié dans EasyRH : il arrive ici tout seul." />
      <Card className="max-w-2xl">
        <CardBody>
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              m.mutate();
            }}
          >
            <div className="sm:col-span-2">
              <FormError error={m.error} />
            </div>
            <Field label="Matricule" htmlFor="n-m" required error={errors.matricule}>
              <Input id="n-m" className="font-mono uppercase" value={f.matricule} onChange={(e) => setF({ ...f, matricule: e.target.value })} />
            </Field>
            <Field label="Nom et prénom" htmlFor="n-n" required error={errors.displayName}>
              <Input id="n-n" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
            </Field>
            <Field label="Contrat" htmlFor="n-c" required>
              <Select id="n-c" value={f.contractType} onChange={(e) => setF({ ...f, contractType: e.target.value })}>
                <option value="CDI">CDI</option>
                <option value="CDD">CDD</option>
                <option value="SAISONNIER">Saisonnier</option>
                <option value="OCCASIONNEL">Occasionnel</option>
                <option value="STAGE">Stage</option>
              </Select>
            </Field>
            <Field label="Régime" htmlFor="n-r" required>
              <Select id="n-r" value={f.payRegime} onChange={(e) => setF({ ...f, payRegime: e.target.value })}>
                <option value="AGRICOLE">Agricole (serres)</option>
                <option value="NON_AGRICOLE">Non agricole (station, bureaux)</option>
              </Select>
            </Field>
            <Field label="Site(s)" htmlFor="n-s" required error={errors.siteCodes} hint="Codes séparés par des virgules, ex. SERRES">
              <Input id="n-s" className="uppercase" value={f.sites} onChange={(e) => setF({ ...f, sites: e.target.value })} />
            </Field>
            <Field label="Équipe" htmlFor="n-t" error={errors.teamCode}>
              <Input id="n-t" className="uppercase" value={f.teamCode} onChange={(e) => setF({ ...f, teamCode: e.target.value })} />
            </Field>
            <Field label="Date d’embauche" htmlFor="n-h" required error={errors.hiredOn}>
              <Input id="n-h" type="date" value={f.hiredOn} onChange={(e) => setF({ ...f, hiredOn: e.target.value })} />
            </Field>
            <div className="flex items-end sm:col-span-2">
              <Button type="submit" loading={m.isPending}>
                Créer puis compléter la fiche paie
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </>
  );
}
