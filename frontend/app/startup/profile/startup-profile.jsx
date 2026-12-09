'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError, fileFieldErrors } from '@/lib/api/client';
import FileUploadControl from '@/components/files/FileUploadControl';
import PrivateFileImage from '@/components/files/PrivateFileImage';
import OrganizationFiles from '@/components/files/OrganizationFiles';
import { PublicDocumentsPanel } from '@/components/data-room/shared';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  ChecklistRow,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  ProgressRing,
  SkeletonCard,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { StartupProfileSkeleton } from './loading';

const emptyData = {
  name: '',
  summary: '',
  website: '',
  location: '',
  year: '',
  tagline: '',
  sector: '',
  business: '',
  problem: '',
  solution: '',
  market: '',
  legalEntity: '',
};

const VISIBILITY_OPTIONS = [
  { value: 'private', label: 'Private', desc: 'Only your team can see this profile.' },
  { value: 'mentors', label: 'Mentors only', desc: 'Visible to your assigned mentors.' },
  {
    value: 'mentors_and_investors',
    label: 'Mentors and investors',
    desc: 'Discoverable by approved mentors and investors.',
  },
  { value: 'public', label: 'Public', desc: 'Anyone with your link can discover this profile.' },
];

const VIEW_CHIPS = [
  { value: 'Edit', label: 'Edit' },
  { value: 'Public preview', label: 'Public preview' },
];

function PublicDocumentsPreview({ orgId }) {
  const loadList = useCallback(
    (signal) => api.dataRooms.orgPublicDocuments(orgId, { limit: 20 }, signal),
    [orgId]
  );
  const loadContent = useCallback(
    (docId, signal) => api.dataRooms.content(docId, undefined, signal),
    []
  );
  return (
    <PublicDocumentsPanel
      loadList={loadList}
      loadContent={loadContent}
      emptyHint="No public documents shared yet. Documents placed in the Public folder of your Data Room appear here."
    />
  );
}

const STAGE_LABELS = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};

const ROLE_LABELS = { owner: 'Founder', admin: 'Admin', member: 'Member', viewer: 'Viewer' };
const EDIT_ROLES = ['owner', 'admin', 'member'];

const FORM_KEY_BY_SERVER = {
  city: 'location',
  founded_year: 'year',
  business_model: 'business',
  legal_entity: 'legalEntity',
};

function errorsFrom(err) {
  const out = {};
  if (err instanceof ApiError && Array.isArray(err.details)) {
    for (const d of err.details) {
      const loc = Array.isArray(d.loc) ? d.loc : [];
      const key = loc[loc.length - 1];
      if (typeof key === 'string') {
        const formKey = FORM_KEY_BY_SERVER[key] || key;
        if (!out[formKey]) out[formKey] = d.msg || 'Invalid value.';
      }
    }
  }
  return out;
}

