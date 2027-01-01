'use client';
import { type AnswerCommand, type Attention, type CommandRequest, type ExecutionPage, type RuntimeState, tr } from '@atlas/shared';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AGENT_DOT } from '@/components/atlas/agent-name';
import { Logo } from '@/components/atlas/logo';
import { api, messageOf, useApi } from '@/lib/api';
import { askOf, commandKey, headOf, keyOf, newsOf, pillOf, type View, viewOf } from '@/lib/island';
import { AGENT } from '@/lib/labels';
import { useLive } from '@/lib/live';
import { LEAVE, MORPH } from '@/lib/motion';
import { cx } from '@/utils/cx';

/** Around the shape, for its shadow. */
const EDGE = { x: 20, top: 8, bottom: 28 };
const WIDTH: Record<View['size'], number | null> = { pill: 340, news: null, list: 340, command: 530, item: 440 };
/** The words come once the shape has room for them. Only fades: a blur makes the first movements stop while the graphics card gets ready for it. */
const SWAP = { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.24, ease: 'easeOut', delay: 0.14 } }, exit: { opacity: 0, transition: LEAVE } } as const;
/** French puts a space before these signs; it never starts a line. */
const tidy = (text: string) => text.replace(/ ([?!:;»])/g, '\u00a0$1');
/** A click meant for the window behind must not answer: the buttons wait until they can be read. */
const WAKE_MS = 700;
const NEWS_MS = 7000;
/** The mouse can leave for a moment, at the edge of a shape that moves. */
const LINGER_MS = 180;

/** The application changes the size of its window, and opens a page. A browser does nothing. */
const ask = (name: string, args: object) => (window as { __TAURI_INTERNALS__?: { invoke: (n: string, a: object) => Promise<unknown> } }).__TAURI_INTERNALS__?.invoke(name, args).catch(() => {}) ?? Promise.resolve();
const open = (path: string) => void ask('island_open', { path });

function Action({ main, className, ...props }: { main?: boolean } & React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cx(
        'min-h-8 rounded-full px-3.5 py-1.5 text-start text-body-2-medium outline-none transition duration-150 active:scale-97 disabled:pointer-events-none disabled:opacity-45',
        main ? 'bg-white text-[#0b0f19] hover:bg-white/85' : 'bg-white/10 text-white hover:bg-white/20',
        className,
      )}
      {...props}
    />
  );
}

