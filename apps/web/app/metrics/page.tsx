import type { Metadata } from 'next';
import { MetricsView } from '@/components/atlas/metrics';
import { PageHeader } from '@/components/atlas/ui';

export const metadata: Metadata = { title: 'Mesures' };
export default function Page() {
  return (
    <>
      <PageHeader title="Mesures" />
      <MetricsView />
    </>
  );
}
