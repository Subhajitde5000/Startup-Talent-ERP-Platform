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
import { InvestorProfileEditSkeleton } from './loading';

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

function InvestorProfileEditContent() {
  const router = useRouter();
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const [orgId, setOrgId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const fileInputRef = useRef(null);

  const notify = (msg, variant = 'success') => {
    toast({ title: msg, variant });
  };

  const [formData, setFormData] = useState({
    name: '',
    handle: '',
    title: '',
    firm: '',
    location: '',
    email: '',
    avatarUrl: '',
    avatarInitials: '',
    avatarBg: '#1F3D33',
    ticketSizeRange: '',
    stageFocus: '',
    sectors: [],
    newSectorInput: '',
    thesis: '',
    sebiRegistration: '',
    custodyBank: '',
    linkedin: '',
    twitter: '',
    website: '',
  });

  const [prefs, setPrefs] = useState({
    minTicket: '',
    maxTicket: '',
    stageFocus: [],
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const orgs = await api.organizations.mine();
        const firm = orgs.find((o) => o.type === 'investor_firm');
        if (cancelled) return;
        if (firm) {
          setOrgId(firm.id);
        }
        setFormData((prev) => ({
          ...prev,
          firm: firm?.name || '',
          thesis: firm?.summary || '',
          location: firm?.city || '',
          website: firm?.website || '',
          name: user?.display_name || '',
          handle: user?.handle || '',
          title: user?.headline || '',
          email: user?.email || '',
          linkedin: user?.linkedin_url || '',
          twitter: user?.twitter_url || '',
          avatarInitials:
            user?.avatar_initials ||
            firm?.logo_initials ||
            (user?.display_name || firm?.name || user?.email || 'I').slice(0, 2).toUpperCase(),
        }));
      } catch (err) {
        if (!cancelled) {
          notify(err instanceof ApiError ? err.message : 'Could not load your organization.', 'error');
        }
      }

      try {
        const pref = await api.investorPreferences.get();
        if (cancelled) return;
        setPrefs({
          minTicket: pref.min_ticket != null ? String(pref.min_ticket) : '',
          maxTicket: pref.max_ticket != null ? String(pref.max_ticket) : '',
          stageFocus: pref.stage_focus || [],
        });
        setFormData((prev) => ({ ...prev, sectors: pref.sectors || [] }));
      } catch (err) {
        if (!cancelled && err instanceof ApiError && err.status !== 404) {
          notify(err.message, 'error');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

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

  const handleAddSector = () => {
    if (formData.newSectorInput.trim()) {
      setFormData((prev) => ({
        ...prev,
        sectors: [...prev.sectors, prev.newSectorInput.trim()],
        newSectorInput: '',
      }));
    }
  };

  const handleRemoveSector = (idx) => {
    setFormData((prev) => ({
      ...prev,
      sectors: prev.sectors.filter((_, i) => i !== idx),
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
        headline: formData.title || null,
        linkedin_url: formData.linkedin || null,
        twitter_url: formData.twitter || null,
        website_url: formData.website || null,
      });
      await refreshUser();
      const payload = {
        name: formData.firm,
        summary: formData.thesis || null,
        website: formData.website || null,
        city: formData.location || null,
      };
      if (orgId) {
        await api.organizations.update(orgId, payload);
      } else {
        const created = await api.organizations.create({
          name: formData.firm,
          type: 'investor_firm',
        });
        setOrgId(created.id);
        await api.organizations.update(created.id, payload);
      }
      notify('Investor thesis and profile saved successfully.');
      setTimeout(() => {
        router.push('/investor/profile');
      }, 900);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not save the profile.', 'error');
      setSaving(false);
    }
  };

  const savePreferences = async () => {
    setSaving(true);
    try {
      const payload = {
        sectors: formData.sectors,
        stage_focus: prefs.stageFocus,
        min_ticket: prefs.minTicket !== '' ? prefs.minTicket : null,
        max_ticket: prefs.maxTicket !== '' ? prefs.maxTicket : null,
      };
      await api.investorPreferences.update(payload);
      notify('Investment preferences saved.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not save investment preferences.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell role="investor">
      <div style={{ maxWidth: 920, width: '100%', marginInline: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Workspace', href: '/investor/dashboard' },
            { label: 'Investor Profile', href: '/investor/profile' },
            { label: 'Edit' },
          ]}
          title="Edit Investor Profile & Syndicate Thesis"
          subtitle="Update your firm thesis, ticket range, target sectors, and public links."
          actions={
            <>
              <Link href="/investor/profile" className="fm-btn fm-btn--ghost">
                Cancel
              </Link>
              <Button
                type="submit"
                form="investor-edit-form"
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

        {loading ? (
          <InvestorProfileEditSkeleton />
        ) : (
          <form
            id="investor-edit-form"
            onSubmit={handleSave}
            style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}
          >
            {/* Section 1: Display Picture */}
            <Card variant="lg">
              <h2 className="fm-section-title">Investor Display Picture (DP)</h2>
              <p className="fm-muted" style={{ fontSize: 13, margin: '4px 0 16px' }}>
                Upload your executive photo or choose an avatar color. Displayed on deal pipeline communications and syndicate discussions.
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
                      alt={formData.name || 'Investor'}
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
                      <span>Upload Photo</span>
                    </Button>
                    {formData.avatarUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setFormData((prev) => ({ ...prev, avatarUrl: '' }));
                          notify('Photo removed.');
                        }}
                      >
                        <Icon name="delete" size={16} />
                        <span>Remove Photo</span>
                      </Button>
                    )}
                  </div>
                  <span className="fm-muted" style={{ fontSize: 12 }}>
                    Square JPG, PNG or WEBP (Max 5MB).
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

            {/* Section 2: Identity */}
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Investor &amp; Syndicate Identity</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Investor Full Name *</span>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Syndicate Firm / Fund Name *</span>
                  <input
                    type="text"
                    required
                    value={formData.firm}
                    onChange={(e) => setFormData({ ...formData, firm: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Role Title</span>
                  <input
                    type="text"
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Operating Base / Location</span>
                  <input
                    type="text"
                    value={formData.location}
                    onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>
              </div>
            </Card>

            {/* Section 3: Mandate & Ticket Sizes */}
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Investment Mandate &amp; Ticket Sizes</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Min check size (₹)</span>
                  <input
                    type="number"
                    min="0"
                    step="100000"
                    value={prefs.minTicket}
                    onChange={(e) => setPrefs((prev) => ({ ...prev, minTicket: e.target.value }))}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Max check size (₹)</span>
                  <input
                    type="number"
                    min="0"
                    step="100000"
                    value={prefs.maxTicket}
                    onChange={(e) => setPrefs((prev) => ({ ...prev, maxTicket: e.target.value }))}
                    style={INPUT_STYLE}
                  />
                </label>
              </div>

              <div style={{ marginTop: 14 }}>
                <div className="fm-eyebrow" style={{ marginBottom: 8 }}>Stage focus</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {[
                    ['idea', 'Idea'],
                    ['prototype', 'Prototype'],
                    ['early_revenue', 'Early revenue'],
                    ['growth', 'Growth'],
                    ['mature', 'Mature'],
                  ].map(([value, label]) => (
                    <label
                      key={value}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '8px 12px',
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={prefs.stageFocus.includes(value)}
                        onChange={(e) =>
                          setPrefs((prev) => ({
                            ...prev,
                            stageFocus: e.target.checked
                              ? [...prev.stageFocus, value]
                              : prev.stageFocus.filter((x) => x !== value),
                          }))
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <Button type="button" variant="ghost" loading={saving} disabled={saving} onClick={savePreferences}>
                  <Icon name="done" size={16} />
                  <span>Save investment preferences</span>
                </Button>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600, marginTop: 16 }}>
                <span className="fm-eyebrow">Core Investment Thesis &amp; What We Back *</span>
                <textarea
                  rows={4}
                  required
                  value={formData.thesis}
                  onChange={(e) => setFormData({ ...formData, thesis: e.target.value })}
                  style={{ ...INPUT_STYLE, minHeight: 110, lineHeight: 1.5 }}
                />
              </label>
            </Card>

            {/* Section 4: Target Sectors */}
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Target Sectors of Interest</h2>
              {formData.sectors.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                  {formData.sectors.map((sec, i) => (
                    <Badge key={`${sec}-${i}`} variant="neutral">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span>{sec}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${sec}`}
                          onClick={() => handleRemoveSector(i)}
                          style={{
                            background: 'none',
                            border: 0,
                            padding: 2,
                            cursor: 'pointer',
                            color: 'var(--fm-muted)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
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
                  placeholder="Add sector (e.g. ClimateTech / Carbon Accounting)"
                  value={formData.newSectorInput}
                  onChange={(e) => setFormData({ ...formData, newSectorInput: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSector();
                    }
                  }}
                  style={{ ...INPUT_STYLE, maxWidth: 340, flex: '1 1 220px' }}
                />
                <Button type="button" variant="ghost" onClick={handleAddSector}>
                  <Icon name="add" size={16} />
                  <span>Add Sector</span>
                </Button>
              </div>
            </Card>

            {/* Section 5: Online Presence */}
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Online Presence &amp; Deal Submissions</h2>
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
                  <span className="fm-eyebrow">Twitter / X Profile</span>
                  <input
                    type="url"
                    value={formData.twitter}
                    onChange={(e) => setFormData({ ...formData, twitter: e.target.value })}
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Syndicate Website / AngelList URL</span>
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
                  Changes are reflected on the accredited investor network and portfolio listings.
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Link href="/investor/profile" className="fm-btn fm-btn--ghost">
                    Cancel
                  </Link>
                  <Button type="submit" variant="dark" loading={saving} disabled={saving}>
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

export default function InvestorProfileEditPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorProfileEditSkeleton />}>
        <InvestorProfileEditContent />
      </Suspense>
    </ToastProvider>
  );
}
