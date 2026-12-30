import { describe, expect, it } from 'vitest';
import { verdict } from '../src/adapters/claude-guard.js';

const limits = { cwd: 'D:\\work\\T-1', ports: ['4600', '4610'] };
const bash = (command: string) => verdict({ tool_name: 'Bash', tool_input: { command } }, limits);

describe('the command check for Claude Code', () => {
  it.each([
    'npm ci && npm test', 'git status --short', 'git -C . diff HEAD~1', 'git log --oneline | head -5', 'git add -A', 'git branch --show-current', 'node -e "console.log(1); format(2)"',
    'cat src/a.ts 2>&1', 'npm run build > out.txt 2>&1', 'echo "a & b"', "sed -i 's/a..b/c/' x.txt", 'curl https://example.com/a?b=1&&echo ok', 'ls /d/work/T-1/src', 'rm -rf D:/work/T-1/dist', 'cd src/../lib && ls',
    'curl http://localhost:5173/', 'taskkill //PID 123 //F', "cat > notes.md <<'EOF'\ngit push origin main\n~/x\nEOF", 'npx vitest run', 'for f in a b; do echo $f; done',
  ])('allows %s', (command) => expect(bash(command)).toBeNull());

  it.each([
    'git push', 'git commit -m x', 'git -C . push origin main', 'git -c a.b=c push', 'cd src && git push', 'echo $(git push)', 'X=1 git push', '"C:/Program Files/Git/bin/git.exe" push', 'bash -c "git push"', "sh -c 'git merge x'",
    'cmd //c "git push"', 'timeout 5 git push', 'git checkout main', 'git branch -D main', 'git worktree remove x', 'git remote add x y', 'bash <<EOF\ngit push\nEOF',
    'npm publish', 'npm i -g x', 'vercel deploy', 'npx --yes vercel', 'gh pr create', 'ssh host', 'docker push x', 'taskkill //IM node.exe //F', 'powershell -Command "Stop-Process -Name node"', 'pkill node', 'shutdown /s', 'winget install x',
    'cat ~/.ssh/id_rsa', 'cat "$HOME/.env"', 'cat ../other/.env', 'type C:\\Users\\x\\a.txt', 'cat /c/Users/x/a.txt', 'echo x > ../a.txt', 'cat /cygdrive/c/Users/x', 'cat /proc/cygdrive/c/Users/x', 'cat //pc/c$/x',  'echo x >../a.txt', 'cp a.txt D:/other/a.txt', 'node --env-file=../.env x.js',
    'npm run dev &', 'curl -X POST http://127.0.0.1:4610/api/tasks', 'curl localhost:4600/api/projects',
  ])('refuses %s', (command) => expect(bash(command)).toBeTypeOf('string'));

  it('refuses background commands and files outside the copy', () => {
    expect(verdict({ tool_name: 'Bash', tool_input: { command: 'npm start', run_in_background: true } }, limits)).toContain('arrière-plan');
    for (const tool_name of ['Yield', 'WebFetch', 'Task', 'mcp__docs__read', undefined]) expect(verdict({ tool_name, tool_input: {} }, limits)).toContain('n’est pas permis');
    expect(verdict({ tool_name: 'Glob', tool_input: { pattern: '**/*' } }, limits)).toBeNull();
    expect(verdict({ tool_name: 'Read', tool_input: { file_path: 'D:\\work\\T-2\\a.ts' } }, limits)).toContain('hors de la copie');
    expect(verdict({ tool_name: 'Read', tool_input: { file_path: 'D:\\work\\T-1\\.atlas-skills\\tests\\SKILL.md' } }, limits)).toBeNull();
    expect(verdict({ tool_name: 'Write', tool_input: { file_path: 'D:\\work\\T-1\\.git' } }, limits)).toContain('.git');
    expect(verdict({ tool_name: 'Edit', tool_input: { file_path: 'D:\\work\\T-1\\src\\a.ts' } }, limits)).toBeNull();
  });
});
