import { tr } from '@atlas/shared';
import { RiArrowDownLine, RiArrowUpLine } from '@remixicon/react';
import { IconButton } from '@/components/atlas/icon-button';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf } from '@/lib/api';

export function ShiftButtons({ path, name, first, last, onMoved }: { path: string; name: string; first: boolean; last: boolean; onMoved: () => unknown }) {
  const shift = async (direction: 'up' | 'down') => {
    try {
      await api('POST', `${path}/shift`, { direction });
    } catch (e) {
      toast(tr('Déplacement impossible'), { status: 'error', description: messageOf(e) });
    }
    await onMoved();
  };
  return (
    <span className="flex">
      <IconButton label={tr`Monter ${name}`} icon={RiArrowUpLine} disabled={first} onClick={() => void shift('up')} />
      <IconButton label={tr`Descendre ${name}`} icon={RiArrowDownLine} disabled={last} onClick={() => void shift('down')} />
    </span>
  );
}
