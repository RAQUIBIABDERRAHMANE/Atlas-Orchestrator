import { expect, it, vi } from 'vitest';
import { zoneFor } from '../src/clock.js';
import { childEnv } from '../src/processes.js';

it('follows the hour of the PC when Node has older rules', () => {
  expect(zoneFor(60, 60)).toBeNull();
  expect(zoneFor(330, 300)).toBeNull(); // no name for half hours: left as it is
  for (const [pc, node] of [[0, 60], [60, 0], [-180, -120], [840, 780]] as const) {
    const at = new Intl.DateTimeFormat('en', { timeZone: zoneFor(pc, node)!, timeZoneName: 'longOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')!.value;
    const [, sign, h = '0'] = /GMT([+-])?(\d\d)?/.exec(at)!;
    expect(Number(h) * 60 * (sign === '-' ? -1 : 1)).toBe(pc);
  }
});

it('keeps that correction to itself', () => {
  vi.stubEnv('TZ', 'Etc/GMT');
  vi.stubEnv('ATLAS_CLOCK', 'corrected');
  expect(childEnv().TZ).toBeUndefined();
  vi.stubEnv('ATLAS_CLOCK', undefined);
  expect(childEnv().TZ).toBe('Etc/GMT'); // the owner's own choice
  vi.unstubAllEnvs();
});
