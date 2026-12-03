'use client';

import React from 'react';
import '@/styles/forma.css';

export interface FilterChipOption {
  value: string;
  label: string;
  count?: number;
}

export interface FilterChipsProps {
  options: FilterChipOption[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function FilterChips({ options, value, onChange, ariaLabel = 'Filters', className = '' }: FilterChipsProps) {
  return (
    <div className={`fm-chips ${className}`.trim()} role="group" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            className="fm-chip"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
          >
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span style={{ opacity: 0.75 }}>{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
