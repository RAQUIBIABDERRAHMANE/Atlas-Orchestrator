import { expect, it } from 'vitest';
import { claudeAdapter, refusalText } from '../src/adapters/claude.js';
import { retryAt } from '../src/adapters/codex.js';

it('reads when Codex can be used again', () => {
  expect(retryAt('You’ve hit your usage limit. Upgrade to Pro (https://…) or try again at Dec 29th, 2026 1:43 AM.')).toBe(new Date(2026, 11, 29, 1, 43).toISOString());
  const now = new Date(2026, 11, 28, 22, 0);
  expect(retryAt('You’ve hit your usage limit. Try again at 11:05 PM.', now)).toBe(new Date(2026, 11, 28, 23, 5).toISOString());
  expect(retryAt('You’ve hit your usage limit. Try again at 1:43 AM.', now)).toBe(new Date(2026, 11, 29, 1, 43).toISOString());
  expect(retryAt('You’ve hit your usage limit. Try again later.')).toBeNull();
});

it('tells a refusal once, briefly, with its command', () => {
  const parse = claudeAdapter({ command: 'claude', args: [] }, []).parser();
  const command = "node --check a.js\nnode -e '\nlong code'";
  parse({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command } }] } });
  const message = `Permission for this tool use was denied. It requires approval. What required approval: This Bash command contains multiple operations. ${'x'.repeat(900)}`;
  const [refusal] = parse({ type: 'system', subtype: 'permission_denied', tool_name: 'Bash', tool_use_id: 't1', message }) as { type: string; text: string }[];
  expect(refusal).toEqual({ type: 'refusal', text: 'Refusé par Claude Code : « node --check a.js… ». Cette commande contient du code écrit sur place : il ne peut pas vérifier quels fichiers ce code lirait.' });
  const result = (id: string) => parse({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: message }] } });
  expect(result('t1')).toEqual([]);
  expect(result('t2')).toMatchObject([{ type: 'event', event: 'error' }]);
  expect(refusalText('Bash', message, 'npm test').length).toBeLessThan(330);
  expect(refusalText('Bash', '', 'node -e "1"')).toContain('écrit sur place');
  for (const script of ['node build.js -c config.json', 'node -r ./setup.js test.js -p 3', 'python run.py -c x']) expect(refusalText('Bash', '', script)).not.toContain('écrit sur place');
  expect(refusalText('Read', 'D:/x is outside D:/y; --restricted confines the file tools', '')).toContain('hors de la copie');
});

it('counts the tokens read from the cache', () => {
  const end = claudeAdapter({ command: 'claude', args: [] }, []).parser()({ type: 'result', is_error: false, result: 'ok', usage: { input_tokens: 10, cache_read_input_tokens: 200, cache_creation_input_tokens: 30, output_tokens: 5 } });
  expect(end).toMatchObject([{ type: 'end', usage: { inputTokens: 240, cachedTokens: 200, outputTokens: 5 } }]);
});
