'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { fieldErrorsFrom } from '@/components/async-state';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { VisibilitySettingsSkeleton } from './loading';

const VISIBILITY_LABELS: Record<string, string> = {
  private: 'Private',
  mentors: 'Mentors only',
  mentors_and_investors: 'Mentors and verified investors',
  public: 'Public',
};

const VISIBILITY_VALUES: Record<string, string> = {
  Private: 'private',
  'Mentors only': 'mentors',
  'Mentors and verified investors': 'mentors_and_investors',
  Public: 'public',
};

const VISIBILITY_OPTIONS = [
  {
    label: 'Private',
    description: 'Only your team can view your startup.',
  },
  {
    label: 'Mentors only',
    description: 'Your assigned mentors can see shared information.',
  },
  {
    label: 'Mentors and verified investors',
    description: 'Approved, verified investors can discover your public profile.',
  },
  {
    label: 'Public',
    description: 'Anyone can view your public startup profile.',
  },
] as const;

const SECTION_TOGGLES: Array<{ key: keyof SectionToggles; label: string }> = [
  { key: 'summary', label: 'Profile summary' },
  { key: 'traction', label: 'Traction numbers' },
  { key: 'team', label: 'Team details' },
  { key: 'funding', label: 'Funding details' },
  { key: 'round', label: 'Round information' },
  { key: 'readiness', label: 'Readiness score and badge' },
];

type SectionToggles = {
  summary: boolean;
  traction: boolean;
  team: boolean;
  funding: boolean;
  round: boolean;
  readiness: boolean;
};

function investorVisibilityEnabled(profileVisibility?: string | null): boolean {
  return profileVisibility === 'public' || profileVisibility === 'mentors_and_investors';
}

