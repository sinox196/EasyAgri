'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { Employee } from '@/lib/paie-types';
import { Dialog } from '@/components/ui/dialog';
import { QueryState } from '@/components/ui/states';
import { ProfileForm } from './profile-form';

export function InlineProfile({ id, close, saved }: { id: string; close: () => void; saved: () => void }) {
  const q = useQuery({ queryKey: ['pay-employee', id], queryFn: () => api<Employee>('/paie/employees/' + id) });
  return (
    <Dialog open size="lg" onOpenChange={o => !o && close()}
      title={q.data ? q.data.displayName + ' · ' + q.data.matricule : 'Fiche paie'}
      description="Enregistrer la fiche actualise les salariés et le pointage de cette période. Si la paie change, les bulletins seront à recalculer.">
      <QueryState query={q}>
        {e => e.profile ? <p>Cette fiche existe déjà. Fermez et actualisez les salariés.</p> :
          <ProfileForm key={e.id} employee={e} readOnly={false} onSaved={saved} />}
      </QueryState>
    </Dialog>
  );
}
