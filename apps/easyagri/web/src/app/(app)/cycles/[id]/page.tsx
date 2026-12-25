'use client';

import { ACTIVITIES, type Activity } from '@easy/agri-shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { BarList } from '@/components/charts';
import { PageHeader } from '@/components/shell/app-shell';
import { Badge } from '@/components/ui/badge';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, QueryState } from '@/components/ui/states';
import { LotStatusBadge } from '@/components/ui/status';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { api } from '@/lib/api';
import { dt, fmtDate, kg, monthLabel } from '@/lib/format';
import type { CycleDetail } from '@/lib/types';

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}

export default function CyclePage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ['cycle', id], queryFn: () => api<CycleDetail>(`/cycles/${id}`) });
  return (
    <>
      <Link href="/serres" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Serres et cycles
      </Link>
      <QueryState query={q}>
        {(d) => (
          <>
            <PageHeader
              title={`Cycle ${d.cycle.code}`}
              description={
                <span className="flex flex-wrap items-center gap-2">
                  {d.cycle.variety} · {d.cycle.sku} · serre {d.cycle.greenhouse.code} ({d.cycle.greenhouse.areaM2.toLocaleString('fr-FR')} m²) · planté le {fmtDate(d.cycle.plantedOn)}
                  {d.cycle.status === 'ACTIVE' ? <Badge tone="success">En cours</Badge> : <Badge>Clôturé le {fmtDate(d.cycle.closedOn)}</Badge>}
                </span>
              }
            />
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Kpi
                  label="Récolté"
                  value={kg(d.harvest.netKg)}
                  hint={[d.harvest.kgPerM2 && `${d.harvest.kgPerM2.replace('.', ',')} kg/m²`, d.harvest.progress !== null && `${d.harvest.progress} % de l’objectif`].filter(Boolean).join(' · ')}
                />
                <Kpi label="Heures validées" value={`${Number(d.work.hours).toLocaleString('fr-FR')} h`} hint={d.work.kgPerHour ? `${d.work.kgPerHour.replace('.', ',')} kg par heure` : undefined} />
                <Kpi label="Coût connu" value={dt(d.costs.total)} hint={`Main-d’œuvre ${dt(d.costs.labor)} · intrants ${dt(d.costs.inputs)}`} />
                <Kpi label="Coût par kilo" value={d.costs.perKg ? dt(d.costs.perKg) : '—'} hint="Provisoire tant que toutes les paies ne sont pas reçues" />
              </div>
              <p className="text-xs text-muted-foreground">
                Main-d’œuvre reçue de la paie (EasyRH & Paie) pour : {d.costs.laborMonths.length ? d.costs.laborMonths.map(monthLabel).join(', ') : 'aucun mois (paie pas encore approuvée)'}.
              </p>
              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Heures par activité" description="Segments des fiches validées" />
                  <CardBody>
                    {d.work.byActivity.length ? (
                      <BarList
                        caption="Heures validées par activité"
                        items={d.work.byActivity.map((a) => ({ label: ACTIVITIES[a.activity as Activity]?.label ?? a.activity, value: Number(a.hours) }))}
                        format={(v) => `${v.toLocaleString('fr-FR')} h`}
                      />
                    ) : (
                      <EmptyState title="Aucune heure validée" />
                    )}
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader title="Intrants imputés (EasyStock)" description="Sorties d’engrais, phytos, emballages référencées sur ce cycle" />
                  {d.inputs.length ? (
                    <Table>
                      <THead>
                        <tr>
                          <Th>Article</Th>
                          <Th className="text-end">Quantité</Th>
                          <Th className="text-end">Coût</Th>
                        </tr>
                      </THead>
                      <TBody>
                        {d.inputs.map((i) => (
                          <Tr key={i.movementId}>
                            <Td>
                              {i.productName} <span className="text-xs text-muted-foreground">{i.sku}</span>
                            </Td>
                            <Td className="text-end tabular-nums">
                              {Number(i.quantity).toLocaleString('fr-FR')} {i.unit}
                            </Td>
                            <Td className="text-end tabular-nums">{dt(i.totalCost)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <EmptyState title="Aucun intrant reçu" description="Dans EasyStock, une sortie avec la référence CYCLE et le code du cycle est imputée ici." />
                  )}
                </Card>
              </div>
              <div className="grid gap-5 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Derniers lots" />
                  {d.lots.length ? (
                    <Table>
                      <TBody>
                        {d.lots.map((l) => (
                          <Tr key={l.id}>
                            <Td>
                              <Link href={`/recolte/${l.id}`} className="font-mono text-xs text-secondary hover:underline">
                                {l.code}
                              </Link>
                            </Td>
                            <Td>{fmtDate(l.harvestedOn)}</Td>
                            <Td className="text-end tabular-nums">{kg(l.netKg)}</Td>
                            <Td>
                              <LotStatusBadge status={l.status} />
                            </Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <EmptyState title="Aucun lot" />
                  )}
                </Card>
                <Card>
                  <CardHeader title="Traitements du cycle" />
                  {d.treatments.length ? (
                    <Table>
                      <TBody>
                        {d.treatments.map((t) => (
                          <Tr key={t.id} className={t.cancelledAt ? 'line-through opacity-60' : ''}>
                            <Td>{fmtDate(t.appliedOn)}</Td>
                            <Td>
                              {t.product} <span className="text-xs text-muted-foreground">{t.dose}</span>
                            </Td>
                            <Td className="text-xs">DAR {t.darDays} j → {fmtDate(t.harvestAllowedFrom)}</Td>
                          </Tr>
                        ))}
                      </TBody>
                    </Table>
                  ) : (
                    <EmptyState title="Aucun traitement" />
                  )}
                </Card>
              </div>
            </div>
          </>
        )}
      </QueryState>
    </>
  );
}
