import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLE_PERMISSIONS, contractSchema, createEmployeeSchema, hasPermission, identitySchema } from '../src';

describe('rôles', () => {
  it("l'administrateur a tout, le gestionnaire tout sauf les comptes", () => {
    expect(ROLE_PERMISSIONS.RH_ADMIN).toEqual(PERMISSIONS);
    expect(hasPermission('RH_AGENT', 'users.manage')).toBe(false);
    expect(hasPermission('RH_AGENT', 'identity.read')).toBe(true);
  });
  it("ni le chef d'équipe ni la direction ne voient les pièces d'identité", () => {
    for (const r of ['CHEF_EQUIPE', 'DIRECTION'] as const) {
      expect(hasPermission(r, 'identity.read')).toBe(false);
      expect(hasPermission(r, 'employees.write')).toBe(false);
    }
    expect(hasPermission('CHEF_EQUIPE', 'contracts.read')).toBe(false);
  });
});

describe('schémas', () => {
  const contract = { type: 'SAISONNIER', payRegime: 'AGRICOLE', position: 'Ouvrier de serre', startOn: '2026-12-01', endOn: '2027-05-31' };
  it('exige une fin de contrat hors CDI et une fin après le début', () => {
    expect(contractSchema.safeParse(contract).success).toBe(true);
    expect(contractSchema.safeParse({ ...contract, endOn: null }).success).toBe(false);
    expect(contractSchema.safeParse({ ...contract, endOn: '2026-11-01' }).success).toBe(false);
    expect(contractSchema.safeParse({ ...contract, type: 'CDI', endOn: null }).success).toBe(true);
  });
  it('salarié : au moins un site, matricule vide = automatique', () => {
    const base = { firstName: 'Amel', lastName: 'Ben Salah', siteIds: ['3f1c2b4a-1d2e-4f5a-8b9c-0d1e2f3a4b5c'], hiredOn: '2026-12-01', contract, matricule: '' };
    const r = createEmployeeSchema.parse(base);
    expect(r.matricule).toBeUndefined();
    expect(createEmployeeSchema.safeParse({ ...base, siteIds: [] }).success).toBe(false);
  });
  it('CIN tunisienne : 8 chiffres', () => {
    expect(identitySchema.safeParse({ cin: '01234567' }).success).toBe(true);
    expect(identitySchema.safeParse({ cin: '1234' }).success).toBe(false);
  });
});
