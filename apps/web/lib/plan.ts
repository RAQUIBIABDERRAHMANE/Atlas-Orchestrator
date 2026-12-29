import type { Plan } from '@atlas/shared';

/** Tasks in the order of their epics; those without an epic come last. */
export const groupByEpic = ({ epics, tasks }: Plan) => [
  ...epics.map((epic) => ({ epic, tasks: tasks.filter((t) => t.epicId === epic.id) })),
  { epic: null, tasks: tasks.filter((t) => !t.epicId) },
];

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
