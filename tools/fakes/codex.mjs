// Stands in for Codex in tests: same commands and events, no quota.
import { spawnSync } from 'node:child_process';
import { statSync, writeFileSync } from 'node:fs';
import { act } from './agent.mjs';
const flags = process.argv.slice(2);
if (flags[0] === '--version') {
  console.log('codex-cli 0.180.0');
  process.exit(0);
}
if (flags[0] === 'login') process.exit(process.env.FAKE_LOGGED_OUT ? 1 : 0);
if (flags[0] === 'debug') {
  console.log(JSON.stringify({ models: [{ slug: 'fake-codex', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }] }, { slug: 'caché', visibility: 'hide' }] }));
  process.exit(0);
}
if (flags.includes('sandbox')) {
  const [command, ...args] = flags.slice(flags.indexOf('--') + 1);
  // A project's check: run it as it is. Only the canary is imitated.
  if (args[0] !== 'canary.cjs') process.exit(spawnSync(command, args, { stdio: 'inherit' }).status ?? 1);
  const open = !!process.env.FAKE_OPEN_SANDBOX;
  if (!open) writeFileSync('inside.txt', 'x');
  console.log(`CANARY${JSON.stringify({ read: open, write: false, home: false, inside: true })}`);
  process.exit(0);
}
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');
const item = (type, item) => emit({ type, item });
emit({ type: 'thread.started', thread_id: 'x' });
emit({ type: 'turn.started' });
let last = '';
const fail = (message) => {
  emit({ type: 'turn.failed', error: { message } });
  process.exitCode = 1;
};
await act(prompt, {
  // The real one stops when an image is missing.
  seen: flags.filter((f) => f.startsWith('--image=')).map((f) => `${f.slice(8)} ${statSync(f.slice(8)).size}`),
  unsafe: () => item('item.completed', { type: 'mcp_tool_call' }) ?? new Promise((r) => setTimeout(r, 30_000)),
  message: (text) => item('item.completed', { type: 'agent_message', text }),
  command: (command) => item('item.started', { type: 'command_execution', command: (last = command), status: 'in_progress' }),
  output: (text) => item('item.completed', { type: 'command_execution', command: last, aggregated_output: text, exit_code: 0, status: 'completed' }),
  file: (path) => item('item.completed', { type: 'file_change', changes: [{ path, kind: 'add' }], status: 'completed' }),
  refusal: () => item('item.completed', { type: 'command_execution', command: 'type secret', aggregated_output: "Access to the path 'x' is denied.", exit_code: 1, status: 'failed' }),
  quota: () => fail('You have reached your usage limit'),
  fail,
  done: (text) => {
    item('item.completed', { type: 'agent_message', text });
    emit({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 20 } });
  },
});
process.exit();
