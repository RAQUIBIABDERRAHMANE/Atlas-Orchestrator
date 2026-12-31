'use client';
import { IntegrationPanel } from '@/components/atlas/integration';
import { useProject } from '@/components/atlas/project-context';
import { WorkspaceList } from '@/components/atlas/runtime/workspaces';

export default function Page() {
  const { id } = useProject().project;
  return (
    <>
      <IntegrationPanel projectId={id} />
      <WorkspaceList projectId={id} />
    </>
  );
}
