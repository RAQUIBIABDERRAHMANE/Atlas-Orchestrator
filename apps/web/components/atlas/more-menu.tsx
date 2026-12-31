'use client';
import { RiArrowDownSLine } from '@remixicon/react';
import { useRouter } from 'next/navigation';
import { Button, Menu, MenuItem, MenuTrigger, Popover, RouterProvider } from 'react-aria-components';
import { MENU_ITEM, MENU_ITEM_ACTIVE, MENU_ITEM_COMPACT, MENU_ITEMS_CONTAINER, MENU_POPOVER_COMPACT, MENU_POPOVER_SURFACE } from '@/components/base/dropdown/menu-styles';
import { cx } from '@/utils/cx';

/** Pages that do not need a tab of their own. */
export function MoreMenu({ label, items }: { label: string; items: { href: string; label: string; current: boolean }[] }) {
  const router = useRouter();
  return (
    <MenuTrigger>
      <Button className="flex cursor-pointer items-center gap-1 whitespace-nowrap px-3 py-2.5 text-body-medium text-text-secondary outline-none transition-colors duration-150 hover:text-text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus-ring aria-expanded:text-text-primary">
        {label}
        <RiArrowDownSLine className="size-4" aria-hidden />
      </Button>
      <Popover offset={4} placement="bottom start" className={cx(MENU_POPOVER_SURFACE, MENU_POPOVER_COMPACT, 'min-w-44')}>
        <RouterProvider navigate={(href) => router.push(href)}>
          <Menu className={MENU_ITEMS_CONTAINER}>
            {items.map((i) => (
              <MenuItem key={i.href} href={i.href} className={({ isFocused }) => cx(MENU_ITEM, MENU_ITEM_COMPACT, 'text-body-medium', i.current && 'text-accent-500', isFocused && MENU_ITEM_ACTIVE)}>
                {i.label}
              </MenuItem>
            ))}
          </Menu>
        </RouterProvider>
      </Popover>
    </MenuTrigger>
  );
}
