"use client";
import RoleGuard from '@/components/role-guard';
import AdminSettingsPage from '../settings/page';

// Alias route: /admin/staff opens the settings "My access" tab. Step 15a
// wires that tab (and gates this alias); the rest of settings is Step 15l.
export default function AdminStaffPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <AdminSettingsPage initialTab="access" />
    </RoleGuard>
  );
}