function Head({ title, detail, left }: { title: string; detail: string; left: number }) {
  return (
    <div className="flex items-start gap-3">
      <Logo className="mt-0.5 size-7 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-body-semibold text-white">{title}</p>
        <p className="truncate text-caption-1-regular text-[#a3aec4]">{detail}</p>
      </div>
      {left > 0 && <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-caption-1-medium tabular-nums text-[#a3aec4]">+ {left}</span>}
    </div>
  );
}

function Answers({ children, error }: { children: (asleep: boolean) => ReactNode; error: string | null }) {
  const [asleep, setAsleep] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setAsleep(false), WAKE_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <div className="mt-3.5 flex flex-wrap gap-2">{children(asleep)}</div>
      {error && <p role="alert" className="mt-2 break-words text-caption-1-regular text-rose-300">{error}</p>}
    </>
  );
}

function Command({ request: c, left, done, later }: { request: CommandRequest; left: number; done: (text: string) => void; later: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = async (body: AnswerCommand, text: string) => {
    setBusy(true);
    try {
      await api('POST', `/commands/${c.id}/answer`, body);
      done(text);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <section aria-label={tr`Commande demandée pour T-${c.taskNumber}`} className="p-4.5">
      <Head title={askOf(c)} detail={`T-${c.taskNumber} ${c.taskTitle} · ${c.projectName}`} left={left} />
      <pre className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-white/8 px-3.5 py-3 font-mono text-body-2-regular text-white">{c.command}</pre>
      {c.purpose && <p className="mt-2 line-clamp-3 break-words text-body-2-regular text-[#a3aec4]">{tr`Selon l’agent : ${c.purpose}`}</p>}
      {c.warnings.map((w) => (
        <p key={w} className="mt-1.5 break-words text-body-2-regular text-amber-200">
          {w}
        </p>
      ))}
      <Answers error={error}>
        {(asleep) => (
          <>
            <Action main disabled={asleep || busy} onClick={() => void answer({ answer: 'once' }, tr('Commande autorisée'))}>
              {tr('Autoriser une fois')}
            </Action>
            {!c.masked && (
              <Action disabled={asleep || busy} onClick={() => void answer({ answer: 'always' }, tr('Commande toujours autorisée'))}>
                {tr('Toujours autoriser')}
              </Action>
            )}
            <Action disabled={asleep || busy} onClick={() => void answer({ answer: 'refuse' }, tr('Commande refusée'))}>
              {tr('Refuser')}
            </Action>
            <Action
              className="ms-auto bg-transparent px-2 text-[#a3aec4]"
              disabled={asleep || busy}
              onClick={() => {
                open(`/projects/${c.projectId}/chat`);
                later();
              }}
            >
              {tr('Expliquer…')}
            </Action>
          </>
        )}
      </Answers>
    </section>
  );
}

function Item({ item: a, left, done, later }: { item: Attention; left: number; done: (text: string) => void; later: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reply = async (answer: string) => {
    setBusy(true);
    try {
      await api('POST', `/conversations/${a.question!.conversationId}/answers`, { answers: [{ id: a.question!.id, answer }] });
      done(tr('Réponse envoyée à Atlas'));
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <section aria-label={headOf(a)} className="p-4.5">
      <Head title={headOf(a)} detail={[a.taskNumber && a.title, a.projectName].filter(Boolean).join(' · ')} left={left} />
      <p className="mt-3 line-clamp-6 break-words text-body-regular text-white">{tidy(a.reason)}</p>
      {!a.question && <p className="mt-1 break-words text-body-2-regular text-[#a3aec4]">{a.advice}</p>}
      <Answers error={error}>
        {(asleep) => (
          <>
            {a.question?.options.map((o) => (
              <Action key={o} className="rounded-2xl" disabled={asleep || busy} onClick={() => void reply(o)}>
                {o}
              </Action>
            ))}
            {a.question && <span className="h-0 w-full" />}
            <Action
              main={!a.question}
              className={a.question && 'bg-transparent px-2 text-[#a3aec4]'}
              disabled={asleep || busy}
              onClick={() => {
                open(a.path);
                later();
              }}
            >
              {a.question ? tr('Répondre autrement…') : tr('Ouvrir')}
            </Action>
            <Action className={cx(a.question && 'bg-transparent px-2 text-[#a3aec4]')} disabled={asleep || busy} onClick={later}>
              {tr('Plus tard')}
            </Action>
          </>
        )}
      </Answers>
    </section>
  );
}

const Light = ({ on }: { on: boolean }) => <span aria-hidden className={cx('size-2 shrink-0 rounded-full', on ? 'at-work bg-accent-400' : 'bg-[#a3aec4]/60')} />;

export function Island() {
  const attention = useApi<Attention[]>('/attention');
  const commands = useApi<CommandRequest[]>('/commands');
  const work = useApi<ExecutionPage>('/executions?active=true&limit=50');
  const runtime = useApi<RuntimeState>('/runtime');
  const [a, b, c, d] = [attention.reload, commands.reload, work.reload, runtime.reload];
  const reload = useCallback(async () => void (await Promise.all([a(), b(), c(), d()])), [a, b, c, d]);
  useLive(reload);

  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const [pointed, setPointed] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const point = (on: boolean) => {
    clearTimeout(leaving.current);
    if (on) setPointed(true);
    else leaving.current = setTimeout(() => setPointed(false), LINGER_MS);
  };
  useEffect(() => () => clearTimeout(leaving.current), []);
  const [news, setNews] = useState<{ text: string; path: string | null } | null>(null);
  const before = useRef<Attention[] | null>(null);
  useEffect(() => {
    if (!attention.data) return;
    const fresh = before.current && newsOf(before.current, attention.data);
    before.current = attention.data;
    if (fresh) setNews(fresh);
  }, [attention.data]);
  useEffect(() => {
    if (!news) return;
    const timer = setTimeout(() => setNews(null), NEWS_MS);
    return () => clearTimeout(timer);
  }, [news]);

  const ready = !!attention.data && !!commands.data && !!work.data;
  const list = attention.data ?? [];
  const agents = work.data?.executions ?? [];
  const working = agents.filter((e) => e.status !== 'Queued');
  const view = viewOf({ attention: list, commands: commands.data ?? [], later, news, pointed });
  const aside = (key: string) => setLater((s) => new Set(s).add(key));
  const done = (key: string) => (text: string) => {
    aside(key);
    setNews({ text, path: null });
    void reload();
  };

  const key = view.size === 'command' ? commandKey(view.request) : view.size === 'item' ? keyOf(view.item) : view.size === 'news' ? 'news' : 'rest';
  const body = () => {
    switch (view.size) {
      case 'command':
        return <Command request={view.request} left={view.left} done={done(key)} later={() => aside(key)} />;
      case 'item':
        return <Item item={view.item} left={view.left} done={done(key)} later={() => aside(key)} />;
      case 'news':
        return (
          <p role="status" className="flex h-11 items-center gap-3 whitespace-nowrap ps-4 pe-2 text-body-medium text-white">
            <Light on={false} />
            {view.text}
            {view.path ? <Action className="min-h-7 py-1" onClick={() => (open(view.path!), setNews(null))}>{tr('Voir le travail')}</Action> : <span className="w-2" />}
          </p>
        );
      default:
        // The words of the small shape stay where they are: the list opens under them.
        return (
          <>
            <p ref={pill} role="status" className="mx-auto flex h-8 w-max items-center gap-2.5 whitespace-nowrap px-3.5 text-caption-1-medium tabular-nums text-white">
              <Light on={working.length > 0} />
              {pillOf(agents, list, !!runtime.data?.globalPause)}
            </p>
            <AnimatePresence initial={false}>
              {view.size === 'list' && (
                <motion.div key="list" ref={opened} {...SWAP} className="absolute inset-x-0 top-0 px-2 pt-8 pb-2">
                  {rows()}
                </motion.div>
              )}
            </AnimatePresence>
          </>
        );
    }
  };
  const rows = () => (
    <>
      <ul>
        {working.slice(0, 5).map((e) => (
          <li key={e.id}>
            <button type="button" onClick={() => open(`/executions/${e.id}`)} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-start outline-none transition-colors duration-150 hover:bg-white/10">
              <span aria-hidden className={cx('size-2 shrink-0 rounded-xs', AGENT_DOT[e.agent])} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body-2-medium text-white">
                  T-{e.taskNumber} {e.taskTitle}
                </span>
                <span className="block truncate text-caption-1-regular text-[#a3aec4]">
                  {AGENT[e.agent]} · {e.projectName}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => open('/')} className="mt-1 w-full rounded-xl px-2.5 py-2 text-center text-body-2-medium text-white outline-none transition-colors duration-150 hover:bg-white/10">
        {list.length ? tr`Voir ce qui t’attend (${list.length})` : tr('Ouvrir Atlas')}
      </button>
    </>
  );

  // The window has room before the shape grows, and lets go of it once the shape is small again.
  const [shape, setShape] = useState({ width: 0, height: 0 });
  const wanted = useRef(shape);
  const room = (s: typeof shape) => ask('island_size', { width: s.width + 2 * EDGE.x, height: s.height + EDGE.top + EDGE.bottom });
  const current = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLParagraphElement>(null);
  const opened = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = (view.size === 'pill' ? pill : view.size === 'list' ? opened : current).current;
    if (!element) return;
    const measure = async () => {
      const next = { width: Math.ceil(element.offsetWidth), height: Math.ceil(element.offsetHeight) };
      const last = wanted.current;
      if (!next.width || (next.width === last.width && next.height === last.height)) return;
      wanted.current = next;
      await room({ width: Math.max(next.width, last.width), height: Math.max(next.height, last.height) });
      if (wanted.current === next) setShape(next);
    };
    const observer = new ResizeObserver(() => void measure());
    observer.observe(element);
    return () => observer.disconnect();
  }, [key, view.size, ready]);

  if (!ready) return null;
  const small = view.size === 'pill' || view.size === 'news';
  return (
    <div className="fixed inset-x-0 top-0 flex justify-center" style={{ paddingTop: EDGE.top }}>
      <motion.div
        data-island={view.size}
        initial={false}
        animate={{ width: shape.width, height: shape.height, borderRadius: small ? 22 : 28, opacity: shape.width ? 1 : 0 }}
        transition={MORPH}
        onAnimationComplete={() => void room(wanted.current)}
        onPointerEnter={() => point(true)}
        onPointerLeave={() => point(false)}
        className="relative overflow-hidden bg-[#0b0f19] shadow-[0_8px_24px_-8px_rgb(0_0_0/0.55)] ring-1 ring-white/12"
      >
        <AnimatePresence initial={false}>
          <motion.div
            key={key}
            ref={current}
            {...SWAP}
            className="absolute start-1/2 top-0 -translate-x-1/2"
            style={{ width: WIDTH[view.size] ?? 'max-content' }}
          >
            {body()}
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
