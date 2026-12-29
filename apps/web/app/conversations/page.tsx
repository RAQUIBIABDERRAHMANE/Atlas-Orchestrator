'use client';
import type { Conversation, MessageHit } from '@atlas/shared';
import { RiSearchLine } from '@remixicon/react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Loaded, PageHeader, Panel } from '@/components/atlas/ui';
import { Input } from '@/components/base/input/input';
import { useApi } from '@/lib/api';
import { formatDate } from '@/lib/labels';

const row = '-mx-3 block rounded-xl px-3 py-3 outline-none hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring';

/** The API marks matches with two control characters; everything stays plain text. */
const Snippet = ({ text }: { text: string }) => (
  <span className="mt-1 block break-words text-body-2-regular text-text-secondary">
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

function Hits({ q }: { q: string }) {
  const hits = useApi<MessageHit[]>(`/conversations/search?q=${encodeURIComponent(q)}`);
  return (
    <Loaded {...hits}>
      {(found) =>
        found.length ? (
          <ul className="divide-y divide-separator-border">
            {found.map((h) => (
              <li key={h.messageId}>
                <Link className={row} href={`/projects/${h.projectId}/chat?c=${h.conversationId}#m${h.messageId}`}>
                  <span className="block truncate text-body-medium">{h.conversationTitle}</span>
                  <span className="block text-caption-1-regular text-text-secondary">
                    {h.projectName} · {h.role === 'owner' ? 'Toi' : 'Atlas'} · {formatDate(h.createdAt)}
                  </span>
                  <Snippet text={h.snippet} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-regular text-text-secondary">Aucun message ne contient ces mots.</p>
        )
      }
    </Loaded>
  );
}

function Recent() {
  const conversations = useApi<Conversation[]>('/conversations');
  return (
    <Loaded {...conversations}>
      {(all) =>
        all.length ? (
          <ul className="divide-y divide-separator-border">
            {all.map((c) => (
              <li key={c.id}>
                <Link className={row} href={`/projects/${c.projectId}/chat?c=${c.id}`}>
                  <span className="block truncate text-body-medium">{c.title}</span>
                  <span className="block text-caption-1-regular text-text-secondary">
                    {c.projectName} · {formatDate(c.updatedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-regular text-text-secondary">Aucune conversation. Ouvre un projet, puis son onglet Chat.</p>
        )
      }
    </Loaded>
  );
}

export default function Conversations() {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <>
      <PageHeader title="Conversations" />
      <Input className="mb-4 max-w-96" aria-label="Chercher dans les messages" placeholder="Chercher dans les messages" leadingIcon={RiSearchLine} maxLength={200} value={text} onChange={setText} />
      <Panel>{q ? <Hits q={q} /> : <Recent />}</Panel>
    </>
  );
}
