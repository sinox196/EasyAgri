'use client';

import { ROLE_LABELS, type Permission } from '@easy/agri-shared';
import { ClipboardList, FileUp, FlaskConical, KeyRound, LayoutDashboard, LayoutGrid, LogOut, Menu, Receipt, Scale, ScrollText, Sprout, UserCog, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import { Loading } from '@/components/ui/states';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth';
import { Logo } from './logo';

const NAV: { href: string; label: string; icon: typeof Users; permission: Permission }[] = [
  { href: '/', label: 'Tableau de bord', icon: LayoutDashboard, permission: 'dashboard.read' },
  { href: '/pointage', label: 'Pointage', icon: ClipboardList, permission: 'farm.read' },
  { href: '/recolte', label: 'Récolte et qualité', icon: Scale, permission: 'farm.read' },
  { href: '/serres', label: 'Serres et cycles', icon: Sprout, permission: 'farm.read' },
  { href: '/traitements', label: 'Traitements (DAR)', icon: FlaskConical, permission: 'farm.read' },
  { href: '/salaries', label: 'Salariés', icon: Users, permission: 'workers.read' },
  { href: '/ventes', label: 'Ventes', icon: Receipt, permission: 'sales.read' },
  { href: '/importation', label: 'Reprise des données', icon: FileUp, permission: 'users.manage' },
  { href: '/utilisateurs', label: 'Comptes et liaison', icon: UserCog, permission: 'users.manage' },
  { href: '/journal', label: 'Journal', icon: ScrollText, permission: 'audit.read' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { me, loading, logout, can } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!me) router.replace(`/connexion?suite=${encodeURIComponent(path)}`);
    else if (me.mustChangePassword) router.replace('/mot-de-passe');
    else if (path === '/' && !can('dashboard.read')) router.replace('/pointage');
  }, [loading, me, path, router, can]);

  if (loading || !me || me.mustChangePassword) return <Loading rows={6} />;
  const items = NAV.filter((n) => can(n.permission));
  const active = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));

  const nav = (
    <nav className="flex flex-col gap-1">
      {items.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          onClick={() => setOpen(false)}
          className={cn(
            'flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
            active(n.href) ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
        >
          <n.icon className="size-5" aria-hidden />
          {n.label}
        </Link>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[256px_1fr]">
      <aside className="no-print hidden border-e border-border bg-surface lg:flex lg:flex-col lg:gap-6 lg:p-4">
        <Logo className="px-2 pt-1" />
        {nav}
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-surface/90 px-4 backdrop-blur">
          <button className="rounded-md p-2 hover:bg-muted lg:hidden" onClick={() => setOpen((o) => !o)} aria-label="Menu">
            <Menu className="size-5" />
          </button>
          <Logo className="lg:hidden" />
          <div className="ms-auto flex items-center gap-3">
            <div className="hidden text-end sm:block">
              <p className="text-sm font-semibold leading-tight">{me.fullName}</p>
              <p className="text-xs text-muted-foreground">{ROLE_LABELS[me.role]}</p>
            </div>
            <a
              href="/portail"
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
              title="Revenir au portail pour choisir un autre logiciel"
            >
              <LayoutGrid className="size-4" /> <span className="hidden sm:inline">Easy Suite</span>
            </a>
            <Link
              href="/mot-de-passe"
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
              title="Changer mon mot de passe"
            >
              <KeyRound className="size-4" /> <span className="hidden sm:inline">Mot de passe</span>
            </Link>
            <button
              onClick={async () => {
                await logout();
                router.replace('/connexion');
              }}
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
            >
              <LogOut className="size-4" /> Quitter
            </button>
          </div>
        </header>
        {open && <div className="no-print border-b border-border bg-surface p-3 lg:hidden">{nav}</div>}
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
