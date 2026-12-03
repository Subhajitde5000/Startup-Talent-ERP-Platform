'use client';

import React from 'react';
import Link from 'next/link';
import '@/styles/forma.css';
import { Icon } from './Icon';
import type { IconName } from '@/lib/icons';

export interface EmptyStateProps {
  icon: IconName;
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  actionHref,
  onAction,
  className = '',
}: EmptyStateProps) {
  return (
    <div className={`fm-empty ${className}`.trim()}>
      <div className="fm-empty__icon" aria-hidden="true">
        <Icon name={icon} size={24} />
      </div>
      <h2 className="fm-empty__title">{title}</h2>
      <p className="fm-empty__body">{description}</p>
      {actionLabel && actionHref && (
        <Link href={actionHref} className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
          {actionLabel}
        </Link>
      )}
      {actionLabel && !actionHref && onAction && (
        <button type="button" onClick={onAction} className="fm-btn fm-btn--primary">
          {actionLabel}
        </button>
      )}
    </div>
  );
}
