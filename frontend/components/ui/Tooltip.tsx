'use client';

import React, { useRef } from 'react';
import * as RadixTooltip from '@radix-ui/react-tooltip';
import '@/styles/forma.css';
import { useFmPortalContainer } from './portal';

export interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  delayDuration?: number;
  className?: string;
}

export function Tooltip({
  content,
  children,
  side = 'top',
  delayDuration = 300,
  className = '',
}: TooltipProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const container = useFmPortalContainer(anchorRef);

  return (
    <RadixTooltip.Provider delayDuration={delayDuration}>
      <RadixTooltip.Root>
        <span ref={anchorRef} style={{ display: 'none' }} aria-hidden="true" />
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal container={container}>
          <RadixTooltip.Content side={side} sideOffset={6} className={`fm-tooltip ${className}`.trim()}>
            {content}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
