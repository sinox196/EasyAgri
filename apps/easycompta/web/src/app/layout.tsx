import '@fontsource-variable/inter';
import './globals.css';
import type { Metadata } from 'next';
import { ReactNode } from 'react';
import { Providers } from '@/providers';

export const metadata: Metadata = {
  title: { default: 'EasyCompta', template: '%s · EasyCompta' },
  description: 'Zina Fresh — comptabilité générale, créances clients, balance et grand livre',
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
