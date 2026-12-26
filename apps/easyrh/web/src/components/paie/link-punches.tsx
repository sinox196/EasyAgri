'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { put } from '@/lib/api';
import type { PointageMonth } from '@/lib/pointage-types';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';

export function LinkPunches({ data, canManage }: { data: PointageMonth; canManage: boolean }) {
  const qc = useQueryClient();
  const [pin, setPin] = useState('');
  const [search, setSearch] = useState('');
  const [id, setId] = useState('');
  const unknown = data.unknownPins.find(p => p.pin === pin);
  // Never replace an existing manual assignment or a tracked employee from this shortcut.
  const eligible = data.rows.filter(r => !r.clockPin && !r.covered);
  const hits = eligible.filter(r => [r.displayName, r.matricule, r.teamCode].join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  const selected = hits.find(r => r.employeeId === id);
  const link = useMutation({
    mutationFn: ({ employeeId, clockPin }: { employeeId: string; clockPin: string }) =>
      put<{ punchesRelinked: number }>('/pointage/salaries/' + employeeId + '/numero', { clockPin }),
    onSuccess: async r => {
      setPin('');
      toast.success('Numéro rattaché · ' + r.punchesRelinked + ' passage(s) mis à jour.');
      await Promise.all(['pointage-month', 'pointage-employee'].map(k => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  return (
    <div className="min-w-0">
      <p className="font-semibold">{data.unknownPins.length} numéro(s) sans salarié</p>
      <p className="mb-2 text-muted-foreground">{canManage ? 'Choisissez un numéro pour rattacher ses passages.' : 'Demandez au responsable RH de rattacher ces passages.'}</p>
      <div className="flex flex-wrap gap-2">
        {data.unknownPins.map(p => canManage ?
          <Button key={p.pin} size="sm" variant="outline" disabled={link.isPending} onClick={() => {
            link.reset(); setSearch(''); setId(''); setPin(p.pin);
          }}>N° {p.pin} · {p.count} passage(s)</Button> : <span key={p.pin}>{p.pin} ({p.count})</span>)}
      </div>
      {canManage && unknown && <Dialog open onOpenChange={o => !o && !link.isPending && setPin('')}
        title={'Rattacher le numéro ' + pin}
        description="Seuls les salariés sans numéro personnalisé ni historique de pointage sont proposés. Vérifiez le matricule avec le responsable."
        footer={<>
          <Button variant="ghost" disabled={link.isPending} onClick={() => setPin('')}>Annuler</Button>
          <Button disabled={!selected} loading={link.isPending} onClick={() => selected && link.mutate({ employeeId: selected.employeeId, clockPin: pin })}>Confirmer le rattachement</Button>
        </>}>
        <Input aria-label="Rechercher un salarié à rattacher" placeholder="Nom, matricule ou équipe" value={search}
          onChange={e => {setId(''); setSearch(e.target.value);}} disabled={link.isPending}/>
        <div className="my-3 max-h-60 divide-y divide-border overflow-auto text-sm">
          {hits.map(r => <label key={r.employeeId} className="flex items-center gap-2 py-3">
            <input type="radio" name="recipient" checked={id === r.employeeId} disabled={link.isPending} onChange={() => setId(r.employeeId)} />
            {r.displayName} · {r.matricule} {r.teamCode}
          </label>)}
          {!hits.length && <p className="py-4">Aucun salarié disponible. Vérifiez la fiche de pointage.</p>}
        </div>
        {selected && <p className="rounded-lg bg-muted p-3 text-sm">N° {pin} → <strong>{selected.displayName} ({selected.matricule})</strong>. Cette opération modifie aussi les rattachements des autres mois. {selected.effectivePin && 'Numéro par défaut remplacé · ' + selected.effectivePin}</p>}
        <FormError error={link.error} />
      </Dialog>}
    </div>
  );
}
