'use client';

import React from 'react';
import '@/styles/forma.css';

export interface ProgressRingProps {
  value: number;
  label?: string;
  sublabel?: string;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

export function ProgressRing({
  value,
  label,
  sublabel,
  size = 150,
  strokeWidth = 14,
  className = '',
}: ProgressRingProps) {
  const clamped = Math.max(0, Math.min(100, value));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className={`fm-ring ${className}`.trim()}
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? 'Progress'}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }}>
        <circle
          className="fm-ring__bg"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
        />
        <circle
          className="fm-ring__bar"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="fm-ring__label">
        <span className="fm-display" style={{ fontSize: 32, lineHeight: 1.1 }}>
          {label ?? `${clamped}%`}
        </span>
        {sublabel && (
          <span style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>{sublabel}</span>
        )}
      </div>
    </div>
  );
}
