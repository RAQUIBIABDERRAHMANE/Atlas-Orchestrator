'use client';
import { type Plan, type Task, TASK_STATUSES, type TaskStatus } from '@atlas/shared';
import { useDndContext } from '@dnd-kit/core';
import Link from 'next/link';
import { type ReactNode, useMemo } from 'react';
import { Kanban, KanbanBoard, KanbanColumn, KanbanColumnContent, KanbanItem, KanbanItemHandle, KanbanOverlay } from '@/components/reui/kanban';
import { TASK_STATUS } from '@/lib/labels';
import { cx } from '@/utils/cx';
import { StatusSelect } from './move';
import { TaskFacts } from './task-parts';

const CARD = 'rounded-2xl border border-border-button-default bg-background-primary-default p-3';
const idOf = (t: Task) => t.id;
const ignore = () => {};

/** Outlines the column under the pointer, where the card would land. */
function Target({ status, ids, children }: { status: TaskStatus; ids: string[]; children: ReactNode }) {
  const { active, over } = useDndContext();
  const here = !!active && !!over && !ids.includes(String(active.id)) && (over.id === status || ids.includes(String(over.id)));
  return (
    <div data-target={here || undefined} className={cx('flex flex-1 flex-col rounded-3xl p-3', here && 'ring-2 ring-inset ring-accent-500')}>
      {children}
    </div>
  );
}

/** Dragging is a shortcut: the status list on each card does the same with a keyboard or on a phone. */
export function Board({ plan, projectId, readOnly, onMove }: { plan: Plan; projectId: string; readOnly: boolean; onMove: (task: Task, to: TaskStatus) => void }) {
  const columns = useMemo(() => Object.fromEntries(TASK_STATUSES.map((s) => [s, plan.tasks.filter((t) => t.status === s)])) as Record<TaskStatus, Task[]>, [plan.tasks]);
  const name = (id: unknown) => {
    const task = plan.tasks.find((t) => t.id === id);
    return task ? `T-${task.number}` : '';
  };
  const column = (id: unknown) => TASK_STATUS[(id as string) in TASK_STATUS ? (id as TaskStatus) : (plan.tasks.find((t) => t.id === id)?.status ?? 'Backlog')].label;
  return (
    <Kanban
      value={columns}
      onValueChange={ignore}
      getItemValue={idOf}
      onMove={({ activeContainer, activeIndex, overContainer }) => {
        const task = columns[activeContainer as TaskStatus][activeIndex];
        if (task && activeContainer !== overContainer) onMove(task, overContainer as TaskStatus);
      }}
      accessibility={{
        screenReaderInstructions: { draggable: 'Utilise la liste « Statut » de la carte pour la déplacer.' },
        announcements: {
          onDragStart: ({ active }) => `${name(active.id)} soulevée.`,
          onDragOver: ({ active, over }) => over ? `${name(active.id)} au-dessus de ${column(over.id)}.` : undefined,
          onDragEnd: ({ active, over }) => over ? `${name(active.id)} déposée sur ${column(over.id)}.` : `${name(active.id)} reposée.`,
          onDragCancel: ({ active }) => `Déplacement de ${name(active.id)} annulé.`,
        },
      }}
    >
      <div className="overflow-x-auto pb-3">
        <KanbanBoard className="flex w-max items-stretch gap-3">
          {TASK_STATUSES.map((s) => (
            <KanbanColumn key={s} value={s} role="group" aria-label={TASK_STATUS[s].label} className="w-68 rounded-3xl bg-background-secondary-default">
              <Target status={s} ids={columns[s].map(idOf)}>
              <h3 className="mb-3 flex justify-between px-1 text-body-medium">
                {TASK_STATUS[s].label}
                <span className="tabular-nums text-text-secondary">{columns[s].length}</span>
              </h3>
              <KanbanColumnContent value={s} className="min-h-24 flex-1">
                {columns[s].map((t) => (
                  <KanbanItem key={t.id} value={t.id} disabled={readOnly} role="group" tabIndex={-1} aria-label={`T-${t.number} ${t.title}`} aria-roledescription={undefined} aria-describedby={undefined} className={readOnly ? `${CARD} opacity-100` : CARD}>
                    <KanbanItemHandle cursor={!readOnly}>
                      <Link href={`/projects/${projectId}/tasks/${t.id}`} draggable={false} className="block break-words rounded-sm text-body-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                        <span className="text-text-secondary">T-{t.number}</span> {t.title}
                      </Link>
                      <div className="mt-1">
                        <TaskFacts task={t} plan={plan} />
                      </div>
                    </KanbanItemHandle>
                    {!readOnly && <StatusSelect task={t} onMove={onMove} className="mt-3" />}
                  </KanbanItem>
                ))}
              </KanbanColumnContent>
              </Target>
            </KanbanColumn>
          ))}
        </KanbanBoard>
      </div>
      <KanbanOverlay>
        {({ value }) => {
          const t = plan.tasks.find((x) => x.id === value);
          return t && <div className={`${CARD} shadow-dropdown text-body-medium`}>{`T-${t.number} ${t.title}`}</div>;
        }}
      </KanbanOverlay>
    </Kanban>
  );
}
