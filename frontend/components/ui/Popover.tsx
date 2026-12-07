'use client';

import React, { useRef } from 'react';
import * as RadixPopover from '@radix-ui/react-popover';
import '@/styles/forma.css';
import { useFmPortalContainer } from './portal';

export interface PopoverProps {
  trigger: React.ReactNode;
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  className?: string;
}

export function Popover({
  trigger,
  children,
  open,
  onOpenChange,
  align = 'center',
  sideOffset = 8,
  className = '',
}: PopoverProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const container = useFmPortalContainer(anchorRef);

  return (
    <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
      <span ref={anchorRef} style={{ display: 'none' }} aria-hidden="true" />
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal container={container}>
        <RadixPopover.Content align={align} sideOffset={sideOffset} className={`fm-popover ${className}`.trim()}>
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
