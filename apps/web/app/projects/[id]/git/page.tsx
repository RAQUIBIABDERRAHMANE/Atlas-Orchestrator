'use client';
import { useProject } from '@/components/atlas/project-context';
import { WorkspaceList } from '@/components/atlas/runtime/workspaces';

export default function Page() {
  return <WorkspaceList projectId={useProject().project.id} />;
}
