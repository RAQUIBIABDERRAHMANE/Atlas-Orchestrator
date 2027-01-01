import { later, tr } from '@atlas/shared';
import { ExecutionList } from '@/components/atlas/runtime/list';
import { PauseControl } from '@/components/atlas/runtime/pause';
import { PageHeader } from '@/components/atlas/ui';
import { readLanguage, titled } from '@/lib/server-language';

export const generateMetadata = titled(later('Exécutions'));
export default async function Page() {
  await readLanguage();
  return (
    <>
      <PageHeader title={tr('Exécutions')} />
      <PauseControl projectId={null} />
      <ExecutionList />
    </>
  );
}
