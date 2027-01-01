import { later, tr } from '@atlas/shared';
import { AgentList } from '@/components/atlas/runtime/agents';
import { PageHeader } from '@/components/atlas/ui';
import { readLanguage, titled } from '@/lib/server-language';

export const generateMetadata = titled(later('Agents'));
export default async function Page() {
  await readLanguage();
  return (
    <>
      <PageHeader title={tr('Agents')} />
      <AgentList />
    </>
  );
}
