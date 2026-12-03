// Section list for /admin/settings. Section content comes from the API
// (Steps 15a and 15l).
import {
  User as UserIcon,
  Shield,
  ShieldCheck,
  Bell,
  Layout,
  Activity as ActivityIcon,
  Users as UsersIcon,
  Clock as ClockIcon,
  File as FileIcon,
  HelpCircle,
} from 'lucide-react';

export const settingsSections = [
  { key: 'profile', label: 'Profile', icon: UserIcon, desc: 'Read-only from identity provider' },
  { key: 'access', label: 'My access', icon: ShieldCheck, desc: 'Roles, permissions, elevation' },
  { key: 'security', label: 'Security & Auth', icon: Shield, desc: 'Keys, sessions, devices' },
  { key: 'notifications', label: 'Notifications', icon: Bell, desc: 'Preferences and channels' },
  { key: 'display', label: 'Display & Accessibility', icon: Layout, desc: 'Theme, density, font size' },
  { key: 'work', label: 'Work preferences', icon: ActivityIcon, desc: 'Default views, macros' },
  { key: 'delegation', label: 'Delegation and OOO', icon: UsersIcon, desc: 'Delegate approvals, OOO' },
  { key: 'wellbeing', label: 'Wellbeing & Safeguards', icon: ActivityIcon, desc: 'Blur, breaks, exposure' },
  { key: 'on-call', label: 'On-call schedule', icon: ClockIcon, desc: 'Contact methods, shifts' },
  { key: 'data', label: 'My audit trail', icon: FileIcon, desc: 'Audit entries, download' },
  { key: 'policies', label: 'Help and policies', icon: HelpCircle, desc: 'Acceptable use, conduct' },
];
