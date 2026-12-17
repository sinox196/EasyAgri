import { z } from 'zod';

/**
 * Les six logiciels de l'Easy Suite. Chaque logiciel possède sa base de données
 * et son interface ; ils ne se parlent que par le hub (événements) et ne lisent
 * jamais directement les tables d'un autre logiciel.
 */
export const APP_IDS = ['easystock', 'easyagri', 'easycompta', 'easypaie', 'easyrh', 'easybi'] as const;
export type AppId = (typeof APP_IDS)[number];
export const appIdSchema = z.enum(APP_IDS);

export interface AppInfo {
  id: AppId;
  name: string;
  /** Domaine fonctionnel, en français (langue de l'entreprise). */
  domain: string;
  /** Préfixe des sujets que ce logiciel a le droit de publier. */
  topicPrefix: string;
  /** Port HTTP de l'interface sur le serveur local (passerelle Caddy). */
  port: number;
}

export const APPS: Record<AppId, AppInfo> = {
  easystock: { id: 'easystock', name: 'EasyStock', domain: 'Gestion de stock', topicPrefix: 'stock.', port: 8101 },
  easyagri: { id: 'easyagri', name: 'EasyAgri', domain: 'ERP agricole', topicPrefix: 'agri.', port: 8102 },
  easycompta: { id: 'easycompta', name: 'EasyCompta', domain: 'Comptabilité', topicPrefix: 'compta.', port: 8103 },
  easypaie: { id: 'easypaie', name: 'EasyPaie', domain: 'Gestion de paie', topicPrefix: 'paie.', port: 8104 },
  easyrh: { id: 'easyrh', name: 'EasyRH', domain: 'Ressources humaines', topicPrefix: 'rh.', port: 8105 },
  easybi: { id: 'easybi', name: 'EasyBI', domain: 'Business Intelligence', topicPrefix: 'bi.', port: 8106 },
};
