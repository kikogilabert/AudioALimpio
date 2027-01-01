import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/atkinson-hyperlegible-next';
import './globals.css';

export const metadata: Metadata = {
  title: 'A limpio: transcribe tus clases',
  description: 'Transcribe clases en directo o desde una grabación. El audio no sale de tu navegador.',
  robots: { index: false },
};
export const viewport: Viewport = { themeColor: [{ media: '(prefers-color-scheme: light)', color: '#e8eef8' }, { media: '(prefers-color-scheme: dark)', color: '#101831' }] };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="es"><body>{children}</body></html>;
}
