'use client';

import React from 'react';
import Link from 'next/link';
import '@/styles/forma.css';
import { Icon } from './Icon';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumbs?: BreadcrumbItem[];
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({ title, subtitle, breadcrumbs, actions, className = '' }: PageHeaderProps) {
  return (
    <header className={`fm-page-header ${className}`.trim()}>
      <div className="fm-page-header__left">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav className="fm-page-header__breadcrumb" aria-label="Breadcrumb">
            {breadcrumbs.map((crumb, index) => (
              <React.Fragment key={`${crumb.label}-${index}`}>
                {index > 0 && <Icon name="chevronRight" size={12} />}
                {crumb.href ? <Link href={crumb.href}>{crumb.label}</Link> : <span>{crumb.label}</span>}
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1 className="fm-page-header__title">{title}</h1>
        {subtitle && <p className="fm-page-header__subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="fm-page-header__actions">{actions}</div>}
    </header>
  );
}
