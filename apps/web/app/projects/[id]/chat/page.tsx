'use client';
import { type Conversation, type ConversationDetail, isActive, tr } from '@atlas/shared';
import { RiSendPlane2Line } from '@remixicon/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, type KeyboardEvent, type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { Arrivals, Arrive } from '@/components/atlas/arrive';
import { Conversations } from '@/components/atlas/conversations';
import { Desk, useDesk } from '@/components/atlas/desk/desk';
import type { Talk } from '@/components/atlas/desk/questions';
import { Drafts, MessageFiles, pasted, PickFiles, useDrafts, useDrop } from '@/components/atlas/files';
import { ItemsPanel } from '@/components/atlas/items-panel';
import { Logo } from '@/components/atlas/logo';
import { Markdown } from '@/components/atlas/markdown';
import { useProject } from '@/components/atlas/project-context';
import { FormMessage } from '@/components/atlas/project-form';
import { RunDetails, RunState } from '@/components/atlas/run';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Textarea } from '@/components/base/textarea/textarea';
import { api, messageOf, useApi, usePolling } from '@/lib/api';
import { useLive } from '@/lib/live';
import { formatDate } from '@/lib/labels';
import { cx } from '@/utils/cx';

function Composer({ projectId, disabled, onSend }: { projectId: string; disabled: boolean; onSend: (body: { content: string; files: string[] }) => Promise<void> }) {
  const files = useDrafts(projectId);
  const dropping = useDrop(true, files.add);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const ready = (!!text.trim() || files.ready.length > 0) && !files.waiting && !disabled && !sending;
  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready) return;
    setSending(true);
    setError('');
    try {
      await onSend({ content: text, files: files.ready.map((f) => f.id) });
      setText('');
      files.clear();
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
    <form onSubmit={send} className={cx('flex flex-col gap-1.5 rounded-3xl border border-border-button-default bg-background-primary-default p-2.5 shadow-raised', dropping && 'outline-2 outline-offset-4 outline-dashed outline-border-focus-ring')}>
      <Drafts {...files} />
      <div className="flex items-end gap-2">
        <PickFiles label={tr('Joindre des fichiers')} iconOnly disabled={sending} onPick={files.add} />
        <div
          className="min-w-0 flex-1"
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const found = pasted(e.clipboardData);
            if (!found.length) return;
            e.preventDefault();
            files.add(found);
          }}
        >
          <Textarea aria-label={tr('Message à Atlas')} placeholder={tr('Décris ton idée, une contrainte ou une décision')} rows={1} autoResize maxRows={10} maxLength={20_000} value={text} onChange={setText} />
        </div>
        <Button type="submit" leadingIcon={RiSendPlane2Line} disabled={!ready}>
          {tr('Envoyer')}
        </Button>
      </div>
      <p className="px-1.5 text-caption-1-regular text-text-secondary max-sm:hidden">{dropping ? tr('Lâche les fichiers pour les joindre.') : tr('Entrée pour envoyer, Maj + Entrée pour aller à la ligne. Colle ou glisse une image, un PDF ou un fichier de texte.')}</p>
      <FormMessage>{error}</FormMessage>
    </form>
  );
}

/** Stays in view, so that the owner can write while reading the cards. */
const Dock = ({ children }: { children: ReactNode }) => <div className="sticky bottom-0 z-10 -mx-1 bg-linear-to-t from-background-full from-80% to-transparent px-1 pt-6 pb-4">{children}</div>;

