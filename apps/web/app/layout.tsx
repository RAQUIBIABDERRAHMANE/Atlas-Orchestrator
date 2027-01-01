import '@/styles/globals.css';
import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { language, type SettingsDocument, setLanguage } from '@atlas/shared';
import { Shell } from '@/components/atlas/shell';

const inter = Inter({ variable: '--font-inter', subsets: ['latin'], axes: ['opsz'] });
const mono = JetBrains_Mono({ variable: '--font-mono-source', subsets: ['latin'] });

export const metadata: Metadata = { title: { default: 'Atlas', template: '%s · Atlas' } };

// Runs before the first paint, so a dark-mode user never sees a white flash. Same key as BoardUI's theme helper.
const themeScript = `try{if(localStorage.getItem('boardui:theme')==='dark')document.documentElement.classList.add('dark')}catch{}`;

/** The language is a setting, kept by the engine: a page is drawn in it from the start. */
export const dynamic = 'force-dynamic';
async function readLanguage() {
  try {
    const res = await fetch(`http://127.0.0.1:${process.env.ATLAS_API_PORT ?? 4610}/api/settings`, { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    if (res.ok) setLanguage(((await res.json()) as SettingsDocument).values.language);
  } catch {
    // The engine does not answer: the last known language, and the page says what is wrong.
  }
  return language();
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const lang = await readLanguage();
  return (
    <html lang={lang} className={`${inter.variable} ${mono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full bg-background-full font-sans text-text-primary">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
