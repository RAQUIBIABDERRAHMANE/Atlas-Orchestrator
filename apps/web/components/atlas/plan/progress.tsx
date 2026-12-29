import { progressOf, type Task } from '@atlas/shared';

/** The bar and the count it comes from. */
export function ProgressBar({ done, total, percent, label }: { done: number; total: number; percent: number; label: string }) {
  if (!total) return <p className="text-body-2-regular text-text-secondary">Aucune tâche à compter.</p>;
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap justify-between gap-x-3 text-body-2-regular tabular-nums">
        <span className="text-body-medium">{percent} %</span>
        <span className="text-text-secondary">
          {done} terminée{done > 1 ? 's' : ''} ÷ {total} tâche{total > 1 ? 's' : ''} non annulée{total > 1 ? 's' : ''}
        </span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-background-tertiary-default">
        <div className="h-full rounded-full bg-accent-500" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
export const Progress = ({ tasks, label }: { tasks: Task[]; label: string }) => <ProgressBar {...progressOf(tasks)} label={label} />;
