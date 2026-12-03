'use client';

import React from 'react';
import '@/styles/forma.css';

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}

export function Switch({ checked, onCheckedChange, label, disabled = false, className = '' }: SwitchProps) {
  return (
    <button
      type="button"
      className={`fm-switch ${className}`.trim()}
      aria-pressed={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
    >
      <span>{label}</span>
      <span className="fm-switch__track" aria-hidden="true" />
    </button>
  );
}
