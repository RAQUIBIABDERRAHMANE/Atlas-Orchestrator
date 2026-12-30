import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { capture, isSameProcess, listerPid, sleep, stopLeftovers, stopTree } from '../src/processes.js';
import { tempDir } from './helpers.js';

/** A program that starts a second one through a shell; the last one signs a file several times a second. */
function chain() {
  const dir = tempDir();
  const beat = path.join(dir, 'beat');
  writeFileSync(path.join(dir, 'last.cjs'), "const fs=require('fs');setInterval(()=>fs.writeFileSync('beat',String(Date.now())),50);setTimeout(()=>process.exit(),40000)");
  writeFileSync(path.join(dir, 'first.cjs'), "require('child_process').spawnSync('node last.cjs',{shell:true,stdio:'ignore'})");
  const silent = async () => {
    const seen = existsSync(beat) && readFileSync(beat, 'utf8');
    await sleep(1200);
    return (existsSync(beat) && readFileSync(beat, 'utf8')) === seen;
  };
  return { dir, beat, silent };
}

it('leaves nothing behind, whenever a program is stopped', async () => {
  const results = await Promise.all(
    [0, 60, 120, 180, 250, 350, 1500].map(async (delay) => {
      const c = chain();
      const startedAt = Date.now();
      const child = spawn(process.execPath, ['first.cjs'], { cwd: c.dir, stdio: 'ignore' });
      await sleep(delay);
      return [delay, await stopTree(child.pid!, startedAt), await c.silent()];
    }),
  );
  expect(results).toEqual([0, 60, 120, 180, 250, 350, 1500].map((d) => [d, true, true]));
});

it('stops everything on a timeout, and does not hang', async () => {
  const c = chain();
  const r = await capture({ command: process.execPath, args: ['first.cjs'] }, { cwd: c.dir, timeoutMs: 1500 });
  expect(r).toMatchObject({ problem: 'timeout', gone: true });
  expect(await c.silent()).toBe(true);
});

it.runIf(process.platform === 'win32')('still stops programs after Windows closed the one that lists them', async () => {
  expect(await isSameProcess(process.pid, Date.now() - process.uptime() * 1000)).toBe(true);
  const old = listerPid()!;
  process.kill(old, 'SIGKILL');
  await sleep(500);
  const c = chain();
  const startedAt = Date.now();
  const child = spawn(process.execPath, ['first.cjs'], { cwd: c.dir, stdio: 'ignore' });
  await sleep(1000);
  expect(await stopTree(child.pid!, startedAt)).toBe(true);
  expect(Date.now() - startedAt).toBeLessThan(15_000);
  expect(await c.silent()).toBe(true);
  expect(listerPid()).not.toBe(old);
});

it('stops what it can even when its time is already over', async () => {
  const c = chain();
  const startedAt = Date.now();
  const child = spawn(process.execPath, ['first.cjs'], { cwd: c.dir, stdio: 'ignore' });
  await sleep(1500);
  await stopTree(child.pid!, startedAt, 0);
  expect(await c.silent()).toBe(true);
});

it('leaves nothing behind when a program keeps starting others', async () => {
  const dir = tempDir();
  // Each one signs its own file while it lives.
  writeFileSync(path.join(dir, 'last.cjs'), "const fs=require('fs');const f='beat-'+process.pid;setInterval(()=>fs.writeFileSync(f,String(Date.now())),50);setTimeout(()=>process.exit(),40000)");
  writeFileSync(path.join(dir, 'first.cjs'), "const go=()=>require('child_process').spawn('node last.cjs',{shell:true,stdio:'ignore'});go();setInterval(go,120)");
  const startedAt = Date.now();
  const child = spawn(process.execPath, ['first.cjs'], { cwd: dir, stdio: 'ignore' });
  await sleep(700);
  expect(await stopTree(child.pid!, startedAt)).toBe(true);
  const beats = () => readdirSync(dir).filter((f) => f.startsWith('beat-')).map((f) => f + readFileSync(path.join(dir, f), 'utf8'));
  const seen = beats();
  await sleep(1500);
  expect(beats()).toEqual(seen);
});

it('after a crash, finds what a program started even when that program is gone', async () => {
  const c = chain();
  const startedAt = Date.now();
  // The shell of a command, as an agent or a preparation starts it.
  const child = spawn('node last.cjs', { shell: true, cwd: c.dir, stdio: 'ignore' });
  await expect.poll(() => existsSync(c.beat), { timeout: 15_000 }).toBe(true);
  child.kill('SIGKILL');
  expect(await c.silent()).toBe(false);
  expect(await stopLeftovers(child.pid!, startedAt)).toBe(true);
  expect(await c.silent()).toBe(true);
});

it('after a crash, leaves a stranger alone when it has the number of an old program', async () => {
  const c = chain();
  const startedAt = Date.now();
  const stranger = spawn(process.execPath, ['first.cjs'], { cwd: c.dir, stdio: 'ignore' });
  await expect.poll(() => existsSync(c.beat), { timeout: 15_000 }).toBe(true);
  expect(await stopLeftovers(stranger.pid!, startedAt - 60_000)).toBe(true);
  expect(await c.silent()).toBe(false);
  expect(await stopTree(stranger.pid!, startedAt)).toBe(true);
});
