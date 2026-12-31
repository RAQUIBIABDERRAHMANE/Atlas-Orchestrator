'use client';
import type { Project } from '@atlas/shared';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { type ReactNode, useMemo } from 'react';
import { Glide } from '@/components/atlas/glide';
import { MoreMenu } from '@/components/atlas/more-menu';
import { ProjectContext } from '@/components/atlas/project-context';
import { Loaded, StatusChip } from '@/components/atlas/ui';
import { Breadcrumb, BreadcrumbItem } from '@/components/base/breadcrumb/breadcrumb';
import { useApi } from '@/lib/api';
import { useLive } from '@/lib/live';
import { cx } from '@/utils/cx';

/** The pages of every day. */
const TABS = [{ slug: '', label: 'Vue d’ensemble' }, { slug: 'chat', label: 'Chat' }, { slug: 'tasks', label: 'Tâches' }, { slug: 'documents', label: 'Documents' }, { slug: 'git', label: 'Git' }];
/** The others, under « Plus ». The open one shows as a tab too. */
const MORE = [{ slug: 'milestones', label: 'Jalons' }, { slug: 'agents', label: 'Agents' }, { slug: 'executions', label: 'Exécutions' }, { slug: 'metrics', label: 'Mesures' }, { slug: 'settings', label: 'Réglages' }];

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const pathname = usePathname();
  const { data: project, error, reload, setData } = useApi<Project>(`/projects/${encodeURIComponent(id)}`);
  useLive(reload);
  const context = useMemo(() => project && { project, setProject: setData, reload }, [project, setData, reload]);
  const hrefOf = (slug: string) => `/projects/${id}${slug && `/${slug}`}`;
  const isOpen = (slug: string) => pathname === hrefOf(slug) || (slug !== '' && pathname.startsWith(`${hrefOf(slug)}/`));
  return (
    <Loaded data={context} error={error} reload={reload}>
      {(value) => (
        <ProjectContext value={value}>
          <Breadcrumb aria-label="Fil d’Ariane" className="mb-3">
            <BreadcrumbItem href="/projects">Projets</BreadcrumbItem>
            <BreadcrumbItem current>{value.project.name}</BreadcrumbItem>
          </Breadcrumb>
          <header className="mb-4 flex flex-wrap items-center gap-3">
            <h1 className="min-w-0 break-words text-title-1-semibold">{value.project.name}</h1>
            <StatusChip status={value.project.status} />
          </header>
          <motion.nav layoutScroll aria-label="Pages du projet" className="mb-6 overflow-x-auto border-b border-separator-border">
            <ul className="flex gap-1">
              {[...TABS, ...MORE.filter(({ slug }) => isOpen(slug))].map(({ slug, label }) => {
                const href = hrefOf(slug);
                const active = isOpen(slug);
                return (
                  <li key={slug}>
                    <Link
                      href={href}
                      aria-current={active ? 'page' : undefined}
                      className={cx(
                        'relative block whitespace-nowrap px-3 py-2.5 text-body-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus-ring',
                        active ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary',
                      )}
                    >
                      {active && <Glide id="project-tab" className="inset-x-0 bottom-0 h-0.5 bg-accent-500" />}
                      {label}
                    </Link>
                  </li>
                );
              })}
              <li>
                <MoreMenu label="Plus" items={MORE.map(({ slug, label }) => ({ href: hrefOf(slug), label, current: isOpen(slug) }))} />
              </li>
            </ul>
          </motion.nav>
          {children}
        </ProjectContext>
      )}
    </Loaded>
  );
}
