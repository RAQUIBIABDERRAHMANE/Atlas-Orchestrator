'use client';
import { locale, tr, type Usage, type UsageTotal, type UsageWho } from '@atlas/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { useApi } from '@/lib/api';
import { formatDay } from '@/lib/labels';
import { useLive } from '@/lib/live';

const WHO: Record<UsageWho, () => string> = {
  claude: () => tr('Claude Code, sur les tâches'),
  codex: () => tr('Codex, sur les tâches'),
  atlas: () => tr('Claude Code, pour le chat, les documents et les plans'),
};
const full = (n: number) => n.toLocaleString(locale());
const short = (n: number) => n.toLocaleString(locale(), { notation: 'compact', maximumFractionDigits: 1 });
const known = (u: UsageTotal) => u.sessions > u.unknown;

function Figure({ label, value, detail }: { label: string; value: number; detail?: string }) {
  return (
    <div>
      <dt className="text-body-2-regular text-text-secondary">{label}</dt>
      <dd>
        <span className="text-title-1-semibold" title={full(value)}>{short(value)}</span>
        {detail && <span className="block text-body-2-regular text-text-secondary">{detail}</span>}
      </dd>
    </div>
  );
}

/** One line for each project, agent or day. The bar compares the lines of the same table. */
function Table({ title, first, lines }: { title: string; first: string; lines: (UsageTotal & { id: string; label: ReactNode })[] }) {
  const most = Math.max(1, ...lines.map((l) => l.input + l.output));
  return (
    <section className="min-w-0">
      <h3 className="mb-2 text-body-medium">{title}</h3>
      {/* A region that scrolls must be reachable from the keyboard. */}
      <div className="max-h-96 overflow-auto rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring" tabIndex={0} role="region" aria-label={title}>
        <table className="w-full text-body-2-regular tabular-nums">
          <thead className="sticky top-0 z-1 bg-background-primary-default text-text-secondary">
            <tr className="[&>th]:py-1.5 [&>th]:font-normal">
              <th scope="col" className="text-start">{first}</th>
              <th scope="col" className="ps-4 text-end">{tr('Lus')}</th>
              <th scope="col" className="ps-4 text-end">{tr('Écrits')}</th>
              <th scope="col" className="ps-4 text-end">{tr('Sessions')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-t border-separator-border align-top [&>td]:py-2">
                <th scope="row" className="min-w-36 py-2 text-start font-normal">
                  <span className="break-words">{l.label}</span>
                  {known(l) && (
                    <span aria-hidden className="mt-1.5 block h-1 rounded-full bg-background-tertiary-default">
                      <span className="block h-full min-w-1 rounded-full bg-accent-500" style={{ width: `${((l.input + l.output) / most) * 100}%` }} />
                    </span>
                  )}
                </th>
                <td className="ps-4 text-end" title={full(l.input)}>{known(l) ? short(l.input) : tr('inconnu')}</td>
                <td className="ps-4 text-end" title={full(l.output)}>{known(l) ? short(l.output) : tr('inconnu')}</td>
                <td className="ps-4 text-end">{full(l.sessions)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** What the agents used, in tokens: a subscription has no price for each session. */
export function UsagePanel({ projectId, query, className }: { projectId?: string; query: string; className?: string }) {
  const usage = useApi<Usage>(`/usage?${query}`);
  useLive(usage.reload);
  return (
    <Panel title={tr('Consommation des agents')} className={className}>
      <Loaded {...usage}>
        {({ total, projects, agents, days }) =>
          total.sessions === 0 ? (
            <p className="text-body-regular text-text-secondary">{tr('Aucun agent n’a travaillé pendant cette période.')}</p>
          ) : (
            <>
              <dl className="mb-4 flex flex-wrap gap-x-10 gap-y-4">
                <Figure label={tr('Jetons lus')} value={total.input} detail={total.cached > 0 ? tr`dont ${short(total.cached)} relus depuis le cache` : undefined} />
                <Figure label={tr('Jetons écrits')} value={total.output} />
                <Figure label={tr('Sessions')} value={total.sessions} />
              </dl>
              <p className="mb-5 max-w-3xl text-body-2-regular text-text-secondary">
                {tr('Un jeton est un petit morceau de texte, à peu près trois quarts d’un mot. Ce sont les chiffres que les agents déclarent à la fin de chaque session. Ce qui vient du cache compte beaucoup moins dans ton abonnement.')}
                {total.unknown > 0 && ` ${tr`${total.unknown} {0|session n’a|sessions n’ont} rien déclaré : {0|elle a|elles ont} été {0|arrêtée|arrêtées} avant la fin, ou {0|date|datent} d’avant ce compte.`}`}
              </p>
              <div className="grid items-start gap-6 lg:grid-cols-2">
                {!projectId && (
                  <Table
                    title={tr('Par projet')}
                    first={tr('Projet')}
                    lines={projects.map((p) => ({ ...p, label: <><Link href={`/projects/${p.id}/metrics`} className={TEXT_LINK}>{p.name}</Link>{p.archived && <span className="text-text-secondary"> · {tr('archivé')}</span>}</> }))}
                  />
                )}
                <Table title={tr('Par agent')} first={tr('Agent')} lines={agents.map((a) => ({ ...a, label: WHO[a.id]() }))} />
                <Table title={tr('Par jour')} first={tr('Jour')} lines={days.map((d) => ({ ...d, label: formatDay(d.id) }))} />
              </div>
            </>
          )
        }
      </Loaded>
    </Panel>
  );
}
