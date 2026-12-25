import { MARITAL_LABELS, PAYMENT_MODE_LABELS, PERIOD_STATUS_LABELS, type PayLine } from '@easy/rh-shared';
import { fmtDate, monthLabel } from '@/lib/format';
import type { PayslipView } from '@/lib/paie-types';

/** Format du bulletin papier : « 1 084,000 », virgule décimale, 3 décimales pour les montants. */
const fr3 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
function num(v: string | undefined | null): string {
  if (v === undefined || v === null || v === '') return '';
  const n = Number(v);
  return Number.isFinite(n) ? fr3.format(n).replace(/\u202f|\u00a0/g, ' ') : v;
}
function amount(v: string): string {
  const n = Math.abs(Number(v));
  return n === 0 ? '' : num(String(n));
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9.5rem_1fr] gap-2 px-2 py-0.5">
      <span className="font-semibold">{label}</span>
      <span>: {value || ''}</span>
    </div>
  );
}

/** Colonne d'un montant : gains et totaux de gains à gauche, retenues à droite ; « Salaire Imposable » en base. */
function columnOf(l: PayLine): 'gain' | 'retenue' | 'base' {
  if (l.code === 'IMPOSABLE') return 'base';
  if (l.kind === 'retenue' || l.code === 'COTISATIONS') return 'retenue';
  return 'gain';
}

/** Deux informations courtes sur une ligne (« Jours Présence : 23   Enf. Charge : 0 »). */
function Pair({ a, b }: { a: [string, React.ReactNode]; b: [string, React.ReactNode] }) {
  return (
    <div className="grid grid-cols-[9.5rem_1fr_6.5rem_3rem] gap-2 px-2 py-0.5">
      <span className="font-semibold">{a[0]}</span>
      <span>: {a[1]}</span>
      <span className="font-semibold">{b[0]}</span>
      <span>: {b[1]}</span>
    </div>
  );
}

function Line({ l }: { l: PayLine }) {
  const col = columnOf(l);
  const strong = l.kind === 'total' || l.code === 'NET';
  return (
    <tr className={strong ? 'border-y border-black font-bold' : ''}>
      <td className="px-2 py-0.5 font-mono">{l.no}</td>
      <td className="px-2 py-0.5">{l.label}</td>
      <td className="px-2 py-0.5 text-end tabular-nums">{num(l.qty)}</td>
      <td className="px-2 py-0.5 text-end tabular-nums">{col === 'base' ? num(l.amount) : num(l.base)}</td>
      <td className="px-2 py-0.5 text-end tabular-nums">{num(l.rate)}</td>
      <td className="px-2 py-0.5 text-end tabular-nums">{col === 'gain' ? amount(l.amount) : ''}</td>
      <td className="px-2 py-0.5 text-end tabular-nums">{col === 'retenue' ? amount(l.amount) : ''}</td>
    </tr>
  );
}

/**
 * Bulletin de paie au format de l'ancien logiciel de Zina Fresh (Sage Paie) :
 * en-tête société, deux cadres salarié, tableau N° / Désignation / Nombre / Base / Taux / Gain / Retenue.
 */
export function Bulletin({ b }: { b: PayslipView }) {
  const e = b.snapshot.employee;
  const pr = b.snapshot.profile;
  const r = b.result;
  const net = r.lines.find((l) => l.no === '*553');
  const body = r.lines.filter((l) => l !== net);
  return (
    <article className="bulletin mx-auto w-full max-w-[210mm] bg-white p-6 text-[12px] leading-snug text-black">
      <header className="mb-3 grid grid-cols-[1fr_auto] items-start gap-4">
        <div>
          <p className="text-2xl font-black tracking-wide text-emerald-700">{b.company.name.toUpperCase()}</p>
          {b.company.address && <p>Adresse : {b.company.address}</p>}
          {b.company.cnssNumber && <p>CNSS : {b.company.cnssNumber}</p>}
          {b.company.taxId && <p>Matricule fiscal : {b.company.taxId}</p>}
        </div>
        <div className="border border-black px-4 py-2 text-center">
          <p className="text-lg font-bold">BULLETIN DE PAIE</p>
          <p className="capitalize">Mois : {monthLabel(b.period.month)}</p>
          <p>Date de paie : {fmtDate(b.period.payDate)}</p>
          {b.period.status !== 'APPROVED' && <p className="mt-1 font-bold text-amber-700">PROVISOIRE · {PERIOD_STATUS_LABELS[b.period.status]}</p>}
        </div>
      </header>

      <section className="mb-3 grid grid-cols-2 gap-3">
        <div className="border border-black py-1">
          <Row label="Matricule" value={<span className="font-mono">{e.matricule}</span>} />
          <Row label="Nom et prénom" value={<span className="font-bold">{e.displayName}</span>} />
          <Row label="Situation Familiale" value={e.maritalStatus ? MARITAL_LABELS[e.maritalStatus] : pr.headOfFamily ? 'Chef de famille' : ''} />
          <Row label="N° Séc. Soc." value={e.cnssNumber} />
          <Row label="Adresse" value={e.address} />
          <Row label="CIN" value={e.cin} />
          <Row label="Date d’embauche" value={fmtDate(e.hiredOn)} />
        </div>
        <div className="border border-black py-1">
          <Row label="Fonction" value={e.fonction} />
          <Row label="Département" value={e.department} />
          <Row label="Poste" value={e.poste} />
          <Row label="Service" value={e.service} />
          <Pair a={['Jours Présence', num(r.presenceDays).replace(/,000$/, '')]} b={['Enf. Charge', String(e.children ?? pr.children)]} />
          <Pair a={['Catégorie', e.category ?? '']} b={['Echellon', e.echelon ?? '']} />
          <Row label="Mode Paiement" value={e.paymentMode ? PAYMENT_MODE_LABELS[e.paymentMode] : ''} />
          {e.paymentMode !== 'ESPECES' && b.payment.ribEnd && <Row label="Banque" value={`${b.payment.bank ?? ''} ···${b.payment.ribEnd}`} />}
        </div>
      </section>

      <table className="w-full border-collapse border border-black">
        <thead>
          <tr className="border-b border-black bg-neutral-100 text-start">
            <th className="w-14 px-2 py-1 text-start">N°</th>
            <th className="px-2 py-1 text-start">Désignation</th>
            <th className="w-20 px-2 py-1 text-end">Nombre</th>
            <th className="w-24 px-2 py-1 text-end">Base</th>
            <th className="w-20 px-2 py-1 text-end">Taux</th>
            <th className="w-24 px-2 py-1 text-end">Gain</th>
            <th className="w-24 px-2 py-1 text-end">Retenue</th>
          </tr>
        </thead>
        <tbody className="[&_td]:border-x [&_td]:border-black">
          {body.map((l, i) => (
            <Line key={`${l.no}-${i}`} l={l} />
          ))}
          <tr className="h-4">
            <td colSpan={7} />
          </tr>
        </tbody>
      </table>

      <section className="mt-3 grid grid-cols-[1fr_auto] items-center gap-4">
        <p className="text-[10px] text-neutral-600">
          Barème : {b.period.bareme}. Pour vous aider à faire valoir vos droits, conservez ce bulletin sans limitation de durée.
        </p>
        <div className="border-2 border-black px-4 py-2 text-end">
          <p className="text-xs font-semibold">{net?.label ?? 'Net à Payer'}</p>
          <p className="text-xl font-black tabular-nums">{num(r.net)} DT</p>
        </div>
      </section>
    </article>
  );
}
