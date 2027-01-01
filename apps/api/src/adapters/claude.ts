import { existsSync } from 'node:fs';
import path from 'node:path';
import { type AgentCapability, CLAUDE_MODELS, type Diagnostic, language, tr } from '@atlas/shared';
import { capture, childEnv, type Command } from '../processes.js';
import { TOOLS } from './claude-guard.js';
import { type Adapter, atLeast, claudeUsage, CREDITS_HINT, list, LOGIN, needsCredits, obj, QUOTA, type Signal, str, userMessage, versionOf } from './types.js';

/**
 * Claude Code 2.1.358 can add this one by itself, also in the middle of a session, whatever `--tools` says. It only
 * waits. Atlas asks for it to be left out; if it comes back, the guard refuses its calls and the session goes on.
 */
export const ADDED = 'Yield';
/** The first one tried with Atlas answering its questions. */
const MINIMUM = '2.1.358';

const guard = () => {
  const built = path.join(import.meta.dirname, 'claude-guard.js');
  return existsSync(built) ? built : path.join(import.meta.dirname, 'claude-guard.ts');
};
/** Claude Code hands hooks to a shell: forward slashes and quotes read the same everywhere. */
const quote = (p: string) => `"${p.replaceAll('\\', '/')}"`;

const INLINE = /(?:^|[\s;&|(])(?:(?:node|deno|bun)(?:\.exe)?\s+(?:-\S+\s+)*(?:-e|-p|-pe|--eval|--print|eval)|(?:python3?|py)(?:\.exe)?\s+(?:-\S+\s+)*-c|(?:ruby|perl)(?:\.exe)?\s+(?:-\S+\s+)*-e|php(?:\.exe)?\s+(?:-\S+\s+)*-r)(?:\s|$|['"])/;
/** Claude Code explains a refusal to the model, at length and in English. The owner gets the reason and the command. */
export function refusalText(tool: string, message: string, command: string): string {
  const what = command ? tr` : « ${command.split('\n')[0]!.slice(0, 150)}${command.includes('\n') || command.length > 150 ? '…' : ''} »` : '';
  if (/inline code/i.test(message) || (tool === 'Bash' && INLINE.test(command))) return tr`Refusé par Claude Code${what}. Cette commande contient du code écrit sur place : il ne peut pas vérifier quels fichiers ce code lirait.`;
  if (/outside/i.test(message) && !/read block/i.test(message)) return tr`Refusé par Claude Code${what || ` : ${tool}`}. Le fichier est hors de la copie de travail.`;
  const reason = (/What required approval: ([\s\S]*)/.exec(message)?.[1] ?? message).trim();
  return tr`Refusé par Claude Code${what || ` : ${tool}`}. Cette action demande une autorisation.${reason ? tr` Détail : ${reason.length > 200 ? `${reason.slice(0, 200)}…` : reason}` : ''}`;
}

const controlAnswer = (id: string, response: object) => JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });

const textOf = (content: unknown) => (typeof content === 'string' ? content : list(content).map((c) => str(c.text)).join('\n'));

export function claudeAdapter(cli: Command, atlasPorts: number[]): Adapter {
  return {
    id: 'claude',
    name: 'Claude Code',
    minimumVersion: MINIMUM,
    testedVersion: '2.1.358',
    models: CLAUDE_MODELS,
    get capabilities() {
      return [
      { label: tr('Choix du modèle'), support: 'yes', detail: tr('Le modèle utilisé est confirmé par Claude Code.') },
      { label: tr('Choix de l’effort'), support: 'unknown', detail: tr('Demandé à Claude Code, qui ne confirme pas le niveau appliqué.') },
      { label: tr('Suivi en direct'), support: 'yes', detail: tr('Messages, commandes, fichiers et refus.') },
      { label: tr('Signal de fin'), support: 'yes', detail: tr('Sans ce signal, le résultat est « incertain ».') },
      { label: tr('Arrêt'), support: 'yes', detail: tr('Le programme et ceux qu’il a lancés sont arrêtés.') },
      { label: tr('Commandes'), support: 'yes', detail: tr('Il te demande d’abord, dans le chat. Les simples lectures passent.') },
      { label: 'Internet', support: 'yes', detail: tr('Par les commandes que tu autorises, par exemple « npm install ».') },
      { label: tr('Isolation par le système'), support: 'no', detail: tr('Elle n’existe pas pour Claude Code sous Windows.') },
      ] satisfies AgentCapability[];
    },
    get containment() { return tr('Ses outils de fichiers ne sortent pas de la copie de travail. Il te demande avant chaque commande, sauf les simples lectures et les vérifications du projet. Atlas refuse toujours celles qui sortent visiblement de la copie, qui envoient ou qui publient. Une commande autorisée s’exécute avec tes droits : si elle lance un programme écrit par l’agent, ce programme n’est pas contrôlé.'); },
    /** Read again at each run: the owner reads these descriptions. */
    get rules() { return `Tu peux lire et modifier les fichiers de ce dossier et lancer des commandes Bash. Ne laisse aucun programme en arrière-plan. Le propriétaire autorise chaque commande, sauf les simples lectures et les vérifications du projet : ton appel attend sa réponse, parfois longtemps. Demande donc peu de commandes, une action par appel, avec une description claire en ${{ fr: 'français', en: 'anglais' }[language()]} de son but ; préfère les commandes du projet au code écrit sur place. S’il refuse, suis sa consigne, ne relance pas la commande et ne la contourne pas. Les programmes installés hors de ce dossier, comme un navigateur, ne sont pas accessibles : écris dans ton compte rendu ce que le propriétaire doit vérifier à l’écran.`; },

    async check() {
      const run = (...args: string[]) => capture({ command: cli.command, args: [...cli.args, ...args] }, { timeoutMs: 20_000 });
      const [v, auth] = await Promise.all([run('--version'), run('auth', 'status')]);
      const version = versionOf(v.stdout);
      const installed = v.problem !== 'missing' && version !== null;
      let loggedIn = false;
      try {
        loggedIn = obj(JSON.parse(auth.stdout)).loggedIn === true;
      } catch {
        // not JSON: treated as signed out
      }
      const recent = installed && atLeast(version, MINIMUM);
      const diagnostics: Diagnostic[] = [
        { label: tr('Installé'), ok: installed, detail: installed ? tr`Version ${version}` : tr('Claude Code est introuvable sur ce PC.') },
        ...(installed ? [{ label: tr('Version'), ok: recent, detail: recent ? tr`Au moins ${MINIMUM}, nécessaire pour borner ses outils de fichiers.` : tr`Version ${MINIMUM} ou plus récente nécessaire. Lance « claude update ».` }] : []),
        ...(installed ? [{ label: tr('Connexion'), ok: loggedIn, detail: loggedIn ? tr('Connecté avec ton abonnement.') : tr('Lance « claude » dans un terminal et connecte-toi.') }] : []),
      ];
      return { ready: diagnostics.every((d) => d.ok), version, executable: cli.args[0] ?? cli.command, diagnostics, models: CLAUDE_MODELS };
    },

    launch({ workspace, model, effort }) {
      const settings = {
        permissions: { blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true },
        // Fails closed: if the check cannot run, the call is refused.
        hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `${quote(process.execPath)} ${quote(guard())} ${quote(workspace)} ${quote(atlasPorts.join(','))} ${language()}`, onFailure: 'block', timeout: 30 }] }] },
      };
      return {
        command: cli.command,
        args: [
          ...cli.args,
          '-p', '--output-format', 'stream-json', '--verbose',
          // Ignores the settings, hooks, plugins and MCP servers of the owner and of the repository.
          '--restricted', '--strict-mcp-config', '--tools', TOOLS.join(','), '--disallowedTools', ADDED,
          // Questions and answers go through its own input and output: no address an agent could reach.
          '--input-format', 'stream-json', '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio',
          '--permission-mode', 'acceptEdits', '--no-session-persistence',
          ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []),
          '--settings', JSON.stringify(settings),
        ],
        // Its commands find no saved Git password and never wait for one.
        env: { ...childEnv(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '' },
      };
    },

    dialogue: {
      opening: userMessage,
      answer: (id, { allowed, reason }, input) => controlAnswer(id, allowed ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: reason }),
    },

    parser() {
      const commands = new Map<string, string>();
      const refusedCalls = new Set<string>();
      let quotaUntil: string | null = null;
      return (e) => {
        if (e.type === 'system' && e.subtype === 'init') {
          const extra = (Array.isArray(e.tools) ? e.tools : ['?']).filter((t) => t !== ADDED && !TOOLS.includes(String(t)));
          const servers = Array.isArray(e.mcp_servers) ? e.mcp_servers.map((s) => str(obj(s).name) || '?') : ['?'];
          const found = [...extra.map(String), ...servers].slice(0, 5).join(', ').slice(0, 200);
          if (found) return [{ type: 'unsafe', reason: tr`Claude Code a reçu des outils qu’Atlas n’a pas autorisés (${found}). Session arrêtée par sécurité.` }];
          const added = (e.tools as unknown[]).includes(ADDED);
          return [
            ...(str(e.model) ? [{ type: 'model' as const, model: str(e.model) }] : []),
            ...(added ? [{ type: 'event' as const, event: 'notice' as const, text: tr`Claude Code a ajouté de lui-même son outil d’attente (${ADDED}). Atlas lui en refuse l’usage, et le travail continue.` }] : []),
          ];
        }
        if (e.type === 'system' && e.subtype === 'permission_denied') {
          const call = str(e.tool_use_id);
          if (call) refusedCalls.add(call);
          return [{ type: 'refusal', text: refusalText(str(e.tool_name), str(e.message) || str(e.decision_reason), commands.get(call) ?? '') }];
        }
        if (e.type === 'control_cancel_request') return [{ type: 'forget', id: str(e.request_id) }];
        if (e.type === 'control_request') {
          const id = str(e.request_id);
          const q = obj(e.request);
          if (q.subtype !== 'can_use_tool') return [{ type: 'reply', line: JSON.stringify({ type: 'control_response', response: { subtype: 'error', request_id: id, error: tr('Atlas ne connaît pas cette demande.') } }) }];
          const command = str(obj(q.input).command);
          // Only commands are the owner's to allow. A path outside the copy never is.
          const outside = str(q.blocked_path) || q.decision_reason_type === 'workingDir';
          if (q.tool_name === 'Bash' && command && !outside) return [{ type: 'ask', id, command, purpose: str(obj(q.input).description) || str(q.description), input: obj(q.input) }];
          return [{ type: 'reply', line: controlAnswer(id, { behavior: 'deny', message: tr`Refusé par Atlas : ${outside ? tr('c’est hors de la copie de travail') : tr`« ${str(q.tool_name)} » n’est pas permis ici`}.` }) }];
        }
        if (e.type === 'rate_limit_event') {
          const info = obj(e.rate_limit_info);
          if (info.status === 'rejected' && !needsCredits(info.errorCode) && typeof info.resetsAt === 'number') quotaUntil = new Date(info.resetsAt * 1000).toISOString();
          return [];
        }
        if (e.type === 'assistant') {
          return list(obj(e.message).content).flatMap((c): Signal[] => {
            if (c.type === 'text' && str(c.text).trim()) return [{ type: 'event', event: 'message', text: str(c.text) }];
            if (c.type !== 'tool_use') return [];
            const input = obj(c.input);
            if (c.name === 'Bash') commands.set(str(c.id), str(input.command));
            if (c.name === 'Bash') return [{ type: 'event', event: 'command', text: str(input.command) }];
            const target = str(input.file_path) || str(input.pattern) || str(input.path);
            return [{ type: 'event', event: 'file', text: `${{ Read: tr('Lecture'), Edit: tr('Modification'), Write: tr('Écriture'), Glob: tr('Recherche de fichiers'), Grep: tr('Recherche') }[str(c.name)] ?? str(c.name)} : ${target}` }];
          });
        }
        if (e.type === 'user') {
          return list(obj(e.message).content).flatMap((c): Signal[] => {
            const text = textOf(c.content);
            if (c.type !== 'tool_result' || !text.trim()) return [];
            // Already told by the refusal itself.
            if (refusedCalls.has(str(c.tool_use_id))) return [];
            // The guard's refusals only show up as a failed tool result.
            const refused = c.is_error === true ? /(?:Refusé par (?:Atlas|le propriétaire) |Refused by (?:Atlas|the owner)): [\s\S]*/.exec(text)?.[0] : undefined;
            return [refused ? { type: 'refusal', text: refused } : { type: 'event', event: c.is_error === true ? 'error' : 'output', text }];
          });
        }
        if (e.type !== 'result') return [];
        // `subtype` can say "success" on an error; only is_error counts (phase 0).
        const ok = e.is_error === false;
        const credits = !ok && needsCredits(e.api_error_code);
        const detail = credits ? tr(CREDITS_HINT) : str(e.result) || str(e.subtype);
        const usage = claudeUsage(e);
        return [
          ...(!ok && !credits && (quotaUntil || QUOTA.test(detail)) ? [{ type: 'quota' as const, until: quotaUntil, text: detail }] : []),
          { type: 'end', ok, summary: ok ? detail : null, usage, error: ok ? null : LOGIN.test(detail) ? tr('Claude Code n’est pas connecté. Lance « claude » dans un terminal, connecte-toi, puis relance.') : detail || tr('Claude Code a signalé une erreur.'), hopeless: credits || LOGIN.test(detail) },
        ];
      };
    },
  };
}
