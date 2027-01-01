'use client';
import { type Project, type ProjectStatus, tr } from '@atlas/shared';
import { RiErrorWarningLine, RiFolderWarningLine } from '@remixicon/react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { SkeletonText } from '@/components/base/skeleton/skeleton';
import type { ApiFailure } from '@/lib/api';
import { formatDate, REPOSITORY, STATUS } from '@/lib/labels';
import { cx } from '@/utils/cx';

export function PageHeader({ title, detail, children }: { title: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-title-1-semibold">{title}</h1>
        {detail && <p className="mt-1 text-body-regular tabular-nums text-text-secondary">{detail}</p>}
      </div>
      {children}
    </header>
  );
}

export function Panel({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section data-surface="raised" className={cx('rounded-3xl border border-border-button-default bg-background-primary-default p-5 shadow-raised', className)}>
      {title && (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-headline-semibold">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export const TEXT_LINK = 'rounded-sm underline decoration-separator-border-strong underline-offset-3 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-border-focus-ring';

export const StatusChip = ({ status }: { status: ProjectStatus }) => (
  <Chip variant="caption" color={STATUS[status].color}>
    {STATUS[status].label}
  </Chip>
);

/** Shows the error (with a retry), then a placeholder, then the content. */
export function Loaded<T>({ data, error, reload, children }: { data: T | undefined; error?: ApiFailure; reload: () => void; children: (data: T) => ReactNode }) {
  return (
    <>
      {error && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-border-error-default p-4">
          <RiErrorWarningLine className="size-5 shrink-0 text-foreground-icon-error" />
          <p className="flex-1 text-body-regular">{error.message}</p>
          <Button variant="secondary" size="small" onClick={reload}>
            {tr('Réessayer')}
          </Button>
        </div>
      )}
      {data !== undefined ? children(data) : !error && (
        <div role="status" aria-label={tr('Chargement')} className="py-2">
          <SkeletonText lines={4} />
        </div>
      )}
    </>
  );
}

export function ProjectList({ projects }: { projects: Project[] }) {
  return (
    <ul className="enter-list divide-y divide-separator-border">
      {projects.map((p) => (
        <li key={p.id}>
          <Link
            href={`/projects/${p.id}`}
            className="-mx-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-3 py-3 outline-none hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            <span className="min-w-0 flex-1 basis-48">
              <span className="block truncate text-body-medium">{p.name}</span>
              {p.description && <span className="block truncate text-body-2-regular text-text-secondary">{p.description}</span>}
            </span>
            {REPOSITORY[p.repositoryState].problem && (
              <span className="flex items-center gap-1 text-caption-1-medium text-text-error-primary">
                <RiFolderWarningLine className="size-4" aria-hidden />
                {REPOSITORY[p.repositoryState].label}
              </span>
            )}
            <StatusChip status={p.status} />
            <time dateTime={p.updatedAt} className="text-caption-1-regular text-text-secondary tabular-nums">
              {formatDate(p.updatedAt)}
            </time>
          </Link>
        </li>
      ))}
    </ul>
  );
}
