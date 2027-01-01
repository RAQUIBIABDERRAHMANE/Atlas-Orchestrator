import { later } from '@atlas/shared';
import { Island } from '@/components/atlas/island';
import { titled } from '@/lib/server-language';

export const generateMetadata = titled(later('Île'));

/** Shown by the Windows application in a small window without a frame, above the others. */
export default function IslandPage() {
  return (
    <>
      <style>{'html,body{background:transparent!important;overflow:hidden}'}</style>
      <Island />
    </>
  );
}
