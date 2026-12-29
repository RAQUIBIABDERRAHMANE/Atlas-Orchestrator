import type { Metadata } from 'next';
import { WorkspaceList } from '@/components/atlas/runtime/workspaces';
import { PageHeader } from '@/components/atlas/ui';

export const metadata: Metadata = { title: 'Git et espaces' };
export default function Page() {
  return (
    <>
      <PageHeader title="Git et espaces" />
      <WorkspaceList />
    </>
  );
}
