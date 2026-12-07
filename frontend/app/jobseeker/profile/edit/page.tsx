'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AppShell,
  Banner,
  Button,
  Card,
  Icon,
  PageHeader,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError, type UserMeRead } from '@/lib/api/client';
import { ProfileEditSkeletonContent } from './loading';

const PRESET_COLORS = ['#1F3D33', '#1F5C46', '#0F1B2D', '#7C2D12', '#4C1D95', '#831843'] as const;

function JobSeekerProfileEditContent() {
  const router = useRouter();
  const { user, refreshUser } = useAuth() as {
    user: UserMeRead | null;
    refreshUser: () => Promise<void>;
  };
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [formData, setFormData] = useState({
    name: '',
    handle: '',
    headline: '',
    location: '',
    email: '',
    avatarUrl: '',
    avatarInitials: 'JS',
    avatarBg: '#1F3D33',
    experienceYears: '',
    openToWork: true,
    bio: '',
    skills: [] as string[],
    newSkillInput: '',
    linkedin: '',
    github: '',
    portfolio: '',
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const talent = await api.talentProfile.me();
        if (cancelled) return;
        const displayName = user?.display_name || '';
        const initials =
          displayName
            .split(/\s+/)
            .map((p) => p[0])
            .join('')
            .slice(0, 2)
            .toUpperCase() || 'JS';
        setFormData((prev) => ({
          ...prev,
          name: displayName,
          handle: user?.handle || '',
          email: user?.email || '',
          avatarInitials: initials,
          linkedin: user?.linkedin_url || '',
          github: user?.github_url || '',
          portfolio: user?.website_url || '',
          headline: talent?.headline || '',
          bio: talent?.summary || '',
          location: talent?.current_location || '',
          experienceYears:
            talent?.total_experience_yrs != null ? `${talent.total_experience_yrs}` : '',
          openToWork: talent?.is_searchable ?? true,
          skills: talent?.skills?.length ? talent.skills.map((sk) => sk.name) : [],
        }));
        setLoadError('');
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof ApiError ? err.message : 'Could not load your profile.';
          setLoadError(msg);
          toast({ title: msg, variant: 'warn' });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, toast]);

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
      toast({ title: 'Profile picture updated.' });
    };
    reader.readAsDataURL(file);
  };

  const handleAddSkill = () => {
    const next = formData.newSkillInput.trim();
    if (!next) return;
    if (formData.skills.includes(next)) {
      setFormData((prev) => ({ ...prev, newSkillInput: '' }));
      return;
    }
    setFormData((prev) => ({
      ...prev,
      skills: [...prev.skills, next],
      newSkillInput: '',
    }));
  };

  const handleRemoveSkill = (idx: number) => {
    setFormData((prev) => ({
      ...prev,
      skills: prev.skills.filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await api.users.updateMe({
        display_name: formData.name,
        handle: formData.handle || undefined,
        linkedin_url: formData.linkedin || null,
        github_url: formData.github || null,
        website_url: formData.portfolio || null,
      });
      await refreshUser();

      const expMatch = String(formData.experienceYears || '').match(/[\d.]+/);
      const talentPayload: Record<string, unknown> = {
        headline: formData.headline || null,
        summary: formData.bio || null,
        current_location: formData.location || null,
        is_searchable: formData.openToWork,
        skills: formData.skills,
      };
      if (expMatch) talentPayload.total_experience_yrs = Number(expMatch[0]);
      await api.talentProfile.updateMe(talentPayload as never);

      toast({ title: 'Talent profile changes saved successfully.' });
      setTimeout(() => {
        router.push('/jobseeker/profile');
      }, 600);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save the profile.',
        variant: 'warn',
      });
      setSaving(false);
    }
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {loading ? (
        <ProfileEditSkeletonContent />
      ) : (
        <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 40 }}>
          <PageHeader
            title="Edit Talent Profile & Job Preferences"
            breadcrumbs={[
              { label: 'Talent Profile', href: '/jobseeker/profile' },
              { label: 'Edit Profile' },
            ]}
            actions={
              <>
                <Link href="/jobseeker/profile" className="fm-btn fm-btn--ghost">
                  Cancel
                </Link>
                <Button type="submit" form="talent-edit-form" variant="primary" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Profile'}
                </Button>
              </>
            }
          />

          {loadError && (
            <Banner>
              <strong>Warning:</strong> {loadError}
            </Banner>
          )}

          <form id="talent-edit-form" onSubmit={handleSave} className="space-y-6">
            {/* Section 1: Profile Photo */}
            <Card>
              <h2 className="fm-display" style={{ margin: '0 0 4px', fontSize: 17, fontWeight: 700 }}>
                Candidate Profile Photo (DP)
              </h2>
              <p style={{ margin: '0 0 16px', fontSize: 12, color: 'var(--fm-muted)' }}>
                Upload a clear headshot photo or pick your monogram background.
              </p>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>
                <div
                  style={{
                    width: 84,
                    height: 84,
                    borderRadius: '50%',
                    overflow: 'hidden',
                    display: 'grid',
                    placeItems: 'center',
                    backgroundColor: formData.avatarBg,
                    color: '#fff',
                    fontSize: 22,
                    fontWeight: 700,
                    border: '2px solid var(--fm-border)',
                    flexShrink: 0,
                  }}
                >
                  {formData.avatarUrl ? (
                    <img
                      src={formData.avatarUrl}
                      alt={formData.name || 'Profile'}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <span>{formData.avatarInitials}</span>
                  )}
                </div>

                <div className="space-y-2">
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png, image/jpeg, image/webp"
                      onChange={handleImageUpload}
                      style={{ display: 'none' }}
                    />
                    <Button
                      variant="ghost"
                      className="fm-btn--sm"
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Icon name="upload" size={14} />
                      Upload Headshot
                    </Button>
                    {formData.avatarUrl && (
                      <Button
                        variant="ghost"
                        className="fm-btn--sm"
                        type="button"
                        onClick={() => {
                          setFormData((prev) => ({ ...prev, avatarUrl: '' }));
                          toast({ title: 'Photo removed.' });
                        }}
                      >
                        <Icon name="delete" size={14} />
                        Remove Photo
                      </Button>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Square JPG, PNG or WEBP (Max 5MB).</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingTop: 4 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--fm-muted)' }}>Monogram Palette:</span>
                    {PRESET_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        aria-label={`Select color ${col}`}
                        onClick={() => setFormData((prev) => ({ ...prev, avatarBg: col }))}
                        style={{
                          width: 20,
                          height: 20,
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

            {/* Section 2: Personal & Role Details */}
            <Card>
              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 700 }}>
                Personal &amp; Role Details
              </h2>

              <div className="fm-row">
                <div style={{ flex: '1 1 260px' }}>
                  <label htmlFor="profile-name" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    Full Name *
                  </label>
                  <input
                    id="profile-name"
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="fm-input"
                  />
                </div>

                <div style={{ flex: '1 1 260px' }}>
                  <label htmlFor="profile-headline" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    Professional Headline / Target Role *
                  </label>
                  <input
                    id="profile-headline"
                    type="text"
                    required
                    value={formData.headline}
                    onChange={(e) => setFormData({ ...formData, headline: e.target.value })}
                    className="fm-input"
                  />
                </div>

                <div style={{ flex: '1 1 260px' }}>
                  <label htmlFor="profile-location" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    Current Location
                  </label>
                  <input
                    id="profile-location"
                    type="text"
                    value={formData.location}
                    onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                    className="fm-input"
                  />
                </div>

                <div style={{ flex: '1 1 260px' }}>
                  <label htmlFor="profile-exp" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    Total Experience (Years)
                  </label>
                  <input
                    id="profile-exp"
                    type="text"
                    value={formData.experienceYears}
                    onChange={(e) => setFormData({ ...formData, experienceYears: e.target.value })}
                    className="fm-input"
                  />
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <Switch
                  checked={formData.openToWork}
                  onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, openToWork: checked }))}
                  label="Open to Work (Searchable by verified employers)"
                />
              </div>

              <div style={{ marginTop: 14 }}>
                <label htmlFor="profile-bio" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                  Candidate Bio &amp; Summary
                </label>
                <textarea
                  id="profile-bio"
                  rows={4}
                  value={formData.bio}
                  onChange={(e) => setFormData({ ...formData, bio: e.target.value })}
                  className="fm-textarea"
                />
              </div>
            </Card>

            {/* Section 3: Skills */}
            <Card>
              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 17, fontWeight: 700 }}>
                Core Technical &amp; Domain Skills
              </h2>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                {formData.skills.map((skill, i) => (
                  <span key={`${skill}-${i}`} className="fm-chip fm-chip--active">
                    <span>{skill}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSkill(i)}
                      aria-label={`Remove ${skill}`}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'inherit',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        padding: 0,
                      }}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </span>
                ))}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <input
                  type="text"
                  aria-label="Add skill"
                  placeholder="Add skill (e.g. Design Systems Tokens)"
                  value={formData.newSkillInput}
                  onChange={(e) => setFormData({ ...formData, newSkillInput: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSkill();
                    }
                  }}
                  className="fm-input"
                  style={{ maxWidth: 280 }}
                />
                <Button variant="ghost" className="fm-btn--sm" type="button" onClick={handleAddSkill}>
                  <Icon name="add" size={14} />
                  Add Skill
                </Button>
              </div>
            </Card>

            {/* Section 4: Portfolio & Social */}
            <Card>
              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 700 }}>
                Portfolio &amp; Profile Links
              </h2>

              <div className="fm-row">
                <div style={{ flex: '1 1 260px' }}>
                  <label htmlFor="profile-portfolio" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    Portfolio Website URL
                  </label>
                  <input
                    id="profile-portfolio"
                    type="url"
                    value={formData.portfolio}
                    onChange={(e) => setFormData({ ...formData, portfolio: e.target.value })}
                    className="fm-input"
                  />
                </div>

                <div style={{ flex: '1 1 260px' }}>
                  <label htmlFor="profile-linkedin" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    LinkedIn Profile
                  </label>
                  <input
                    id="profile-linkedin"
                    type="url"
                    value={formData.linkedin}
                    onChange={(e) => setFormData({ ...formData, linkedin: e.target.value })}
                    className="fm-input"
                  />
                </div>

                <div style={{ flex: '1 1 260px' }}>
                  <label htmlFor="profile-github" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    GitHub Profile
                  </label>
                  <input
                    id="profile-github"
                    type="url"
                    value={formData.github}
                    onChange={(e) => setFormData({ ...formData, github: e.target.value })}
                    className="fm-input"
                  />
                </div>
              </div>
            </Card>

            {/* Footer */}
            <Card variant="soft">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                  Changes are reflected on talent applications and candidate search matching.
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Link href="/jobseeker/profile" className="fm-btn fm-btn--ghost">
                    Cancel
                  </Link>
                  <Button type="submit" variant="primary" disabled={saving}>
                    {saving ? 'Saving...' : 'Save Profile'}
                  </Button>
                </div>
              </div>
            </Card>
          </form>
        </div>
      )}
    </AppShell>
  );
}

export default function JobSeekerProfileEditPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><ProfileEditSkeletonContent /></AppShell>}>
        <JobSeekerProfileEditContent />
      </Suspense>
    </ToastProvider>
  );
}
