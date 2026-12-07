'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import '@/styles/forma.css';
import { formaFontClassName } from '@/lib/fonts';
import type { IconName } from '@/lib/icons';
import { Icon } from './Icon';
import { Avatar } from './Avatar';
import { Tooltip } from './Tooltip';
import { Drawer } from './Drawer';

export type FormaRole = 'startup' | 'mentor' | 'investor' | 'jobseeker' | 'employer' | 'admin';

export interface NavItem {
  label: string;
  href: string;
  icon: IconName;
  matchPrefixes?: string[];
}

export const ROLE_NAV_ITEMS: Record<FormaRole, NavItem[]> = {
  startup: [
    { label: 'Dashboard', href: '/startup/dashboard', icon: 'dashboard' },
    { label: 'Stage toolkit', href: '/startup/stage', icon: 'stageToolkit' },
    { label: 'Tasks', href: '/startup/tasks', icon: 'tasks' },
    { label: 'Team', href: '/startup/team', icon: 'team' },
    { label: 'Startup profile', href: '/startup/profile', icon: 'startupProfile' },
    { label: 'Documents', href: '/startup/data-room', icon: 'documents' },
    { label: 'Mentor', href: '/startup/mentors', icon: 'mentor', matchPrefixes: ['/startup/mentors', '/startup/sessions', '/startup/readiness'] },
    { label: 'Investors', href: '/startup/investors', icon: 'investors', matchPrefixes: ['/startup/investors', '/startup/rounds'] },
    { label: 'Hiring', href: '/startup/hiring', icon: 'hiring' },
    { label: 'Community', href: '/startup/community', icon: 'community' },
    { label: 'Analytics', href: '/startup/analytics', icon: 'analytics' },
  ],
  mentor: [
    { label: 'Dashboard', href: '/mentor/dashboard', icon: 'dashboard' },
    { label: 'Requests', href: '/mentor/requests', icon: 'requests' },
    { label: 'Discover startups', href: '/mentor/discover', icon: 'search' },
    { label: 'My startups', href: '/mentor/startups', icon: 'team' },
    { label: 'Sessions', href: '/mentor/sessions', icon: 'calendar' },
    { label: 'Deliverables', href: '/mentor/deliverables', icon: 'deliverables' },
    { label: 'Earnings', href: '/mentor/earnings', icon: 'commitments' },
    { label: 'Agreements', href: '/mentor/agreements', icon: 'documents' },
    { label: 'Impact & reviews', href: '/mentor/impact', icon: 'analytics' },
    { label: 'Events', href: '/mentor/events', icon: 'events' },
    { label: 'Messages', href: '/mentor/messages', icon: 'message' },
    { label: 'Community', href: '/mentor/community', icon: 'community' },
  ],
  investor: [
    { label: 'Dashboard', href: '/investor/dashboard', icon: 'dashboard' },
    { label: 'Discover startups', href: '/investor/discover', icon: 'search', matchPrefixes: ['/investor/discover', '/investor/startups'] },
    { label: 'Shortlist', href: '/investor/shortlist', icon: 'shortlist' },
    { label: 'Saved searches', href: '/investor/searches', icon: 'savedSearches' },
    { label: 'Intro requests', href: '/investor/requests', icon: 'requests' },
    { label: 'Pipeline', href: '/investor/pipeline', icon: 'pipeline' },
    { label: 'Data rooms', href: '/investor/data-rooms', icon: 'documents' },
    { label: 'Meetings', href: '/investor/meetings', icon: 'calendar' },
    { label: 'Offers', href: '/investor/offers', icon: 'offers' },
    { label: 'Commitments', href: '/investor/commitments', icon: 'commitments' },
    { label: 'Portfolio', href: '/investor/portfolio', icon: 'hiring' },
    { label: 'Events', href: '/investor/events', icon: 'events' },
    { label: 'Insights', href: '/investor/insights', icon: 'analytics' },
    { label: 'Activity', href: '/investor/activity', icon: 'activity' },
    { label: 'Billing', href: '/investor/billing', icon: 'billing' },
    { label: 'Messages', href: '/investor/messages', icon: 'message' },
    { label: 'Community', href: '/investor/community', icon: 'community' },
  ],
  jobseeker: [
    { label: 'Dashboard', href: '/jobseeker/dashboard', icon: 'dashboard' },
    { label: 'Jobs', href: '/jobseeker/jobs', icon: 'search', matchPrefixes: ['/jobseeker/jobs', '/jobseeker/companies'] },
    { label: 'Saved jobs', href: '/jobseeker/saved', icon: 'shortlist' },
    { label: 'Job alerts', href: '/jobseeker/alerts', icon: 'notifications' },
    { label: 'Startups', href: '/jobseeker/startups', icon: 'startupProfile' },
    { label: 'Applications', href: '/jobseeker/applications', icon: 'hiring' },
    { label: 'Interviews', href: '/jobseeker/interviews', icon: 'calendar' },
    { label: 'Offers', href: '/jobseeker/offers', icon: 'hires' },
    { label: 'Resumes', href: '/jobseeker/resumes', icon: 'documents' },
    { label: 'Interview practice', href: '/jobseeker/practice', icon: 'practice' },
    { label: 'Readiness', href: '/jobseeker/readiness', icon: 'readiness' },
    { label: 'Messages', href: '/jobseeker/messages', icon: 'message' },
    { label: 'Community', href: '/jobseeker/community', icon: 'community' },
  ],
  employer: [
    { label: 'Dashboard', href: '/employer/dashboard', icon: 'dashboard' },
    { label: 'Hiring', href: '/employer/hiring', icon: 'hiring', matchPrefixes: ['/employer/hiring', '/employer/jobs', '/employer/requests'] },
    { label: 'Candidates', href: '/employer/candidates', icon: 'candidates' },
    { label: 'Talent', href: '/employer/talent', icon: 'team' },
    { label: 'Interviews', href: '/employer/interviews', icon: 'calendar' },
    { label: 'Offers', href: '/employer/offers', icon: 'offers' },
    { label: 'Hires', href: '/employer/hires', icon: 'hires' },
    { label: 'Templates', href: '/employer/templates', icon: 'documents' },
    { label: 'Analytics', href: '/employer/analytics', icon: 'analytics' },
    { label: 'Community', href: '/employer/community', icon: 'community' },
    { label: 'Trust & Safety', href: '/employer/trust', icon: 'trust' },
    { label: 'Activity Log', href: '/employer/activity', icon: 'activity' },
    { label: 'Billing & Plans', href: '/employer/billing', icon: 'billing' },
  ],
  admin: [
    { label: 'Dashboard', href: '/admin/dashboard', icon: 'dashboard' },
    { label: 'Analytics', href: '/admin/analytics', icon: 'analytics' },
    { label: 'Verifications', href: '/admin/verifications', icon: 'startupProfile' },
    { label: 'Moderation', href: '/admin/moderation', icon: 'moderation' },
    { label: 'Policies', href: '/admin/policies', icon: 'policies' },
    { label: 'Users', href: '/admin/users', icon: 'users' },
    { label: 'Billing', href: '/admin/billing', icon: 'billing' },
    { label: 'Plans', href: '/admin/plans', icon: 'plans' },
    { label: 'Community', href: '/admin/community', icon: 'community' },
    { label: 'System Health', href: '/admin/system', icon: 'system' },
    { label: 'Integrations', href: '/admin/integrations', icon: 'integrations' },
    { label: 'Configuration', href: '/admin/config', icon: 'config' },
    { label: 'Manual', href: '/admin/manual', icon: 'manual' },
  ],
};

