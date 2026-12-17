'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useEffect, useState } from 'react';
import { Logo } from '@/components/shell/logo';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { FormError } from '@/components/ui/states';
import { useAuth } from '@/providers/auth';

function LoginForm() {
  const { login, me, loading } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('suite');
  const target = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && me) router.replace(me.mustChangePassword ? '/mot-de-passe' : target);
  }, [loading, me, router, target]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
      <Logo />
      <div>
        <h1 className="text-xl font-bold">Connexion</h1>
        <p className="text-sm text-muted-foreground">Compte remis par l’administrateur EasyCompta.</p>
      </div>
      <FormError error={error} />
      <Field label="E-mail" htmlFor="email">
        <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Mot de passe" htmlFor="password">
        <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        Se connecter
      </Button>
      <a href="/portail" className="block text-center text-sm text-muted-foreground hover:text-foreground">
        ← Portail Easy Suite
      </a>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="grid min-h-screen place-items-center bg-background p-4">
      <Suspense>
        <LoginForm />
      </Suspense>
    </main>
  );
}
