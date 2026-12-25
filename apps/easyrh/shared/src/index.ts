import { z } from 'zod';

// Messages de validation en français, côté API comme côté écran.
z.config(z.locales.fr());

export * from './roles';
export * from './enums';
export * from './schemas';
export * from './paie';
