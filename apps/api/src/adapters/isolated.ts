// Starts one of the project's checks for an agent, isolated as Atlas's own are. What to start comes as one word, so no
// shell in between can change it. Self-contained on purpose: Node starts this file directly.
import { spawnSync } from 'node:child_process';

const { command, args, env } = JSON.parse(Buffer.from(process.argv[2] ?? '', 'base64url').toString('utf8')) as { command: string; args: string[]; env: Record<string, string> };
const { status, error } = spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, ...env }, windowsHide: true });
if (error) console.error(error.message);
process.exitCode = status ?? 1;
