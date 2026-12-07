'use client';

import React from 'react';
import Link from 'next/link';
import '@/styles/forma.css';
import { Icon } from './Icon';

export interface ChecklistRowProps {
  label: string;
  done?: boolean;
  onToggle?: () => void;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
  className?: string;
}

export function ChecklistRow({
  label,
  done = false,
  onToggle,
  actionLabel,
  actionHref,
  onAction,
  className = '',
}: ChecklistRowProps) {
  return (
    <div className={`fm-check ${done ? 'fm-check--done' : ''} ${className}`.trim()}>
      {onToggle ? (
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={done}
          aria-label={label}
          className="fm-check__box"
          style={{ background: done ? 'var(--fm-green)' : 'transparent', cursor: 'pointer', padding: 0 }}
        >
          {done && <Icon name="done" size={14} />}
        </button>
      ) : (
        <span className="fm-check__box" aria-hidden="true">
          {done && <Icon name="done" size={14} />}
        </span>
      )}
      <span className="fm-check__label">{label}</span>
      {actionLabel && actionHref && (
        <Link href={actionHref} className="fm-btn fm-btn--sm">
          {actionLabel}
        </Link>
      )}
      {actionLabel && !actionHref && onAction && (
        <button type="button" onClick={onAction} className="fm-btn fm-btn--sm">
          {actionLabel}
        </button>
      )}
    </div>
  );
}
