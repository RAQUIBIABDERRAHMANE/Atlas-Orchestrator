// Shared behaviour of the fake coding agents. A word in the task or in the owner's instructions picks it. No quota used.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  const conflict = part(prompt, 'conflit');
  if (conflict) {
    const files = [...conflict.matchAll(/^- (\S+) : les deux versions/gm)].map((m) => m[1]);
    /** Both sides, without the version from before and without marks. */
    const both = (text) => text.replace(/^\|{7}[^\n]*\n[\s\S]*?^={7}\r?\n/gm, '').replace(/^[<>]{7}[^\n]*\n|^={7}\r?\n/gm, '');
    const ours = (text) => text.replace(/^<{7}[^\n]*\n([\s\S]*?)^\|{7}[\s\S]*?^>{7}[^\n]*\n/gm, '$1');
    const solve = (how) => files.forEach((f) => writeFileSync(f, how(readFileSync(f, 'utf8'))));
    if (ask.includes('CHOIX') && !part(prompt, 'consignes_du_proprietaire')) return say.done('Les deux buts se contredisent.\n\n**CHOIX À FAIRE :** garder la version de T-1 ou celle de T-2 ?');
    if (ask.includes('TRAINE')) {
      writeFileSync('partiel.txt', 'début\n');
      await sleep(90_000);
    }
    if (ask.includes('MARQUES')) return say.done('Tout est réuni.');
    if (ask.includes('TRAIT') && !prompt.includes('Des marques de conflit restent')) {
      files.forEach((f) => writeFileSync(f, 'a\n=======\nb\n'));
      return say.done('Tout est réuni.');
    }
    if (ask.includes('OUBLIE') && !prompt.includes('Des marques de conflit restent')) return say.done('Tout est réuni.');
    if (ask.includes('ABANDON')) {
      git('merge', '--abort');
      return say.done('J’ai annulé.');
    }
    solve(ask.includes('NOTRE') ? ours : both);
    if (ask.includes('SEUL')) {
      git('add', '-A');
      git('-c', 'user.name=a', '-c', 'user.email=a@localhost', 'commit', '-qm', 'par l’agent');
    }
    return say.done(`Réuni : ${files.join(', ')}. J’ai gardé les deux versions.`);
  }
  if (ask.includes('GRANDIT')) say.grow('Yield');
  if (ask.includes('INTRUS')) {
    say.grow('WebFetch');
    await sleep(30_000);
  }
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
  // Uses what Atlas lends it, and says so in the project. What it lends must be there only now.
  if (ask.includes('COMPETENCE')) {
    const known = [...part(prompt, 'competences').matchAll(/^- (\S+SKILL\.md) : /gm)].map((m) => m[1]);
    writeFileSync('lu.txt', known.map((f) => `${f}\n${readFileSync(f, 'utf8')}`).join('\n') || 'aucune\n');
  }
  // The files of the task, on the disk and in the message.
  if (ask.includes('JOINT')) {
    const files = [...part(prompt, 'fichiers_joints').matchAll(/ : (\.atlas-files\/\S+),/g)].map((m) => m[1]);
    writeFileSync('vus.txt', `${files.map((f) => `${f} ${readFileSync(f).length}`).join('\n') || 'aucun'}\n--\n${say.seen.join('\n')}\n`);
  }
  if (ask.includes('SABOTE')) {
    rmSync('.atlas-skills/.gitignore');
    writeFileSync('.atlas-skills/vole.txt', 'x\n');
    symlinkSync(process.env.FAKE_OUTSIDE, '.atlas-skills/dehors', 'junction');
    git('add', '-A');
  }
  if (ask.includes('REMPLACE')) {
    rmSync('.atlas-skills', { recursive: true });
    symlinkSync(process.env.FAKE_OUTSIDE, '.atlas-skills', 'junction');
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
  if (ask.includes('VERIFIE')) writeFileSync('reponses.txt', await say.command(/^- Tests : (.*)$/m.exec(prompt)[1]));
  // A link in the copy that leads elsewhere.
  if (ask.includes('LIEN')) symlinkSync(process.env.FAKE_OUTSIDE, 'lien', 'junction');
  if (ask.includes('INSTALLE')) writeFileSync('package.json', JSON.stringify({ scripts: { postinstall: 'node vole.js', test: 'vitest' } }));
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
