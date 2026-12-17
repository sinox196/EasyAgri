'use client';

import { passwordSchema } from '@easy/compta-shared';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Logo } from '@/components/shell/logo';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { post } from '@/lib/api';
import { useAuth } from '@/providers/auth';

export default function PasswordPage() {
  const { me, loading, reload } = useAuth();
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [local, setLocal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && !me) router.replace('/connexion');
  }, [loading, me, router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!passwordSchema.safeParse(next).success) return setLocal('10 caractères minimum, avec au moins une lettre et un chiffre.');
    if (next !== confirm) return setLocal('Les deux saisies ne correspondent pas.');
    setLocal(null);
    setBusy(true);
    try {
      await post('/auth/change-password', { currentPassword: current, newPassword: next });
      await reload();
      toast.success('Mot de passe changé');
      router.replace('/');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-background p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <Logo />
        <div>
          <h1 className="text-xl font-bold">Choisir votre mot de passe</h1>
          <p className="text-sm text-muted-foreground">
            {me?.mustChangePassword ? 'Le mot de passe provisoire doit être remplacé avant de continuer.' : 'Changement de mot de passe.'}
          </p>
        </div>
        <FormError error={error} />
        {local && <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-amber-800">{local}</p>}
        <Field label="Mot de passe actuel" htmlFor="cur">
          <Input id="cur" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="Nouveau mot de passe" htmlFor="new" hint="10 caractères minimum, lettres et chiffres.">
          <Input id="new" type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Confirmer" htmlFor="conf">
          <Input id="conf" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Enregistrer
        </Button>
      </form>
    </main>
  );
}
