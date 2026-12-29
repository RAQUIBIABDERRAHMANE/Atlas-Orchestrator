'use client';
import { DOCUMENT_LABELS, type DocumentSummary, isActive } from '@atlas/shared';
import Link from 'next/link';
import { DocumentChip } from '@/components/atlas/document-chip';
import { useProject } from '@/components/atlas/project-context';
import { Loaded, Panel } from '@/components/atlas/ui';
import { useApi, usePolling } from '@/lib/api';
import { formatDate, RUN_STATUS } from '@/lib/labels';

function describe({ latest, approvedNumber, run }: DocumentSummary) {
  if (run && isActive(run.status)) return 'Atlas rédige…';
  if (run && run.status !== 'Completed') return `Dernière rédaction : ${RUN_STATUS[run.status].toLowerCase()}`;
  if (!latest) return 'Pas encore écrit';
  const inForce = approvedNumber && approvedNumber !== latest.number ? ` · v${approvedNumber} reste en vigueur` : '';
  return `v${latest.number} du ${formatDate(latest.createdAt)}${inForce}`;
}

export default function Documents() {
  const { project } = useProject();
  const documents = useApi<DocumentSummary[]>(`/projects/${project.id}/documents`);
  usePolling(!!documents.data?.some((d) => d.run && isActive(d.run.status)), documents.reload);
  return (
    <Panel>
      <p className="mb-3 text-body-regular text-text-secondary">Un document approuvé sert de référence à Atlas. Commence par le PRD : les autres s’appuient dessus.</p>
      <Loaded {...documents}>
        {(all) => (
          <ul className="divide-y divide-separator-border">
            {all.map((d) => (
              <li key={d.type}>
                <Link
                  href={`/projects/${project.id}/documents/${d.type}`}
                  className="-mx-3 flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-3 outline-none hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <span className="min-w-0">
                    <span className="block text-body-medium">{DOCUMENT_LABELS[d.type]}</span>
                    <span className="block text-body-2-regular text-text-secondary">{describe(d)}</span>
                  </span>
                  {d.latest && <DocumentChip status={d.latest.status} />}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </Panel>
  );
}
