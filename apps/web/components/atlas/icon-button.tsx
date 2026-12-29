import type { ComponentProps } from 'react';
import { Button } from '@/components/base/buttons/button';

/** Small action repeated on many rows: no background until it is used. */
export function IconButton({ label, icon, disabled, onClick }: { label: string; icon: ComponentProps<typeof Button>['leadingIcon']; disabled?: boolean; onClick: () => void }) {
  return <Button variant="ghost" size="xs" iconOnly aria-label={label} title={label} leadingIcon={icon} disabled={disabled} onClick={onClick} className="bg-transparent text-text-secondary hover:bg-background-primary-hover disabled:bg-transparent disabled:text-text-secondary disabled:opacity-40" />;
}
