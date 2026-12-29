'use client';
import { type Conversation, type ConversationDetail, isActive } from '@atlas/shared';
import { RiAddLine, RiSendPlane2Line } from '@remixicon/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, type KeyboardEvent, type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { Desk, useDesk } from '@/components/atlas/desk/desk';
import type { Talk } from '@/components/atlas/desk/questions';
import { ItemsPanel } from '@/components/atlas/items-panel';
import { Markdown } from '@/components/atlas/markdown';
import { useProject } from '@/components/atlas/project-context';
import { FormMessage } from '@/components/atlas/project-form';
import { RunDetails, RunState } from '@/components/atlas/run';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Select, SelectItem } from '@/components/base/select/select';
import { Textarea } from '@/components/base/textarea/textarea';
import { api, messageOf, useApi, usePolling } from '@/lib/api';
import { useLive } from '@/lib/live';
import { formatDate } from '@/lib/labels';

function Composer({ disabled, onSend }: { disabled: boolean; onSend: (content: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!text.trim() || disabled || sending) return;
    setSending(true);
    setError('');
    try {
      await onSend(text);
      setText('');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSending(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send();
  };
  return (
    <form onSubmit={send} className="flex flex-col gap-2">
      <div onKeyDown={onKeyDown}>
        <Textarea aria-label="Message à Atlas" placeholder="Décris ton idée, une contrainte ou une décision" rows={2} maxLength={20_000} value={text} onChange={setText} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-caption-1-regular text-text-secondary">Entrée pour envoyer, Maj + Entrée pour aller à la ligne.</p>
        <Button type="submit" leadingIcon={RiSendPlane2Line} disabled={disabled || sending || !text.trim()}>
          Envoyer
        </Button>
      </div>
      <FormMessage>{error}</FormMessage>
    </form>
  );
}

/** Stays in view, so that the owner can write while reading the cards. */
const Dock = ({ children }: { children: ReactNode }) => <div className="sticky bottom-0 z-10 -mx-1 border-t border-separator-border bg-background-full px-1 pt-3 pb-4">{children}</div>;

function Thread({ id, readOnly, desk, onAnswer }: { id: string; readOnly: boolean; desk: ReturnType<typeof useDesk>; onAnswer: () => void }) {
  const { project } = useProject();
  const detail = useApi<ConversationDetail>(`/conversations/${id}`);
  const run = detail.data?.run;
  const active = !!run && isActive(run.status);
  usePolling(active, detail.reload);
  useLive(detail.reload); // news that Atlas posts while the agents work

  const talk: Talk = async (path, body) => detail.setData(await api<ConversationDetail>('POST', `/conversations/${id}/${path}`, body));

  const count = detail.data?.messages.length ?? 0;
  const last = detail.data?.messages.at(-1);
  const news = last?.role === 'atlas' && !last.run;
  const seen = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  const ready = !!(desk.data || desk.error);
  useEffect(() => {
    if (!count || !ready || count === seen.current) return;
    const first = seen.current === 0;
    seen.current = count;
    const target = first && location.hash ? document.getElementById(location.hash.slice(1)) : null;
    if (target) target.scrollIntoView({ block: 'center' });
    // The end of the last answer, with what can be done about it just below. News posted meanwhile must not move what the owner is reading.
    else if (count > 1 && (first || !news)) end.current?.scrollIntoView({ block: 'center' });
    if (!first) onAnswer();
  }, [count, ready, news, onAnswer]);

  return (
    <Loaded {...detail}>
      {({ messages }) => (
        <div className="flex flex-col gap-6">
          <ol className="flex flex-col gap-6" aria-label="Messages">
            {messages.map((m) => (
              <li key={m.id} id={`m${m.id}`} className="scroll-mt-6 target:rounded-2xl target:ring-2 target:ring-border-focus-ring target:ring-offset-8 target:ring-offset-background-full">
                <p className="mb-1 text-caption-1-medium text-text-secondary">
                  {m.role === 'owner' ? 'Toi' : 'Atlas'} · <time dateTime={m.createdAt}>{formatDate(m.createdAt)}</time>
                </p>
                {m.role === 'owner' ? (
                  <p className="w-fit max-w-full whitespace-pre-wrap break-words rounded-2xl bg-background-secondary-default px-4 py-3 text-body-regular">{m.content}</p>
                ) : (
                  <>
                    <Markdown>{m.content}</Markdown>
                    {m.run && (
                      <div className="mt-3">
                        <RunDetails run={m.run} />
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ol>
          {run && <RunState run={run} busy="Atlas réfléchit" onChange={detail.reload} />}
          <div ref={end} />
          {!readOnly && (
            <>
              <Desk projectId={project.id} desk={desk} messages={messages} talk={talk} replying={active} />
              <Dock>
                <Composer disabled={active} onSend={(content) => talk('messages', { content })} />
              </Dock>
            </>
          )}
        </div>
      )}
    </Loaded>
  );
}

function ChatPage() {
  const { project } = useProject();
  const router = useRouter();
  const wanted = useSearchParams().get('c');
  const base = `/projects/${project.id}/chat`;
  const conversations = useApi<Conversation[]>(`/projects/${project.id}/conversations`);
  useLive(conversations.reload);
  const desk = useDesk(project.id);
  const readOnly = project.status === 'Archived';
  const refresh = useRef(() => {});
  refresh.current = () => {
    void desk.reload();
    void conversations.reload();
  };
  const [onAnswer] = useState(() => () => refresh.current());

  const start: Talk = async (path, body) => {
    const { id } = await api<Conversation>('POST', `/projects/${project.id}/conversations`);
    await api('POST', `/conversations/${id}/${path}`, body);
    await conversations.reload();
    router.replace(`${base}?c=${id}`);
  };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Loaded {...conversations}>
        {(all) => {
          const current = wanted === 'new' ? undefined : (all.find((c) => c.id === wanted) ?? all[0]);
          return (
            <div className="min-w-0">
              {all.length > 0 && (
                <div className="mb-6 flex flex-wrap items-center gap-3">
                  <Select className="min-w-0 flex-1 basis-60" aria-label="Conversation" placeholder="Nouvelle conversation" selectedKey={current?.id ?? null} onSelectionChange={(k) => k && router.replace(`${base}?c=${k}`)}>
                    {all.map((c) => (
                      <SelectItem key={c.id} id={c.id}>
                        {c.title}
                      </SelectItem>
                    ))}
                  </Select>
                  {!readOnly && current && (
                    <Button variant="secondary" leadingIcon={RiAddLine} onClick={() => router.replace(`${base}?c=new`)}>
                      Nouvelle conversation
                    </Button>
                  )}
                </div>
              )}
              {current ? (
                <Thread key={current.id} id={current.id} readOnly={readOnly} desk={desk} onAnswer={onAnswer} />
              ) : readOnly ? (
                <p className="text-body-regular text-text-secondary">Aucune conversation dans ce projet archivé.</p>
              ) : (
                <div className="flex flex-col gap-4">
                  <p className="text-body-regular text-text-secondary">Explique ton projet à Atlas : l’idée, le but, les contraintes, ce qui existe déjà. Il te posera des questions pour cadrer la suite.</p>
                  <Desk projectId={project.id} desk={desk} messages={[]} talk={start} replying={false} />
                  <Composer disabled={false} onSend={(content) => start('messages', { content })} />
                </div>
              )}
            </div>
          );
        }}
      </Loaded>
      <Panel title="Ce qui est décidé">
        <Loaded data={desk.data} reload={desk.reload}>{({ items }) => <ItemsPanel items={items} readOnly={readOnly} onChange={desk.reload} />}</Loaded>
      </Panel>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <ChatPage />
    </Suspense>
  );
}
