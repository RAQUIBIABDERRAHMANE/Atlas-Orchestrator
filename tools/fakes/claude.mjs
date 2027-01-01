// Stands in for Claude Code in tests: same flags and events, no quota. A word in the owner's message picks the behaviour.
import { appendFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { act } from './agent.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
const flags = process.argv.slice(2);
if (flags[0] === '--version') {
  console.log(`${process.env.FAKE_VERSION ?? '2.1.358'} (Claude Code)`);
  process.exit(0);
}
if (flags[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: !process.env.FAKE_LOGGED_OUT }));
  process.exit(0);
}
let prompt = '';
/** What came as an image or a PDF, in order. */
let seen = [];
/** A message is a text, or parts of it with images and PDFs between them. */
const read = (content) => {
  if (typeof content === 'string') return content;
  seen = content.filter((c) => c.source).map((c) => `${c.source.media_type} ${Buffer.from(c.source.data, 'base64').length}`);
  return content.filter((c) => c.type === 'text').at(-1).text;
};
const answers = new Map();
if (flags.includes('--input-format')) {
  // Its input stays open: the prompt first, then the answers to its questions.
  const lines = createInterface({ input: process.stdin });
  prompt = await new Promise((ready) => {
    lines.on('line', (line) => {
      const m = JSON.parse(line);
      if (m.type === 'user') ready(read(m.message.content));
      if (m.type === 'control_response') answers.get(m.response.request_id)?.(m.response.response);
    });
  });
} else for await (const chunk of process.stdin) prompt += chunk;
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
if (!flags.includes('--json-schema')) {
  const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');
  const use = (name, input) => emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  const reply = (content, is_error = false) => emit({ type: 'user', message: { content: [{ type: 'tool_result', content, is_error }] } });
  const end = (is_error, result) => emit({ type: 'result', subtype: 'success', is_error, result, num_turns: 3, duration_ms: 1200, usage: { input_tokens: 10, output_tokens: 20 }, permission_denials: [] });
  const init = (tools) => emit({ type: 'system', subtype: 'init', model: `fake-${flags.includes('--model') ? arg('--model') : 'défaut'}`, tools, mcp_servers: [] });
  /** Calls the real hook, as Claude Code would. */
  const hook = (command) => {
    const { command: line } = JSON.parse(arg('--settings')).hooks.PreToolUse[0].hooks[0];
    return spawnSync(line, { shell: true, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' });
  };
  let tools = arg('--tools').split(',');
  if (prompt.includes('OUTIL')) tools = [...tools, 'WebFetch'];
  init(tools);
  await act(prompt, {
    seen,
    unsafe: () => new Promise((r) => setTimeout(r, 30_000)),
    message: (text) => emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } }),
    /** As Claude Code 2.1.358 did: the list of tools comes again in the middle of a session, with one more. */
    grow: (tool) => init([...tools, tool]),
    command: async (command) => {
      use('Bash', { command });
      const checked = hook(command);
      if (checked.status !== 0) return void reply(`PreToolUse:Bash hook error: ${checked.stderr}`, true);
      if (JSON.parse(checked.stdout).hookSpecificOutput.permissionDecision !== 'ask') throw new Error('le contrôle devait demander');
      const id = randomUUID();
      const answer = new Promise((resolve) => answers.set(id, resolve));
      emit({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command, description: 'Essai' } } });
      const { behavior, message, updatedInput } = await answer;
      if (behavior === 'deny') reply(message, true);
      // Atlas may answer with another command to run in its place: the same one, isolated.
      else if (updatedInput.command !== command) return `remplacée : ${spawnSync(updatedInput.command, { shell: true, encoding: 'utf8' }).stdout}`;
      return behavior === 'deny' ? message : 'autorisée';
    },
    giveUp: async (command) => {
      const id = randomUUID();
      emit({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command } } });
      await new Promise((r) => setTimeout(r, 1500));
      emit({ type: 'control_cancel_request', request_id: id });
    },
    output: (text) => reply(text),
    file: (file_path) => use('Write', { file_path, content: 'x' }),
    refusal: (message) => emit({ type: 'system', subtype: 'permission_denied', tool_name: 'Read', message }),
    quota: () => {
      emit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.round(Date.now() / 1000) + 3600 } });
      end(true, 'You have hit your limit');
      process.exitCode = 1;
    },
    /** As Claude Code 2.1.358 reports a model that needs paid credits: a limit, with a date. */
    credits: () => {
      emit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.round(Date.now() / 1000) + 3 * 86_400, errorCode: 'credits_required' } });
      emit({ type: 'result', subtype: 'success', is_error: true, result: 'Fable 5.2 requires usage credits. Switch to another model, or manage usage credits at https://claude.ai/settings/usage?from=cc_cli_limit_message, to continue.', num_turns: 1, duration_ms: 749, usage: {}, api_error_status: 429, api_error_code: 'credits_required' });
      process.exitCode = 1;
    },
    fail: (text) => {
      end(true, text);
      process.exitCode = 1;
    },
    done: (text) => end(false, text),
  });
  process.exit();
}
const schema = JSON.parse(arg('--json-schema'));
const isDraft = 'changeSummary' in schema.properties;
const isPlan = 'tasks' in schema.properties;
const ask = (/<message_du_proprietaire>\n([\s\S]*?)\n<\/message_du_proprietaire>/.exec(prompt) ?? /<consignes_du_proprietaire>\n([\s\S]*?)\n<\/consignes_du_proprietaire>/.exec(prompt))?.[1] ?? '';
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: process.argv.slice(2), prompt, keys: Object.keys(process.env).filter((k) => /^(ANTHROPIC|CLAUDE)/.test(k)) }) + '\n');
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

