'use client';

import React, { useRef } from 'react';
import * as RadixDropdown from '@radix-ui/react-dropdown-menu';
import '@/styles/forma.css';
import { Icon } from './Icon';
import type { IconName } from '@/lib/icons';
import { useFmPortalContainer } from './portal';

export interface DropdownItem {
  id: string;
  label: string;
  icon?: IconName;
  onSelect?: () => void;
  disabled?: boolean;
  separatorBefore?: boolean;
}

export interface DropdownMenuProps {
  trigger: React.ReactNode;
  items: DropdownItem[];
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  className?: string;
}

export function DropdownMenu({
  trigger,
  items,
  align = 'end',
  sideOffset = 6,
  className = '',
}: DropdownMenuProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const container = useFmPortalContainer(anchorRef);

  return (
    <RadixDropdown.Root>
      <span ref={anchorRef} style={{ display: 'none' }} aria-hidden="true" />
      <RadixDropdown.Trigger asChild>{trigger}</RadixDropdown.Trigger>
      <RadixDropdown.Portal container={container}>
        <RadixDropdown.Content align={align} sideOffset={sideOffset} className={`fm-menu ${className}`.trim()}>
          {items.map((item) => (
            <React.Fragment key={item.id}>
              {item.separatorBefore && <RadixDropdown.Separator className="fm-menu__sep" />}
              <RadixDropdown.Item
                className="fm-menu__item"
                disabled={item.disabled}
                onSelect={item.onSelect}
              >
                {item.icon && <Icon name={item.icon} size={16} />}
                <span>{item.label}</span>
              </RadixDropdown.Item>
            </React.Fragment>
          ))}
        </RadixDropdown.Content>
      </RadixDropdown.Portal>
    </RadixDropdown.Root>
  );
}