const ROLE_SETTINGS_HREF: Record<FormaRole, string> = {
  startup: '/startup/settings',
  mentor: '/mentor/settings',
  investor: '/investor/settings',
  jobseeker: '/jobseeker/settings',
  employer: '/employer/settings',
  admin: '/admin/settings',
};

const ROLE_HELP_HREF: Record<FormaRole, string> = {
  startup: '/help',
  mentor: '/help',
  investor: '/help',
  jobseeker: '/help',
  employer: '/help',
  admin: '/admin/help',
};

const ROLE_PROFILE_HREF: Record<FormaRole, string> = {
  startup: '/startup/user-profile',
  mentor: '/mentor/profile',
  investor: '/investor/profile',
  jobseeker: '/jobseeker/profile',
  employer: '/employer/profile',
  admin: '/admin/profile',
};

function isNavActive(pathname: string | null, item: NavItem): boolean {
  if (!pathname) return false;
  if (item.matchPrefixes) {
    return item.matchPrefixes.some((prefix) => pathname.startsWith(prefix));
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export interface AppShellProps {
  role: FormaRole;
  userName?: string;
  userAvatarUrl?: string | null;
  children: React.ReactNode;
  className?: string;
}

export function AppShell({
  role,
  userName,
  userAvatarUrl,
  children,
  className = '',
}: AppShellProps) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = ROLE_NAV_ITEMS[role];
  const settingsHref = ROLE_SETTINGS_HREF[role];
  const helpHref = ROLE_HELP_HREF[role];
  const profileHref = ROLE_PROFILE_HREF[role];
  const mobilePrimaryItems = navItems.slice(0, 4);

  return (
    <div className={`fm-app ${formaFontClassName} ${className}`.trim()}>
      <div className="fm-shell">
        <aside className="fm-rail" aria-label="Primary navigation">
          <Link
            href={navItems[0]?.href ?? '/'}
            className="fm-rail__item"
            aria-label="Forma home"
            style={{
              background: 'var(--fm-green-deep)',
              color: 'var(--fm-cream)',
              fontWeight: 800,
              fontFamily: 'var(--fm-font-display)',
              fontSize: 16,
              marginBottom: 8,
            }}
          >
            F
          </Link>

          <nav className="fm-rail__nav" aria-label="Workspace">
            {navItems.map((item) => {
              const active = isNavActive(pathname, item);
              return (
                <Tooltip key={item.href} content={item.label} side="right">
                  <Link
                    href={item.href}
                    className="fm-rail__item"
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon name={item.icon} size={20} />
                  </Link>
                </Tooltip>
              );
            })}
          </nav>

          <div className="fm-rail__footer">
            <Tooltip content="Settings" side="right">
              <Link
                href={settingsHref}
                className="fm-rail__item"
                aria-label="Settings"
                aria-current={pathname?.startsWith(settingsHref) ? 'page' : undefined}
              >
                <Icon name="settings" size={20} />
              </Link>
            </Tooltip>
            <Tooltip content="Help" side="right">
              <Link
                href={helpHref}
                className="fm-rail__item"
                aria-label="Help"
                aria-current={pathname?.startsWith(helpHref) ? 'page' : undefined}
              >
                <Icon name="help" size={20} />
              </Link>
            </Tooltip>
            <Tooltip content={userName || 'Profile'} side="right">
              <Link href={profileHref} aria-label={userName ? `${userName} profile` : 'Profile'}>
                <Avatar name={userName} src={userAvatarUrl} size={38} />
              </Link>
            </Tooltip>
          </div>
        </aside>

        <main className="fm-main">{children}</main>

        <nav className="fm-rail__mobile-bar" aria-label="Mobile navigation">
          {mobilePrimaryItems.map((item) => {
            const active = isNavActive(pathname, item);
            return (
              <Link
                key={item.href}
                href={item.href}
                className="fm-rail__item"
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
              >
                <Icon name={item.icon} size={20} />
              </Link>
            );
          })}
          <button
            type="button"
            className="fm-rail__item"
            aria-label="Open navigation menu"
            onClick={() => setMobileMenuOpen(true)}
            style={{ background: 'transparent', border: 0, cursor: 'pointer' }}
          >
            <Icon name="menu" size={20} />
          </button>
        </nav>

        <Drawer
          open={mobileMenuOpen}
          onOpenChange={setMobileMenuOpen}
          side="left"
          title="Navigation"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {navItems.map((item) => {
              const active = isNavActive(pathname, item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  aria-current={active ? 'page' : undefined}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    minHeight: 44,
                    padding: '0 12px',
                    borderRadius: 12,
                    background: active ? 'var(--fm-green-soft)' : 'transparent',
                    color: active ? 'var(--fm-green)' : 'var(--fm-ink)',
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  <Icon name={item.icon} size={18} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
            <div style={{ height: 1, background: 'var(--fm-track)', margin: '8px 0' }} />
            <Link
              href={settingsHref}
              onClick={() => setMobileMenuOpen(false)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, padding: '0 12px' }}
            >
              <Icon name="settings" size={18} />
              <span>Settings</span>
            </Link>
            <Link
              href={helpHref}
              onClick={() => setMobileMenuOpen(false)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, padding: '0 12px' }}
            >
              <Icon name="help" size={18} />
              <span>Help</span>
            </Link>
          </div>
        </Drawer>
      </div>
    </div>
  );
}
