'use client';
import { type Conversation, type MessageHit, tr } from '@atlas/shared';
import { RiAddLine, RiArrowDownSLine, RiSearchLine } from '@remixicon/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Glide } from '@/components/atlas/glide';
import { Loaded } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { useApi } from '@/lib/api';
import { formatDate } from '@/lib/labels';
import { cx } from '@/utils/cx';

const row = 'relative block rounded-xl px-3 py-2 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-border-focus-ring';

/** The API marks matches with two control characters; everything stays plain text. */
const Snippet = ({ text }: { text: string }) => (
  <span className="mt-1 line-clamp-3 break-words text-body-2-regular text-text-secondary">
    {text.split('\u0001').map((part, i) => {
      const [match, rest] = i ? part.split('\u0002') : [null, part];
      return (
        <span key={i}>
          {match && <mark className="bg-transparent text-body-2-semibold text-text-primary">{match}</mark>}
          {rest}
        </span>
      );
    })}
  </span>
);

function Hits({ projectId, q, onOpen }: { projectId: string; q: string; onOpen: () => void }) {
  const hits = useApi<MessageHit[]>(`/projects/${projectId}/conversations/search?q=${encodeURIComponent(q)}`);
  return (
    <Loaded {...hits}>
      {(found) =>
        found.length ? (
          <ul aria-label={tr('Messages trouvés')} className="flex flex-col gap-0.5">
            {found.map((h) => (
              <li key={h.messageId}>
                <Link className={cx(row, 'hover:bg-background-primary-hover')} href={`/projects/${projectId}/chat?c=${h.conversationId}&m=${h.messageId}`} onClick={onOpen}>
                  <span className="block truncate text-body-2-medium">{h.conversationTitle}</span>
                  <span className="block text-caption-1-regular text-text-secondary">
                    {h.role === 'owner' ? tr('Toi') : 'Atlas'} · {formatDate(h.createdAt)}
                  </span>
                  <Snippet text={h.snippet} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-3 text-body-2-regular text-text-secondary">{tr('Aucun message ne contient ces mots.')}</p>
        )
      }
    </Loaded>
  );
}

/** The project's conversations, and a search in what was said. Folded on a small screen, where the messages come first. */
export function Conversations({ projectId, all, current, readOnly }: { projectId: string; all: Conversation[]; current: string | null; readOnly: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  const router = useRouter();
  const base = `/projects/${projectId}/chat`;
  const close = () => setOpen(false);
  return (
    <section aria-label={tr('Conversations du projet')} className="min-w-0">
      <Button variant="secondary" size="small" className="w-full justify-between lg:hidden" trailingIcon={RiArrowDownSLine} aria-expanded={open} aria-controls="conversations" onClick={() => setOpen(!open)}>
        {tr`Conversations (${all.length})`}
      </Button>
      <div id="conversations" className={cx('flex flex-col gap-2 max-lg:mt-3', !open && 'max-lg:hidden')}>
        {!readOnly && (
          <Button variant="secondary" size="small" leadingIcon={RiAddLine} onClick={() => (router.replace(`${base}?c=new`), close())}>
            {tr('Nouvelle conversation')}
          </Button>
        )}
        <Input aria-label={tr('Chercher dans les messages')} placeholder={tr('Chercher')} leadingIcon={RiSearchLine} maxLength={200} value={text} onChange={setText} />
        <div className="max-h-[22rem] overflow-y-auto 2xl:max-h-[calc(100dvh-14rem)]">
          {q ? (
            <Hits projectId={projectId} q={q} onOpen={close} />
          ) : (
            <ul aria-label={tr('Conversations')} className="flex flex-col gap-0.5">
              {all.map((c) => (
                <li key={c.id}>
                  <Link className={cx(row, c.id !== current && 'hover:bg-background-primary-hover')} href={`${base}?c=${c.id}`} aria-current={c.id === current ? 'true' : undefined} onClick={close}>
                    {c.id === current && <Glide id="conversation" className="inset-0 rounded-xl bg-background-secondary-default" />}
                    <span className="relative block truncate text-body-2-medium">{c.title}</span>
                    <span className="relative block text-caption-1-regular text-text-secondary">{formatDate(c.updatedAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
