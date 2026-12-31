import { existsSync, lstatSync } from 'node:fs';
import { mkdir, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import { git, type Place } from './git.js';
import { placeOf } from './workspaces.js';

/** Git leaves out a folder that ignores itself: nothing of it can end up in the project, and the repository's settings stay as they are. */
const MARK = '# Atlas prête ce dossier aux agents pendant leur travail, puis le retire.\n*\n';
type Copy = { gitDir: string; path: string };

/** A folder lent to an agent in its working copy, for the time of a session. */
export class Lending {
  private readonly logger = new Logger('Lending');
  constructor(readonly folder: string) {}

  /** The project has a folder of that name: Atlas leaves it alone. Git answers, never the files an agent could have changed. */
  async taken(w: Copy, commit?: string): Promise<boolean> {
    const place: Place = placeOf(w);
    return (await git(place, commit ? ['ls-tree', '--name-only', commit, '--', this.folder] : ['ls-files', '--', this.folder])).trim() !== '';
  }

  /** A fresh copy each time: an agent may have changed the last one. */
  async lend(w: Copy, files: Iterable<readonly [path: string, content: Uint8Array | string]>, signal?: AbortSignal) {
    await this.takeBack(w.path);
    const place = path.join(w.path, this.folder);
    await mkdir(place);
    await writeFile(path.join(place, '.gitignore'), MARK);
    const all = [...files].map(([name, content]) => [path.join(place, name), content] as const);
    for (const inner of new Set(all.map(([file]) => path.dirname(file)))) await mkdir(inner, { recursive: true });
    for (let i = 0; i < all.length && !signal?.aborted; i += 50) await Promise.all(all.slice(i, i + 50).map(([file, content]) => writeFile(file, content)));
  }

  /** Only for a folder that Atlas lent. Its links go, never what they lead to. */
  async takeBack(copy: string) {
    const place = path.join(copy, this.folder);
    const s = lstatSync(place, { throwIfNoEntry: false });
    if (!s) return;
    if (s.isSymbolicLink()) return unlink(place);
    try {
      await rm(place, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      // A program still holds a file. The next session starts by removing it; until then, Git must keep leaving it out.
      this.logger.error(error);
      await writeFile(path.join(place, '.gitignore'), MARK).catch(() => {});
    }
  }

  /** After a crash: `commit` is where the attempt started. */
  async clear(w: Copy, commit: string | null) {
    if (commit && existsSync(path.join(w.path, this.folder)) && !(await this.taken(w, commit))) await this.takeBack(w.path);
  }
}
