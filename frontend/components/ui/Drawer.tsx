'use client';

import React, { useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import '@/styles/forma.css';
import { Icon } from './Icon';
import { useFmPortalContainer } from './portal';

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  side?: 'right' | 'left';
  children: React.ReactNode;
  footer?: React.ReactNode;
  trigger?: React.ReactNode;
  className?: string;
}

export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  side = 'right',
  children,
  footer,
  trigger,
  className = '',
}: DrawerProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const container = useFmPortalContainer(anchorRef);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <span ref={anchorRef} style={{ display: 'none' }} aria-hidden="true" />
      {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="fm-overlay" />
        <Dialog.Content className={`fm-drawer fm-drawer--${side} ${className}`.trim()} aria-modal="true">
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <Dialog.Title className="fm-display" style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                {title}
              </Dialog.Title>
              {description && (
                <Dialog.Description style={{ margin: '4px 0 0', color: 'var(--fm-muted)', fontSize: 13 }}>
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="fm-btn fm-btn--ghost fm-btn--icon"
                style={{ minHeight: 36, width: 36, flexShrink: 0 }}
              >
                <Icon name="close" size={16} />
              </button>
            </Dialog.Close>
          </div>
          <div style={{ flex: 1, minHeight: 0 }}>{children}</div>
          {footer && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
              {footer}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
