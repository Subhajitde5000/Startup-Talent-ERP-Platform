'use client';

import React from 'react';
import '@/styles/forma.css';

export interface SpinnerProps {
  size?: number;
  label?: string;
  className?: string;
}

export function Spinner({ size = 16, label = 'Loading', className = '' }: SpinnerProps) {
  return (
    <span
      className={`fm-spinner ${className}`.trim()}
      style={{ width: size, height: size }}
      role="status"
      aria-label={label}
    />
  );
}
