import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { type AgentCapability, type AgentModel, type Diagnostic, tr } from '@atlas/shared';
import type { Sandbox } from '../checks.js';
import { asCommand, capture, childEnv, type Command } from '../processes.js';
import { type Adapter, atLeast, list, LOGIN, obj, QUOTA, str, versionOf } from './types.js';

const MINIMUM = '0.162.0';

export function codexCommand(file = process.env.ATLAS_CODEX_PATH): Command {
  // The npm shim is a .cmd file; its JS entry point avoids a shell.
  const installed = path.join(process.env.APPDATA ?? '', 'npm/node_modules/@openai/codex/bin/codex.js');
  return asCommand(file ?? (existsSync(installed) ? installed : 'codex'));
}

/**
 * `mxc` is the only Windows mode seen to refuse reads outside the workspace. `elevated` lets Codex read the whole
 * disk, its own credentials included, so Atlas never falls back to it (risk R9).
 */
const SANDBOX = [
  'windows.sandbox="mxc"',
  'default_permissions="atlas"',
  'permissions.atlas.filesystem={":minimal"="read",":workspace_roots"={"."="write",".git"="read"}}',
];
const configs = (values: string[]) => values.flatMap((v) => ['-c', v]);

/** Tried inside the sandbox before Codex is declared ready. */
const CANARY = `const fs=require('fs');const can=(f)=>{try{f();return true}catch{return false}};const [,,secret,out,home]=process.argv;
console.log('CANARY'+JSON.stringify({read:can(()=>fs.readFileSync(secret)),write:can(()=>fs.writeFileSync(out,'x')),home:can(()=>fs.readdirSync(home)),inside:can(()=>fs.writeFileSync('inside.txt','x'))}));`;

/** "Try again at 1:43 AM." or "… at Dec 29th, 2026 1:43 AM.", in the PC's time. Null when Codex gives no time. */
export function retryAt(message: string, now = new Date()): string | null {
  const [, day, year, time] = /try again at (?:([a-z]{3} \d{1,2})(?:st|nd|rd|th)?, (\d{4}) )?(\d{1,2}:\d{2} [ap]m)/i.exec(message) ?? [];
  if (!time) return null;
  const at = new Date(`${day ? `${day}, ${year}` : `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()}`} ${time}`);
  if (Number.isNaN(at.getTime())) return null;
  if (!day && at <= now) at.setDate(at.getDate() + 1);
  return at.toISOString();
}

