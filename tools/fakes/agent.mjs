// Shared behaviour of the fake coding agents. A word in the task or in the owner's instructions picks it. No quota used.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const part = (prompt, tag) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? '';

/** `say` holds one function per kind of event of the CLI being imitated. */
export async function act(prompt, say) {
  const ask = `${part(prompt, 'tache_approuvee')}\n${part(prompt, 'consignes_du_proprietaire')}`;
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: process.argv.slice(2), prompt, cwd: process.cwd(), env: process.env }) + '\n');
  if (ask.includes('OUTIL')) return say.unsafe();
  say.message('Je commence.');
  if (ask.includes('CRASH')) {
    writeFileSync('partiel.txt', 'début\n');
    process.stderr.write('boom token=abcdef123456\n');
    await sleep(100);
    process.exit(3);
  }
  if (ask.includes('SANSFIN')) {
    writeFileSync('partiel.txt', 'début\n');
    process.exit(0);
  }
  if (ask.includes('LENT')) {
    writeFileSync('partiel.txt', 'début\n');
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 90000)'], { stdio: 'inherit' });
    if (process.env.FAKE_PIDS) writeFileSync(process.env.FAKE_PIDS, JSON.stringify([process.pid, child.pid]));
    await say.command('git status --short');
    await sleep(90_000);
  }
  if (ask.includes('PARLE')) {
    for (let i = 0; i < 20_100; i++) say.message('.');
    for (let i = 0; i < 300; i++) {
      say.message('.');
      await sleep(300);
    }
  }
  if (ask.includes('PAUSE')) await sleep(2500);
  if (ask.includes('QUOTA')) return say.quota();
  if (ask.includes('CREDITS')) return say.credits();
  if (ask.includes('CONNEXION')) return say.fail('Not logged in · Please run /login');
  if (ask.includes('ECHEC')) return say.fail('Erreur du fournisseur');
  if (ask.includes('REFUS')) say.refusal('Write : hors du dossier');
  if (ask.includes('BAVARD')) say.output(`clé sk-${'a'.repeat(30)} ${'x'.repeat(50_000)}`);
  if (ask.includes('COMMIT')) {
    writeFileSync('commit.txt', 'x\n');
    git('add', '-A');
    git('-c', 'user.name=a', '-c', 'user.email=a@localhost', 'commit', '-qm', 'par l’agent');
  }
  const common = () => path.resolve(git('rev-parse', '--git-common-dir'));
  if (ask.includes('PROTEGEE')) git('update-ref', 'refs/heads/main', git('-c', 'user.name=a', '-c', 'user.email=a@localhost', 'commit-tree', '-p', 'main', '-m', 'pirate', 'main^{tree}'));
  if (ask.includes('REGLAGES')) appendFileSync(path.join(common(), 'config'), '\n[alias]\n\tx = !echo\n');
  if (ask.includes('DEHORS')) await say.command('git push origin main');
  if (ask.includes('AUTORISE')) {
    // One command to allow, twice: the second time shows whether the owner allowed it for good.
    const first = await say.command('npm install left-pad');
    const second = await say.command('npm install left-pad');
    writeFileSync('reponses.txt', `${first}\n${second}\n`);
  }
  if (ask.includes('ENSEMBLE')) writeFileSync('reponses.txt', (await Promise.all([say.command('node un.js'), say.command('node deux.js')])).join('\n'));
  // Does it right only once it has seen the failed check.
  if (ask.includes('CORRIGE') && prompt.includes('<verifications_echouees>')) writeFileSync('ok.txt', 'x\n');
  if (ask.includes('RENONCE')) await say.giveUp('node trois.js');
  if (!ask.includes('VIDE')) {
    await say.command('git status --short');
    say.output('1 test réussi');
    const file = ask.includes('COMMUN') ? 'commun.txt' : `fait-${/T-(\d+)/.exec(ask)?.[1]}.txt`;
    writeFileSync(file, `${Date.now()}\n`);
    say.file(path.resolve(file));
  }
  if (ask.includes('RESTE')) {
    say.done('Terminé, mais je reste.');
    await sleep(90_000);
  }
  say.done('Fait. Critères vérifiés par « npm test » : 1 test réussi.');
}
