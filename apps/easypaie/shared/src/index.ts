import { z } from 'zod';

// Messages de validation en français, côté API comme côté écran.
z.config(z.locales.fr());

export * from './money';
export * from './bareme';
export * from './engine';
export * from './roles';
export * from './enums';
export * from './schemas';