function Thread({ id, found, readOnly, desk, onAnswer }: { id: string; found: string | null; readOnly: boolean; desk: ReturnType<typeof useDesk>; onAnswer: () => void }) {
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
    if (first && found) return;
    // The end of the last answer, with what can be done about it just below. News posted meanwhile must not move what the owner is reading.
    if (count > 1 && (first || !news)) end.current?.scrollIntoView({ block: 'center' });
    if (!first) onAnswer();
  }, [count, ready, news, found, onAnswer]);
  // A message found by the search, in this conversation or in the one that has just opened.
  useEffect(() => {
    if (found && count && ready) document.getElementById(`m${found}`)?.scrollIntoView({ block: 'center' });
  }, [found, !!count, ready]);

  return (
    <Loaded {...detail}>
      {({ messages }) => (
        <div className="flex flex-col gap-6">
          <ol className="flex flex-col gap-6" aria-label={tr('Messages')}>
            <Arrivals>
            {messages.map((m) => (
              <Arrive key={m.id} id={`m${m.id}`} className={cx(String(m.id) === found && 'rounded-2xl ring-2 ring-border-focus-ring ring-offset-8 ring-offset-background-full', m.role === 'owner' && 'flex flex-col items-end')}>
                <p className="mb-1.5 flex items-center gap-2 text-caption-1-medium text-text-secondary">
                  {m.role === 'atlas' && (
                    <Logo className="size-6" />
                  )}
                  <span>
                    {m.role === 'owner' ? tr('Toi') : 'Atlas'} · <time dateTime={m.createdAt}>{formatDate(m.createdAt)}</time>
                  </span>
                </p>
                {m.role === 'owner' ? (
                  <>
                    {m.content && <p className="w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-ee-md bg-ink px-4 py-3 text-body-regular text-ink-text">{m.content}</p>}
                    <MessageFiles projectId={project.id} files={m.files} readOnly={readOnly} />
                  </>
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
              </Arrive>
            ))}
            </Arrivals>
          </ol>
          {run && run.status !== 'Completed' && (
            <div key={`${run.id} ${run.status}`} className="enter-item">
              <RunState run={run} busy={tr('Atlas réfléchit')} onChange={detail.reload} />
            </div>
          )}
          <div ref={end} />
          {!readOnly && (
            <>
              <Desk projectId={project.id} desk={desk} messages={messages} talk={talk} replying={active} />
              <Dock>
                <Composer projectId={project.id} disabled={active} onSend={(body) => talk('messages', body)} />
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
  const params = useSearchParams();
  const wanted = params.get('c');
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
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] 2xl:grid-cols-[17rem_minmax(0,1fr)_20rem] 2xl:gap-8">
      <Loaded {...conversations}>
        {(all) => {
          const current = wanted === 'new' ? undefined : (all.find((c) => c.id === wanted) ?? all[0]);
          return (
            <>
              {all.length > 0 && (
                <div className="min-w-0 lg:col-start-2 lg:row-start-1 2xl:sticky 2xl:top-6 2xl:col-start-1">
                  <Conversations projectId={project.id} all={all} current={current?.id ?? null} readOnly={readOnly} />
                </div>
              )}
              <div className="mx-auto w-full min-w-0 max-w-3xl lg:col-start-1 lg:row-span-2 lg:row-start-1 2xl:col-start-2">
              {current ? (
                <Thread key={current.id} id={current.id} found={params.get('m')} readOnly={readOnly} desk={desk} onAnswer={onAnswer} />
              ) : readOnly ? (
                <p className="text-body-regular text-text-secondary">{tr('Aucune conversation dans ce projet archivé.')}</p>
              ) : (
                <div className="flex flex-col gap-4">
                  <p className="text-body-regular text-text-secondary">{tr('Explique ton projet à Atlas : l’idée, le but, les contraintes, ce qui existe déjà. Il te posera des questions pour cadrer la suite.')}</p>
                  <Desk projectId={project.id} desk={desk} messages={[]} talk={start} replying={false} />
                  <Composer projectId={project.id} disabled={false} onSend={(body) => start('messages', body)} />
                </div>
              )}
              </div>
            </>
          );
        }}
      </Loaded>
      <Panel title={tr('Ce qui est décidé')} className="lg:col-start-2 lg:row-start-2 2xl:sticky 2xl:top-6 2xl:col-start-3 2xl:row-start-1 2xl:max-h-[calc(100dvh-3rem)] 2xl:overflow-y-auto">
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
