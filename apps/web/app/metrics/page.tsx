import { later, tr } from '@atlas/shared';
import { MetricsView } from '@/components/atlas/metrics';
import { PageHeader } from '@/components/atlas/ui';
import { readLanguage, titled } from '@/lib/server-language';

export const generateMetadata = titled(later('Mesures'));
export default async function Page() {
  await readLanguage();
  return (
    <>
      <PageHeader title={tr('Mesures')} />
      <MetricsView />
    </>
  );
}
