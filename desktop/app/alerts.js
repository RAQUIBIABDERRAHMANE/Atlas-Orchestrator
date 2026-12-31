// What deserves an alert of Windows: only what is new since the last look.
const TITLES = {
  command: (a) => `T-${a.taskNumber} : l’agent attend ton accord`,
  review: (a) => `T-${a.taskNumber} est prête à relire`,
  blocked: (a) => `T-${a.taskNumber} est bloquée`,
  silent: (a) => `T-${a.taskNumber} : aucun signe de l’agent`,
  held: (a) => `${a.title} est en pause`,
};
/** The same thing keeps its key, even when its task changes a little. Each command is a new question. */
const keyOf = (a) => [a.kind, a.taskId ?? a.title, a.kind === 'command' ? `${a.executionId} ${a.since}` : ''].join('|');
/** Something that goes away for a moment and comes back is not news. */
const AGAIN_MS = 120_000;
const MOST = 3;

export class Alerts {
  seen = null;
  told = new Map();

  /** Call with everything that waits for the owner, and the tasks at work. The first look tells nothing. */
  look(attention, working = [], now = Date.now()) {
    // An agent took the task again: what comes out of it is news, however fast.
    for (const key of this.told.keys()) if (working.includes(key.split('|')[1])) this.told.delete(key);
    const items = attention.filter((a) => TITLES[a.kind]).map((a) => ({ ...a, key: keyOf(a) }));
    const fresh = this.seen ? items.filter((a) => !this.seen.has(a.key) && now - (this.told.get(a.key) ?? -Infinity) > AGAIN_MS) : [];
    this.seen = new Set(items.map((a) => a.key));
    for (const key of this.seen) this.told.set(key, now);
    for (const [key, at] of this.told) if (now - at > AGAIN_MS) this.told.delete(key);
    if (fresh.length > MOST) return [{ title: `${fresh.length} choses t’attendent dans Atlas`, body: fresh.map((a) => TITLES[a.kind](a)).join('\n').slice(0, 250), path: '/' }];
    return fresh.map((a) => ({ title: TITLES[a.kind](a), body: [a.taskNumber && `${a.projectName} · ${a.title}`, a.reason].filter(Boolean).join('\n').slice(0, 250), path: a.path }));
  }
}
