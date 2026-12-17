import { createHash } from 'crypto';
import { enqueueSuiteEvent } from '@easy/suite-node';
import { fromMillimes, toMillimes } from '@easy/agri-shared';
import { toDate } from '../../common/dates';
import { Tx } from '../../prisma';

/**
 * Kilos nets attribués aux cueilleurs : tous les lots de la serre et du jour sont répartis
 * entre les segments RECOLTE des fiches validées, au prorata des heures ; le dernier segment reçoit
 * l'arrondi (somme exacte au gramme). Renvoie les salariés dont l'attribution a changé.
 */
export async function attributeKg(tx: Tx, greenhouseId: string, day: string): Promise<string[]> {
  const date = toDate(day);
  const [lots, segments] = await Promise.all([
    tx.harvestLot.aggregate({ where: { greenhouseId, harvestedOn: date }, _sum: { netKg: true } }),
    tx.workSegment.findMany({
      where: { greenhouseId, activity: 'RECOLTE', sheet: { workDate: date, status: 'VALIDATED' } },
      orderBy: [{ sheetId: 'asc' }, { position: 'asc' }],
      select: { id: true, workerId: true, hours: true, netKgAttributed: true },
    }),
  ]);
  const shares = splitByHours(toMillimes(lots._sum.netKg?.toFixed(3) ?? '0'), segments.map((s) => toMillimes(s.hours.toFixed(2))));
  const changed = new Set<string>();
  for (let i = 0; i < segments.length; i++) {
    const kg = fromMillimes(shares[i]);
    if (segments[i].netKgAttributed.toFixed(3) !== kg) {
      await tx.workSegment.update({ where: { id: segments[i].id }, data: { netKgAttributed: kg } });
      changed.add(segments[i].workerId);
    }
  }
  return [...changed];
}

/** Répartition entière au prorata ; le dernier élément reçoit le reste. */
export function splitByHours(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  let rest = total;
  return weights.map((w, i) => {
    const part = i === weights.length - 1 ? rest : Math.round((total * w) / sum);
    rest -= part;
    return part;
  });
}

/**
 * Publie `agri.work.validated` pour chaque salarié et la date : l'état complet de sa journée
 * (segments de toutes les fiches validées). Une journée vidée (fiche rouverte) part aussi, sans
 * segment : EasyPaie retire alors la journée. Rien n'est envoyé si la journée n'a pas changé depuis
 * le dernier envoi (table `published_work_days`).
 */
export async function publishWorkDays(tx: Tx, day: string, workerIds: string[], validatedBy: string, actorId: string | null) {
  const date = toDate(day);
  let sent = 0;
  for (const workerId of [...new Set(workerIds)]) {
    const worker = await tx.worker.findUnique({ where: { id: workerId }, select: { id: true, matricule: true } });
    if (!worker) continue;
    const segs = await tx.workSegment.findMany({
      where: { workerId, sheet: { workDate: date, status: 'VALIDATED' } },
      orderBy: [{ sheetId: 'asc' }, { position: 'asc' }],
      include: { greenhouse: { select: { code: true } } },
    });
    const segments = segs.map((s) => ({
      cycleId: s.cycleId,
      greenhouse: s.greenhouse?.code ?? null,
      activity: s.activity,
      hours: s.hours.toFixed(2),
      netKgAttributed: s.netKgAttributed.toFixed(3),
    }));
    const fingerprint = createHash('sha256').update(JSON.stringify(segments)).digest('hex');
    const key = { workerId_workDate: { workerId, workDate: date } };
    const last = await tx.publishedWorkDay.findUnique({ where: key });
    if (last ? last.fingerprint === fingerprint : segments.length === 0) continue;
    await enqueueSuiteEvent(tx, {
      topic: 'agri.work.validated',
      version: 1,
      subject: `workday:${worker.id}:${day}`,
      payload: { employeeId: worker.id, matricule: worker.matricule, workDate: day, segments, validatedBy },
      actorId,
      occurredAt: new Date(),
    });
    await tx.publishedWorkDay.upsert({
      where: key,
      create: { workerId, workDate: date, fingerprint, segments: segments.length },
      update: { fingerprint, segments: segments.length, publishedAt: new Date() },
    });
    sent++;
  }
  return sent;
}