emit({ type: 'system', subtype: 'init', model: `fake-${arg('--model')}`, tools: ask.includes('OUTIL') ? ['Bash', 'StructuredOutput'] : ['StructuredOutput'], mcp_servers: [] });
if (ask.includes('OUTIL')) await sleep(30_000);
if (ask.includes('CRASH')) {
  process.stderr.write('boom token=abcdef123456\n');
  process.exit(3);
}
if (ask.includes('SANSFIN')) process.exit(0);
if (ask.includes('LENT')) {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  if (process.env.FAKE_PIDS) writeFileSync(process.env.FAKE_PIDS, JSON.stringify([process.pid, child.pid]));
  await sleep(60_000);
}
if (ask.includes('PAUSE')) await sleep(1500);
if (ask.includes('REFUS')) {
  emit({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' });
  process.exit(1);
}
const task = (key, title, dependsOn, extra = {}) => ({ key, epic: 'Socle', milestone: 'Version 1', title, description: `Faire : ${title}`, acceptanceCriteria: [`${title} : vérifié par un test`], priority: 'P0', dependsOn, agent: 'claude', agentReason: 'Travail de code courant.', size: 'M', risk: 'low', labels: ['démo'], ...extra });
const plan = {
  setupCommand: ask.includes('SANSTEST') ? '' : 'echo pret',
  checks: ask.includes('SANSTEST') ? [] : [{ name: 'Tests', command: 'exit 0' }],
  milestones: [{ title: 'Version 1', description: 'Première version utilisable' }],
  epics: [{ title: 'Socle', objective: 'Une base solide' }, { title: 'Recettes', objective: 'Gérer les recettes' }],
  // The first task needs the last one: order in the answer is not the order of work.
  tasks: [
    task('n1', 'Afficher les recettes', ['n2'], { epic: 'Recettes' }),
    task('n2', 'Créer la base', ask.includes('CYCLE') ? ['n1'] : ask.includes('INCONNUE') ? ['T-99'] : ['n3']),
    task('n3', 'Choisir l’hébergement', [], { agent: 'owner', milestone: '' }),
  ],
};
if (ask.includes('COLLISION')) plan.tasks[2].key = 'T-1';
if (prompt.includes('<proposition_a_refaire>')) plan.tasks.forEach((t) => (t.title += ' (revu)'));
if (ask.includes('LIGNES')) plan.tasks[2].acceptanceCriteria = ['Une ligne\n  et sa suite'];
const output = ask.includes('FORME')
  ? { nimporte: 'quoi' }
  : isPlan
    ? plan
  : isDraft
    ? { content: `# Document de démonstration\n\nConsignes : ${ask || 'aucune'}\n\n| Exigence | Priorité |\n|---|---|\n| Marcher hors ligne | P0 |\n`, changeSummary: 'Version de démonstration' }
    : {
        reply: `**Bien reçu.** ${ask}${seen.length ? `\n\nVu : ${seen.join(', ')}.` : ''}\n\n<script>document.title = 'pirate'</script>\n\n![image](https://evil.example/pixel.png)\n\n[lien](https://example.com)`,
        items: [
          { kind: 'decision', text: 'La base est SQLite.', options: [] },
          { kind: 'assumption', text: 'Un seul utilisateur.', options: [] },
          { kind: 'question', text: 'Faut-il importer des recettes ?', options: ['Oui, depuis un fichier', 'Non, pas maintenant'] },
        ],
        recap: ask.includes('RECAP') ? `**But** : gérer des recettes.\n\n${ask}` : '',
        recapDocuments: ask.includes('RECAP') ? ['architecture', 'prd'] : [],
        suggestedDocument: ask.includes('RECAP') ? 'none' : ask.includes('PRD') ? 'prd' : ask.includes('TACHES') ? 'plan' : 'none',
      };
emit({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: output, num_turns: 1, usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 50 } });
