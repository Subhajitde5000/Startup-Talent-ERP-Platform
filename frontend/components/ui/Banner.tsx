'use client';

import React from 'react';
import '@/styles/forma.css';
import { Icon } from './Icon';

export interface BannerProps {
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export function Banner({ children, action, className = '' }: BannerProps) {
  return (
    <div className={`fm-banner ${className}`.trim()} role="status">
      <Icon name="warning" size={18} />
      <div style={{ flex: '1 1 220px' }}>{children}</div>
      {action}
    </div>
  );
}