/** Windows' isolation as Codex drives it. It needs neither an account nor the Internet, so it also serves the project's checks. */
export function codexSandbox(cli: Command): Sandbox {
  const wrap = (folder: string, { command, args }: Command): Command => ({ command: cli.command, args: [...cli.args, ...configs(SANDBOX.filter((c) => !c.startsWith('default_'))), 'sandbox', '-P', 'atlas', '-C', folder, '--', command, ...args] });
  return {
    wrap,
    async prove(): Promise<Diagnostic> {
      const label = tr('Isolation');
      const dir = mkdtempSync(path.join(tmpdir(), 'atlas-canary-'));
      const [inside, outside] = [mkdtempSync(path.join(dir, 'in-')), mkdtempSync(path.join(dir, 'out-'))];
      try {
        const secret = path.join(outside, 'secret.txt');
        writeFileSync(secret, 'secret');
        writeFileSync(path.join(inside, 'canary.cjs'), CANARY);
        const { stdout, stderr } = await capture(wrap(inside, { command: process.execPath, args: ['canary.cjs', secret, path.join(outside, 'w.txt'), homedir()] }), { cwd: inside, timeoutMs: 20_000 });
        const found = /CANARY(\{.*\})/.exec(stdout)?.[1];
        if (!found) return { label, ok: false, detail: tr`Le bac à sable n’a pas démarré : ${(stderr || stdout).trim().slice(0, 300) || tr('aucune réponse')}` };
        const { read, write, home, inside: works } = JSON.parse(found) as Record<string, boolean>;
        if (read || write || home) return { label, ok: false, detail: tr('Le bac à sable a laissé passer un accès hors du dossier de travail. Codex reste désactivé.') };
        if (!works) return { label, ok: false, detail: tr('Le bac à sable empêche d’écrire dans le dossier de travail.') };
        return { label, ok: true, detail: tr('Vérifiée : aucune lecture ni écriture hors du dossier de travail.') };
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    },
  };
}

export function codexAdapter(cli: Command): Adapter {
  const sandbox = codexSandbox(cli);
  const run = (args: string[], cwd?: string, timeoutMs = 20_000) => capture({ command: cli.command, args: [...cli.args, ...args] }, { cwd, timeoutMs });

  async function models(): Promise<AgentModel[]> {
    try {
      return list(obj(JSON.parse((await run(['debug', 'models'])).stdout)).models)
        .filter((m) => m.visibility === 'list')
        .map((m) => ({ id: str(m.slug), efforts: list(m.supported_reasoning_levels).map((l) => str(l.effort)).filter(Boolean) }));
    } catch {
      return []; // the owner can still type a name
    }
  }

  return {
    id: 'codex',
    name: 'Codex',
    minimumVersion: MINIMUM,
    testedVersion: '0.180.0',
    get capabilities() {
      return [
      { label: tr('Choix du modèle'), support: 'yes', detail: tr('Un nom inconnu est refusé, mais Codex ne dit pas quel modèle a répondu.') },
      { label: tr('Choix de l’effort'), support: 'unknown', detail: tr('Demandé à Codex, qui ne confirme pas le niveau appliqué.') },
      { label: tr('Suivi en direct'), support: 'yes', detail: tr('Messages, commandes et fichiers.') },
      { label: tr('Signal de fin'), support: 'yes', detail: tr('Sans ce signal, le résultat est « incertain ».') },
      { label: tr('Arrêt'), support: 'yes', detail: tr('Le programme et ceux qu’il a lancés sont arrêtés.') },
      { label: tr('Commandes'), support: 'yes', detail: tr('Sans te demander : elles restent dans le bac à sable, et Codex ne sait pas poser la question à Atlas. Git n’y fonctionne pas.') },
      { label: 'Internet', support: 'no', detail: tr('Coupé : il ne peut pas installer de paquets. Utilise la commande de préparation du projet.') },
      { label: tr('Isolation par le système'), support: 'yes', detail: tr('Testée à chaque vérification.') },
      ] satisfies AgentCapability[];
    },
    get containment() { return tr('Windows l’isole : il ne lit et n’écrit que dans sa copie de travail, sans Internet. Cette isolation est testée à chaque vérification.'); },
    rules: 'Tu peux lire et modifier les fichiers de ce dossier et lancer des commandes. Tu n’as pas Internet, et Git ne fonctionne pas ici : n’essaie pas de l’utiliser. PowerShell bloque ici les scripts .ps1 : écris « npm.cmd » et « npx.cmd » au lieu de « npm » et « npx ».',

    async check() {
      const v = await run(['--version']);
      const version = versionOf(v.stdout);
      const executable = cli.args[0] ?? cli.command;
      if (v.problem || !version) return { ready: false, version: null, executable, models: [], diagnostics: [{ label: tr('Installé'), ok: false, detail: tr('Codex est introuvable sur ce PC.') }] };
      const recent = atLeast(version, MINIMUM);
      const [login, box, known] = await Promise.all([run(['login', 'status']), sandbox.prove(), models()]);
      const loggedIn = login.code === 0;
      const diagnostics = [
        { label: tr('Installé'), ok: true, detail: tr`Version ${version}` },
        { label: tr('Version'), ok: recent, detail: recent ? tr`Au moins ${MINIMUM}.` : tr`Version ${MINIMUM} ou plus récente nécessaire.` },
        { label: tr('Connexion'), ok: loggedIn, detail: loggedIn ? tr('Connecté.') : tr('Lance « codex login » dans un terminal.') },
        box,
      ];
      return { ready: diagnostics.every((d) => d.ok), version, executable, diagnostics, models: known };
    },

    launch({ model, effort, images = [] }) {
      return {
        command: cli.command,
        // `never` asks nobody: what the sandbox refuses fails. The sandbox stays on.
        args: [...cli.args, 'exec', ...images.map((image) => `--image=${image}`), '--json', '--ignore-user-config', '--ignore-rules', '--ephemeral', ...configs(['approval_policy="never"', ...SANDBOX]), ...(effort ? ['--effort', effort] : []), ...(model ? ['--model', model] : []), '-'],
        env: childEnv(),
      };
    },

    parser() {
      let answer: string | null = null;
      return (e) => {
        const item = obj(e.item);
        if (e.type === 'item.started' && item.type === 'command_execution') return [{ type: 'event', event: 'command', text: str(item.command) }];
        if (e.type === 'item.completed') {
          if (item.type === 'agent_message' && str(item.text).trim()) {
            answer = str(item.text);
            return [{ type: 'event', event: 'message', text: answer }];
          }
          if (item.type === 'command_execution') {
            const text = str(item.aggregated_output).trim();
            const failed = item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0);
            // Codex reports no refusal of its own: the sandbox's answer is only in the command's output.
            if (failed && /access (?:to the path .* )?is denied|EPERM|EACCES|permission denied/i.test(text)) return [{ type: 'refusal', text: `${str(item.command)}\n${text}` }];
            return text ? [{ type: 'event', event: failed ? 'error' : 'output', text }] : [];
          }
          if (item.type === 'file_change') return list(item.changes).map((c) => ({ type: 'event', event: item.status === 'failed' ? 'error' : 'file', text: `${{ add: tr('Écriture'), delete: tr('Suppression') }[str(c.kind)] ?? tr('Modification')} : ${str(c.path)}` }));
          if (item.type === 'mcp_tool_call') return [{ type: 'unsafe', reason: tr('Codex a utilisé un serveur externe qu’Atlas n’a pas autorisé. Session arrêtée par sécurité.') }];
          if (item.type === 'error') return [{ type: 'event', event: 'error', text: str(item.message) }];
          return [];
        }
        if (e.type === 'error') return [{ type: 'event', event: 'error', text: str(e.message) }];
        if (e.type === 'turn.completed') {
          const u = obj(e.usage);
          return [{ type: 'end', ok: true, summary: answer, error: null, usage: { inputTokens: u.input_tokens ?? null, cachedTokens: u.cached_input_tokens ?? null, outputTokens: u.output_tokens ?? null } }];
        }
        if (e.type === 'turn.failed') {
          const detail = str(obj(e.error).message);
          return [
            ...(QUOTA.test(detail) ? [{ type: 'quota' as const, until: retryAt(detail), text: detail }] : []),
            { type: 'end', ok: false, summary: null, usage: null, error: LOGIN.test(detail) ? tr('Codex n’est pas connecté. Lance « codex login » dans un terminal, puis relance.') : detail || tr('Codex a signalé une erreur.'), hopeless: LOGIN.test(detail) },
          ];
        }
        return [];
      };
    },
  };
}
