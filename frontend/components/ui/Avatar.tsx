'use client';

import React from 'react';
import '@/styles/forma.css';

export interface AvatarProps {
  name?: string;
  src?: string | null;
  size?: number;
  className?: string;
}

function getInitials(name?: string): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function Avatar({ name, src, size = 38, className = '' }: AvatarProps) {
  const fontSize = Math.max(12, Math.round(size * 0.34));
  return (
    <span
      className={`fm-avatar ${className}`.trim()}
      style={{ width: size, height: size, fontSize }}
      aria-label={name || 'User avatar'}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={name || 'User avatar'} width={size} height={size} />
      ) : (
        getInitials(name)
      )}
    </span>
  );
}
