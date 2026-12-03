'use client';

import * as Dialog from '@radix-ui/react-dialog';
import '@/styles/forma.css';
import { Icon } from '@/components/ui/Icon';

export default function Modal({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
}) {
  return (
    <Dialog.Root
      open={Boolean(isOpen)}
      onOpenChange={(open) => {
        if (!open && onClose) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fm-overlay fixed inset-0 z-50 bg-[#0F1B2D]/60 backdrop-blur-sm" />
        <div className="fm-modal-positioner">
          <Dialog.Content
            aria-modal="true"
            className={`fm-modal w-full ${maxWidth} rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-2xl`}
            style={{ maxWidth: undefined }}
          >
            <div className="mb-4 flex items-center justify-between border-b border-[#E5E1D8] pb-3">
              {title ? (
                <Dialog.Title className="serif text-lg font-semibold text-[#0F1B2D]">
                  {title}
                </Dialog.Title>
              ) : (
                <Dialog.Title className="sr-only">Dialog</Dialog.Title>
              )}
              {onClose && (
                <Dialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Close dialog"
                    className="rounded-lg p-1.5 text-[#4A5568] hover:bg-[#FAF8F4] hover:text-ink"
                  >
                    <Icon name="close" size={18} />
                  </button>
                </Dialog.Close>
              )}
            </div>
            {children}
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
