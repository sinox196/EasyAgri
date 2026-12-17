import { z } from 'zod';

// Messages de validation en français, côté API comme côté écran.
z.config(z.locales.fr());

export * from './money';
export * from './roles';
export * from './catalog';
export * from './schemas';
