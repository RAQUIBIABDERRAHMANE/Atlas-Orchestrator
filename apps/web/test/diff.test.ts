import { expect, it } from 'vitest';
import { compareLines, onlyChanges } from '../lib/diff';

const show = (a: string, b: string) => onlyChanges(compareLines(a, b)).map((c) => (c ? { add: '+', del: '-', same: ' ' }[c.kind] + c.text : '…'));

it('shows changed lines with one line around them', () => {
  expect(show('a\nb\nc\nd\ne\nf\ng\nh', 'a\nB\nc\nd\ne\nf\ng\nh\ni')).toEqual([' a', '-b', '+B', ' c', '…', ' h', '+i']);
  expect(show('même', 'même\r')).toEqual([]);
  expect(show('', 'x')).toEqual(['+x']);
});

it('finds a moved start and copes with very long texts', () => {
  expect(show('un\ndeux\ntrois', 'zéro\nun\ntrois')).toEqual(['+zéro', ' un', '-deux', ' trois']);
  const long = (p: string) => Array.from({ length: 3000 }, (_, i) => p + i).join('\n');
  expect(compareLines(long('a'), long('b'))).toHaveLength(6000);
});
