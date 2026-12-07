'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AppShell,
  Banner,
  Button,
  Card,
  Icon,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { EmployerProfileEditSkeletonContent } from './loading';

type AuthUser = UserMeRead & {
  headline?: string | null;
  avatar_initials?: string | null;
  linkedin_url?: string | null;
};

type EmployerOrg = OrganizationRead & {
  city?: string | null;
  founded_year?: number | null;
  logo_initials?: string | null;
  website?: string | null;
  summary?: string | null;
};

const PRESET_COLORS = ['#1F3D33', '#1F5C46', '#1D1B16', '#7A4B00', '#3E4C59', '#6B4226'];

function EmployerProfileEditContent() {
  const router = useRouter();
  const { toast } = useToast();
  const { user, refreshUser } = useAuth() as {
    user: AuthUser | null;
    refreshUser: () => Promise<void>;
  };

  const [orgId, setOrgId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [formData, setFormData] = useState({
    recruiterName: '',
    recruiterTitle: '',
    companyName: '',
    headquarters: '',
    foundedYear: '',
    email: '',
    avatarUrl: '',
    avatarInitials: '',
    avatarBg: '#1F3D33',
    companyBio: '',
    linkedin: '',
    website: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const orgs = await api.organizations.mine();
      const employer = orgs.find((o) => o.type === 'employer') as EmployerOrg | undefined;
      if (employer) {
        setOrgId(employer.id);
      }
      setFormData((prev) => ({
        ...prev,
        companyName: employer?.name || '',
        companyBio: employer?.summary || '',
        headquarters: employer?.city || '',
        website: employer?.website || '',
        foundedYear: employer?.founded_year ? String(employer.founded_year) : '',
        linkedin: user?.linkedin_url || '',
        recruiterName: user?.display_name || '',
        recruiterTitle: user?.headline || '',
        email: user?.email || '',
        avatarInitials:
          user?.avatar_initials ||
          employer?.logo_initials ||
          (employer?.name || user?.display_name || user?.email || 'E').slice(0, 2).toUpperCase(),
      }));
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not load your organization.';
      setLoadError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setLoading(false);
    }
  }, [toast, user]);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast({ title: 'Please select an image smaller than 5MB.', variant: 'warn' });
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setFormData((prev) => ({
        ...prev,
        avatarUrl: typeof reader.result === 'string' ? reader.result : '',
      }));
      toast({ title: 'Company / Recruiter logo updated.' });
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await api.users.updateMe({
        display_name: formData.recruiterName,
        headline: formData.recruiterTitle || null,
        linkedin_url: formData.linkedin || null,
      } as Parameters<typeof api.users.updateMe>[0]);
      await refreshUser();

      const payload: Record<string, unknown> = {
        name: formData.companyName,
        summary: formData.companyBio || null,
        website: formData.website || null,
        city: formData.headquarters || null,
      };
      if (/^\d{4}$/.test(String(formData.foundedYear))) {
        payload.founded_year = Number(formData.foundedYear);
      }

      if (orgId) {
        await api.organizations.update(orgId, payload as Parameters<typeof api.organizations.update>[1]);
      } else {
        const created = await api.organizations.create({
          name: formData.companyName,
          type: 'employer',
        });
        setOrgId(created.id);
        await api.organizations.update(created.id, payload as Parameters<typeof api.organizations.update>[1]);
      }
      toast({ title: 'Company and recruiter profile saved successfully.' });
      setTimeout(() => {
        router.push('/employer/profile');
      }, 700);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save the profile.',
        variant: 'warn',
      });
      setSaving(false);
    }
  };

  if (loading) {
    return <EmployerProfileEditSkeletonContent />;
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Employer Profile', href: '/employer/profile' },
          { label: 'Edit' },
        ]}
        title="Edit Company & Recruiter Profile"
        subtitle="Update your company identity, recruiter details, and public links."
        actions={
          <>
            <Link href="/employer/profile" className="fm-btn fm-btn--ghost">
              Cancel
            </Link>
            <Button type="submit" form="employer-edit-form" variant="primary" loading={saving}>
              <Icon name="done" size={16} />
              {saving ? 'Saving…' : 'Save Profile'}
            </Button>
          </>
        }
      />

      {loadError && (
        <Banner
          action={
            <Button variant="sm" onClick={loadData}>
              Retry
            </Button>
          }
        >
          <strong>Could not load your profile.</strong> {loadError}
        </Banner>
      )}

      <form id="employer-edit-form" onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Section 1: Logo / DP */}
        <Card>
          <h2 className="fm-card-title" style={{ margin: 0 }}>
            Company Logo / Recruiter Picture
          </h2>
          <p style={{ margin: '4px 0 16px', fontSize: 13, color: 'var(--fm-muted)' }}>
            Upload your official company brand avatar or recruiter headshot. Appears on job postings and candidate messages.
          </p>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>
            <div
              style={{
                width: 88,
                height: 88,
                borderRadius: '50%',
                overflow: 'hidden',
                backgroundColor: formData.avatarBg,
                color: 'var(--fm-cream)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 24,
                fontWeight: 700,
                border: '2px solid var(--fm-border)',
                flexShrink: 0,
              }}
            >
              {formData.avatarUrl ? (
                <img
                  src={formData.avatarUrl}
                  alt={formData.companyName || 'Company logo'}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                <span>{formData.avatarInitials || 'E'}</span>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png, image/jpeg, image/webp"
                  onChange={handleImageUpload}
                  style={{ display: 'none' }}
                />
                <Button variant="dark" onClick={() => fileInputRef.current?.click()}>
                  <Icon name="upload" size={16} />
                  Upload Image
                </Button>
                {formData.avatarUrl && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFormData((prev) => ({ ...prev, avatarUrl: '' }));
                      toast({ title: 'Image removed. Reverted to monogram.' });
                    }}
                  >
                    <Icon name="delete" size={16} />
                    Remove
                  </Button>
                )}
              </div>

              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Square logo or headshot (Max 5MB).</span>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>Brand Monogram:</span>
                {PRESET_COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    aria-label={`Select monogram color ${col}`}
                    aria-pressed={formData.avatarBg === col}
                    onClick={() => setFormData((prev) => ({ ...prev, avatarBg: col }))}
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      backgroundColor: col,
                      border: formData.avatarBg === col ? '2px solid var(--fm-ink)' : '2px solid var(--fm-surface)',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        </Card>

        {/* Section 2: Company & Recruiter Details */}
        <Card>
          <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
            Company & Recruiter Details
          </h2>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              <label htmlFor="emp-company-name" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Company Name *
              </label>
              <input
                id="emp-company-name"
                type="text"
                required
                value={formData.companyName}
                onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
                className="fm-input"
              />
            </div>

            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              <label htmlFor="emp-founded-year" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Founded Year
              </label>
              <input
                id="emp-founded-year"
                type="number"
                min={1900}
                max={2100}
                placeholder="e.g. 2022"
                value={formData.foundedYear}
                onChange={(e) => setFormData({ ...formData, foundedYear: e.target.value })}
                className="fm-input"
              />
            </div>

            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              <label htmlFor="emp-recruiter-name" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Recruiter Full Name *
              </label>
              <input
                id="emp-recruiter-name"
                type="text"
                required
                value={formData.recruiterName}
                onChange={(e) => setFormData({ ...formData, recruiterName: e.target.value })}
                className="fm-input"
              />
            </div>

            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              <label htmlFor="emp-recruiter-title" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Recruiter Title / Designation
              </label>
              <input
                id="emp-recruiter-title"
                type="text"
                placeholder="e.g. Head of Talent Acquisition"
                value={formData.recruiterTitle}
                onChange={(e) => setFormData({ ...formData, recruiterTitle: e.target.value })}
                className="fm-input"
              />
            </div>

            <div style={{ flex: '1 1 100%', minWidth: 0 }}>
              <label htmlFor="emp-headquarters" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Office Headquarters
              </label>
              <input
                id="emp-headquarters"
                type="text"
                placeholder="e.g. Bengaluru, India"
                value={formData.headquarters}
                onChange={(e) => setFormData({ ...formData, headquarters: e.target.value })}
                className="fm-input"
              />
            </div>
          </div>
        </Card>

        {/* Section 3: Company Overview */}
        <Card>
          <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
            Company Overview & Culture
          </h2>
          <label htmlFor="emp-company-bio" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
            About your company
          </label>
          <textarea
            id="emp-company-bio"
            rows={4}
            placeholder="Describe your company mission, products, and engineering culture..."
            value={formData.companyBio}
            onChange={(e) => setFormData({ ...formData, companyBio: e.target.value })}
            className="fm-input"
            style={{ minHeight: 110, paddingTop: 10, paddingBottom: 10 }}
          />
        </Card>

        {/* Section 4: Links */}
        <Card>
          <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
            Company Web & Social Links
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              <label htmlFor="emp-website" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Careers Website
              </label>
              <input
                id="emp-website"
                type="url"
                value={formData.website}
                onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                className="fm-input"
              />
            </div>

            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
              <label htmlFor="emp-linkedin" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Company LinkedIn URL
              </label>
              <input
                id="emp-linkedin"
                type="url"
                value={formData.linkedin}
                onChange={(e) => setFormData({ ...formData, linkedin: e.target.value })}
                className="fm-input"
              />
            </div>
          </div>
        </Card>

        {/* Submit Footer */}
        <Card>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
              Changes are reflected on the Verified Employer Directory and job applicant previews.
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Link href="/employer/profile" className="fm-btn fm-btn--ghost">
                Cancel
              </Link>
              <Button type="submit" variant="primary" loading={saving}>
                <Icon name="done" size={16} />
                {saving ? 'Saving…' : 'Save Profile'}
              </Button>
            </div>
          </div>
        </Card>
      </form>
    </div>
  );
}

export default function EmployerProfileEditPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerProfileEditSkeletonContent />}>
          <EmployerProfileEditContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
