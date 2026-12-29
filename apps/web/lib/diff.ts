export interface Change {
  kind: 'add' | 'del' | 'same';
  text: string;
}

/** Longest texts compared line by line; beyond, everything counts as changed. */
const LIMIT = 4_000_000;

/** What changed between two texts, line by line. */
export function compareLines(before: string, after: string): Change[] {
  const [a, b] = [before.replace(/\r/g, '').split('\n'), after.replace(/\r/g, '').split('\n')];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const same = (lines: string[]): Change[] => lines.map((text) => ({ kind: 'same', text }));
  const middle: Change[] = [];
  let [i, j] = [0, 0];
  if (x.length * y.length <= LIMIT) {
    // Length of the longest common part of what follows (i, j).
    const w = y.length + 1;
    const longest = new Uint32Array((x.length + 1) * w);
    for (let m = x.length - 1; m >= 0; m--) for (let n = y.length - 1; n >= 0; n--) longest[m * w + n] = x[m] === y[n] ? longest[(m + 1) * w + n + 1]! + 1 : Math.max(longest[(m + 1) * w + n]!, longest[m * w + n + 1]!);
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) {
        middle.push({ kind: 'same', text: x[i++]! });
        j++;
      } else if (longest[(i + 1) * w + j]! >= longest[i * w + j + 1]!) middle.push({ kind: 'del', text: x[i++]! });
      else middle.push({ kind: 'add', text: y[j++]! });
    }
  }
  while (i < x.length) middle.push({ kind: 'del', text: x[i++]! });
  while (j < y.length) middle.push({ kind: 'add', text: y[j++]! });
  return [...same(a.slice(0, start)), ...middle, ...same(a.slice(a.length - end))];
}

/** The changed lines with one line around them; null marks what is left out. */
export function onlyChanges(all: Change[]): (Change | null)[] {
  const lines = all.filter((c) => c.kind === 'same' || c.text.trim());
  const near = (i: number) => [i - 1, i, i + 1].some((k) => lines[k] && lines[k].kind !== 'same');
  const kept: (Change | null)[] = [];
  lines.forEach((c, i) => {
    if (near(i)) kept.push(c);
    else if (kept.length && kept.at(-1) !== null) kept.push(null);
  });
  if (kept.at(-1) === null) kept.pop();
  return kept;
}
