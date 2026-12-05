'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AppShell,
  Badge,
  Button,
  Card,
  Icon,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import { mapMentorProfile } from '../mentor-profile-helpers';
import { MentorProfileEditSkeleton } from './loading';

const EMPTY_FORM = {
  name: '',
  handle: '',
  title: '',
  organization: '',
  location: '',
  email: '',
  avatarUrl: '',
  avatarInitials: 'M',
  avatarBg: '#1F3D33',
  hourlyRate: '',
  availabilityStatus: '',
  isAvailable: true,
  bio: '',
  expertiseDomains: [],
  newDomainInput: '',
  linkedin: '',
  github: '',
  twitter: '',
  website: '',
};

const PRESET_COLORS = ['#1F3D33', '#1F5C46', '#1D1B16', '#7A4B00', '#334155', '#4C1D95'];

const INPUT_STYLE = {
  width: '100%',
  minHeight: 42,
  padding: '8px 12px',
  borderRadius: 'var(--fm-r-sm)',
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  color: 'var(--fm-ink)',
  fontSize: 13,
};

function MentorProfileEditContent() {
  const router = useRouter();
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const fileInputRef = useRef(null);

  const [formData, setFormData] = useState(EMPTY_FORM);

  const notify = (msg, variant = 'success') => {
    toast({ title: msg, variant });
  };

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    (async () => {
      try {
        const mentor = await api.mentorProfile.me();
        if (cancelled) return;
        const mapped = mapMentorProfile(user, mentor);
        setFormData((prev) => ({
          ...prev,
          name: mapped.name,
          handle: mapped.handle,
          title: mapped.title,
          organization: mapped.organization,
          location: mapped.location,
          email: mapped.email,
          avatarUrl: mapped.avatarUrl,
          avatarInitials: mapped.avatarInitials,
          bio: mapped.bio,
          isAvailable: mapped.isAvailable,
          availabilityStatus: mapped.availabilityStatus,
          hourlyRate:
            mapped.hourlyFeeRaw != null ? String(mapped.hourlyFeeRaw) : '',
          expertiseDomains: mapped.expertise,
          linkedin: mapped.social.linkedin,
          github: mapped.social.github,
          twitter: mapped.social.twitter,
          website: mapped.social.website,
        }));
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof ApiError ? err.message : 'Could not load your profile.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, reload]);

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        notify('Please select an image smaller than 5MB.', 'error');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData((prev) => ({
          ...prev,
          avatarUrl: reader.result,
        }));
        notify('Profile picture updated.');
      };
      reader.readAsDataURL(file);
    }
  };

  const handleAddDomain = () => {
    if (formData.newDomainInput.trim()) {
      setFormData((prev) => ({
        ...prev,
        expertiseDomains: [...prev.expertiseDomains, prev.newDomainInput.trim()],
        newDomainInput: '',
      }));
    }
  };

  const handleRemoveDomain = (idx) => {
    setFormData((prev) => ({
      ...prev,
      expertiseDomains: prev.expertiseDomains.filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await api.users.updateMe({
        display_name: formData.name,
        handle: formData.handle || undefined,
        prior_role: formData.organization || null,
        region: formData.location || null,
        linkedin_url: formData.linkedin || null,
        github_url: formData.github || null,
        twitter_url: formData.twitter || null,
        website_url: formData.website || null,
      });
      await refreshUser();
      const feeMatch = String(formData.hourlyRate || '').replace(/[^\d.]/g, '');
      const mentorPayload = {
        headline: formData.title || null,
        bio: formData.bio || null,
        expertise: formData.expertiseDomains,
        cadence: formData.availabilityStatus || null,
        accepting_requests: formData.isAvailable,
      };
      if (feeMatch !== '') mentorPayload.hourly_fee = Number(feeMatch);
      await api.mentorProfile.updateMe(mentorPayload);
      notify('Mentor advisory profile updated successfully.');
      setTimeout(() => {
        router.push('/mentor/profile');
      }, 900);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not save the profile.', 'error');
      setSaving(false);
    }
  };

  return (
    <AppShell role="mentor">
      <div style={{ maxWidth: 920, width: '100%', marginInline: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Mentor Profile', href: '/mentor/profile' },
            { label: 'Edit' },
          ]}
          title="Edit Mentor Profile & Advisory Terms"
          subtitle="Update your bio, rates, expertise domains, and public links."
          actions={
            <>
              <Link href="/mentor/profile" className="fm-btn fm-btn--ghost">
                Cancel
              </Link>
              <Button
                type="submit"
                form="mentor-edit-form"
                variant="dark"
                loading={saving}
                disabled={saving || loading}
              >
                <Icon name="done" size={16} />
                <span>{saving ? 'Saving…' : 'Save Profile'}</span>
              </Button>
            </>
          }
        />

        {loading && <MentorProfileEditSkeleton />}

        {!loading && loadError && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{loadError}</span>
              </div>
              <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!loading && !loadError && (
          <form id="mentor-edit-form" onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
            {/* Section 1: Display Picture */}
            <Card variant="lg">
              <h2 className="fm-section-title">Mentor Display Picture (DP)</h2>
              <p className="fm-muted" style={{ fontSize: 13, margin: '4px 0 16px' }}>
                Upload a professional photo or customize your monogram avatar. Displayed on startup session bookings, AMAs, and expert answers.
              </p>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>
                <div
                  style={{
                    width: 88,
                    height: 88,
                    borderRadius: '50%',
                    overflow: 'hidden',
                    display: 'grid',
                    placeItems: 'center',
                    backgroundColor: formData.avatarBg,
                    color: '#fff',
                    fontSize: 26,
                    fontWeight: 700,
                    border: '2px solid var(--fm-border)',
                    flexShrink: 0,
                  }}
                >
                  {formData.avatarUrl ? (
                    <img
                      src={formData.avatarUrl}
                      alt={formData.name || 'Mentor'}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <span>{formData.avatarInitials}</span>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: '1 1 260px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png, image/jpeg, image/webp"
                      onChange={handleImageUpload}
                      style={{ display: 'none' }}
                    />
                    <Button type="button" variant="dark" onClick={() => fileInputRef.current?.click()}>
                      <Icon name="upload" size={16} />
                      <span>Upload Headshot Photo</span>
                    </Button>
                    {formData.avatarUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setFormData((prev) => ({ ...prev, avatarUrl: '' }));
                          notify('Photo removed. Reset to monogram.');
                        }}
                      >
                        <Icon name="delete" size={16} />
                        <span>Remove Photo</span>
                      </Button>
                    )}
                  </div>
                  <span className="fm-muted" style={{ fontSize: 12 }}>
                    Square JPG, PNG, or WEBP (Max 5MB).
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="fm-muted" style={{ fontSize: 12, fontWeight: 600 }}>Monogram Palette:</span>
                    {PRESET_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        aria-label={`Select monogram color ${col}`}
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

            {/* Section 2: Bio & Identity */}
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Mentor Profile &amp; Bio</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Mentor Full Name *</span>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Specialization Title *</span>
                  <input
                    type="text"
                    required
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Affiliation / Ex-Company</span>
                  <input
                    type="text"
                    value={formData.organization}
                    onChange={(e) => setFormData({ ...formData, organization: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Location</span>
                  <input
                    type="text"
                    value={formData.location}
                    onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600, marginTop: 14 }}>
                <span className="fm-eyebrow">Executive Advisory Bio &amp; Philosophy *</span>
                <textarea
                  rows={4}
                  required
                  value={formData.bio}
                  onChange={(e) => setFormData({ ...formData, bio: e.target.value })}
                  style={{ ...INPUT_STYLE, minHeight: 110, lineHeight: 1.5 }}
                />
              </label>
            </Card>

            {/* Section 3: Rates & Availability */}
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Rates &amp; Advisory Allocation</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Advisory Rate (INR / hour, 0 for Pro-Bono)</span>
                  <input
                    type="number"
                    min={0}
                    value={formData.hourlyRate}
                    onChange={(e) => setFormData({ ...formData, hourlyRate: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Accepting New Requests</span>
                  <select
                    value={formData.isAvailable ? 'yes' : 'no'}
                    onChange={(e) => setFormData({ ...formData, isAvailable: e.target.value === 'yes' })}
                    style={INPUT_STYLE}
                  >
                    <option value="yes">Yes — Accepting requests</option>
                    <option value="no">No — Paused</option>
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Monthly Cadence / Availability</span>
                  <input
                    type="text"
                    value={formData.availabilityStatus}
                    onChange={(e) => setFormData({ ...formData, availabilityStatus: e.target.value })}
                    placeholder="e.g. 2–4 hours / month"
                    style={INPUT_STYLE}
                  />
                </label>
              </div>

              <div
                style={{
                  marginTop: 16,
                  padding: 14,
                  borderRadius: 'var(--fm-r-sm)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-bg)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ flex: '1 1 240px' }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>Weekly Availability Slots &amp; Schedule Windows</div>
                  <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                    Configure recurring days and time windows (e.g. Mon–Fri 10:00–17:00 IST) for startup session bookings.
                  </div>
                </div>
                <Link href="/mentor/profile?tab=availability" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <span>Manage Availability Slots</span>
                  <Icon name="calendar" size={16} />
                </Link>
              </div>
            </Card>

            {/* Section 4: Expertise Domains */}
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Expertise Domains &amp; Tags</h2>
              {formData.expertiseDomains.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                  {formData.expertiseDomains.map((dom, i) => (
                    <Badge key={`${dom}-${i}`} variant="neutral">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span>{dom}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${dom}`}
                          onClick={() => handleRemoveDomain(i)}
                          style={{ background: 'none', border: 0, padding: 2, cursor: 'pointer', color: 'var(--fm-muted)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                          <Icon name="close" size={14} />
                        </button>
                      </span>
                    </Badge>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <input
                  type="text"
                  placeholder="Add new domain (e.g. LLM Fine-Tuning)"
                  value={formData.newDomainInput}
                  onChange={(e) => setFormData({ ...formData, newDomainInput: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddDomain();
                    }
                  }}
                  style={{ ...INPUT_STYLE, maxWidth: 320, flex: '1 1 200px' }}
                />
                <Button type="button" variant="ghost" onClick={handleAddDomain}>
                  <Icon name="add" size={16} />
                  <span>Add</span>
                </Button>
              </div>
            </Card>

            {/* Section 5: Social & Links */}
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Social &amp; Online Profiles</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">LinkedIn Profile</span>
                  <input
                    type="url"
                    value={formData.linkedin}
                    onChange={(e) => setFormData({ ...formData, linkedin: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">GitHub Profile</span>
                  <input
                    type="url"
                    value={formData.github}
                    onChange={(e) => setFormData({ ...formData, github: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Twitter / X Profile</span>
                  <input
                    type="url"
                    value={formData.twitter}
                    onChange={(e) => setFormData({ ...formData, twitter: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Personal Blog / Website</span>
                  <input
                    type="url"
                    value={formData.website}
                    onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>
              </div>
            </Card>

            {/* Submit Footer */}
            <Card>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span className="fm-muted" style={{ fontSize: 13 }}>
                  Changes are reflected on the public Mentor Directory and Mentors Circle lounge.
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Link href="/mentor/profile" className="fm-btn fm-btn--ghost">
                    Cancel
                  </Link>
                  <Button type="submit" variant="dark" loading={saving} disabled={saving || loading}>
                    <Icon name="done" size={16} />
                    <span>{saving ? 'Saving…' : 'Save Profile'}</span>
                  </Button>
                </div>
              </div>
            </Card>
          </form>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorProfileEditPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorProfileEditSkeleton />}>
        <MentorProfileEditContent />
      </Suspense>
    </ToastProvider>
  );
}
