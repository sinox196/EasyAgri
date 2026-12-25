import '@fontsource-variable/inter';
import './globals.css';
import type { Metadata } from 'next';
import { ReactNode } from 'react';
import { Providers } from '@/providers';

export const metadata: Metadata = {
  title: { default: 'EasyRH & Paie', template: '%s · EasyRH & Paie' },
  description: 'Zina Fresh — ressources humaines',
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
