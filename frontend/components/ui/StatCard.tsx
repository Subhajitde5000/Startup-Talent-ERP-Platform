'use client';

import React from 'react';
import Link from 'next/link';
import '@/styles/forma.css';
import { Card } from './Card';
import { Icon } from './Icon';
import type { IconName } from '@/lib/icons';

export interface StatCardProps {
  label: string;
  value?: React.ReactNode;
  icon: IconName;
  hint?: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
  className?: string;
}

export function StatCard({
  label,
  value,
  icon,
  hint,
  actionLabel,
  actionHref,
  onAction,
  className = '',
}: StatCardProps) {
  const isEmpty = value === undefined || value === null || value === '';

  return (
    <Card className={className}>
      <div className="fm-stat__label">
        <span className="fm-stat__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <span>{label}</span>
      </div>
      <div className={`fm-stat__value ${isEmpty ? 'fm-stat__value--empty' : ''}`.trim()}>
        {isEmpty ? '—' : value}
      </div>
      {(hint || actionLabel) && (
        <div className="fm-stat__hint">
          {actionLabel && actionHref ? (
            <Link href={actionHref} className="fm-link">
              {actionLabel}
            </Link>
          ) : actionLabel && onAction ? (
            <button type="button" onClick={onAction} className="fm-link" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
              {actionLabel}
            </button>
          ) : (
            hint
          )}
        </div>
      )}
    </Card>
  );
}
