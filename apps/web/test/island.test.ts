import type { Attention, CommandRequest, ExecutionSummary } from '@atlas/shared';
import { describe, expect, it } from 'vitest';
import { commandKey, keyOf, newsOf, pillOf, viewOf } from '../lib/island';

const item = (kind: Attention['kind'], taskNumber: number, since = '1'): Attention => ({ kind, projectId: 'p', projectName: 'Démo', taskId: `t${taskNumber}`, taskNumber, executionId: null, title: 'Accueil', reason: 'r', advice: 'a', since, path: '/x' });
const command = (id: string) => ({ id, taskNumber: 1, command: 'npm test' }) as CommandRequest;
const quiet = { attention: [], commands: [], later: new Set<string>(), news: null, pointed: false };

describe('what the island shows', () => {
  it('stays small while the agents only work, or when work is ready to read', () => {
    expect(viewOf(quiet)).toEqual({ size: 'pill' });
    expect(viewOf({ ...quiet, attention: [item('review', 1), item('idle', 2), item('held', 3), item('prerequisite', 4)] })).toEqual({ size: 'pill' });
    expect(viewOf({ ...quiet, pointed: true })).toEqual({ size: 'list' });
  });
  it('opens for what needs the owner: a command first, one thing at a time, with the number of the others', () => {
    const attention = [item('command', 1), item('question', 2), item('blocked', 3), item('review', 4)];
    expect(viewOf({ ...quiet, attention, commands: [command('a')] })).toMatchObject({ size: 'command', request: { id: 'a' }, left: 2 });
    expect(viewOf({ ...quiet, attention, commands: [command('a')], later: new Set([commandKey(command('a'))]) })).toMatchObject({ size: 'item', item: { taskNumber: 2 }, left: 1 });
  });
  it('goes away when it is answered elsewhere, or put aside until something new comes', () => {
    const [old, fresh] = [item('blocked', 1, '1'), item('blocked', 1, '2')];
    expect(viewOf({ ...quiet, attention: [old], later: new Set([keyOf(old)]) })).toEqual({ size: 'pill' });
    expect(viewOf({ ...quiet, attention: [fresh], later: new Set([keyOf(old)]) })).toMatchObject({ size: 'item' });
  });
  it('tells once that work is ready', () => {
    expect(newsOf([], [item('review', 3)])).toEqual({ text: 'T-3 est prête à relire', path: '/x' });
    expect(newsOf([item('review', 3, '1')], [item('review', 3, '2')])).toBeNull();
    expect(newsOf([], [item('review', 3), item('review', 4)])).toEqual({ text: '2 tâches sont prêtes à relire', path: '/' });
    expect(newsOf([], [item('blocked', 3)])).toBeNull();
  });
  it('says the least in the small shape', () => {
    const work = [{ status: 'Running' }, { status: 'Preparing' }, { status: 'Queued' }] as ExecutionSummary[];
    expect(pillOf(work, [item('review', 1)], false)).toBe('2 agents · 1 à relire');
    expect(pillOf([], [item('idle', 1)], true)).toBe('En pause · 1 à traiter');
    expect(pillOf([], [], false)).toBe('Aucun agent actif');
  });
});
