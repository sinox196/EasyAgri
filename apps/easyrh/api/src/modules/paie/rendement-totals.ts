import type { PrismaService, Tx } from '../../prisma';

export interface RendementTotals {
  /** Total des fiches envoyées à la paie pour ce salarié (texte « 123.456 »). */
  get(employeeId: string): string | undefined;
  /** État des fiches du mois (affiché sur la période de paie). */
  sheets: { id: string; activity: string; status: string; lines: number; total: string }[];
}

/** Primes de rendement du mois : seules les fiches envoyées par le chef de production comptent. */
export async function rendementTotals(db: PrismaService | Tx, month: string): Promise<RendementTotals> {
  const [sheets, sums] = await Promise.all([
    db.rendementSheet.findMany({
      where: { month },
      include: { activity: { select: { label: true } }, _count: { select: { lines: true } } },
      orderBy: { activity: { label: 'asc' } },
    }),
    db.rendementLine.groupBy({ by: ['employeeId'], where: { sheet: { month, status: 'SUBMITTED' } }, _sum: { amount: true } }),
  ]);
  const by = new Map(sums.filter((s) => s._sum.amount && !s._sum.amount.isZero()).map((s) => [s.employeeId, s._sum.amount!.toFixed(3)]));
  return {
    get: (id) => by.get(id),
    sheets: sheets.map((s) => ({ id: s.id, activity: s.activity.label, status: s.status, lines: s._count.lines, total: s.total.toFixed(3) })),
  };
}
