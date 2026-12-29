import type { Metadata } from 'next';
import { AgentList } from '@/components/atlas/runtime/agents';
import { PageHeader } from '@/components/atlas/ui';

export const metadata: Metadata = { title: 'Agents' };
export default function Page() {
  return (
    <>
      <PageHeader title="Agents" />
      <AgentList />
    </>
  );
}
