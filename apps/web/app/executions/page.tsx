import type { Metadata } from 'next';
import { ExecutionList } from '@/components/atlas/runtime/list';
import { PauseControl } from '@/components/atlas/runtime/pause';
import { PageHeader } from '@/components/atlas/ui';

export const metadata: Metadata = { title: 'Exécutions' };
export default function Page() {
  return (
    <>
      <PageHeader title="Exécutions" />
      <PauseControl projectId={null} />
      <ExecutionList />
    </>
  );
}
