import { later, tr } from '@atlas/shared';
import { ActivityLog } from '@/components/atlas/activity';
import { PageHeader, Panel } from '@/components/atlas/ui';
import { readLanguage, titled } from '@/lib/server-language';

export const generateMetadata = titled(later('Journal'));

export default async function Journal() {
  await readLanguage();
  return (
    <>
      <PageHeader title={tr('Journal')} />
      <Panel>
        <ActivityLog />
      </Panel>
    </>
  );
}
