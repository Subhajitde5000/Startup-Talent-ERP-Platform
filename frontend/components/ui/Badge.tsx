'use client';

import React from 'react';
import '@/styles/forma.css';

export type BadgeVariant = 'soft' | 'warn' | 'neutral';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const VARIANT_CLASS: Record<BadgeVariant, string> = {
  soft: 'fm-badge',
  warn: 'fm-badge fm-badge--warn',
  neutral: 'fm-badge fm-badge--neutral',
};

export function Badge({ variant = 'soft', className = '', children, ...props }: BadgeProps) {
  return (
    <span className={`${VARIANT_CLASS[variant]} ${className}`.trim()} {...props}>
      {children}
    </span>
  );
}
