'use client';

import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as RadixToast from '@radix-ui/react-toast';
import '@/styles/forma.css';
import { Icon } from './Icon';
import { useFmPortalContainer } from './portal';

export type ToastVariant = 'default' | 'warn';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant?: ToastVariant;
  duration?: number;
}

interface ToastContextValue {
  toast: (msg: Omit<ToastMessage, 'id'>) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastMessage[]>([]);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const container = useFmPortalContainer(anchorRef);

  const toast = useCallback((msg: Omit<ToastMessage, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setItems((prev) => [...prev, { ...msg, id }]);
  }, []);

  const remove = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      <span ref={anchorRef} style={{ display: 'none' }} aria-hidden="true" />
      <RadixToast.Provider swipeDirection="right" duration={5000}>
        {children}
        {items.map((item) => (
          <RadixToast.Root
            key={item.id}
            duration={item.duration ?? 5000}
            className={`fm-toast ${item.variant === 'warn' ? 'fm-toast--warn' : ''}`.trim()}
            role={item.variant === 'warn' ? 'alert' : 'status'}
            onOpenChange={(open) => {
              if (!open) remove(item.id);
            }}
          >
            <div>
              <RadixToast.Title style={{ fontWeight: 600, fontSize: 14 }}>
                {item.title}
              </RadixToast.Title>
              {item.description && (
                <RadixToast.Description style={{ fontSize: 13, color: 'var(--fm-muted)', marginTop: 2 }}>
                  {item.description}
                </RadixToast.Description>
              )}
            </div>
            <RadixToast.Close asChild>
              <button
                type="button"
                aria-label="Close"
                style={{ background: 'none', border: 0, padding: 4, cursor: 'pointer', color: 'inherit' }}
              >
                <Icon name="close" size={16} />
              </button>
            </RadixToast.Close>
          </RadixToast.Root>
        ))}
        {container
          ? createPortal(<RadixToast.Viewport className="fm-toast-viewport" />, container)
          : <RadixToast.Viewport className="fm-toast-viewport" />}
      </RadixToast.Provider>
    </ToastContext.Provider>
  );
}

export interface ToastProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  variant?: ToastVariant;
  duration?: number;
}

export function Toast({
  open,
  onOpenChange,
  title,
  description,
  variant = 'default',
  duration = 5000,
}: ToastProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const container = useFmPortalContainer(anchorRef);

  return (
    <RadixToast.Provider swipeDirection="right" duration={duration}>
      <span ref={anchorRef} style={{ display: 'none' }} aria-hidden="true" />
      <RadixToast.Root
        open={open}
        onOpenChange={onOpenChange}
        className={`fm-toast ${variant === 'warn' ? 'fm-toast--warn' : ''}`.trim()}
        role={variant === 'warn' ? 'alert' : 'status'}
      >
        <div>
          <RadixToast.Title style={{ fontWeight: 600, fontSize: 14 }}>{title}</RadixToast.Title>
          {description && (
            <RadixToast.Description style={{ fontSize: 13, color: 'var(--fm-muted)', marginTop: 2 }}>
              {description}
            </RadixToast.Description>
          )}
        </div>
        <RadixToast.Close asChild>
          <button
            type="button"
            aria-label="Close"
            style={{ background: 'none', border: 0, padding: 4, cursor: 'pointer', color: 'inherit' }}
          >
            <Icon name="close" size={16} />
          </button>
        </RadixToast.Close>
      </RadixToast.Root>
      {container
        ? createPortal(<RadixToast.Viewport className="fm-toast-viewport" />, container)
        : <RadixToast.Viewport className="fm-toast-viewport" />}
    </RadixToast.Provider>
  );
}
