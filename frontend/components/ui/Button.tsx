'use client';

import React from 'react';
import '@/styles/forma.css';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'dark' | 'light' | 'ghost' | 'sm';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  iconOnly?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'primary', loading = false, iconOnly = false, disabled, children, className = '', type = 'button', ...props }, ref) => {
    const variantClass = `fm-btn--${variant}`;
    const iconClass = iconOnly ? 'fm-btn--icon' : '';
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={`fm-btn ${variantClass} ${iconClass} ${className}`.trim()}
        {...props}
      >
        {loading && <Spinner size={14} label="Loading" />}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';