function StartupProfileInner() {
  const { toast } = useToast();
  const { user } = useAuth();

  const [view, setView] = useState('Edit');
  const [data, setData] = useState(emptyData);
  const [saved, setSaved] = useState(emptyData);
  const [dirty, setDirty] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [visibility, setVisibility] = useState('mentors_and_investors');
  const [shares, setShares] = useState({ traction: true, funding: false, contacts: false });
  const [fileRevision, setFileRevision] = useState(0);
  const [logoError, setLogoError] = useState('');

  const [org, setOrg] = useState(null);
  const [orgId, setOrgId] = useState(null);
  const [orgStatus, setOrgStatus] = useState('loading');
  const [newOrgName, setNewOrgName] = useState('');
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState(null);
  const [profileStatus, setProfileStatus] = useState('loading');
  const [members, setMembers] = useState([]);
  const [membersStatus, setMembersStatus] = useState('loading');
  const [preview, setPreview] = useState(null);
  const [previewStatus, setPreviewStatus] = useState('idle');

  const canEdit = !!org && EDIT_ROLES.includes(org.my_role);
  const canManageLogo = !!org && ['owner', 'admin'].includes(org.my_role);

  const notify = (msg, variant = 'default') => {
    toast({ title: msg, variant });
  };

  const formFrom = (orgRow, prof) => ({
    name: orgRow.name || '',
    summary: orgRow.summary || '',
    website: orgRow.website || '',
    location: orgRow.city || '',
    year: orgRow.founded_year ? String(orgRow.founded_year) : '',
    tagline: prof?.tagline || '',
    sector: prof?.sector || '',
    business: prof?.business_model || '',
    problem: prof?.problem || '',
    solution: prof?.solution || '',
    market: prof?.market || '',
    legalEntity: prof?.legal_entity || '',
  });

  const applyProfileState = (prof) => {
    setProfile(prof);
    setVisibility(prof.profile_visibility);
    setShares({
      traction: prof.traction_public,
      funding: prof.funding_public,
      contacts: prof.contacts_public,
    });
  };

  const hydrate = (orgRow, prof) => {
    setOrg(orgRow);
    setOrgId(orgRow.id);
    const form = formFrom(orgRow, prof);
    setData(form);
    setSaved(form);
    applyProfileState(prof);
    setProfileStatus('ready');
    setOrgStatus('ready');
  };

  const loadMembers = async (id) => {
    setMembersStatus('loading');
    try {
      const page = await api.organizations.members(id);
      setMembers(page.items);
      setMembersStatus('ready');
    } catch {
      setMembersStatus('error');
    }
  };

  const load = async () => {
    setOrgStatus('loading');
    setProfileStatus('loading');
    let startup = null;
    try {
      const orgs = await api.organizations.mine();
      startup = orgs.find((o) => o.type === 'startup') || null;
    } catch (err) {
      setOrgStatus('error');
      notify(err instanceof ApiError ? err.message : 'Could not load your organization.', 'warn');
      return;
    }
    if (!startup) {
      setOrgStatus('none');
      return;
    }
    setOrg(startup);
    setOrgId(startup.id);
    setOrgStatus('ready');
    try {
      const prof = await api.startupProfile.get(startup.id);
      hydrate(startup, prof);
    } catch (err) {
      setProfileStatus('error');
      notify(err instanceof ApiError ? err.message : 'Could not load your startup profile.', 'warn');
      return;
    }
    loadMembers(startup.id);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const loadPreview = async () => {
    if (!orgId) return;
    setPreviewStatus('loading');
    try {
      const p = await api.startupProfile.preview(orgId);
      setPreview(p);
      setPreviewStatus('ready');
    } catch (err) {
      setPreviewStatus('error');
      notify(err instanceof ApiError ? err.message : 'Could not load the preview.', 'warn');
    }
  };

  useEffect(() => {
    if (view === 'Public preview' && orgId) loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, orgId]);

  const createOrg = async () => {
    if (busy || !newOrgName.trim()) return;
    setBusy(true);
    try {
      await api.organizations.create({ name: newOrgName.trim(), type: 'startup' });
      notify('Organization created.');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not create the organization.', 'warn');
    } finally {
      setBusy(false);
    }
  };

  const edit = (key, value) => {
    setData({ ...data, [key]: value });
    setDirty(true);
    if (fieldErrors[key]) {
      const next = { ...fieldErrors };
      delete next[key];
      setFieldErrors(next);
    }
  };

  const save = async () => {
    if (busy || !orgId) return;
    setBusy(true);
    setFieldErrors({});
    try {
      const orgPayload = {
        name: data.name,
        summary: data.summary || null,
        website: data.website || null,
        city: data.location || null,
      };
      if (/^\d{4}$/.test(String(data.year))) orgPayload.founded_year = Number(data.year);
      const orgRow = await api.organizations.update(orgId, orgPayload);
      const prof = await api.startupProfile.update(orgId, {
        tagline: data.tagline || null,
        sector: data.sector || null,
        business_model: data.business || null,
        problem: data.problem || null,
        solution: data.solution || null,
        market: data.market || null,
        legal_entity: data.legalEntity || null,
      });
      hydrate(orgRow, prof);
      setDirty(false);
      notify('Profile updated.');
      if (previewStatus === 'ready') loadPreview();
    } catch (err) {
      const errs = errorsFrom(err);
      if (Object.keys(errs).length) setFieldErrors(errs);
      notify(err instanceof ApiError ? err.message : 'Could not save the profile.', 'warn');
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    setData(saved);
    setFieldErrors({});
    setDirty(false);
    notify('Changes discarded.');
  };

  const patchProfile = async (fields) => {
    if (!orgId || !canEdit) return null;
    try {
      const prof = await api.startupProfile.update(orgId, fields);
      applyProfileState(prof);
      if (previewStatus === 'ready') loadPreview();
      return prof;
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not update sharing settings.', 'warn');
      return null;
    }
  };

  const setVisibilityValue = async (value) => {
    const prev = visibility;
    setVisibility(value);
    const prof = await patchProfile({ profile_visibility: value });
    if (!prof) setVisibility(prev);
  };

  const setShareValue = async (key) => {
    const serverField = {
      traction: 'traction_public',
      funding: 'funding_public',
      contacts: 'contacts_public',
    }[key];
    const prev = shares;
    const next = { ...shares, [key]: !shares[key] };
    setShares(next);
    const prof = await patchProfile({ [serverField]: next[key] });
    if (!prof) setShares(prev);
  };

  const isEdit = view === 'Edit';

  const field = (label, key, opts = {}) => {
    const err = opts.error || fieldErrors[key];
    const inputStyle = {
      width: '100%',
      borderRadius: 12,
      border: '1px solid var(--fm-border)',
      background: disabledBg(canEdit),
      fontSize: 14,
      color: 'var(--fm-ink)',
      padding: opts.area ? 12 : '0 12px',
      height: opts.area ? undefined : 44,
    };
    return (
      <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
        <span>{label}</span>
        {opts.area ? (
          <textarea
            value={data[key]}
            onChange={(e) => edit(key, e.target.value)}
            maxLength={opts.max}
            rows={opts.rows || 4}
            disabled={!canEdit}
            style={{ ...inputStyle, lineHeight: 1.5, fontWeight: 400 }}
          />
        ) : (
          <input
            value={data[key]}
            onChange={(e) => edit(key, e.target.value)}
            maxLength={opts.max}
            disabled={!canEdit}
            style={{ ...inputStyle, fontWeight: 400 }}
          />
        )}
        {err ? (
          <small style={{ color: 'var(--fm-amber-ink)', fontWeight: 500 }} role="alert">
            {err}
          </small>
        ) : (
          opts.max && (
            <small style={{ textAlign: 'right', color: 'var(--fm-muted)', fontWeight: 400 }}>
              {(data[key] || '').length}/{opts.max}
            </small>
          )
        )}
      </label>
    );
  };

  const completenessItems = [
    ['Add a logo', !!(org?.logo_url || org?.logo_file_id)],
    ['Add 2 team members', members.length >= 2],
    ['Upload pitch deck', !!(profile?.pitch_deck_url || profile?.pitch_deck_file_id)],
    ['Verify legal details', !!org?.verified_at],
  ];
  const completenessDone = completenessItems.filter(([, ok]) => ok).length;
  const completenessPct = Math.round((completenessDone / completenessItems.length) * 100);

  const fundingLines = [
    ['Target raise', profile?.target_raise],
    ['Actively raising', profile?.actively_raising],
    ['Funding status', profile?.funding_status],
  ].filter(([, v]) => v);

  const keyFacts = isEdit
    ? [
        ['Stage', profile ? STAGE_LABELS[profile.stage] : '—'],
        ['Readiness', profile?.readiness_score != null ? `${profile.readiness_score} / 100` : '—'],
        ['Founded', data.year || '—'],
        ['Location', data.location || '—'],
        ['Sector', data.sector || '—'],
        ['Business model', data.business || '—'],
      ]
    : [
        ['Stage', preview?.stage ? STAGE_LABELS[preview.stage] : '—'],
        ['Readiness', '—'],
        ['Founded', preview?.founded_year ? String(preview.founded_year) : '—'],
        ['Location', preview?.city || '—'],
        ['Sector', preview?.sector || '—'],
        ['Business model', preview?.business_model || '—'],
      ];

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      {orgStatus === 'loading' || (orgStatus === 'ready' && profileStatus === 'loading') ? (
        <StartupProfileSkeleton />
      ) : orgStatus === 'error' || (orgStatus === 'ready' && profileStatus === 'error') ? (
        <>
          <PageHeader
            breadcrumbs={[{ label: 'Startup workspace · Profile' }]}
            title="Startup profile"
            subtitle="Keep your story, details and sharing preferences up to date."
          />
          <Card variant="warn" role="alert">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <div>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  {orgStatus === 'error' ? 'Could not load your organization' : 'Could not load your startup profile'}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 14 }}>Please check your connection and try again.</p>
              </div>
              <Button variant="dark" onClick={load}>
                Retry
              </Button>
            </div>
          </Card>
        </>
      ) : orgStatus === 'none' ? (
        <>
          <PageHeader
            breadcrumbs={[{ label: 'Startup workspace · Profile' }]}
            title="Startup profile"
            subtitle="Create your startup organization to set up your workspace profile."
          />
          <Card style={{ maxWidth: 560 }}>
            <h2 className="fm-display" style={{ margin: '0 0 6px', fontSize: 20, fontWeight: 700 }}>
              Create your startup organization
            </h2>
            <p style={{ margin: '0 0 16px', fontSize: 14, color: 'var(--fm-muted)' }}>
              Your profile, team and jobs live under one organization. You can rename and complete it any time.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <input
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="Organization name"
                aria-label="Organization name"
                style={{
                  flex: '1 1 220px',
                  height: 44,
                  borderRadius: 'var(--fm-r-pill)',
                  border: '1px solid var(--fm-border)',
                  padding: '0 16px',
                  background: 'var(--fm-surface)',
                }}
              />
              <Button
                variant="primary"
                onClick={createOrg}
                loading={busy}
                disabled={!newOrgName.trim()}
              >
                Create organization
              </Button>
            </div>
          </Card>
        </>
      ) : (
        <>
          <PageHeader
            breadcrumbs={[{ label: `${org?.name || 'Startup workspace'} · Profile` }]}
            title="Startup profile"
            subtitle="Keep your story, details and sharing preferences up to date."
            actions={
              <>
                <Link href="/community/profile" className="fm-btn fm-btn--ghost">
                  <Icon name="community" size={16} />
                  <span>Community Profile</span>
                </Link>
                <FilterChips
                  options={VIEW_CHIPS}
                  value={view}
                  onChange={setView}
                  ariaLabel="Profile view"
                />
                {isEdit && canEdit && (
                  <>
                    <Button variant="ghost" onClick={discard} disabled={!dirty || busy}>
                      Discard
                    </Button>
                    <Button variant="dark" onClick={save} disabled={!dirty} loading={busy}>
                      Save changes
                    </Button>
                  </>
                )}
              </>
            }
          />

          {isEdit && !canEdit && (
            <Banner>You have view-only access to this profile.</Banner>
          )}
          {dirty && isEdit && (
            <Banner
              action={
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button variant="sm" onClick={discard}>Discard</Button>
                  <Button variant="dark" onClick={save} loading={busy} style={{ minHeight: 34, padding: '0 14px', fontSize: 13 }}>
                    Save changes
                  </Button>
                </div>
              }
            >
              You have unsaved changes.
            </Banner>
          )}
          {!isEdit && preview?.visibility === 'private' && (
            <Banner>This profile is private. Only your team can see it.</Banner>
          )}
          {!isEdit && preview && !preview.visible_to_public && preview.visibility !== 'private' && (
            <Banner>
              Only {preview.visibility === 'mentors' ? 'your mentors' : 'mentors and investors'} can discover this profile right now.
            </Banner>
          )}
          {!isEdit && previewStatus === 'loading' && <SkeletonCard lines={2} />}
          {!isEdit && previewStatus === 'error' && (
            <Card variant="warn" role="alert">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span>Could not load the public preview.</span>
                <Button variant="dark" onClick={loadPreview}>Retry</Button>
              </div>
            </Card>
          )}

          {/* Row 1: Hero Identity (2) + Completeness Ring (1) */}
          <div className="fm-row">
            <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 18 }}>
                <div style={{ flexShrink: 0 }}>
                  {isEdit && canManageLogo ? (
                    <FileUploadControl
                      key={orgId}
                      orgId={orgId}
                      kind="logo"
                      label="Upload startup logo"
                      buttonClassName="grid h-20 w-20 place-items-center overflow-hidden rounded-2xl border-2 border-white/25 bg-[#F6F1E7] text-2xl font-bold text-[#1F3D33] disabled:opacity-50"
                      onReady={async (file) => {
                        const updated = await api.organizations.update(orgId, { logo_file_id: file.id });
                        setOrg(updated);
                        setFileRevision((value) => value + 1);
                      }}
                    >
                      {org?.logo_file_id ? (
                        <PrivateFileImage
                          fileId={org.logo_file_id}
                          alt="Startup logo"
                          fallback={(org?.name || 'S').charAt(0)}
                        />
                      ) : (
                        (org?.logo_initials || org?.name || 'S').charAt(0).toUpperCase()
                      )}
                    </FileUploadControl>
                  ) : (
                    <div
                      style={{
                        width: 80,
                        height: 80,
                        borderRadius: 18,
                        overflow: 'hidden',
                        display: 'grid',
                        placeItems: 'center',
                        background: 'var(--fm-cream)',
                        color: 'var(--fm-green-deep)',
                        fontWeight: 800,
                        fontSize: 28,
                      }}
                    >
                      {isEdit && org?.logo_file_id ? (
                        <PrivateFileImage
                          fileId={org.logo_file_id}
                          alt="Startup logo"
                          fallback={(org?.name || 'S').charAt(0)}
                        />
                      ) : (
                        (org?.logo_initials || org?.name || 'S').charAt(0).toUpperCase()
                      )}
                    </div>
                  )}
                  {isEdit && canManageLogo && org?.logo_file_id && (
                    <button
                      type="button"
                      onClick={async () => {
                        setLogoError('');
                        try {
                          setOrg(await api.organizations.update(orgId, { logo_file_id: null }));
                        } catch (error) {
                          setLogoError(
                            Object.values(fileFieldErrors(error)).join(' ') ||
                              error.message ||
                              'Could not remove the uploaded logo.'
                          );
                        }
                      }}
                      style={{
                        display: 'block',
                        marginTop: 6,
                        background: 'none',
                        border: 0,
                        padding: 0,
                        color: '#BFD8CB',
                        fontSize: 11,
                        textDecoration: 'underline',
                        cursor: 'pointer',
                      }}
                    >
                      Remove logo
                    </button>
                  )}
                  {logoError && (
                    <p role="alert" style={{ margin: '4px 0 0', fontSize: 11, color: '#FBEBD0' }}>
                      {logoError}
                    </p>
                  )}
                </div>

                <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 32, lineHeight: 1.1 }}>
                      {isEdit ? data.name : preview?.name || data.name}
                    </h2>
                    {org?.verified_at && <Badge variant="soft">Verified startup</Badge>}
                    {isEdit && profile?.stage && (
                      <Badge variant="warn">Stage: {STAGE_LABELS[profile.stage]}</Badge>
                    )}
                  </div>
                  {isEdit ? (
                    <div style={{ marginTop: 12 }}>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#BFD8CB' }}>
                        <span>Tagline</span>
                        <input
                          value={data.tagline}
                          onChange={(e) => edit('tagline', e.target.value)}
                          maxLength={100}
                          disabled={!canEdit}
                          placeholder="One-line description of what you are building"
                          style={{
                            height: 40,
                            borderRadius: 10,
                            border: '1px solid rgba(246, 241, 231, 0.28)',
                            background: 'rgba(246, 241, 231, 0.1)',
                            color: 'var(--fm-cream)',
                            padding: '0 12px',
                            fontSize: 14,
                          }}
                        />
                      </label>
                    </div>
                  ) : (
                    <p style={{ margin: '8px 0 0', fontSize: 15, color: '#DCEBE3' }}>
                      {preview?.tagline || 'No tagline yet.'}
                    </p>
                  )}
                </div>

                {!isEdit && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <Button variant="light" onClick={() => notify('Intro request started.')}>
                      <Icon name="message" size={16} />
                      Request intro
                    </Button>
                    <Button variant="ghost" onClick={() => notify('Startup saved to shortlist.')}>
                      Shortlist
                    </Button>
                  </div>
                )}
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '10px 20px',
                  borderTop: '1px solid rgba(246, 241, 231, 0.16)',
                  paddingTop: 14,
                  fontSize: 13,
                  color: '#DCEBE3',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Icon name="startupProfile" size={15} />
                  {isEdit ? data.sector || 'Sector' : preview?.sector || 'Sector'}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Icon name="info" size={15} />
                  {isEdit ? data.location || 'Location' : preview?.city || 'Location'}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Icon name="calendar" size={15} />
                  Founded {(isEdit ? data.year : preview?.founded_year) || '—'}
                </span>
                {(isEdit || (preview?.visible_to_public && profile?.team_public)) && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Icon name="team" size={15} />
                    {members.length} team member{members.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            </Card>

            <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Profile completeness
                </h2>
                <Badge variant={completenessPct >= 75 ? 'soft' : 'neutral'}>
                  {completenessPct >= 75 ? 'Good progress' : completenessPct > 0 ? 'Keep going' : 'Getting started'}
                </Badge>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                <ProgressRing value={completenessPct} label={`${completenessPct}%`} size={116} strokeWidth={12} />
                <div style={{ flex: 1 }}>
                  {completenessItems.map(([label, ok]) => (
                    <ChecklistRow
                      key={label}
                      label={label}
                      done={ok}
                      actionLabel={ok ? undefined : 'Go'}
                      onAction={() =>
                        document
                          .getElementById(ok ? 'team-section' : 'documents-section')
                          ?.scrollIntoView({ behavior: 'smooth' })
                      }
                    />
                  ))}
                </div>
              </div>
            </Card>
          </div>

          {/* Row 2: Content (1.5) + Sidebar Cards (1) */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    About &amp; pitch summary
                  </h2>
                  {isEdit && <Icon name="edit" size={16} />}
                </div>
                {isEdit ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {field('Pitch summary', 'summary', { area: true, max: 1200, rows: 5 })}
                    <div>
                      <button
                        type="button"
                        onClick={() => notify('AI writing suggestions will be available soon.')}
                        className="fm-link"
                        style={{ background: 'none', border: 0, padding: 0, fontSize: 12, cursor: 'pointer' }}
                      >
                        Improve with AI (optional)
                      </button>
                    </div>
                  </div>
                ) : preview?.summary ? (
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--fm-muted)' }}>
                    {preview.summary}
                  </p>
                ) : (
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)' }}>
                    Your pitch summary isn’t shared on the public profile yet.
                  </p>
                )}
              </Card>

              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>
                  Problem, solution &amp; market
                </h2>
                {isEdit ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
                    {field('Problem', 'problem', { area: true, rows: 5 })}
                    {field('Solution', 'solution', { area: true, rows: 5 })}
                    {field('Target customer & market', 'market', { area: true, rows: 5 })}
                  </div>
                ) : preview?.problem != null ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 }}>
                    {[
                      ['Problem', preview.problem],
                      ['Solution', preview.solution],
                      ['Target customer & market', preview.market],
                    ].map(([heading, text]) => (
                      <div key={heading} style={{ borderRadius: 12, background: 'var(--fm-bg)', padding: 14 }}>
                        <h3 style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 700 }}>{heading}</h3>
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>{text || '—'}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)' }}>
                    Problem, solution and market aren’t shared on the public profile yet.
                  </p>
                )}
              </Card>

              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Traction highlights
                  </h2>
                  {isEdit && (
                    <Link href="/startup/analytics" className="fm-btn fm-btn--sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Icon name="add" size={14} />
                      Add metric
                    </Link>
                  )}
                </div>
                <EmptyState
                  icon="revenue"
                  title="No traction metrics yet"
                  description="Metrics appear here once tracking is connected. Shared according to your visibility settings."
                  actionLabel={isEdit ? 'Go to analytics' : undefined}
                  actionHref={isEdit ? '/startup/analytics' : undefined}
                />
              </Card>

              <Card id="team-section">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Team
                  </h2>
                  {isEdit && (
                    <Link href="/startup/team" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                      <Icon name="add" size={14} />
                      Invite member
                    </Link>
                  )}
                </div>

                {!isEdit && !preview?.visible_to_public ? null : !isEdit && !profile?.team_public ? (
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)' }}>
                    Team details aren’t shared on your public profile.
                  </p>
                ) : membersStatus === 'loading' ? (
                  <SkeletonCard lines={3} />
                ) : membersStatus === 'error' ? (
                  <div role="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ fontSize: 14 }}>Could not load the team.</span>
                    <Button variant="dark" onClick={() => loadMembers(orgId)}>Retry</Button>
                  </div>
                ) : members.length === 0 ? (
                  <EmptyState
                    icon="team"
                    title="No teammates yet"
                    description="Invite your team from the team workspace so investors and mentors can see who is building."
                    actionLabel="Open team workspace"
                    actionHref="/startup/team"
                  />
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    {members.map((m) => (
                      <div
                        key={m.user_id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: 12,
                          borderRadius: 12,
                          border: '1px solid var(--fm-border)',
                        }}
                      >
                        <Avatar name={m.display_name || m.email} size={40} />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{m.display_name}</div>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                            {m.title || ROLE_LABELS[m.role] || m.role}
                          </div>
                        </div>
                        {isEdit && canEdit && (
                          <Link
                            href="/startup/team"
                            aria-label={`Manage ${m.display_name} on team page`}
                            style={{ color: 'var(--fm-muted)' }}
                          >
                            <Icon name="openElsewhere" size={16} />
                          </Link>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card id="documents-section">
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>
                  Documents &amp; data room
                </h2>
                {isEdit && orgId ? (
                  <OrganizationFiles
                    key={`${orgId}:${fileRevision}`}
                    orgId={orgId}
                    role={org.my_role}
                    userId={user.id}
                    selectedDeckId={profile?.pitch_deck_file_id}
                    onSelectDeck={async (id) => {
                      const updated = await api.startupProfile.update(orgId, { pitch_deck_file_id: id });
                      setProfile(updated);
                    }}
                    onDeleted={(id) => {
                      setOrg((current) =>
                        current?.logo_file_id === id ? { ...current, logo_file_id: null } : current
                      );
                      setProfile((current) =>
                        current?.pitch_deck_file_id === id ? { ...current, pitch_deck_file_id: null } : current
                      );
                    }}
                  />
                ) : orgId ? (
                  <PublicDocumentsPreview orgId={orgId} />
                ) : (
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)' }}>No public documents shared.</p>
                )}
              </Card>

              {isEdit && (
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>
                    Funding &amp; use of funds
                  </h2>
                  {fundingLines.length === 0 ? (
                    <EmptyState
                      icon="investors"
                      title="No funding details yet"
                      description="They’ll appear here once you add them during onboarding or set up a round."
                      actionLabel="Open rounds"
                      actionHref="/startup/rounds"
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {fundingLines.map(([label, value]) => (
                        <div key={label} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
                          <span style={{ color: 'var(--fm-muted)' }}>{label}</span>
                          <strong>{value}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              )}

              {isEdit && (
                <Card>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                      Legal &amp; company details
                    </h2>
                    {org?.verified_at && <Badge variant="soft">Verified</Badge>}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                    {field('Registered company name', 'name')}
                    {field('Entity type', 'legalEntity')}
                    {field('Incorporation year', 'year')}
                    {field('Website', 'website')}
                  </div>
                  <div style={{ marginTop: 14 }}>
                    <Banner>Legal details are never shown publicly.</Banner>
                  </div>
                </Card>
              )}
            </div>

            {/* Right Column */}
            <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {isEdit && (
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                    Visibility &amp; sharing
                  </h2>
                  <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                    <legend style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 10 }}>
                      Choose who can discover your startup
                    </legend>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {VISIBILITY_OPTIONS.map((opt) => (
                        <label key={opt.value} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: 13 }}>
                          <input
                            type="radio"
                            name="visibility"
                            value={opt.value}
                            checked={visibility === opt.value}
                            disabled={!canEdit}
                            onChange={() => setVisibilityValue(opt.value)}
                            style={{ marginTop: 3 }}
                          />
                          <span>
                            <strong style={{ display: 'block' }}>{opt.label}</strong>
                            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{opt.desc}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <div style={{ borderTop: '1px solid var(--fm-track)', marginTop: 14, paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Share these details</div>
                    {[
                      ['traction', 'Traction numbers'],
                      ['funding', 'Funding details'],
                      ['contacts', 'Team contacts'],
                    ].map(([key, label]) => (
                      <Switch
                        key={key}
                        checked={shares[key]}
                        disabled={!canEdit}
                        label={label}
                        onCheckedChange={() => setShareValue(key)}
                      />
                    ))}
                  </div>

                  <p style={{ margin: '12px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                    Changes apply immediately. Hide your profile at any time.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setView('Public preview');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="fm-link"
                    style={{ background: 'none', border: 0, padding: 0, marginTop: 10, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}
                  >
                    Preview as investor
                    <Icon name="next" size={14} />
                  </button>
                </Card>
              )}

              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                  Key facts
                </h2>
                <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                  {keyFacts.map(([k, v]) => (
                    <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <dt style={{ color: 'var(--fm-muted)' }}>{k}</dt>
                      <dd style={{ margin: 0, fontWeight: 600, textAlign: 'right' }}>{v}</dd>
                    </div>
                  ))}
                </dl>
              </Card>

              <Card variant="soft">
                <h2 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                  Your mentor
                </h2>
                <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Find a mentor from the mentors workspace to start reviewing your stage criteria.
                </p>
                <Link href="/startup/mentors" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                  View mentor workspace
                  <Icon name="next" size={14} />
                </Link>
              </Card>

              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                  Contact
                </h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Icon name="openElsewhere" size={15} />
                    <span>{(isEdit ? data.website : preview?.website) || 'No website yet'}</span>
                  </div>
                  {isEdit ? (
                    <>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Icon name="message" size={15} />
                        <span>{user?.primary_email || '—'}</span>
                      </div>
                      <div style={{ color: 'var(--fm-muted)' }}>{user?.phone || 'No phone number added'}</div>
                    </>
                  ) : (
                    <p style={{ margin: 0, color: 'var(--fm-muted)' }}>
                      Use platform messaging to contact this startup.
                    </p>
                  )}
                </div>
                {!isEdit && (
                  <Button
                    variant="dark"
                    onClick={() => notify('Message composer opened.')}
                    style={{ width: '100%', marginTop: 14 }}
                  >
                    Message startup
                  </Button>
                )}
              </Card>
            </div>
          </div>

          {!isEdit && (
            <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--fm-muted)', marginTop: 8 }}>
              Forma introduces parties and is not a broker or adviser.
            </p>
          )}
        </>
      )}
    </AppShell>
  );
}

function disabledBg(canEdit) {
  return canEdit ? 'var(--fm-surface)' : 'var(--fm-bg)';
}

export default function StartupProfile() {
  return (
    <ToastProvider>
      <StartupProfileInner />
    </ToastProvider>
  );
}
