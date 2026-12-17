import { addDays, toDate, toDay } from '../../common/dates';
import { Tx } from '../../prisma';

/** Cycle en cours dans la serre à cette date (planté, pas encore clôturé). */
export async function activeCycleAt(tx: Tx, greenhouseId: string, day: string) {
  const d = toDate(day);
  return tx.cycle.findFirst({
    where: { greenhouseId, plantedOn: { lte: d }, OR: [{ closedOn: null }, { closedOn: { gte: d } }] },
    orderBy: { plantedOn: 'desc' },
  });
}

/**
 * Délai avant récolte (DAR) : traitement appliqué au plus tard ce jour dont la date de récolte
 * autorisée n'est pas atteinte. Renvoie le traitement le plus contraignant.
 */
export async function harvestBlock(tx: Tx, greenhouseId: string, day: string) {
  const d = toDate(day);
  return tx.treatment.findFirst({
    where: { greenhouseId, cancelledAt: null, appliedOn: { lte: d }, harvestAllowedFrom: { gt: d } },
    orderBy: { harvestAllowedFrom: 'desc' },
    select: { id: true, product: true, appliedOn: true, harvestAllowedFrom: true },
  });
}

/** Délai de rentrée : aucune autre activité dans la serre tant qu'il court (arrondi au jour). */
export async function reentryBlock(tx: Tx, greenhouseId: string, day: string) {
  const d = toDate(day);
  const candidates = await tx.treatment.findMany({
    where: { greenhouseId, cancelledAt: null, reentryHours: { gt: 0 }, appliedOn: { lte: d, gte: toDate(addDays(day, -10)) } },
    select: { id: true, product: true, appliedOn: true, reentryHours: true },
  });
  return (
    candidates.find((t) => {
      const until = addDays(toDay(t.appliedOn)!, Math.ceil(t.reentryHours / 24));
      return day < until;
    }) ?? null
  );
}

type Qualification = { code: string; validUntil: string | null };

/** Habilitation présente et non échue à la date. */
export function hasQualification(qualifications: unknown, code: string, day: string): boolean {
  const list = (Array.isArray(qualifications) ? qualifications : []) as Qualification[];
  return list.some((q) => q.code === code && (!q.validUntil || q.validUntil >= day));
}

/** Salarié présent à la date (statut actif, embauché, pas encore sorti). */
export function workerAvailable(w: { status: string; hiredOn: Date; leftOn: Date | null }, day: string): boolean {
  return w.status === 'ACTIVE' && toDay(w.hiredOn)! <= day && (!w.leftOn || toDay(w.leftOn)! >= day);
}
