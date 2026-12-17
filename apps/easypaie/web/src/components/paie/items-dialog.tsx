'use client';

import type { PayItem } from '@easy/paie-shared';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Input } from '@/components/ui/input';

const PRESETS: PayItem[] = [
  { label: 'Prime de rendement', amount: '', cnss: true, taxable: true },
  { label: 'Prime de présence', amount: '', cnss: true, taxable: true },
  { label: 'Indemnité de transport', amount: '', cnss: true, taxable: true },
  { label: 'Remboursement de frais', amount: '', cnss: false, taxable: false },
];

/** Primes et indemnités du mois. Chaque ligne dit si elle est soumise à la CNSS et à l'IRPP. */
export function ItemsDialog({
  open,
  name,
  items,
  onClose,
  onSave,
}: {
  open: boolean;
  name: string;
  items: PayItem[];
  onClose: () => void;
  onSave: (items: PayItem[]) => void;
}) {
  const [list, setList] = useState<PayItem[]>(items);
  useEffect(() => {
    if (open) setList(items);
  }, [open, items]);
  const upd = (i: number, patch: Partial<PayItem>) => setList((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const valid = list.every((x) => x.label.trim() && /^\d+([.,]\d{1,3})?$/.test(x.amount.trim()));
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`Primes et indemnités — ${name}`}
      description="Montants mensuels en DT. Décochez CNSS / IRPP pour un remboursement de frais justifiés."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button disabled={!valid} onClick={() => onSave(list.map((x) => ({ ...x, label: x.label.trim(), amount: x.amount.trim().replace(',', '.') })))}>
            Valider
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {list.map((it, i) => (
          <div key={i} className="grid grid-cols-[1fr_120px_auto] items-center gap-2 rounded-lg border border-border p-2 sm:grid-cols-[1fr_120px_auto_auto_auto]">
            <Input aria-label="Libellé" value={it.label} onChange={(e) => upd(i, { label: e.target.value })} />
            <Input aria-label="Montant" inputMode="decimal" placeholder="0,000" className="text-end tabular-nums" value={it.amount} onChange={(e) => upd(i, { amount: e.target.value })} />
            <button className="rounded-md p-2 text-muted-foreground hover:bg-muted sm:order-last" onClick={() => setList((l) => l.filter((_, j) => j !== i))} aria-label="Supprimer">
              <Trash2 className="size-4" />
            </button>
            <Checkbox className="col-span-1" label="CNSS" checked={it.cnss} onChange={(e) => upd(i, { cnss: e.target.checked })} />
            <Checkbox label="IRPP" checked={it.taxable} onChange={(e) => upd(i, { taxable: e.target.checked })} />
          </div>
        ))}
        {!list.length && <p className="text-sm text-muted-foreground">Aucune prime ce mois-ci.</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          {PRESETS.map((p) => (
            <Button key={p.label} size="sm" variant="outline" onClick={() => setList((l) => [...l, { ...p }])}>
              <Plus /> {p.label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={() => setList((l) => [...l, { label: '', amount: '', cnss: true, taxable: true }])}>
            <Plus /> Autre
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
