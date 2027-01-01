'use client';
import { RiCloseLine, RiFolder3Line, RiHome5Line, RiMenuLine, RiMoonLine, RiPuzzle2Line, RiSettings3Line, RiSunLine } from '@remixicon/react';
import { motion, MotionConfig } from 'motion/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ComponentType, type ReactNode, useEffect, useState } from 'react';
import { I18nProvider } from 'react-aria-components';
import { applyThemeWithTransition, useThemeMode } from '@/components/application/theme/theme-toggle';
import { locale, tr } from '@atlas/shared';
import { Button } from '@/components/base/buttons/button';
import { Glide } from '@/components/atlas/glide';
import { Logo } from '@/components/atlas/logo';
import { RuntimeStatus } from '@/components/atlas/runtime/pause';
import { Toaster } from '@/components/base/toast/toast';
import { connectLive } from '@/lib/live';
import { OVERVIEWS } from '@/lib/overviews';
import { cx } from '@/utils/cx';

interface NavItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Pages reached from this one. */
  also?: string[];
}

/** What belongs to a project is in the project. The pages over all projects are reached from the settings. */
const NAV: NavItem[] = [
  { href: '/', get label() { return tr('Accueil'); }, icon: RiHome5Line },
  { href: '/projects', get label() { return tr('Projets'); }, icon: RiFolder3Line },
  { href: '/skills', get label() { return tr('Compétences'); }, icon: RiPuzzle2Line },
  { href: '/settings', get label() { return tr('Réglages'); }, icon: RiSettings3Line, also: OVERVIEWS.map((o) => o.href) },
];

function ThemeButton() {
  const dark = useThemeMode() === 'dark';
  return (
    <Button
      variant="ghost"
      size="small"
      iconOnly
      leadingIcon={dark ? RiSunLine : RiMoonLine}
      aria-label={dark ? tr('Passer au thème clair') : tr('Passer au thème sombre')}
      onClick={(e) => void applyThemeWithTransition(dark ? 'light' : 'dark', { element: e.currentTarget, duration: 400 })}
    />
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(connectLive, []);
  // The island of the Windows application is only itself, on nothing.
  if (pathname === '/island') {
    return (
      <I18nProvider locale={locale()}>
        <MotionConfig reducedMotion="user">{children}</MotionConfig>
      </I18nProvider>
    );
  }
  const under = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  // The board and the chat use the whole screen. Text stays in lines short enough to read.
  const wide = /^\/projects\/[^/]+\/(tasks|chat)$/.test(pathname);
  return (
    <I18nProvider locale={locale()}>
      <MotionConfig reducedMotion="user">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-background-primary-default focus:px-3 focus:py-2 focus:text-body-medium">
        {tr('Aller au contenu')}
      </a>
      <div className="flex min-h-dvh flex-col lg:flex-row">
        <motion.aside layoutRoot layoutScroll className="flex flex-col border-separator-border max-lg:border-b lg:sticky lg:top-0 lg:h-dvh lg:w-60 lg:shrink-0 lg:overflow-y-auto lg:border-e">
          <div className="flex h-16 shrink-0 items-center justify-between ps-4.5 pe-3">
            <Link href="/" className="flex items-center gap-2.5 rounded-md text-title-3-semibold outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
              <Logo className="size-7" />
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
                aria-label={open ? tr('Fermer le menu') : tr('Ouvrir le menu')}
                aria-expanded={open}
                aria-controls="main-nav"
                onClick={() => setOpen(!open)}
              />
            </div>
          </div>
          <nav id="main-nav" aria-label={tr('Navigation principale')} className={cx('flex flex-1 flex-col px-3 pb-4', !open && 'max-lg:hidden')}>
            <ul className="flex flex-col gap-0.5">
              {NAV.map(({ href, label, icon: Icon, also }) => {
                const active = href === '/' ? pathname === '/' : under(href) || !!also?.some(under);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setOpen(false)}
                      className={cx(
                        'relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-body-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-border-focus-ring',
                        active ? 'text-text-primary' : 'text-text-secondary hover:bg-background-secondary-hover hover:text-text-primary',
                      )}
                    >
                      {active && <Glide id="nav" className="inset-0 rounded-lg bg-background-primary-default shadow-raised ring-1 ring-border-button-default" />}
                      <Icon className={cx('relative size-4.5 shrink-0 transition-colors duration-150', active ? 'text-accent-500' : 'text-foreground-icon-secondary')} />
                      <span className="relative flex-1">{label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <RuntimeStatus onOpen={() => setOpen(false)} />
          </nav>
        </motion.aside>
        <main id="content" tabIndex={-1} className="min-w-0 flex-1 px-4 py-6 outline-none sm:px-8 lg:py-8">
          <div className={cx('mx-auto w-full', wide ? 'max-w-[110rem]' : 'max-w-5xl')}>{children}</div>
        </main>
      </div>
      <Toaster closeLabel={tr('Fermer la notification')} position="top-end" />
      </MotionConfig>
    </I18nProvider>
  );
}
