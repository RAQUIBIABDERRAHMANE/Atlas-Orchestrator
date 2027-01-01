'use client';
import { type ReviewState, tr } from '@atlas/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useProject } from '@/components/atlas/project-context';
import { ReviewBody } from '@/components/atlas/review/body';
import { Loaded } from '@/components/atlas/ui';
import { useApi } from '@/lib/api';
import { useLive } from '@/lib/live';

export default function ReviewPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const { project } = useProject();
  const review = useApi<ReviewState>(`/tasks/${encodeURIComponent(taskId)}/review`);
  useLive(review.reload);
  const taskUrl = `/projects/${project.id}/tasks/${taskId}`;
  return (
    <>
      <p className="mb-3">
        <Link href={taskUrl} className="rounded-sm text-body-medium text-text-secondary outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring">
          {tr('← La tâche')}
        </Link>
      </p>
      <Loaded {...review}>
        {(s) => <ReviewBody state={s} reload={review.reload} onDecided={review.setData} />}
      </Loaded>
    </>
  );
}
