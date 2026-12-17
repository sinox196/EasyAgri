import '@fontsource-variable/inter';
import './globals.css';
import type { Metadata } from 'next';
import { ReactNode } from 'react';
import { Providers } from '@/providers';

export const metadata: Metadata = {
  title: { default: 'EasyAgri', template: '%s · EasyAgri' },
  description: 'Zina Fresh — serres, pointage, récolte, qualité et ventes',
  icons: { icon: '/icon.svg' },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
