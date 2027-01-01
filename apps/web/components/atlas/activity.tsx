'use client';
import { AUDIT_ACTIONS, type AuditEvent, type AuditPage, tr } from '@atlas/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Select, SelectItem } from '@/components/base/select/select';
import { toast } from '@/components/base/toast/toast';
import { Timeline, TimelineContent, TimelineDate, TimelineHeader, TimelineIndicator, TimelineItem, TimelineSeparator, TimelineTitle } from '@/components/reui/timeline';
import { api, messageOf, useApi } from '@/lib/api';
import { ACTIONS, FIELDS, formatDate, formatValue } from '@/lib/labels';
import { Loaded } from './ui';

function Changes({ event }: { event: AuditEvent }) {
  if (!event.after || event.action === 'project.created') return null;
  return (
    <dl className="mt-1 flex flex-col gap-1 text-body-2-regular">
      {Object.entries(event.after).map(([field, value]) => (
        <div key={field} className="flex flex-wrap gap-x-1.5 break-words">
          <dt className="text-text-secondary">{FIELDS[field] ?? field}{tr(' :')}</dt>
          <dd className="min-w-0 text-text-secondary">
            {event.before && field in event.before && `${formatValue(field, event.before[field])} → `}
            <span className="text-text-primary">{formatValue(field, value)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function EventList({ events, linkProjects = true }: { events: AuditEvent[]; linkProjects?: boolean }) {
  if (!events.length) return <p className="text-body-regular text-text-secondary">{tr('Aucune activité pour l’instant.')}</p>;
  return (
    <Timeline value={0}>
      {events.map((e, i) => (
        <TimelineItem key={e.id} step={i + 1}>
          <TimelineHeader>
            <TimelineSeparator />
            <TimelineIndicator />
            <TimelineDate dateTime={e.at}>{formatDate(e.at)}</TimelineDate>
            <TimelineTitle className="text-body-medium">
              {ACTIONS[e.action]}
              {!['project', 'settings', 'plan'].includes(e.objectType) && ` : ${e.objectLabel}`}
              {e.actor === 'atlas' && tr(' (par Atlas)')}
              {linkProjects && e.objectType === 'project' && e.projectId && (
                <>
                  {tr(' : ')}
                  <Link href={`/projects/${e.projectId}`} className="rounded-sm underline decoration-separator-border-strong underline-offset-3 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                    {e.objectLabel}
                  </Link>
                </>
              )}
            </TimelineTitle>
          </TimelineHeader>
          <TimelineContent>
            <Changes event={e} />
          </TimelineContent>
        </TimelineItem>
      ))}
    </Timeline>
  );
}

/** Full audit trail with an action filter and older pages on demand. */
export function ActivityLog({ projectId }: { projectId?: string }) {
  const [action, setAction] = useState('all');
  const query = new URLSearchParams({ ...(projectId && { projectId }), ...(action !== 'all' && { action }) });
  const { data, error, reload, setData } = useApi<AuditPage>(`/audit?${query}`);
  const [loading, setLoading] = useState(false);

  async function older(page: AuditPage) {
    setLoading(true);
    try {
      const next = await api<AuditPage>('GET', `/audit?${query}&before=${page.nextCursor}`);
      setData({ events: [...page.events, ...next.events], nextCursor: next.nextCursor });
    } catch (e) {
      toast(tr('Chargement impossible'), { status: 'error', description: messageOf(e) });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Select label={tr('Type d’événement')} className="mb-6 max-w-64" isDisabled={loading} selectedKey={action} onSelectionChange={(k) => setAction(String(k))}>
        <SelectItem id="all">{tr('Tous')}</SelectItem>
        {AUDIT_ACTIONS.filter((a) => !projectId || a !== 'settings.updated').map((a) => (
          <SelectItem key={a} id={a}>
            {ACTIONS[a]}
          </SelectItem>
        ))}
      </Select>
      <Loaded data={data} error={error} reload={reload}>
        {(page) => (
          <>
            <EventList events={page.events} linkProjects={!projectId} />
            {page.nextCursor && (
              <Button className="mt-6" variant="secondary" disabled={loading} onClick={() => void older(page)}>
                {loading ? tr('Chargement…') : tr('Voir plus ancien')}
              </Button>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}
