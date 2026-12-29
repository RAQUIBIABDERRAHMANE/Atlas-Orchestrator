import type { Metadata } from 'next';
import { ActivityLog } from '@/components/atlas/activity';
import { PageHeader, Panel } from '@/components/atlas/ui';

export const metadata: Metadata = { title: 'Journal' };

export default function Journal() {
  return (
    <>
      <PageHeader title="Journal" />
      <Panel>
        <ActivityLog />
      </Panel>
    </>
  );
}
