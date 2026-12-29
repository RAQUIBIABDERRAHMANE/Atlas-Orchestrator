'use client';
import { MetricsView } from '@/components/atlas/metrics';
import { useProject } from '@/components/atlas/project-context';

export default function Page() {
  return <MetricsView projectId={useProject().project.id} />;
}
