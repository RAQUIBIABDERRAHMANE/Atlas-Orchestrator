'use client';
import { type Plan, type Task, TASK_STATUSES, type TaskStatus, tr } from '@atlas/shared';
import { useDndContext } from '@dnd-kit/core';
import { motion } from 'motion/react';
import Link from 'next/link';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Kanban, KanbanBoard, KanbanColumn, KanbanColumnContent, KanbanItem, KanbanItemHandle, KanbanOverlay } from '@/components/reui/kanban';
import { TASK_STATUS } from '@/lib/labels';
import { REFLOW } from '@/lib/motion';
import { cx } from '@/utils/cx';
import { type Ahead, StatusSelect } from './move';
import { TaskFacts } from './task-parts';

const CARD = 'rounded-2xl border border-border-button-default bg-background-primary-default p-3.5 shadow-raised';
/** One color per step, the same as its label elsewhere. */
const DOT: Record<TaskStatus, string> = { Backlog: 'bg-slate-400', Todo: 'bg-purple-500', Ready: 'bg-cyan-500', 'In Progress': 'bg-blue-500', Blocked: 'bg-rose-500', 'In Review': 'bg-amber-400', Testing: 'bg-orange-500', Done: 'bg-lime-500', Cancelled: 'bg-slate-300' };
const idOf = (t: Task) => t.id;
const ignore = () => {};

/** Outlines the column under the pointer, where the card would land. */
function Target({ status, ids, children }: { status: TaskStatus; ids: string[]; children: ReactNode }) {
  const { active, over } = useDndContext();
  const here = !!active && !!over && !ids.includes(String(active.id)) && (over.id === status || ids.includes(String(over.id)));
  return (
    <div data-target={here || undefined} className={cx('flex flex-1 flex-col rounded-3xl p-3 ring-2 ring-inset ring-transparent transition-shadow duration-150', here && 'ring-accent-500')}>
      {children}
    </div>
  );
}

/**
 * Dragging is a shortcut: the status list on each card does the same with a keyboard or on a phone. A card that changes
 * column by itself, because an agent moved on, glides there: that is how the owner sees where it went.
 */
export function Board({ plan, projectId, readOnly, ahead, onMove }: { plan: Plan; projectId: string; readOnly: boolean; ahead: Ahead | null; onMove: (task: Task, to: TaskStatus) => void }) {
  const columns = useMemo(() => Object.fromEntries(TASK_STATUSES.map((s) => [s, plan.tasks.filter((t) => (t.id === ahead?.id ? ahead.to : t.status) === s)])) as Record<TaskStatus, Task[]>, [plan.tasks, ahead]);
  // The pointer already carried this card to its column: it must not make the trip again.
  const [dropped, setDropped] = useState<string | null>(null);
  useEffect(() => {
    if (!dropped) return;
    const timer = setTimeout(() => setDropped(null), 1000);
    return () => clearTimeout(timer);
  }, [dropped]);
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
        if (!task || activeContainer === overContainer) return;
        setDropped(task.id);
        onMove(task, overContainer as TaskStatus);
      }}
      accessibility={{
        screenReaderInstructions: { draggable: tr('Utilise la liste « Statut » de la carte pour la déplacer.') },
        announcements: {
          onDragStart: ({ active }) => tr`${name(active.id)} soulevée.`,
          onDragOver: ({ active, over }) => over ? tr`${name(active.id)} au-dessus de ${column(over.id)}.` : undefined,
          onDragEnd: ({ active, over }) => over ? tr`${name(active.id)} déposée sur ${column(over.id)}.` : tr`${name(active.id)} reposée.`,
          onDragCancel: ({ active }) => tr`Déplacement de ${name(active.id)} annulé.`,
        },
      }}
    >
      <motion.div layoutScroll className="overflow-x-auto pb-3">
        <KanbanBoard className="flex w-max items-stretch gap-3">
          {TASK_STATUSES.map((s) => (
            <KanbanColumn key={s} value={s} role="group" aria-label={TASK_STATUS[s].label} className={cx('rounded-3xl bg-background-secondary-default', columns[s].length ? 'w-72' : 'w-44')}>
              <Target status={s} ids={columns[s].map(idOf)}>
              <h3 className="mb-3 flex items-center gap-2 px-1.5 pt-0.5 text-body-medium">
                <span aria-hidden className={cx('size-2 rounded-full', DOT[s])} />
                <span className="flex-1">{TASK_STATUS[s].label}</span>
                <span className="text-caption-1-medium tabular-nums text-text-secondary">{columns[s].length}</span>
              </h3>
              <KanbanColumnContent value={s} className="min-h-24 flex-1">
                {columns[s].map((t, i) => (
                  <KanbanItem key={t.id} value={t.id} disabled={readOnly} role="group" tabIndex={-1} aria-label={`T-${t.number} ${t.title}`} aria-roledescription={undefined} aria-describedby={undefined} className={readOnly ? 'opacity-100' : undefined}>
                    {/* The drag moves the item around it; this moves the card inside. */}
                    <motion.div layout="position" layoutId={`card-${t.id}`} layoutDependency={`${s} ${i}`} transition={dropped === t.id ? { duration: 0 } : REFLOW} className={CARD}>
                    <KanbanItemHandle cursor={!readOnly}>
                      <Link href={`/projects/${projectId}/tasks/${t.id}`} draggable={false} className="block break-words rounded-sm text-body-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                        <span className="text-text-secondary">T-{t.number}</span> {t.title}
                      </Link>
                      <div className="mt-1">
                        <TaskFacts task={t} plan={plan} />
                      </div>
                    </KanbanItemHandle>
                    {!readOnly && <StatusSelect task={t} onMove={onMove} className="mt-3" />}
                    </motion.div>
                  </KanbanItem>
                ))}
              </KanbanColumnContent>
              </Target>
            </KanbanColumn>
          ))}
        </KanbanBoard>
      </motion.div>
      <KanbanOverlay>
        {({ value }) => {
          const t = plan.tasks.find((x) => x.id === value);
          return t && <div className={`${CARD} shadow-dropdown text-body-medium`}>{`T-${t.number} ${t.title}`}</div>;
        }}
      </KanbanOverlay>
    </Kanban>
  );
}
