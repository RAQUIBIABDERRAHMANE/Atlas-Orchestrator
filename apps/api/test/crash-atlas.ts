// Atlas in a program of its own, that dies on the spot when it reaches one moment. Started by crash.test.ts.
import type { AddressInfo } from 'node:net';
import { StatementSync } from 'node:sqlite';
import { launch } from './real-app.js';

const [, , file, worktrees, moment, statement, nth] = process.argv as string[];
/** As a power cut or the Task Manager would: nothing is closed, and what Atlas started goes on. */
const die = () => {
  process.kill(process.pid, 'SIGKILL');
  // Windows ends it a little later.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
};
if (statement) {
  const wanted = new RegExp(statement);
  let left = Number(nth);
  const run = StatementSync.prototype.run;
  StatementSync.prototype.run = function (this: StatementSync, ...values: Parameters<typeof run>) {
    const now = wanted.test(this.sourceSQL) && --left === 0;
    if (now && moment === 'before') die();
    const result = run.apply(this, values);
    if (now) die();
    return result;
  } as typeof run;
}
const app = await launch(file!, worktrees!);
console.log(`PORT ${(app.getHttpServer().address() as AddressInfo).port}`);
