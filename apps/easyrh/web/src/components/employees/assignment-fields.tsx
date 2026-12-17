'use client';

import { useQuery } from '@tanstack/react-query';
import { Field, Select } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { Site, Team } from '@/lib/types';

/** Équipe + sites autorisés. */
export function AssignmentFields({
  teamId,
  siteIds,
  onTeam,
  onSites,
  errors = {},
}: {
  teamId: string;
  siteIds: string[];
  onTeam: (v: string) => void;
  onSites: (v: string[]) => void;
  errors?: Record<string, string>;
}) {
  const sites = useQuery({ queryKey: ['sites'], queryFn: () => api<Site[]>('/sites') });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api<Team[]>('/teams') });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Équipe" htmlFor="team">
        <Select id="team" value={teamId} onChange={(e) => onTeam(e.target.value)}>
          <option value="">Sans équipe</option>
          {teams.data
            ?.filter((t) => t.isActive)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.site.code})
              </option>
            ))}
        </Select>
      </Field>
      <Field label="Sites autorisés" required error={errors.siteIds}>
        <div className="flex flex-wrap gap-2">
          {sites.data
            ?.filter((s) => s.isActive)
            .map((s) => {
              const on = siteIds.includes(s.id);
              return (
                <label
                  key={s.id}
                  className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${on ? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : 'border-border'}`}
                >
                  <input
                    type="checkbox"
                    className="size-4 accent-emerald-600"
                    checked={on}
                    onChange={() => onSites(on ? siteIds.filter((x) => x !== s.id) : [...siteIds, s.id])}
                  />
                  {s.name}
                </label>
              );
            })}
        </div>
      </Field>
    </div>
  );
}
