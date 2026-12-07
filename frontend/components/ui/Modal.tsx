'use client';

import React, { useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import '@/styles/forma.css';
import { Icon } from './Icon';
import { useFmPortalContainer } from './portal';

export interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  trigger?: React.ReactNode;
  className?: string;
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  trigger,
  className = '',
}: ModalProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const container = useFmPortalContainer(anchorRef);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <span ref={anchorRef} style={{ display: 'none' }} aria-hidden="true" />
      {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="fm-overlay" />
        <div className="fm-modal-positioner">
          <Dialog.Content className={`fm-modal ${className}`.trim()} aria-modal="true">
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
            <div style={{ marginTop: 16 }}>{children}</div>
            {footer && (
              <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                {footer}
              </div>
            )}
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
