'use client';

import React from 'react';
import '@/styles/forma.css';

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
}

export function Skeleton({ width = '100%', height = 16, radius, className = '', style, ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={`fm-skeleton ${className}`.trim()}
      style={{ width, height, borderRadius: radius, ...style }}
      {...props}
    />
  );
}

export interface SkeletonTextProps {
  lines?: number;
  lineHeight?: number;
  gap?: number;
  className?: string;
}

export function SkeletonText({ lines = 3, lineHeight = 14, gap = 8, className = '' }: SkeletonTextProps) {
  return (
    <div aria-hidden="true" className={className} style={{ display: 'flex', flexDirection: 'column', gap }}>
      {Array.from({ length: lines }).map((_, idx) => (
        <Skeleton
          key={idx}
          height={lineHeight}
          width={idx === lines - 1 && lines > 1 ? '68%' : '100%'}
        />
      ))}
    </div>
  );
}

export interface SkeletonCircleProps {
  size?: number;
  className?: string;
}

export function SkeletonCircle({ size = 38, className = '' }: SkeletonCircleProps) {
  return <Skeleton width={size} height={size} radius="50%" className={className} />;
}

export function SkeletonStat({ className = '' }: { className?: string }) {
  return (
    <div className={`fm-card ${className}`.trim()} aria-busy="true">
      <span className="fm-sr-only" role="status">Loading…</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }} aria-hidden="true">
        <Skeleton width={32} height={32} radius="var(--fm-r-sm)" />
        <Skeleton width={110} height={14} />
      </div>
      <div style={{ margin: '14px 0 8px' }} aria-hidden="true">
        <Skeleton width={90} height={36} />
      </div>
      <Skeleton width={130} height={12} />
    </div>
  );
}

export function SkeletonCard({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return (
    <div className={`fm-card ${className}`.trim()} aria-busy="true">
      <span className="fm-sr-only" role="status">Loading…</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} aria-hidden="true">
        <Skeleton width="45%" height={18} />
        <SkeletonText lines={lines} />
      </div>
    </div>
  );
}

export function SkeletonRow({ withAction = true, className = '' }: { withAction?: boolean; className?: string }) {
  return (
    <div className={`fm-check ${className}`.trim()} aria-hidden="true">
      <SkeletonCircle size={22} />
      <div style={{ flex: '1 1 180px' }}>
        <Skeleton width="60%" height={14} />
      </div>
      {withAction && <Skeleton width={84} height={32} radius="var(--fm-r-pill)" />}
    </div>
  );
}

export function SkeletonTable({ rows = 5, className = '' }: { rows?: number; className?: string }) {
  return (
    <div className={`fm-card ${className}`.trim()} aria-busy="true">
      <span className="fm-sr-only" role="status">Loading…</span>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 14 }} aria-hidden="true">
        <Skeleton width={140} height={18} />
        <Skeleton width={96} height={32} radius="var(--fm-r-pill)" />
      </div>
      {Array.from({ length: rows }).map((_, idx) => (
        <SkeletonRow key={idx} />
      ))}
    </div>
  );
}
