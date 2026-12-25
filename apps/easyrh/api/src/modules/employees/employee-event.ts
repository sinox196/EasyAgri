import { enqueueSuiteEvent } from '@easy/suite-node';
import { Logger } from '@nestjs/common';
import { toDay, todayTunis } from '../../common/dates';
import type { Tx } from '../../prisma';
import { applyRhEmployee } from '../paie/employees.module';

const logger = new Logger('Outbox');

interface ContractLike {
  type: string;
  payRegime: string;
  startOn: Date;
  endOn: Date | null;
}

/** Contrat en vigueur aujourd'hui, sinon le plus récent. */
export function currentContract<C extends ContractLike>(contracts: C[], today = todayTunis()): C | null {
  const sorted = [...contracts].sort((a, b) => b.startOn.getTime() - a.startOn.getTime());
  return sorted.find((c) => toDay(c.startOn)! <= today && (!c.endOn || toDay(c.endOn)! >= today)) ?? sorted[0] ?? null;
}

/**
 * Publie l'état complet du dossier (`rh.employee.upserted`) et met à jour la vue paie, dans la même
 * transaction que la modification.
 * Jamais de CIN, CNSS ni coordonnées : elles ne quittent pas EasyRH.
 */
export async function emitEmployeeUpserted(tx: Tx, employeeId: string, actorId: string | null) {
  const e = await tx.employee.findUniqueOrThrow({
    where: { id: employeeId },
    include: {
      team: { select: { code: true } },
      sites: { select: { site: { select: { code: true } } } },
      contracts: { select: { type: true, payRegime: true, startOn: true, endOn: true } },
      qualifications: { select: { code: true, validUntil: true }, orderBy: { code: 'asc' } },
    },
  });
  const contract = currentContract(e.contracts);
  const occurredAt = new Date();
  const payload = {
        employeeId: e.id,
        matricule: e.matricule,
        displayName: `${e.lastName} ${e.firstName}`,
        status: e.status,
        contractType: contract?.type ?? 'AUCUN',
        payRegime: contract?.payRegime ?? 'AUCUN',
        siteCodes: e.sites.map((s) => s.site.code).sort(),
        teamCode: e.team?.code ?? null,
        hiredOn: toDay(e.hiredOn)!,
        leftOn: toDay(e.leftOn),
        badgeToken: e.badgeToken,
        qualifications: e.qualifications.map((q) => ({ code: q.code, validUntil: toDay(q.validUntil) })),
  };
  // La paie fait partie du même logiciel : sa vue du dossier est mise à jour dans la même transaction.
  await applyRhEmployee(tx, payload, occurredAt.toISOString());
  await enqueueSuiteEvent(
    tx,
    { topic: 'rh.employee.upserted', version: 1, subject: `employee:${e.id}`, actorId, occurredAt, payload },
    (msg) => logger.error(msg),
  );
}
