'use client';

import { ROLE_LABELS, type Permission } from '@easy/rh-shared';
import { Building2, ChevronDown, ClipboardList, FileUp, Fingerprint, KeyRound, LayoutDashboard, LayoutGrid, LogOut, Menu, Percent, Router, ScrollText, Settings2, UserCog, Users, Wallet } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import { Loading } from '@/components/ui/states';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth';
import { usePeriods, payrollHref } from './monthly-links';
import { Logo } from './logo';

type NavItem = { href: string; label: string; icon: typeof Users; permission: Permission; match?: string[] };

const DAILY: NavItem[] = [
  { href: '/', label: 'Accueil', icon: LayoutDashboard, permission: 'dashboard.read' },
  { href: '/salaries', label: 'Salariés', icon: Users, permission: 'employees.read', match: ['/salaries', '/paie/salaries', '/alertes'] },
  { href: '/pointage', label: 'Pointage', icon: Fingerprint, permission: 'pointage.read' },
  { href: '/rendement', label: 'Rendement', icon: ClipboardList, permission: 'rendement.read' },
  { href: '/paie', label: 'Paie du mois', icon: Wallet, permission: 'periods.read' },
];
const SETTINGS: NavItem[] = [
  { href: '/organisation', label: 'Sites et équipes', icon: Building2, permission: 'org.read' },
  { href: '/pointage/pointeuses', label: 'Pointeuses', icon: Router, permission: 'pointage.read' },
  { href: '/rendement-activites', label: 'Activités et barèmes', icon: Settings2, permission: 'rendement.settings' },
  { href: '/paie/parametres', label: 'Grille de paie', icon: Settings2, permission: 'periods.read' },
  { href: '/paie/bareme', label: 'Barème légal', icon: Percent, permission: 'periods.read' },
  { href: '/importation', label: 'Reprise des données', icon: FileUp, permission: 'users.manage' },
  { href: '/utilisateurs', label: 'Comptes et liaison', icon: UserCog, permission: 'users.manage' },
  { href: '/journal', label: 'Journal', icon: ScrollText, permission: 'audit.read' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { me, loading, logout, can } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const periods = usePeriods();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!me) router.replace(`/connexion?suite=${encodeURIComponent(path)}`);
    else if (me.mustChangePassword) router.replace('/mot-de-passe');
    else if (path === '/' && !can('dashboard.read')) router.replace(can('employees.read') ? '/salaries' : can('rendement.read') ? '/rendement' : '/paie');
  }, [loading, me, path, router, can]);

  if (loading || !me || me.mustChangePassword) return <Loading rows={6} />;
  const permitted = (n: NavItem) => can(n.permission);
  const settings = SETTINGS.filter(permitted);
  const matches = (n: NavItem) => (n.match ?? [n.href]).some((h) => path === h || path.startsWith(h + '/'));
  const active = [...settings, ...DAILY].find(matches);
  const payroll = payrollHref(periods.data);
  const item = (n: NavItem) => (
    <Link key={n.href} href={n.href === '/paie' ? payroll : n.href} onClick={() => setOpen(false)}
      aria-current={active === n ? 'page' : undefined}
      className={cn('flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
        active === n ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
      <n.icon className="size-5" aria-hidden />{n.label}
    </Link>
  );
  const nav = (
    <nav className="flex flex-col gap-1" aria-label="Navigation principale">
      {DAILY.filter(permitted).map(item)}
      {settings.length > 0 && (
        <details key={path} open={settings.some(matches)} className="group mt-3 border-t border-border pt-3">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-muted">
            <Settings2 className="size-5" /> Réglages <ChevronDown className="ms-auto size-4 group-open:rotate-180" />
          </summary>
          {settings.map(item)}
        </details>
      )}
    </nav>
  );
  const sections: [string, string, boolean][] = [];
  if (active?.href === '/salaries' && ['/salaries', '/paie/salaries', '/alertes'].includes(path)) {
    sections.push(['/salaries', 'Dossiers RH', true], ['/paie/salaries', 'Fiches paie', can('profiles.read')], ['/alertes', 'Échéances', true]);
  } else if (active?.href === '/paie' && can('periods.read')) {
    if (payroll.startsWith('/paie/periodes/')) sections.push([payroll, 'Mois en cours', true]);
    sections.push(['/paie/periodes', can('exports.read') ? 'Périodes et CNSS' : 'Périodes', true], ['/paie', 'Synthèse', true], ['/paie/simulateur', 'Simulateur', true]);
  }

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[218px_minmax(0,1fr)]">
      <aside className="no-print sticky top-0 hidden h-screen overflow-y-auto border-e border-border bg-surface lg:flex lg:flex-col lg:gap-5 lg:p-3">
        <Logo className="px-2 pt-1" />
        {nav}
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-surface/90 px-4 backdrop-blur">
          <button className="rounded-md p-2 hover:bg-muted lg:hidden" onClick={() => setOpen((o) => !o)} aria-label="Menu">
            <Menu className="size-5" />
          </button>
          <Logo className="hidden min-[470px]:flex lg:hidden" />
          <div className="ms-auto flex items-center gap-1 sm:gap-3">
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
            <button data-logout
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
        <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6">
          {sections.length > 0 && <nav aria-label="Rubriques" className="no-print mb-4 flex flex-wrap gap-1 border-b border-border">
            {sections.map(([href, label, show]) => show && (
              <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}
                className={cn('border-b-2 px-3 py-2 text-sm font-medium', path === href ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400' : 'border-transparent text-muted-foreground hover:bg-muted')}>
                {label}
              </Link>
            ))}
          </nav>}
          {children}
        </main>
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
