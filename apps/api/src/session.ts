import { spawn } from 'node:child_process';
import { type EventType, tr } from '@atlas/shared';
import type { Adapter, Answer, Block, Launch, Signal } from './adapters/types.js';
import { prepareStop, stopTree } from './processes.js';
import { redactLog } from './redact.js';

export type StopReason = 'cancel' | 'timeout' | 'unsafe' | 'shutdown';
export interface SessionResult {
  exitCode: number | null;
  end: Extract<Signal, { type: 'end' }> | null;
  quota: Extract<Signal, { type: 'quota' }> | null;
  stopped: StopReason | null;
  unsafe: string | null;
  /** The program could not be started. */
  failedToStart: string | null;
  /** False when it was asked to stop and is still there. */
  gone: boolean;
  stderr: string;
}
interface Hooks {
  log(type: EventType, text: string): void;
  model(name: string): void;
  refusal(text: string): void;
  started(pid: number): void;
  /** Anything at all came out of the program. */
  heard(): void;
  /** The agent waits. Resolves with the answer to send, as late as it takes. */
  ask(question: { id: string; command: string; purpose: string }): Promise<Answer>;
  /** Nobody waits for this answer any more. */
  forget(id: string): void;
}

const MAX_LINE = 30_000_000;

/** Runs one CLI session from start to end. It resolves only once the program is gone, or refused to go. */
export function runSession(adapter: Adapter, launch: Launch, options: { cwd: string; prompt: string; files?: Block[]; timeoutMs: number; signal: AbortSignal }, hooks: Hooks): Promise<SessionResult> {
  return new Promise((resolve) => {
    const result: SessionResult = { exitCode: null, end: null, quota: null, stopped: null, unsafe: null, failedToStart: null, gone: true, stderr: '' };
    const parse = adapter.parser();
    let buffer = '';
    let tail: NodeJS.Timeout | undefined;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const asked = new Set<string>();
    const startedAt = Date.now();
    const child = spawn(launch.command, launch.args, { cwd: options.cwd, env: launch.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    prepareStop();

    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const id of asked) hooks.forget(id);
      asked.clear();
      clearTimeout(tail);
      options.signal.removeEventListener('abort', onAbort);
      result.stderr = redactLog(result.stderr.trim());
      resolve(result);
    };
    const kill = async () => {
      if (!child.pid || child.exitCode !== null) return;
      result.gone = await stopTree(child.pid, startedAt);
      // `close` follows a real end; a program that refuses to stop must not block Atlas.
      setTimeout(settle, result.gone ? 5000 : 0);
    };
    const stop = (reason: StopReason) => {
      if (result.stopped || child.exitCode !== null) return;
      // The end signal came first: the session is over, whatever is asked now.
      if (!result.end) result.stopped = reason;
      void kill();
    };
    const onAbort = () => stop(options.signal.reason === 'shutdown' ? 'shutdown' : 'cancel');
    // The time limit counts the agent's work, not the owner's thinking.
    let left = options.timeoutMs;
    let since = Date.now();
    const count = () => {
      since = Date.now();
      timer = setTimeout(() => stop('timeout'), left);
    };
    const hold = () => {
      clearTimeout(timer);
      left = Math.max(1000, left - (Date.now() - since));
    };
    count();
    const send = (line: string) => void (child.stdin.writable && child.stdin.write(`${line}\n`));
    const answered = (id: string) => {
      if (!asked.delete(id)) return false;
      if (!asked.size && !settled) count();
      return true;
    };
    const ask = (q: Extract<Signal, { type: 'ask' }>) => {
      // It is being stopped: nothing more is allowed.
      if (result.stopped) return;
      if (!asked.size) hold();
      asked.add(q.id);
      void hooks.ask(q).then(
        (answer) => answered(q.id) && !result.stopped && send(adapter.dialogue!.answer(q.id, answer, answer.command ? { ...q.input, command: answer.command } : q.input)),
        () => answered(q.id) && send(adapter.dialogue!.answer(q.id, { allowed: false, reason: tr('Refusé par Atlas : la demande n’a pas pu être traitée.') }, q.input)),
      );
    };
    options.signal.addEventListener('abort', onAbort);

    const onLine = (line: string) => {
      if (!line.trim()) return;
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(line);
      } catch {
        return hooks.log('output', line);
      }
      if (!event || typeof event !== 'object') return;
      for (const s of parse(event)) {
        if (s.type === 'event') hooks.log(s.event, s.text);
        else if (s.type === 'model') hooks.model(s.model);
        else if (s.type === 'refusal') hooks.refusal(s.text);
        else if (s.type === 'quota') result.quota = s;
        else if (s.type === 'ask') ask(s);
        else if (s.type === 'forget') answered(s.id) && hooks.forget(s.id);
        else if (s.type === 'reply') send(s.line);
        else if (s.type === 'unsafe') {
          result.unsafe = s.reason;
          stop('unsafe');
        } else if (!result.end) {
          result.end = s;
          // It waits for another message as long as its input is open.
          if (adapter.dialogue) child.stdin.end();
          // It announced its end: give it a moment to leave, then make sure it does.
          tail = setTimeout(() => void kill(), 15_000);
        }
      }
    };
    child.on('spawn', () => {
      hooks.started(child.pid!);
      // Only now: if Atlas dies before it has written the number down, the program never learns what to do.
      if (adapter.dialogue) send(adapter.dialogue.opening(options.prompt, options.files ?? []));
      else child.stdin.end(options.prompt);
      if (options.signal.aborted) onAbort();
    });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      hooks.heard();
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop()!;
      if (buffer.length > MAX_LINE) buffer = '';
      lines.forEach(onLine);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      hooks.heard();
      result.stderr = (result.stderr + chunk).slice(-8000);
    });
    child.stdin.on('error', () => {}); // it may exit before reading everything
    child.on('error', (e: NodeJS.ErrnoException) => {
      if (child.pid) return;
      result.failedToStart = e.code === 'ENOENT' ? tr`${adapter.name} est introuvable sur ce PC.` : redactLog(e.message);
      settle();
    });
    child.on('exit', (code) => {
      result.exitCode = code;
      // A program left behind can hold the pipes open for ever.
      clearTimeout(tail);
      tail = setTimeout(settle, 3000);
    });
    child.on('close', () => {
      if (buffer.trim()) onLine(buffer);
      settle();
    });
  });
}
