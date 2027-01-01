'use client';
import { dates, EVENT_TYPES, type EventType, type ExecutionEvent, type ExecutionEventPage, tr } from '@atlas/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Panel } from '@/components/atlas/ui';
import { Input } from '@/components/base/input/input';
import { Select, SelectItem } from '@/components/base/select/select';
import { api, messageOf } from '@/lib/api';
import { EVENT_TYPE } from '@/lib/labels';
import { useLive } from '@/lib/live';
import { cx } from '@/utils/cx';

const ALL = 'all';
/** Beyond this the browser slows down; the search still covers everything. */
const SHOWN = 1000;
const time = dates({ timeStyle: 'medium' });
const EMPTY = { events: [] as ExecutionEvent[], total: 0, loaded: false };

export function ExecutionLog({ id, active }: { id: string; active: boolean }) {
  const [type, setType] = useState(ALL);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [log, setLog] = useState(EMPTY);
  const [error, setError] = useState('');
  const cursor = useRef(0);
  const current = useRef('');
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const query = `/executions/${id}/events?${new URLSearchParams({ ...(type !== ALL && { type }), ...(search && { q: search }) })}`;

  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(timer);
  }, [q]);

  /** Reads only what is new since the last call. */
  const read = useCallback(async () => {
    try {
      let more = current.current === query;
      while (more) {
        const after = cursor.current;
        const page = await api<ExecutionEventPage>('GET', `${query}&after=${after}`);
        // Another read got there first, or the filter changed.
        if (current.current !== query || cursor.current !== after) return;
        cursor.current = page.cursor;
        more = page.more;
        setLog((l) => (page.events.length || !l.loaded ? { events: [...l.events, ...page.events].slice(-SHOWN), total: l.total + page.events.length, loaded: true } : l));
      }
      setError('');
    } catch (e) {
      setError(messageOf(e));
    }
  }, [query]);
  useEffect(() => {
    current.current = query;
    cursor.current = 0;
    follow.current = true;
    setLog(EMPTY);
    void read();
    return () => {
      current.current = '';
    };
  }, [query, read]);
  useLive(read);

  useEffect(() => {
    if (follow.current && active && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [log, active]);

  const hidden = log.total - log.events.length;
  return (
    <Panel title={tr('Journal')}>
      <div className="mb-4 flex flex-wrap gap-4">
        <Input label={tr('Chercher')} className="min-w-0 flex-1 basis-48" value={q} onChange={setQ} />
        <Select label={tr('Type')} className="w-44" selectedKey={type} onSelectionChange={(k) => setType(String(k))}>
          <SelectItem id={ALL}>{tr('Tous')}</SelectItem>
          {EVENT_TYPES.map((t) => (
            <SelectItem key={t} id={t}>
              {EVENT_TYPE[t]}
            </SelectItem>
          ))}
        </Select>
      </div>
      {error && <p role="alert" className="mb-3 text-body-regular text-text-error-primary">{error}</p>}
      {hidden > 0 && <p className="mb-2 text-caption-1-regular text-text-secondary">{tr`Les ${hidden} premières lignes ne sont pas affichées. La recherche les couvre aussi.`}</p>}
      <div
        ref={box}
        role="log"
        aria-label={tr('Journal de l’exécution')}
        // Read on demand: announcing every line would flood a screen reader.
        aria-live="off"
        tabIndex={0}
        onScroll={(e) => (follow.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 40)}
        className="max-h-128 overflow-y-auto rounded-2xl bg-background-secondary-default p-3 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
      >
        {log.loaded && !log.events.length && <p className="text-body-regular text-text-secondary">{search || type !== ALL ? tr('Aucune ligne ne correspond.') : tr('Rien pour l’instant.')}</p>}
        <ol className="flex flex-col gap-2">
          {log.events.map((e) => (
            <Line key={e.seq} event={e} />
          ))}
        </ol>
      </div>
    </Panel>
  );
}

/** The log of one attempt, read only once it is opened. */
export function AttemptLog({ id, active = false }: { id: string; active?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{active ? tr('Suivre son travail') : tr('Voir son journal')}</summary>
      {open && (
        <div className="mt-3">
          <ExecutionLog id={id} active={active} />
        </div>
      )}
    </details>
  );
}

const CODE: EventType[] = ['command', 'output'];
function Line({ event: e }: { event: ExecutionEvent }) {
  const [open, setOpen] = useState(false);
  const long = e.text.length > 1500 || e.text.split('\n').length > 16;
  const text = long && !open ? `${e.text.split('\n').slice(0, 16).join('\n').slice(0, 1500)}…` : e.text;
  return (
    <li className="grid gap-x-3 sm:grid-cols-[4.5rem_5.5rem_1fr]">
      <time dateTime={e.at} className="text-caption-1-regular leading-5 text-text-secondary tabular-nums max-sm:hidden">
        {time.format(new Date(e.at))}
      </time>
      <span className={cx('text-caption-1-medium leading-5', e.type === 'error' || e.type === 'refusal' || e.type === 'notice' ? 'text-text-error-primary' : 'text-text-secondary')}>{EVENT_TYPE[e.type]}</span>
      <div className="min-w-0">
        <p className={cx('whitespace-pre-wrap break-words', CODE.includes(e.type) ? 'font-mono text-caption-1-regular leading-5' : 'text-body-2-regular')}>{text}</p>
        {long && (
          <button type="button" onClick={() => setOpen(!open)} className="rounded-sm text-caption-1-medium text-text-secondary underline underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
            {open ? tr('Réduire') : tr('Tout afficher')}
          </button>
        )}
      </div>
    </li>
  );
}