function VisibilitySettingsContent() {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [orgId, setOrgId] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [profile, setProfile] = useState<Record<string, unknown> | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [vis, setVis] = useState('Mentors and verified investors');
  const [visible, setVisible] = useState(false);
  const [toggles, setToggles] = useState<SectionToggles>({
    summary: true,
    traction: false,
    team: true,
    funding: false,
    round: true,
    readiness: true,
  });
  const [saving, setSaving] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    (async () => {
      setPhase('loading');
      setErrorMsg('');
      try {
        const orgs = await api.organizations.mine();
        const startup = orgs.find((o) => o.type === 'startup') || null;
        if (cancelledRef.current) return;
        if (!startup) {
          setOrgId(null);
          setPhase('error');
          setErrorMsg('No startup organization found for your account.');
          return;
        }
        setOrgId(startup.id);
        setCanEdit(['owner', 'admin', 'member'].includes(startup.my_role ?? ''));

        const prof = await api.startupProfile.get(startup.id);
        if (cancelledRef.current) return;
        setProfile(prof as unknown as Record<string, unknown>);
        const visKey = prof.profile_visibility || 'private';
        setVisible(investorVisibilityEnabled(visKey));
        setVis(VISIBILITY_LABELS[visKey] || visKey);
        setToggles({
          summary: Boolean(prof.summary_public),
          traction: Boolean(prof.traction_public),
          team: Boolean(prof.team_public),
          funding: Boolean(prof.funding_public),
          round: Boolean(prof.round_public),
          readiness: Boolean(prof.readiness_public),
        });
        setPhase('ready');
      } catch (err) {
        if (cancelledRef.current) return;
        setPhase('error');
        setErrorMsg(err instanceof ApiError ? err.message : 'Could not load your visibility settings.');
      }
    })();

    return () => {
      cancelledRef.current = true;
    };
  }, [user?.id, reloadKey]);

  const saveVisibility = async (body: Record<string, unknown>, { silent = false } = {}) => {
    if (!orgId) return false;
    setSaving(true);
    setFormErrors({});
    try {
      const updated = await api.startupProfile.update(orgId, body);
      if (cancelledRef.current) return false;
      setProfile(updated as unknown as Record<string, unknown>);
      setVisible(investorVisibilityEnabled(updated.profile_visibility));
      setVis(VISIBILITY_LABELS[updated.profile_visibility] || updated.profile_visibility);
      if (!silent) toast({ title: 'Investor visibility settings saved.' });
      return true;
    } catch (err) {
      if (cancelledRef.current) return false;
      if (err instanceof ApiError && err.status === 422) {
        setFormErrors(fieldErrorsFrom(err) as Record<string, string>);
      } else if (err instanceof ApiError && err.status === 403) {
        toast({ title: 'You need an owner, admin or member role to change visibility.', variant: 'warn' });
      } else {
        toast({
          title: err instanceof ApiError ? err.message : 'Could not save your visibility settings.',
          variant: 'warn',
        });
      }
      return false;
    } finally {
      if (!cancelledRef.current) setSaving(false);
    }
  };

  const handleSave = async () => {
    if (!orgId || saving) return;
    await saveVisibility({
      profile_visibility: VISIBILITY_VALUES[vis] || vis,
      summary_public: toggles.summary,
      traction_public: toggles.traction,
      team_public: toggles.team,
      funding_public: toggles.funding,
      round_public: toggles.round,
      readiness_public: toggles.readiness,
    });
  };

  const handlePauseToggle = async () => {
    if (!orgId || saving) return;
    const wasVisible = visible;
    const next = wasVisible ? 'private' : 'mentors_and_investors';
    setVisible(!wasVisible);
    setVis(VISIBILITY_LABELS[next]);
    const ok = await saveVisibility({ profile_visibility: next }, { silent: true });
    if (!ok) {
      setVisible(wasVisible);
      const prevVis = typeof profile?.profile_visibility === 'string' ? profile.profile_visibility : '';
      setVis(VISIBILITY_LABELS[prevVis] || 'Mentors and verified investors');
      toast({
        title: formErrors.profile_visibility || 'Could not change visibility.',
        variant: 'warn',
      });
    } else {
      toast({ title: wasVisible ? 'Investor visibility paused.' : 'Investor visibility resumed.' });
    }
  };

  const handlePreview = async () => {
    if (!orgId) return;
    try {
      const preview = await api.startupProfile.preview(orgId);
      toast({
        title: preview.visible_to_public
          ? 'Investor preview: your profile is visible to the public.'
          : 'Investor preview: your profile is not visible to the public.',
      });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not open the investor preview.',
        variant: 'warn',
      });
    }
  };

  const enabledSectionsCount = Object.values(toggles).filter(Boolean).length;

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' ? (
        <VisibilitySettingsSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Investors', href: '/startup/investors' },
              { label: 'Visibility settings' },
            ]}
            title="Investor visibility"
            subtitle="Control who can discover your startup and which sections are shared."
            actions={
              <>
                <Link href="/startup/investors" className="fm-btn fm-btn--ghost">
                  Investor hub
                </Link>
                <Button
                  variant="dark"
                  loading={saving}
                  disabled={phase !== 'ready' || !canEdit}
                  title={canEdit ? '' : 'Only owners, admins and members can change visibility.'}
                  onClick={handleSave}
                >
                  {saving ? 'Saving…' : 'Save changes'}
                </Button>
              </>
            }
          />

          {phase === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load visibility settings</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{errorMsg}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : profile ? (
            <>
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant="lg">
                    <h2 className="fm-section-title" style={{ marginBottom: 14 }}>
                      Who can see my startup
                    </h2>
                    <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {VISIBILITY_OPTIONS.map((opt) => {
                        const checked = vis === opt.label;
                        return (
                          <label
                            key={opt.label}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 12,
                              padding: 14,
                              borderRadius: 'var(--fm-r-sm)',
                              border: `1px solid ${checked ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                              background: checked ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                              cursor: canEdit ? 'pointer' : 'not-allowed',
                            }}
                          >
                            <input
                              type="radio"
                              name="visibility"
                              checked={checked}
                              disabled={!canEdit}
                              onChange={() => {
                                setVis(opt.label);
                                setVisible(investorVisibilityEnabled(VISIBILITY_VALUES[opt.label]));
                              }}
                              style={{ marginTop: 3 }}
                            />
                            <span style={{ flex: 1 }}>
                              <strong style={{ display: 'block', fontSize: 14 }}>{opt.label}</strong>
                              <span className="fm-muted" style={{ display: 'block', fontSize: 13, marginTop: 2 }}>
                                {opt.description}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </fieldset>

                    {formErrors.profile_visibility && (
                      <p role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)', marginTop: 10 }}>
                        {formErrors.profile_visibility}
                      </p>
                    )}

                    {!canEdit && (
                      <p className="fm-muted" style={{ fontSize: 12, margin: '12px 0 0' }}>
                        You are a viewer in this organization. Visibility changes are saved by owners, admins and members.
                      </p>
                    )}
                  </Card>

                  <Card variant="lg">
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
                      <h2 className="fm-section-title">What investors can see</h2>
                      <Button variant="sm" onClick={handlePreview}>
                        <span>Preview as investor</span>
                        <Icon name="openElsewhere" size={14} />
                      </Button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {SECTION_TOGGLES.map((item) => (
                        <div
                          key={item.key}
                          style={{
                            padding: '6px 0',
                            borderBottom: '1px solid var(--fm-border)',
                          }}
                        >
                          <Switch
                            label={item.label}
                            checked={toggles[item.key]}
                            disabled={!canEdit}
                            onCheckedChange={(checked) =>
                              setToggles((prev) => ({ ...prev, [item.key]: checked }))
                            }
                          />
                        </div>
                      ))}
                    </div>
                  </Card>
                </div>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant={visible ? 'hero' : 'lg'}>
                    <div
                      className="fm-eyebrow"
                      style={visible ? { color: 'rgba(246,241,231,0.72)' } : undefined}
                    >
                      Current status
                    </div>
                    <div style={{ marginTop: 10 }}>
                      <Badge variant={visible ? 'soft' : 'neutral'}>
                        {vis}
                      </Badge>
                    </div>
                    <p
                      style={{
                        fontSize: 13,
                        margin: '12px 0 18px',
                        lineHeight: 1.5,
                        opacity: visible ? 0.9 : 1,
                        color: visible ? 'inherit' : 'var(--fm-muted)',
                      }}
                    >
                      {enabledSectionsCount} of {SECTION_TOGGLES.length} profile sections are enabled for investor viewing.
                    </p>
                    <Link
                      href="/startup/investors/discover"
                      className={`fm-btn ${visible ? 'fm-btn--light' : 'fm-btn--dark'}`}
                      style={{ color: visible ? 'var(--fm-green-deep)' : 'var(--fm-cream)' }}
                    >
                      <Icon name="search" size={16} />
                      <span>Find investors</span>
                    </Link>
                  </Card>

                  <Card variant="warn">
                    <div className="fm-eyebrow" style={{ color: 'var(--fm-amber-ink)' }}>
                      Pause investor visibility
                    </div>
                    <p style={{ fontSize: 13, margin: '8px 0 14px', lineHeight: 1.5, color: 'var(--fm-amber-ink)' }}>
                      Temporarily hide your profile without deleting information or past activity.
                    </p>
                    <Button
                      variant={visible ? 'ghost' : 'dark'}
                      disabled={!canEdit || saving}
                      loading={saving}
                      onClick={handlePauseToggle}
                    >
                      {visible ? 'Pause visibility' : 'Resume visibility'}
                    </Button>
                  </Card>
                </aside>
              </div>

              <div className="fm-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <Icon name="info" size={14} />
                <span>
                  The platform introduces startups and investors. It is not a broker or adviser unless licensed. Get your own legal and financial advice.
                </span>
              </div>
            </>
          ) : (
            <Card variant="lg">
              <EmptyState
                icon="settings"
                title="No startup profile found"
                description="Create your startup profile to configure investor visibility."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function InvestorVisibilitySettingsPage() {
  return (
    <ToastProvider>
      <VisibilitySettingsContent />
    </ToastProvider>
  );
}
