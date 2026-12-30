import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';

export interface Command {
  command: string;
  args: string[];
}

/** A script path is started with Node: no `.cmd` shim, and a stand-in can replace the real program in tests. */
export const asCommand = (file: string): Command => (/\.[cm]?js$/.test(file) ? { command: process.execPath, args: [file] } : { command: file, args: [] });

/**
 * Provider keys would switch from the subscription to API billing, parent-session variables would leak into the child,
 * and an agent with a shell must not find tokens lying around. npm and NODE_ENV would change what it builds.
 */
const PRIVATE = /^(ANTHROPIC|OPENAI|GEMINI|GOOGLE|CODEX_(?!HOME$)|CLAUDE(?!_CONFIG_DIR$)|ATLAS_|npm_|NODE_ENV$|NODE_OPTIONS$|PORT$)|TOKEN|SECRET|PASSW|API_?KEY|PRIVATE_?KEY|CREDENTIAL|CONNECTION_STRING|DATABASE_URL/i;
/** The zone Atlas gave itself (see clock.ts) stays with it: elsewhere, programs run as in the owner's own terminal. */
export const childEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !PRIVATE.test(k) && !(k === 'TZ' && process.env.ATLAS_CLOCK))) as NodeJS.ProcessEnv;

export function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

export function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'; // exists, but belongs to someone else
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Running {
  pid: number;
  parent: number;
  started: number;
}
/**
 * Each line it receives holds the processes to freeze, as "number:earliest start". It freezes them, then answers with
 * every process of the PC. It ends with Atlas, whose end closes its input.
 */
const LISTER = `
try { Add-Type -Namespace Atlas -Name Native -MemberDefinition '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr process);' } catch { }
function Get-Start($date) { [DateTimeOffset]::new($date).ToUnixTimeMilliseconds() }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  foreach ($item in $line.Split(' ', [StringSplitOptions]::RemoveEmptyEntries)) {
    try {
      $id, $since = $item.Split(':')
      $process = [Diagnostics.Process]::GetProcessById([int]$id)
      if ((Get-Start $process.StartTime) -ge [long]$since) { [void][Atlas.Native]::NtSuspendProcess($process.Handle) }
    } catch { }
  }
  $all = [Text.StringBuilder]::new()
  foreach ($p in Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate) {
    if ($p.CreationDate) { [void]$all.Append(('{0} {1} {2};' -f $p.ProcessId, $p.ParentProcessId, (Get-Start $p.CreationDate))) }
  }
  [Console]::Out.WriteLine($all.ToString())
}`;
const LISTER_IDLE_MS = 120_000;
let lister: { child: ChildProcessWithoutNullStreams; ready?: boolean; idle?: NodeJS.Timeout } | null = null;

/** Every process of the PC; null when Windows does not answer. PowerShell takes 2 to 12 seconds to start on a busy PC, then answers in less than one: it stays open for a while. */
const list = (freeze: string[]) =>
  new Promise<Running[] | null>((resolve) => {
    if (!lister) {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(LISTER, 'utf16le').toString('base64')], { windowsHide: true, env: childEnv() });
      child.stdin.on('error', () => {});
      child.stderr.resume();
      child.stdout.setEncoding('utf8');
      // It can also end while nobody asks anything.
      const forget = () => {
        if (lister?.child === child) lister = null;
      };
      child.on('close', forget).on('error', forget);
      // It must not keep Atlas open.
      child.unref();
      for (const pipe of [child.stdin, child.stdout, child.stderr]) (pipe as unknown as { unref(): void }).unref();
      lister = { child };
    }
    const mine = lister;
    const { child } = mine;
    clearTimeout(mine.idle);
    let text = '';
    const end = (all: Running[] | null) => {
      clearTimeout(limit);
      child.stdout.off('data', read);
      child.off('close', failed);
      child.off('error', failed);
      if (all) mine.idle = setTimeout(drop, LISTER_IDLE_MS).unref();
      else drop();
      resolve(all);
    };
    const drop = () => {
      if (lister === mine) lister = null;
      child.kill();
    };
    const failed = () => end(null);
    const read = (d: string) => {
      text += d;
      if (!text.includes('\n')) return;
      const all = text.trim().split(';').filter(Boolean).map((p) => p.split(' ').map(Number)).map(([pid, parent, started]) => ({ pid: pid!, parent: parent!, started: started! }));
      mine.ready = true;
      end(all.some((p) => p.pid === process.pid) ? all : null);
    };
    const limit = setTimeout(failed, mine.ready ? 10_000 : 45_000);
    child.stdout.on('data', read);
    child.once('close', failed);
    child.once('error', failed);
    child.stdin.write(`${freeze.join(' ')}\n`);
  });
let [current, next]: (Promise<Running[] | null> | null)[] = [null, null];
/** For tests: the number of the program that lists. */
export const listerPid = () => lister?.child.pid;
let toFreeze: string[] = [];
/** One listing at a time. Callers that wait share the next one, which starts after they asked. */
const running = (freeze: string[] = []): Promise<Running[] | null> => {
  toFreeze.push(...freeze);
  return (next ??= Promise.resolve(current).then(() => {
    next = null;
    const now = toFreeze;
    toFreeze = [];
    return (current = list(now));
  }));
};

/** Called when a program starts, so that it can be stopped without delay. */
export const prepareStop = () => {
  if (process.platform === 'win32') void running();
};

/**
 * Stops a process and everything it started; true once Windows confirms that nothing is left.
 * The tree is frozen before it is killed: a program killed while it starts another one leaves an orphan that nothing
 * links to its origin any more. `startedAt` is when Atlas started `pid`: an older process is never ours, even with the same number.
 */
export const stopTree = (pid: number, startedAt: number, waitMs = 60_000) => stop(pid, startedAt, waitMs, false);

