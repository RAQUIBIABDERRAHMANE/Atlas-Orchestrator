'use client';
import { useProject } from '@/components/atlas/project-context';
import { ExecutionList } from '@/components/atlas/runtime/list';
import { PauseControl } from '@/components/atlas/runtime/pause';

export default function Page() {
  const { project } = useProject();
  return (
    <>
      <PauseControl projectId={project.id} />
      <ExecutionList projectId={project.id} />
    </>
  );
}
