'use client';

import React from 'react';
import '@/styles/forma.css';
import { Icon } from './Icon';

export interface SearchPillProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string;
}

export function SearchPill({ label = 'Search', placeholder = 'Search…', className = '', ...props }: SearchPillProps) {
  return (
    <label className={`fm-search ${className}`.trim()}>
      <Icon name="search" size={16} />
      <span className="fm-sr-only">{label}</span>
      <input type="search" placeholder={placeholder} aria-label={label} {...props} />
    </label>
  );
}
