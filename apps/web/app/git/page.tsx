import { later, tr } from '@atlas/shared';
import { WorkspaceList } from '@/components/atlas/runtime/workspaces';
import { PageHeader } from '@/components/atlas/ui';
import { readLanguage, titled } from '@/lib/server-language';

export const generateMetadata = titled(later('Git et espaces'));
export default async function Page() {
  await readLanguage();
  return (
    <>
      <PageHeader title={tr('Git et espaces')} />
      <WorkspaceList />
    </>
  );
}
