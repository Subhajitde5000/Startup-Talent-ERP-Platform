'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Button,
  Card,
  Icon,
  PageHeader,
  ProgressBar,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { EditUserProfileSkeleton } from './loading';

function initialsFrom(name) {
  return (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

function parseEditLines(value) {
  const lines = String(value || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : [''];
}

function joinLines(items) {
  return (items || [])
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .join('\n');
}

const PRESET_COLORS = [
  { hex: '#1F3D33', name: 'Deep forest' },
  { hex: '#1F5C46', name: 'Forest' },
  { hex: '#1D1B16', name: 'Ink' },
  { hex: '#7A4B00', name: 'Amber' },
  { hex: '#6B665B', name: 'Warm slate' },
];

const inputStyle = {
  width: '100%',
  height: 44,
  borderRadius: 12,
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  padding: '0 12px',
  fontSize: 14,
  color: 'var(--fm-ink)',
};

const disabledInputStyle = {
  ...inputStyle,
  background: 'var(--fm-bg)',
  color: 'var(--fm-muted)',
  cursor: 'not-allowed',
};

const textareaStyle = {
  width: '100%',
  borderRadius: 12,
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  padding: 12,
  fontSize: 14,
  lineHeight: 1.5,
  color: 'var(--fm-ink)',
};

const labelStyle = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  fontSize: 13,
  fontWeight: 600,
};

function StartupUserProfileEditInner() {
  const router = useRouter();
  const { user, loading, refreshUser } = useAuth();
  const { toast } = useToast();
  const fileInputRef = useRef(null);
  const [saving, setSaving] = useState(false);

  const [formData, setFormData] = useState(() => ({
    name: user?.display_name || '',
    title: user?.headline || '',
    company: '',
    dinNumber: user?.din_number || '',
    location: user?.region || '',
    email: user?.email || '',
    phone: user?.phone || '',
    educations: parseEditLines(user?.education),
    priorRoles: parseEditLines(user?.prior_role),
    bio: user?.bio || '',
    founderVision: user?.founder_vision || '',
    avatarUrl: user?.avatar_url || '',
    avatarInitials: user?.avatar_initials || initialsFrom(user?.display_name),
    avatarBg:
      (typeof window !== 'undefined' && window.localStorage.getItem('forma.avatar_bg')) ||
      '#1F3D33',
    linkedin: user?.linkedin_url || '',
    twitter: user?.twitter_url || '',
    github: user?.github_url || '',
    personalSite: user?.website_url || '',
  }));

  useEffect(() => {
    if (!user) return;
    setFormData((prev) => ({
      ...prev,
      name: user.display_name || '',
      title: user.headline || '',
      dinNumber: user.din_number || '',
      location: user.region || '',
      email: user.email || '',
      phone: user.phone || '',
      educations: parseEditLines(user.education),
      priorRoles: parseEditLines(user.prior_role),
      bio: user.bio || '',
      founderVision: user.founder_vision || '',
      avatarUrl: user.avatar_url || '',
      avatarInitials: user.avatar_initials || initialsFrom(user.display_name),
      linkedin: user.linkedin_url || '',
      twitter: user.twitter_url || '',
      github: user.github_url || '',
      personalSite: user.website_url || '',
    }));

    let active = true;
    api.organizations
      .mine()
      .then((orgs) => {
        if (!active || !Array.isArray(orgs)) return;
        const startupOrg = orgs.find((o) => o.kind === 'startup') || orgs[0];
        if (startupOrg?.name) {
          setFormData((prev) => ({ ...prev, company: startupOrg.name }));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const handleImageUpload = () => {
    toast({
      title: 'Photo upload arrives with file storage (Step 4). Add an image URL instead.',
    });
  };

  const pickAvatarBg = (col) => {
    setFormData((prev) => ({ ...prev, avatarBg: col }));
    if (typeof window !== 'undefined') window.localStorage.setItem('forma.avatar_bg', col);
  };

  const updateListField = (key, index, value) => {
    setFormData((prev) => ({
      ...prev,
      [key]: prev[key].map((item, i) => (i === index ? value : item)),
    }));
  };

  const addListField = (key) => {
    setFormData((prev) => ({
      ...prev,
      [key]: [...prev[key], ''],
    }));
  };

  const removeListField = (key, index) => {
    setFormData((prev) => {
      const next = prev[key].filter((_, i) => i !== index);
      return { ...prev, [key]: next.length > 0 ? next : [''] };
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await api.users.updateMe({
        display_name: formData.name,
        headline: formData.title || null,
        din_number: formData.dinNumber || null,
        region: formData.location || null,
        phone: formData.phone || null,
        education: joinLines(formData.educations) || null,
        prior_role: joinLines(formData.priorRoles) || null,
        bio: formData.bio || null,
        founder_vision: formData.founderVision || null,
        avatar_url: formData.avatarUrl || null,
        avatar_initials: formData.avatarInitials || null,
        linkedin_url: formData.linkedin || null,
        twitter_url: formData.twitter || null,
        github_url: formData.github || null,
        website_url: formData.personalSite || null,
      });
      await refreshUser();
      toast({ title: 'Founder profile changes saved successfully.' });
      setTimeout(() => {
        router.push('/startup/user-profile');
      }, 1200);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save your profile. Please try again.',
        variant: 'warn',
      });
    } finally {
      setSaving(false);
    }
  };

  const trackedFields = [
    formData.name,
    formData.title,
    formData.location,
    formData.bio,
    formData.founderVision,
    joinLines(formData.educations),
    joinLines(formData.priorRoles),
    formData.linkedin || formData.personalSite,
  ];
  const filledCount = trackedFields.filter((v) => String(v || '').trim().length > 0).length;
  const completionPct = Math.round((filledCount / trackedFields.length) * 100);

  return (
    <AppShell role="startup" userName={formData.name || user?.display_name} userAvatarUrl={formData.avatarUrl || user?.avatar_url}>
      {loading ? (
        <EditUserProfileSkeleton />
      ) : (
        <>
          <PageHeader
            breadcrumbs={[
              { label: 'Personal Profile', href: '/startup/user-profile' },
              { label: 'Edit' },
            ]}
            title="Edit Founder Personal Profile"
            subtitle="Update your founder bio, monogram or photo, credentials, and verification links."
            actions={
              <>
                <Link href="/startup/user-profile" className="fm-btn fm-btn--ghost">
                  Cancel
                </Link>
                <Button type="submit" form="founder-edit-form" variant="dark" loading={saving}>
                  <Icon name="done" size={16} />
                  {saving ? 'Saving…' : 'Save profile'}
                </Button>
              </>
            }
          />

          <div style={{ maxWidth: 880, width: '100%', marginInline: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
            <Card>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 8 }}>
                <span style={{ fontWeight: 600 }}>Profile completeness</span>
                <span style={{ color: 'var(--fm-muted)' }}>{completionPct}%</span>
              </div>
              <ProgressBar value={completionPct} label="Founder profile completeness" />
            </Card>

            <form
              id="founder-edit-form"
              onSubmit={handleSave}
              style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}
            >
              {/* Section 1: Profile Picture / Monogram */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="users" size={18} />
                  Profile Picture (Display Picture)
                </h2>
                <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Customize your monogram avatar. Appears on your founder profile, community answers, and deals.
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
                      fontFamily: 'var(--fm-font-display)',
                      fontSize: 26,
                      fontWeight: 700,
                      border: '2px solid var(--fm-border)',
                      flexShrink: 0,
                    }}
                  >
                    {formData.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={formData.avatarUrl}
                        alt={formData.name || 'Founder avatar'}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <span>{formData.avatarInitials || '?'}</span>
                    )}
                  </div>

                  <div style={{ flex: '1 1 260px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png, image/jpeg, image/webp"
                        disabled
                        style={{ display: 'none' }}
                      />
                      <Button
                        variant="ghost"
                        onClick={handleImageUpload}
                        title="File uploads arrive with Step 4"
                      >
                        <Icon name="upload" size={16} />
                        Upload New Photo
                      </Button>

                      {formData.avatarUrl && (
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setFormData((prev) => ({ ...prev, avatarUrl: '' }));
                            toast({ title: 'Custom photo removed. Reverted to monogram.' });
                          }}
                        >
                          <Icon name="delete" size={16} />
                          Remove Photo
                        </Button>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                      <label style={labelStyle}>
                        <span>Avatar Image URL</span>
                        <input
                          type="url"
                          value={formData.avatarUrl}
                          onChange={(e) => setFormData({ ...formData, avatarUrl: e.target.value })}
                          placeholder="https://..."
                          style={inputStyle}
                        />
                      </label>
                      <label style={labelStyle}>
                        <span>Monogram Initials</span>
                        <input
                          type="text"
                          maxLength={3}
                          value={formData.avatarInitials}
                          onChange={(e) => setFormData({ ...formData, avatarInitials: e.target.value.toUpperCase() })}
                          placeholder="e.g. AK"
                          style={inputStyle}
                        />
                      </label>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>Monogram Color:</span>
                      {PRESET_COLORS.map((col) => (
                        <button
                          key={col.hex}
                          type="button"
                          onClick={() => pickAvatarBg(col.hex)}
                          aria-label={`Select ${col.name} monogram color`}
                          aria-pressed={formData.avatarBg === col.hex}
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: '50%',
                            backgroundColor: col.hex,
                            border: formData.avatarBg === col.hex ? '2px solid var(--fm-ink)' : '2px solid var(--fm-surface)',
                            cursor: 'pointer',
                            transform: formData.avatarBg === col.hex ? 'scale(1.12)' : 'none',
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </Card>

              {/* Section 2: Founder Information */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 16px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="startupProfile" size={18} />
                  Founder Information
                </h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                  <label style={labelStyle}>
                    <span>Full Name *</span>
                    <input
                      type="text"
                      required
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Executive Role / Title</span>
                    <input
                      type="text"
                      value={formData.title}
                      onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Associated Company</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <input
                        type="text"
                        disabled
                        value={formData.company}
                        placeholder="Managed in Startup Profile"
                        style={disabledInputStyle}
                      />
                      <Link href="/startup/profile" className="fm-link" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                        Company Profile
                      </Link>
                    </div>
                  </label>
                  <label style={labelStyle}>
                    <span>Phone Number</span>
                    <input
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      placeholder="e.g. +91 98765 43210"
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Location (City &amp; Base)</span>
                    <input
                      type="text"
                      value={formData.location}
                      onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Primary Email</span>
                    <input
                      type="email"
                      disabled
                      value={formData.email}
                      style={disabledInputStyle}
                    />
                  </label>
                </div>
              </Card>

              {/* Section 3: Bio & Founder Vision */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 16px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="readiness" size={18} />
                  Founder Biography &amp; Vision
                </h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <label style={labelStyle}>
                    <span>Personal Bio &amp; Background</span>
                    <textarea
                      rows={5}
                      value={formData.bio}
                      onChange={(e) => setFormData({ ...formData, bio: e.target.value })}
                      style={textareaStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Why I Built This Company (Founder Vision)</span>
                    <textarea
                      rows={4}
                      value={formData.founderVision}
                      onChange={(e) => setFormData({ ...formData, founderVision: e.target.value })}
                      style={textareaStyle}
                    />
                  </label>
                </div>
              </Card>

              {/* Section 4: Education & Track Record */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="documents" size={18} />
                  Education &amp; Track Record
                </h2>
                <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Your career timeline shown to mentors and investors.
                </p>

                <div style={{ position: 'relative', paddingLeft: 24, display: 'flex', flexDirection: 'column', gap: 18 }}>
                  <div
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: 7,
                      top: 8,
                      bottom: 18,
                      width: 2,
                      background: 'var(--fm-border)',
                    }}
                  />

                  <div style={{ position: 'relative' }}>
                    <span
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: -24,
                        top: 4,
                        width: 16,
                        height: 16,
                        borderRadius: '50%',
                        background: 'var(--fm-forest)',
                        border: '3px solid var(--fm-surface)',
                        boxShadow: '0 0 0 1px var(--fm-forest)',
                      }}
                    />
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--fm-ink)' }}>
                        {formData.title || 'Founder'}
                      </span>
                      <Badge variant="ok">Current</Badge>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                      {formData.company ? `${formData.company} · ` : ''}Synced from Founder Information above
                    </div>
                  </div>

                  {formData.priorRoles.map((role, idx) => (
                    <div key={`prior-${idx}`} style={{ position: 'relative' }}>
                      <span
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: -24,
                          top: 4,
                          width: 16,
                          height: 16,
                          borderRadius: '50%',
                          background: 'var(--fm-surface)',
                          border: '3px solid var(--fm-ink)',
                        }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {idx === 0 && (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <span style={{ fontSize: 13, fontWeight: 600 }}>Prior Key Experience / Ex-Company</span>
                            <Button type="button" variant="ghost" onClick={() => addListField('priorRoles')} style={{ height: 30, padding: '0 10px', fontSize: 12 }}>
                              + Add experience
                            </Button>
                          </div>
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <input
                            type="text"
                            aria-label={`Prior Key Experience ${idx + 1}`}
                            value={role}
                            onChange={(e) => updateListField('priorRoles', idx, e.target.value)}
                            placeholder="e.g. Ex-Lead PM @ Razorpay"
                            style={inputStyle}
                          />
                          {formData.priorRoles.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              aria-label={`Remove experience ${idx + 1}`}
                              onClick={() => removeListField('priorRoles', idx)}
                              style={{ height: 44, padding: '0 12px', flexShrink: 0 }}
                            >
                              <Icon name="delete" size={16} />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}

                  {formData.educations.map((edu, idx) => (
                    <div key={`edu-${idx}`} style={{ position: 'relative' }}>
                      <span
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: -24,
                          top: 4,
                          width: 16,
                          height: 16,
                          borderRadius: '50%',
                          background: 'var(--fm-surface)',
                          border: '3px solid var(--fm-muted)',
                        }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {idx === 0 && (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <span style={{ fontSize: 13, fontWeight: 600 }}>Highest Degree &amp; Alma Mater</span>
                            <Button type="button" variant="ghost" onClick={() => addListField('educations')} style={{ height: 30, padding: '0 10px', fontSize: 12 }}>
                              + Add education
                            </Button>
                          </div>
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <input
                            type="text"
                            aria-label={`Education ${idx + 1}`}
                            value={edu}
                            onChange={(e) => updateListField('educations', idx, e.target.value)}
                            placeholder="e.g. B.Tech Computer Science, IIT Bombay (2018)"
                            style={inputStyle}
                          />
                          {formData.educations.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              aria-label={`Remove education ${idx + 1}`}
                              onClick={() => removeListField('educations', idx)}
                              style={{ height: 44, padding: '0 12px', flexShrink: 0 }}
                            >
                              <Icon name="delete" size={16} />
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              {/* Section 5: Governance & Directorships */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="policies" size={18} />
                  Governance &amp; Directorships
                </h2>
                <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Your MCA Director Identification Number (DIN) for board &amp; compliance verification.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                  <label style={labelStyle}>
                    <span>MCA Director Identification Number (DIN)</span>
                    <input
                      type="text"
                      value={formData.dinNumber}
                      onChange={(e) => setFormData({ ...formData, dinNumber: e.target.value })}
                      placeholder="e.g. DIN: 08942119"
                      style={inputStyle}
                    />
                  </label>
                </div>
              </Card>

              {/* Section 6: Equity & Cap Table */}
              <Card variant="soft">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                  <div>
                    <h2 className="fm-display" style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="investors" size={18} />
                      Equity &amp; Cap Table
                    </h2>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                      Shareholding, vesting schedule, and cap table records are managed in Rounds.
                    </p>
                  </div>
                  <Link href="/startup/rounds" className="fm-btn fm-btn--ghost">
                    Open rounds
                    <Icon name="next" size={14} />
                  </Link>
                </div>
              </Card>

              {/* Section 7: Social Channels */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 16px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="openElsewhere" size={18} />
                  Public Verification Links
                </h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                  <label style={labelStyle}>
                    <span>LinkedIn URL</span>
                    <input
                      type="url"
                      value={formData.linkedin}
                      onChange={(e) => setFormData({ ...formData, linkedin: e.target.value })}
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Twitter / X Profile</span>
                    <input
                      type="url"
                      value={formData.twitter}
                      onChange={(e) => setFormData({ ...formData, twitter: e.target.value })}
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>GitHub Profile</span>
                    <input
                      type="url"
                      value={formData.github}
                      onChange={(e) => setFormData({ ...formData, github: e.target.value })}
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Personal Website / Blog</span>
                    <input
                      type="url"
                      value={formData.personalSite}
                      onChange={(e) => setFormData({ ...formData, personalSite: e.target.value })}
                      style={inputStyle}
                    />
                  </label>
                </div>
              </Card>

              {/* Save Footer */}
              <Card variant="soft">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                  <span style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
                    Changes are saved to your personal founder record and reflected across verified role lounges.
                  </span>
                  <div style={{ display: 'flex', gap: 10 }}>
                    <Link href="/startup/user-profile" className="fm-btn fm-btn--ghost">
                      Cancel
                    </Link>
                    <Button type="submit" variant="primary" loading={saving}>
                      <Icon name="done" size={16} />
                      {saving ? 'Saving…' : 'Save Changes'}
                    </Button>
                  </div>
                </div>
              </Card>
            </form>
          </div>
        </>
      )}
    </AppShell>
  );
}

export default function StartupUserProfileEditPage() {
  return (
    <ToastProvider>
      <StartupUserProfileEditInner />
    </ToastProvider>
  );
}