/**
 * The same for what an earlier Atlas started. That program may be gone while others it started still run, and Windows
 * may have given its number to a stranger, which is left alone.
 */
export const stopLeftovers = (pid: number, startedAt: number, waitMs = 60_000) => stop(pid, startedAt, waitMs, true);

const sameStart = (started: number | undefined, startedAt: number) => Math.abs((started ?? NaN) - startedAt) < 5000;

async function stop(pid: number, startedAt: number, waitMs: number, earlier: boolean): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  if (process.platform === 'win32') {
    const since = startedAt - 2000;
    /** Number and start time: Windows reuses numbers. */
    const ours = new Map<number, number>();
    const frozen = new Set(earlier ? [] : [pid]);
    let freeze = earlier ? [] : [`${pid}:${since}`];
    for (let quiet = 0; ; ) {
      const all = await running(freeze);
      freeze = [];
      if (!all) {
        // Without an answer, stop what can be, and never claim that all is gone.
        if (!earlier) killTree(pid);
        if (Date.now() > deadline) return false;
        await sleep(500);
        continue;
      }
      const root = all.find((p) => p.pid === pid);
      const stranger = earlier && root && !sameStart(root.started, startedAt) ? root : null;
      const young = all.filter((p) => p.started >= since && p.pid !== process.pid && (!stranger || p.started < stranger.started));
      if (!ours.has(pid)) ours.set(pid, young.find((p) => p.pid === pid)?.started ?? since);
      for (let size = 0; size !== ours.size; ) {
        size = ours.size;
        for (const p of young) if (!ours.has(p.pid) && p.started >= (ours.get(p.parent) ?? Infinity)) ours.set(p.pid, p.started);
      }
      const left = young.filter((p) => ours.get(p.pid) === p.started);
      if (!left.length) {
        // One clean look is not enough: a program being created is not listed yet.
        if (++quiet === 2) return true;
        await sleep(200);
        continue;
      }
      quiet = 0;
      const moving = left.filter((p) => !frozen.has(p.pid));
      if (moving.length && Date.now() <= deadline) {
        for (const p of moving) frozen.add(p.pid);
        freeze = moving.map((p) => `${p.pid}:${p.started}`);
        continue;
      }
      for (const p of left) {
        try {
          process.kill(p.pid, 'SIGKILL');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') killTree(p.pid);
        }
      }
      if (Date.now() > deadline) return false;
      await sleep(200);
    }
  }
  if (earlier && !(await isSameProcess(pid, startedAt))) return true;
  for (let round = 0; isAlive(pid); round++) {
    if (Date.now() > deadline) return false;
    if (round % 20 === 0) killTree(pid);
    await sleep(100);
  }
  return true;
}

export interface Output {
  code: number | null;
  stdout: string;
  stderr: string;
  /** The program could not start, or was stopped. */
  problem: 'missing' | 'timeout' | 'cancelled' | 'error' | null;
  /** False when it was stopped but something it started is still there. */
  gone: boolean;
}
export interface CaptureOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
  input?: string;
  /** Passes the arguments as they are; for a command line written by the owner. */
  verbatim?: boolean;
  limit?: number;
  onSpawn?: (pid: number) => void;
  /** Both outputs, in the order they arrive. */
  onData?: (text: string) => void;
}
/** Runs a short program to its end and never rejects. */
export function capture({ command, args }: Command, { cwd, env = childEnv(), timeoutMs = 30_000, signal, input = '', verbatim, limit = 20_000_000, onSpawn, onData }: CaptureOptions = {}): Promise<Output> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let problem: Output['problem'] = null;
    let stopping: Promise<boolean> | undefined;
    const startedAt = Date.now();
    const child = spawn(command, args, { cwd, env, windowsHide: true, windowsVerbatimArguments: verbatim, stdio: ['pipe', 'pipe', 'pipe'] });
    child.on('spawn', () => onSpawn?.(child.pid!));
    let finished = false;
    const finish = async (code: number | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderr, problem, gone: (await stopping) ?? true });
    };
    const stop = (why: Output['problem']) => {
      problem ??= why;
      if (!child.pid || stopping) return;
      stopping = stopTree(child.pid, startedAt);
      // It refused to stop: do not wait for ever.
      void stopping.then((gone) => {
        if (!gone) void finish(null);
      });
    };
    const onAbort = () => stop('cancelled');
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    signal?.addEventListener('abort', onAbort);
    if (signal?.aborted) onAbort();
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      if (stdout.length < limit) stdout += d;
      onData?.(d);
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => {
      if (stderr.length < limit) stderr += d;
      onData?.(d);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('error', (e: NodeJS.ErrnoException) => {
      problem = e.code === 'ENOENT' ? 'missing' : 'error';
      stderr ||= e.message;
      void finish(null);
    });
    child.on('exit', () => {
      // A background grandchild can hold the pipes open for ever.
      const late = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 3000);
      child.on('close', () => clearTimeout(late));
    });
    child.on('close', (code) => void finish(code));
  });
}

/** Whether `pid` is still the process Atlas started at `startedAt` (milliseconds): Windows reuses process numbers. Null when Windows does not say. */
export async function isSameProcess(pid: number, startedAt: number): Promise<boolean | null> {
  if (!isAlive(pid)) return false;
  const all = process.platform === 'win32' ? ((await running()) ?? (await running())) : [];
  if (!all) return null;
  const started =
    process.platform === 'win32'
      ? all.find((p) => p.pid === pid)?.started
      : Number((await capture({ command: 'sh', args: ['-c', `date -d "$(ps -o lstart= -p ${Math.trunc(pid)})" +%s000`] })).stdout.trim() || NaN);
  return sameStart(started, startedAt);
}
