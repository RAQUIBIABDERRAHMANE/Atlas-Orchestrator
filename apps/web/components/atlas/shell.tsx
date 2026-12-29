'use client';
import { RiBarChartBoxLine, RiChat3Line, RiCloseLine, RiFolder3Line, RiGitBranchLine, RiHistoryLine, RiHome5Line, RiMenuLine, RiMoonLine, RiRobot2Line, RiSettings3Line, RiSunLine, RiTerminalBoxLine } from '@remixicon/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ComponentType, type ReactNode, useEffect, useState } from 'react';
import { I18nProvider } from 'react-aria-components';
import { applyThemeWithTransition, useThemeMode } from '@/components/application/theme/theme-toggle';
import { Button } from '@/components/base/buttons/button';
import { RuntimeStatus } from '@/components/atlas/runtime/pause';
import { Toaster } from '@/components/base/toast/toast';
import { connectLive } from '@/lib/live';
import { cx } from '@/utils/cx';

interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const NAV: NavItem[] = [
  { href: '/', label: 'Accueil', icon: RiHome5Line },
  { href: '/projects', label: 'Projets', icon: RiFolder3Line },
  { href: '/conversations', label: 'Conversations', icon: RiChat3Line },
  { href: '/agents', label: 'Agents', icon: RiRobot2Line },
  { href: '/executions', label: 'Exécutions', icon: RiTerminalBoxLine },
  { href: '/git', label: 'Git et espaces', icon: RiGitBranchLine },
  { href: '/metrics', label: 'Mesures', icon: RiBarChartBoxLine },
  { href: '/journal', label: 'Journal', icon: RiHistoryLine },
  { href: '/settings', label: 'Réglages', icon: RiSettings3Line },
];

function ThemeButton() {
  const dark = useThemeMode() === 'dark';
  return (
    <Button
      variant="ghost"
      size="small"
      iconOnly
      leadingIcon={dark ? RiSunLine : RiMoonLine}
      aria-label={dark ? 'Passer au thème clair' : 'Passer au thème sombre'}
      onClick={(e) => void applyThemeWithTransition(dark ? 'light' : 'dark', { element: e.currentTarget, duration: 400 })}
    />
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(connectLive, []);
  return (
    <I18nProvider locale="fr-FR">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-background-primary-default focus:px-3 focus:py-2 focus:text-body-medium">
        Aller au contenu
      </a>
      <div className="flex min-h-dvh flex-col lg:flex-row">
        <aside className="border-separator-border bg-background-secondary-default max-lg:border-b lg:sticky lg:top-0 lg:h-dvh lg:w-60 lg:shrink-0 lg:overflow-y-auto lg:border-e">
          <div className="flex h-14 items-center justify-between ps-5 pe-3">
            <Link href="/" className="rounded-md text-title-3-semibold outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
              Atlas
            </Link>
            <div className="flex gap-1">
              <ThemeButton />
              <Button
                className="lg:hidden"
                variant="ghost"
                size="small"
                iconOnly
                leadingIcon={open ? RiCloseLine : RiMenuLine}
                aria-label={open ? 'Fermer le menu' : 'Ouvrir le menu'}
                aria-expanded={open}
                aria-controls="main-nav"
                onClick={() => setOpen(!open)}
              />
            </div>
          </div>
          <nav id="main-nav" aria-label="Navigation principale" className={cx('px-3 pb-4', !open && 'max-lg:hidden')}>
            <ul className="flex flex-col gap-0.5">
              {NAV.map(({ href, label, icon: Icon }) => {
                const active = href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setOpen(false)}
                      className={cx(
                        'flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
                        active ? 'bg-background-primary-default text-text-primary shadow-xs' : 'text-text-secondary hover:bg-background-secondary-hover hover:text-text-primary',
                      )}
                    >
                      <Icon className={cx('size-4.5 shrink-0', active ? 'text-accent-500' : 'text-foreground-icon-secondary')} />
                      <span className="flex-1">{label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <RuntimeStatus onOpen={() => setOpen(false)} />
          </nav>
        </aside>
        <main id="content" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none sm:px-8 lg:py-8">
          <div className="mx-auto w-full max-w-5xl">{children}</div>
        </main>
      </div>
      <Toaster closeLabel="Fermer la notification" />
    </I18nProvider>
  );
}
