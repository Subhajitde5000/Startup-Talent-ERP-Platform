'use client';

import React from 'react';
import '@/styles/forma.css';

export type CardVariant = 'default' | 'lg' | 'hero' | 'soft' | 'warn';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
}

const VARIANT_CLASS: Record<CardVariant, string> = {
  default: 'fm-card',
  lg: 'fm-card fm-card--lg',
  hero: 'fm-card fm-card--hero',
  soft: 'fm-card fm-card--soft',
  warn: 'fm-card fm-card--warn',
};

export function Card({ variant = 'default', className = '', children, ...props }: CardProps) {
  return (
    <div className={`${VARIANT_CLASS[variant]} ${className}`.trim()} {...props}>
      {children}
    </div>
  );
}
