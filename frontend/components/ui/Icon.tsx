'use client';

import React from 'react';
import { ICON_MAP, type IconName } from '@/lib/icons';

export interface IconProps extends React.SVGAttributes<SVGSVGElement> {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  decorative?: boolean;
}

export function Icon({
  name,
  size = 20,
  strokeWidth = 1.75,
  decorative = true,
  className,
  ...props
}: IconProps) {
  const Component = ICON_MAP[name];
  if (!Component) return null;

  return (
    <Component
      size={size}
      strokeWidth={strokeWidth}
      color="currentColor"
      className={className}
      aria-hidden={decorative ? true : props['aria-hidden']}
      {...props}
    />
  );
}
