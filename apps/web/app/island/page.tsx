import type { Metadata } from 'next';
import { Island } from '@/components/atlas/island';

export const metadata: Metadata = { title: 'Île' };

/** Shown by the Windows application in a small window without a frame, above the others. */
export default function IslandPage() {
  return (
    <>
      <style>{'html,body{background:transparent!important;overflow:hidden}'}</style>
      <Island />
    </>
  );
}
