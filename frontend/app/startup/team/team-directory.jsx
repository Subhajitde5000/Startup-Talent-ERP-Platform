'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { NoStartupOrg } from '../../../components';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  DropdownMenu,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  SearchPill,
  StatCard,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { TeamDirectorySkeleton } from './loading';

const depts = [
  'Engineering',
  'Product',
  'Design',
  'Sales',
  'Marketing',
  'Operations',
  'Finance',
  'People',
  'Legal',
  'Support',
  'Other',
];

const STATUS_CHIPS = [
  { value: 'All statuses', label: 'All statuses' },
  { value: 'Active', label: 'Active' },
  { value: 'Pending', label: 'Pending' },
  { value: 'Deactivated', label: 'Deactivated' },
];

const roleToDisplay = (r) => ({ owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Viewer' }[r] || r);
const roleToApi = (r) => ({ Owner: 'owner', Admin: 'admin', Member: 'member', Viewer: 'viewer' }[r] || 'member');
const deptToDisplay = (d) => (d ? d.charAt(0).toUpperCase() + d.slice(1) : 'Other');
const deptToApi = (d) => (d || 'Other').toLowerCase();

function statusBadgeVariant(status) {
  if (status === 'Active') return 'soft';
  if (status === 'Pending') return 'warn';
  return 'neutral';
}

function TeamDirectoryInner() {
  const { toast } = useToast();
  const { user } = useAuth();

  const [people, setPeople] = useState([]);
  const [invites, setInvites] = useState([]);
  const [summary, setSummary] = useState(null);
  const [permissions, setPermissions] = useState(null);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('All roles');
  const [status, setStatus] = useState('All statuses');
  const [department, setDepartment] = useState('All departments');
  const [view, setView] = useState('Table');
  const [sort, setSort] = useState('Name');
  const [selected, setSelected] = useState([]);
  const [member, setMember] = useState(null);
  const [invite, setInvite] = useState(false);
  const [emails, setEmails] = useState('');
  const [inviteRole, setInviteRole] = useState('Member');
  const [inviteTitle, setInviteTitle] = useState('');
  const [inviteDept, setInviteDept] = useState('Other');
  const [inviteMessage, setInviteMessage] = useState('');
  const [publicInvite, setPublicInvite] = useState(true);
  const [confirm, setConfirm] = useState(null);
  const [showPermissions, setShowPermissions] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});

  const [orgId, setOrgId] = useState(null);
  const [orgName, setOrgName] = useState('');
  const [teamStatus, setTeamStatus] = useState('loading');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const notify = (msg, variant = 'default') => {
    toast({ title: msg, variant });
  };

  const manageActions = permissions?.actions ?? [];
  const canManage =
    people.some((p) => p.can_manage) || summary?.my_role === 'owner' || summary?.my_role === 'admin';
  const canExport = manageActions.some(
    (a) => a.key === 'export_team' && a.roles.includes(summary?.my_role)
  );

  const rowFromMember = (m) => ({
    id: m.user_id,
    name: m.display_name || (m.email || '').split('@')[0],
    email: m.email || '',
    title: m.title || 'Team member',
    role: roleToDisplay(m.role),
    dept: m.department ? deptToDisplay(m.department) : 'Other',
    status: m.status === 'deactivated' ? 'Deactivated' : 'Active',
    joined: m.joined_at
      ? new Date(m.joined_at).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' })
      : '—',
    initial: m.avatar_initials || (m.display_name || m.email || '?').slice(0, 2).toUpperCase(),
    founder: m.is_founder,
    bio: m.bio || '',
    tasks: m.task_count ?? 0,
    active: m.last_active_at
      ? new Date(m.last_active_at).toLocaleString('en-US', {
          month: 'short',
          day: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : 'Never',
    public: m.is_public,
    linkedin: m.linkedin_url || null,
    canManage: m.can_manage,
    isInvite: false,
  });

  const rowFromInvite = (inv) => ({
    id: inv.id,
    name: inv.email.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    email: inv.email,
    title: inv.title || 'Team member',
    role: roleToDisplay(inv.role),
    dept: inv.department ? deptToDisplay(inv.department) : 'Other',
    status: 'Pending',
    joined: 'Invite sent',
    initial: inv.email.slice(0, 2).toUpperCase(),
    founder: false,
    bio: inv.message || '',
    tasks: 0,
    active: 'Invite pending',
    public: inv.is_public,
    linkedin: null,
    canManage: true,
    isInvite: true,
  });

  const apiQuery = () => {
    const q = {};
    const apiRole = { Owner: 'owner', Admin: 'admin', Member: 'member', Viewer: 'viewer' }[role];
    if (apiRole) q.role = apiRole;
    if (status === 'Deactivated') q.status = 'deactivated';
    else if (status === 'Pending') q.status = 'invited';
    else if (status === 'Active') q.status = 'active';
    if (department !== 'All departments') q.department = deptToApi(department);
    if (query.trim()) q.q = query.trim();
    q.sort = sort === 'Joined date' ? 'joined' : 'name';
    return q;
  };

  const loadTeam = async () => {
    setTeamStatus('loading');
    setActionError('');
    try {
      const orgs = await api.organizations.mine();
      const startup = orgs.find((o) => o.type === 'startup');
      if (!startup) {
        setTeamStatus('none');
        return;
      }
      setOrgId(startup.id);
      setOrgName(startup.name);
      const isManager = startup.my_role === 'owner' || startup.my_role === 'admin';
      const [page, pendingInvites, teamSummary] = await Promise.all([
        api.organizations.members(startup.id, {
          ...apiQuery(),
          status: status === 'All statuses' ? 'all' : apiQuery().status,
          limit: 100,
        }),
        isManager ? api.organizations.invites(startup.id).catch(() => []) : Promise.resolve([]),
        api.organizations.teamSummary(startup.id).catch(() => null),
      ]);
      setPeople(page.items.map(rowFromMember));
      setTotal(page.total);
      setInvites(pendingInvites || []);
      setSummary(teamSummary);
      setTeamStatus('ready');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not load the team.';
      setTeamStatus('error');
      setActionError(msg);
      notify(msg, 'warn');
    }
  };

  useEffect(() => {
    let alive = true;
    api.organizations
      .permissions()
      .then((m) => {
        if (alive) setPermissions(m);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    loadTeam();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (!orgId) return;
    const t = setTimeout(() => {
      loadTeam();
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, role, status, department, sort]);

  const pending = invites.length;
  const active = summary?.active_members ?? people.filter((p) => p.status === 'Active').length;

  const rows = useMemo(() => [...people, ...invites.map(rowFromInvite)], [people, invites]);

  const filtered = useMemo(
    () =>
      rows.filter((p) => {
        if (!p.isInvite) return true;
        return (
          (!query || `${p.name} ${p.email} ${p.title}`.toLowerCase().includes(query.toLowerCase())) &&
          (role === 'All roles' || p.role === role) &&
          (status === 'All statuses' || status === 'Pending') &&
          (department === 'All departments' || p.dept === department)
        );
      }),
    [rows, query, role, status, department]
  );

  const patchMember = async (userId, body) => {
    if (!orgId) return;
    setActionError('');
    try {
      const row = await api.organizations.updateMember(orgId, userId, body);
      setPeople((prev) => prev.map((p) => (p.id === userId ? rowFromMember(row) : p)));
      if (member && member.id === userId) setMember(rowFromMember(row));
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not update the member.';
      setActionError(msg);
      notify(msg, 'warn');
      await loadTeam();
    }
  };

  const saveMemberDetails = async () => {
    if (!member || member.isInvite || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await api.organizations.updateMember(orgId, member.id, {
        title: member.title || null,
        department: deptToApi(member.dept),
      });
      notify('Member details saved.');
      await loadTeam();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save the member.';
      setActionError(msg);
      notify(msg, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const inviteSubmit = async (e) => {
    e.preventDefault();
    const list = [...new Set(emails.split(/[;,\n]+/).map((x) => x.trim()).filter(Boolean))];
    setFieldErrors({});
    if (!list.length) {
      setFieldErrors({ emails: 'Enter at least one email address.' });
      return;
    }
    if (list.length > 20) {
      setFieldErrors({ emails: 'Invite up to 20 people at a time.' });
      return;
    }
    const existing = list.find((email) =>
      rows.some((p) => (p.email || '').toLowerCase() === email.toLowerCase())
    );
    if (existing) {
      setFieldErrors({ emails: `${existing} is already on this team.` });
      return;
    }
    if (!orgId) {
      notify('Create your startup organization first.', 'warn');
      return;
    }
    setBusy(true);
    try {
      for (const email of list) {
        await api.organizations.createInvite(orgId, {
          email,
          role: roleToApi(inviteRole),
          title: inviteTitle || null,
          department: deptToApi(inviteDept),
          message: inviteMessage || null,
          is_public: publicInvite,
        });
      }
      setEmails('');
      setInviteMessage('');
      setInvite(false);
      notify(`Invite sent to ${list.length === 1 ? list[0] : `${list.length} people`}.`);
      await loadTeam();
    } catch (err) {
      if (err instanceof ApiError && err.status === 422 && Array.isArray(err.details)) {
        const mapped = {};
        for (const d of err.details) {
          const field = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : null;
          if (field) mapped[field === 'email' ? 'emails' : field] = d.msg || 'Invalid value';
        }
        setFieldErrors(mapped);
        if (!Object.keys(mapped).length) notify(err.message, 'warn');
      } else {
        notify(err instanceof ApiError ? err.message : 'Could not create the invite.', 'warn');
      }
    } finally {
      setBusy(false);
    }
  };

  const resendInvite = async (inviteId) => {
    setBusy(true);
    setActionError('');
    try {
      await api.organizations.resendInvite(orgId, inviteId);
      notify('Invite resent with a fresh link.');
      await loadTeam();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not resend the invite.';
      setActionError(msg);
      notify(msg, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const revokeInvite = async (inviteId) => {
    setBusy(true);
    setActionError('');
    try {
      await api.organizations.revokeInvite(orgId, inviteId);
      notify('Invite revoked.');
      setMember(null);
      await loadTeam();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not revoke the invite.';
      setActionError(msg);
      notify(msg, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const deactivateMember = async (userId) => {
    setBusy(true);
    setActionError('');
    try {
      await api.organizations.deactivateMember(orgId, userId);
      notify('Member access deactivated.');
      setMember(null);
      await loadTeam();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not deactivate the member.';
      setActionError(msg);
      notify(msg, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const reactivateMember = async (userId) => {
    setBusy(true);
    setActionError('');
    try {
      await api.organizations.reactivateMember(orgId, userId);
      notify('Member reactivated.');
      setMember(null);
      await loadTeam();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not reactivate the member.';
      setActionError(msg);
      notify(msg, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (id, newRole) => {
    if (!orgId) return;
    if (newRole === 'Owner') {
      notify('To make someone an owner, use transfer ownership.');
      return;
    }
    setActionError('');
    const prev = people;
    setPeople(people.map((p) => (p.id === id ? { ...p, role: newRole } : p)));
    if (member && member.id === id) setMember({ ...member, role: newRole });
    try {
      await api.organizations.updateMember(orgId, id, { role: roleToApi(newRole) });
      notify('Access role updated.');
      await loadTeam();
    } catch (err) {
      setPeople(prev);
      if (member && member.id === id) setMember({ ...member, role: member.role });
      const msg = err instanceof ApiError ? err.message : 'Could not update the role.';
      setActionError(msg);
      notify(msg, 'warn');
    }
  };

  const remove = async (id) => {
    const p = rows.find((x) => x.id === id);
    setBusy(true);
    setActionError('');
    try {
      if (p?.isInvite) await api.organizations.revokeInvite(orgId, id);
      else await api.organizations.removeMember(orgId, id);
      setSelected(selected.filter((x) => x !== id));
      setConfirm(null);
      setMember(null);
      notify(`${p?.name} removed from the team.`);
      await loadTeam();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not remove from the team.';
      setActionError(msg);
      notify(msg, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const bulkAction = async (action) => {
    if (!orgId || !selected.length) return;
    setBusy(true);
    setActionError('');
    try {
      const res = await api.organizations.bulkMemberAction(orgId, {
        action,
        user_ids: selected,
      });
      setSelected([]);
      setConfirm(null);
      notify(`${res.affected} member(s) updated.`);
      await loadTeam();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not apply the change.';
      setActionError(msg);
      notify(msg, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    if (!orgId) return;
    setActionError('');
    try {
      const csv = await api.organizations.exportMembersCsv(orgId);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'team.csv';
      a.click();
      URL.revokeObjectURL(a.href);
      notify('Team list exported as CSV.');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not export the team.';
      setActionError(msg);
      notify(msg, 'warn');
    }
  };

  const toggleSelected = (id) =>
    setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const selectable = filtered.filter((x) => !x.isInvite && x.canManage);
  const selectAll = () =>
    setSelected(selected.length === selectable.length ? [] : selectable.map((x) => x.id));

  const actionItemsFor = (p) => {
    const items = [
      { id: 'view', label: 'View profile', icon: 'info', onSelect: () => setMember(p) },
    ];
    if (p.status === 'Pending') {
      items.push(
        { id: 'resend', label: 'Resend invite', icon: 'next', onSelect: () => resendInvite(p.id) },
        { id: 'revoke', label: 'Revoke invite', icon: 'close', onSelect: () => revokeInvite(p.id) }
      );
    }
    if (!p.isInvite && p.canManage) {
      items.push({ id: 'edit', label: 'Edit title & department', icon: 'edit', onSelect: () => setMember(p) });
      if (p.status !== 'Deactivated') {
        items.push({
          id: 'deactivate',
          label: 'Deactivate access',
          icon: 'warning',
          onSelect: () => deactivateMember(p.id),
        });
      } else {
        items.push({
          id: 'reactivate',
          label: 'Reactivate access',
          icon: 'done',
          onSelect: () => reactivateMember(p.id),
        });
      }
    }
    if (p.canManage || p.isInvite) {
      items.push({
        id: 'remove',
        label: 'Remove from team',
        icon: 'delete',
        separatorBefore: true,
        onSelect: () => setConfirm(p),
      });
    }
    return items;
  };

  const actionMenu = (p) => (
    <DropdownMenu
      trigger={
        <button
          type="button"
          aria-label={`Actions for ${p.name}`}
          className="fm-btn fm-btn--ghost fm-btn--icon"
          style={{ minHeight: 36, width: 36 }}
        >
          <Icon name="more" size={16} />
        </button>
      }
      items={actionItemsFor(p)}
    />
  );

  const countDenominator =
    status === 'Active' || status === 'Deactivated'
      ? total
      : status === 'Pending'
      ? pending
      : total + pending;

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      {teamStatus === 'loading' ? (
        <TeamDirectorySkeleton />
      ) : teamStatus === 'none' ? (
        <NoStartupOrg title="No startup team found" />
      ) : teamStatus === 'error' ? (
        <>
          <PageHeader
            breadcrumbs={[{ label: orgName ? `${orgName} · Workspace` : 'Startup Workspace' }]}
            title="Team"
            subtitle="Manage who can access your startup workspace."
          />
          <Card variant="warn" role="alert">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <div>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Could not load the team
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 14 }}>{actionError || 'Please try again.'}</p>
              </div>
              <Button variant="dark" onClick={loadTeam}>
                Retry
              </Button>
            </div>
          </Card>
        </>
      ) : (
        <>
          <PageHeader
            breadcrumbs={[{ label: `${orgName || 'Your startup'} · Workspace` }]}
            title="Team"
            subtitle="Manage who can access your startup workspace."
            actions={
              <>
                {canExport && (
                  <Button variant="ghost" onClick={exportCsv} disabled={busy}>
                    <Icon name="download" size={16} />
                    Export list
                  </Button>
                )}
                {canManage && (
                  <Button variant="dark" onClick={() => setInvite(true)}>
                    <Icon name="add" size={16} />
                    Invite member
                  </Button>
                )}
              </>
            }
          />

          {/* Row 1: 3 Stat Cards */}
          <div className="fm-row">
            <div style={{ flex: '1 1 220px' }}>
              <StatCard label="Members" icon="team" value={active} hint="Active workspace members" />
            </div>
            <div style={{ flex: '1 1 220px' }}>
              <StatCard
                label="Pending invites"
                icon="requests"
                value={pending}
                hint={pending > 0 ? 'Awaiting response' : 'No outstanding invites'}
              />
            </div>
            <div style={{ flex: '1 1 220px' }}>
              <StatCard
                label="Open roles"
                icon="hiring"
                value={summary?.open_jobs_count ?? undefined}
                actionLabel="View hiring"
                actionHref="/startup/hiring"
              />
            </div>
          </div>

          {/* Row 2: Main List (1.5) + Right Rail (1) */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: '1.5 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {/* Filter Bar */}
              <Card>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                  <SearchPill
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search name, email or role…"
                    label="Search team members"
                    style={{ flex: '1 1 220px' }}
                  />
                  <select
                    aria-label="Filter by role"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="fm-chip"
                    style={{ minHeight: 44 }}
                  >
                    <option>All roles</option>
                    {['Owner', 'Admin', 'Member', 'Viewer'].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter by department"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="fm-chip"
                    style={{ minHeight: 44 }}
                  >
                    <option>All departments</option>
                    {depts.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                  <Button
                    variant="ghost"
                    iconOnly
                    aria-label={view === 'Table' ? 'Show card view' : 'Show table view'}
                    onClick={() => setView(view === 'Table' ? 'Cards' : 'Table')}
                  >
                    <Icon name={view === 'Table' ? 'dashboard' : 'tasks'} size={18} />
                  </Button>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 14 }}>
                  <FilterChips
                    options={STATUS_CHIPS}
                    value={status}
                    onChange={setStatus}
                    ariaLabel="Filter by status"
                  />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, color: 'var(--fm-muted)' }}>
                    {countDenominator > 0 && (
                      <span>
                        Showing {filtered.length} of {countDenominator}
                      </span>
                    )}
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>Sort by</span>
                      <select
                        value={sort}
                        onChange={(e) => setSort(e.target.value)}
                        style={{
                          border: 0,
                          background: 'transparent',
                          fontWeight: 600,
                          color: 'var(--fm-ink)',
                          cursor: 'pointer',
                        }}
                      >
                        <option>Name</option>
                        <option>Role</option>
                        <option>Joined date</option>
                      </select>
                    </label>
                  </div>
                </div>
              </Card>

              {actionError && teamStatus === 'ready' && (
                <Banner>{actionError}</Banner>
              )}

              {selected.length > 0 && (
                <Banner
                  action={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Button variant="sm" disabled={busy} onClick={() => bulkAction('deactivate')}>
                        Deactivate
                      </Button>
                      <Button
                        variant="sm"
                        onClick={() => setConfirm({ bulk: true, name: `${selected.length} selected members` })}
                      >
                        Remove
                      </Button>
                      <button
                        type="button"
                        onClick={() => setSelected([])}
                        aria-label="Clear selection"
                        style={{ background: 'none', border: 0, cursor: 'pointer', padding: 4 }}
                      >
                        <Icon name="close" size={16} />
                      </button>
                    </div>
                  }
                >
                  <strong>{selected.length} selected</strong>
                </Banner>
              )}

              {filtered.length === 0 ? (
                <EmptyState
                  icon="team"
                  title={
                    query || role !== 'All roles' || status !== 'All statuses' || department !== 'All departments'
                      ? 'No members match your filters'
                      : 'No team members yet'
                  }
                  description={
                    query || role !== 'All roles' || status !== 'All statuses' || department !== 'All departments'
                      ? 'Clear your active filters to see everyone in your workspace.'
                      : 'Invite your co-founders and teammates to collaborate here.'
                  }
                  actionLabel={
                    query || role !== 'All roles' || status !== 'All statuses' || department !== 'All departments'
                      ? 'Clear filters'
                      : canManage
                      ? 'Invite member'
                      : undefined
                  }
                  onAction={() => {
                    if (query || role !== 'All roles' || status !== 'All statuses' || department !== 'All departments') {
                      setQuery('');
                      setRole('All roles');
                      setStatus('All statuses');
                      setDepartment('All departments');
                    } else if (canManage) {
                      setInvite(true);
                    }
                  }}
                />
              ) : view === 'Cards' ? (
                <div className="fm-row">
                  {filtered.map((p) => (
                    <Card key={p.id} style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                        <button
                          type="button"
                          onClick={() => setMember(p)}
                          aria-label={`Open ${p.name} details`}
                          style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
                        >
                          <Avatar name={p.name} size={46} />
                        </button>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => setMember(p)}
                              style={{ background: 'none', border: 0, padding: 0, fontWeight: 600, cursor: 'pointer', textAlign: 'left' }}
                            >
                              {p.name}
                            </button>
                            {p.founder && <Badge variant="soft">Founder</Badge>}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>{p.title}</div>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {p.email}
                          </div>
                        </div>
                        {actionMenu(p)}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        <Badge variant="neutral">{p.role}</Badge>
                        <Badge variant="neutral">{p.dept}</Badge>
                        <Badge variant={statusBadgeVariant(p.status)}>{p.status}</Badge>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--fm-track)', paddingTop: 10 }}>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{p.joined}</span>
                        <button
                          type="button"
                          onClick={() => setMember(p)}
                          className="fm-link"
                          style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}
                        >
                          View details
                          <Icon name="next" size={14} />
                        </button>
                      </div>
                    </Card>
                  ))}
                </div>
              ) : (
                <Card style={{ padding: 0, overflow: 'hidden' }}>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', minWidth: 780, borderCollapse: 'collapse', textAlign: 'left' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--fm-border)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                          <th style={{ padding: '12px 14px', width: 40 }}>
                            <input
                              type="checkbox"
                              checked={selected.length === selectable.length && selectable.length > 0}
                              onChange={selectAll}
                              aria-label="Select all members"
                            />
                          </th>
                          <th scope="col" style={{ padding: '12px 10px' }}>Member</th>
                          <th scope="col" style={{ padding: '12px 10px' }}>Title</th>
                          <th scope="col" style={{ padding: '12px 10px' }}>Access role</th>
                          <th scope="col" style={{ padding: '12px 10px' }}>Department</th>
                          <th scope="col" style={{ padding: '12px 10px' }}>Status</th>
                          <th scope="col" style={{ padding: '12px 10px' }}>Public</th>
                          <th scope="col" style={{ padding: '12px 14px', textAlign: 'right' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.map((p) => (
                          <tr
                            key={p.id}
                            style={{
                              borderTop: '1px solid var(--fm-track)',
                              background: selected.includes(p.id) ? 'var(--fm-green-soft)' : 'transparent',
                            }}
                          >
                            <td style={{ padding: '12px 14px' }}>
                              <input
                                type="checkbox"
                                checked={selected.includes(p.id)}
                                disabled={p.isInvite || !p.canManage}
                                onChange={() => toggleSelected(p.id)}
                                aria-label={`Select ${p.name}`}
                              />
                            </td>
                            <td style={{ padding: '12px 10px' }}>
                              <button
                                type="button"
                                onClick={() => setMember(p)}
                                style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left' }}
                              >
                                <Avatar name={p.name} size={36} />
                                <span>
                                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                                    {p.name}
                                    {p.founder && <Badge variant="soft">Founder</Badge>}
                                  </span>
                                  <span style={{ display: 'block', fontSize: 12, color: 'var(--fm-muted)' }}>{p.email}</span>
                                </span>
                              </button>
                            </td>
                            <td style={{ padding: '12px 10px', fontSize: 13 }}>{p.title}</td>
                            <td style={{ padding: '12px 10px' }}>
                              {p.role === 'Owner' ? (
                                <Badge variant="soft">Owner</Badge>
                              ) : (
                                <select
                                  aria-label={`Access role for ${p.name}`}
                                  value={p.role}
                                  disabled={!p.canManage || busy}
                                  title={p.canManage ? undefined : 'Only owners and admins can change access'}
                                  onChange={(e) => changeRole(p.id, e.target.value)}
                                  className="fm-chip"
                                  style={{ minHeight: 34, padding: '0 10px', fontSize: 12 }}
                                >
                                  {['Admin', 'Member', 'Viewer'].map((x) => (
                                    <option key={x}>{x}</option>
                                  ))}
                                </select>
                              )}
                            </td>
                            <td style={{ padding: '12px 10px' }}>
                              <Badge variant="neutral">{p.dept}</Badge>
                            </td>
                            <td style={{ padding: '12px 10px' }}>
                              <Badge variant={statusBadgeVariant(p.status)}>{p.status}</Badge>
                            </td>
                            <td style={{ padding: '12px 10px' }}>
                              <input
                                aria-label={`Show ${p.name} on public profile`}
                                type="checkbox"
                                checked={p.public}
                                disabled={!p.canManage || p.isInvite || busy}
                                onChange={() => patchMember(p.id, { is_public: !p.public })}
                              />
                            </td>
                            <td style={{ padding: '12px 14px', textAlign: 'right' }}>{actionMenu(p)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </div>

            {/* Right Column */}
            <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {/* Hero Card: Pending Invites */}
              <Card variant="hero" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                    Pending invites
                  </h2>
                  <Badge variant="warn">{pending}</Badge>
                </div>

                {invites.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {invites.map((inv) => (
                      <div
                        key={inv.id}
                        style={{
                          borderTop: '1px solid rgba(246, 241, 231, 0.16)',
                          paddingTop: 10,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {inv.email}
                        </div>
                        <div style={{ fontSize: 12, color: '#BFD8CB' }}>
                          {roleToDisplay(inv.role)} · expires{' '}
                          {new Date(inv.expires_at).toLocaleDateString('en-US', { month: 'short', day: '2-digit' })}
                        </div>
                        <div style={{ display: 'flex', gap: 12, marginTop: 4 }}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => resendInvite(inv.id)}
                            style={{ background: 'none', border: 0, padding: 0, color: 'var(--fm-gold)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                          >
                            Resend
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => revokeInvite(inv.id)}
                            style={{ background: 'none', border: 0, padding: 0, color: '#F6F1E7', opacity: 0.8, fontSize: 12, cursor: 'pointer' }}
                          >
                            Revoke
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: 13, color: '#DCEBE3' }}>
                    No outstanding invites right now.
                  </p>
                )}

                {canManage && (
                  <Button variant="light" onClick={() => setInvite(true)} style={{ alignSelf: 'flex-start' }}>
                    <Icon name="add" size={16} />
                    Invite someone
                  </Button>
                )}
              </Card>

              {/* Roles at a glance */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                  Roles at a glance
                </h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {(permissions?.roles ?? ['owner', 'admin', 'member', 'viewer']).map((r) => (
                    <div key={r}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{roleToDisplay(r)}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                        {(permissions?.actions ?? [])
                          .filter((a) => a.roles.includes(r))
                          .map((a) => a.label)
                          .join(' · ') || 'Read-only access.'}
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowPermissions(true)}
                  className="fm-link"
                  style={{ background: 'none', border: 0, padding: 0, marginTop: 14, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}
                >
                  See full permissions
                  <Icon name="next" size={14} />
                </button>
              </Card>

              {/* Hiring Promo Card */}
              <Card variant="soft" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="fm-stat__icon" style={{ background: 'var(--fm-surface)' }}>
                  <Icon name="hiring" size={18} />
                </div>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Need more people?
                </h2>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                  Post a role to start hiring — open roles will appear here once hiring is tracked.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 4 }}>
                  <Link href="/startup/hiring/jobs/new" className="fm-btn fm-btn--primary">
                    Post a job
                  </Link>
                  <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                    View hiring
                  </Link>
                </div>
              </Card>
            </div>
          </div>

          {/* Invite Modal */}
          <Modal
            open={invite}
            onOpenChange={setInvite}
            title="Invite team members"
            description={
              orgName
                ? `They’ll get an email with a secure link to join ${orgName}.`
                : 'They’ll get an email with a secure link to join.'
            }
          >
            <form onSubmit={inviteSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                Email addresses
                <textarea
                  autoFocus
                  required
                  value={emails}
                  onChange={(e) => setEmails(e.target.value)}
                  rows={3}
                  placeholder="name@company.com — paste multiple, comma-separated"
                  style={{
                    borderRadius: 12,
                    border: '1px solid var(--fm-border)',
                    padding: 12,
                    fontWeight: 400,
                    background: 'var(--fm-surface)',
                  }}
                />
                {fieldErrors.emails ? (
                  <small style={{ color: 'var(--fm-amber-ink)', fontWeight: 500 }} role="alert">
                    {fieldErrors.emails}
                  </small>
                ) : (
                  <small style={{ color: 'var(--fm-muted)', fontWeight: 400 }}>
                    Up to 20 people. Invitations expire in 14 days.
                  </small>
                )}
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                Title (optional)
                <input
                  value={inviteTitle}
                  onChange={(e) => setInviteTitle(e.target.value)}
                  maxLength={60}
                  placeholder="e.g. Product designer"
                  style={{
                    height: 44,
                    borderRadius: 12,
                    border: '1px solid var(--fm-border)',
                    padding: '0 12px',
                    fontWeight: 400,
                    background: 'var(--fm-surface)',
                  }}
                />
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  Department
                  <select
                    value={inviteDept}
                    onChange={(e) => setInviteDept(e.target.value)}
                    style={{
                      height: 44,
                      borderRadius: 12,
                      border: '1px solid var(--fm-border)',
                      padding: '0 12px',
                      fontWeight: 400,
                      background: 'var(--fm-surface)',
                    }}
                  >
                    {depts.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  Access role
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value)}
                    style={{
                      height: 44,
                      borderRadius: 12,
                      border: '1px solid var(--fm-border)',
                      padding: '0 12px',
                      fontWeight: 400,
                      background: 'var(--fm-surface)',
                    }}
                  >
                    {['Admin', 'Member', 'Viewer'].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                Personal message (optional)
                <textarea
                  value={inviteMessage}
                  maxLength={500}
                  onChange={(e) => setInviteMessage(e.target.value)}
                  rows={2}
                  placeholder="Add a note to your invitation"
                  style={{
                    borderRadius: 12,
                    border: '1px solid var(--fm-border)',
                    padding: 12,
                    fontWeight: 400,
                    background: 'var(--fm-surface)',
                  }}
                />
              </label>

              <Switch
                checked={publicInvite}
                onCheckedChange={setPublicInvite}
                label="Show on public startup profile"
              />

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 6 }}>
                <Button variant="ghost" onClick={() => setInvite(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" loading={busy}>
                  Send invite
                </Button>
              </div>
            </form>
          </Modal>

          {/* Member Details Drawer */}
          <Drawer
            open={Boolean(member)}
            onOpenChange={(open) => {
              if (!open) setMember(null);
            }}
            title={member?.name || 'Member details'}
            description={member?.title}
          >
            {member && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <Avatar name={member.name} size={56} />
                  <div>
                    <Badge variant={statusBadgeVariant(member.status)}>{member.status}</Badge>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>{member.email}</div>
                  </div>
                </div>

                <Button
                  variant="ghost"
                  disabled
                  title="Direct messages arrive in Step 11"
                  style={{ width: '100%' }}
                >
                  <Icon name="message" size={16} />
                  Message — available in Step 11
                </Button>

                <Card>
                  <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 700 }}>
                    About
                  </h3>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    {member.bio || 'No bio has been added yet.'}
                  </p>
                  <div style={{ marginTop: 10, fontSize: 12 }}>
                    {member.linkedin ? (
                      <a
                        href={member.linkedin}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="fm-link"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      >
                        LinkedIn profile
                        <Icon name="openElsewhere" size={14} />
                      </a>
                    ) : (
                      <span style={{ color: 'var(--fm-muted)' }}>
                        {member.isInvite ? 'LinkedIn not shared yet' : 'No LinkedIn profile shared'}
                      </span>
                    )}
                  </div>
                </Card>

                <Card>
                  <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 700 }}>
                    Workspace access &amp; activity
                  </h3>
                  <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--fm-muted)' }}>
                    <strong>{member.role}:</strong>{' '}
                    {(permissions?.actions ?? [])
                      .filter((a) => a.roles.includes(roleToApi(member.role)))
                      .map((a) => a.label)
                      .join(' · ') || 'Read-only access.'}
                  </p>
                  <Switch
                    checked={Boolean(member.public)}
                    disabled={member.isInvite || !member.canManage || busy}
                    label="Show on public profile"
                    onCheckedChange={(next) => {
                      setMember({ ...member, public: next });
                      patchMember(member.id, { is_public: next });
                    }}
                  />
                  <div style={{ marginTop: 12, fontSize: 12, color: 'var(--fm-muted)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>{member.tasks} tasks assigned</span>
                    <span>Last active: {member.active}</span>
                    <span>Joined: {member.joined}</span>
                  </div>
                </Card>

                <Card>
                  <h3 className="fm-display" style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>
                    Edit member
                  </h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600 }}>
                      Title
                      <input
                        value={member.title}
                        disabled={member.isInvite || !member.canManage}
                        onChange={(e) => setMember({ ...member, title: e.target.value })}
                        style={{ height: 40, borderRadius: 10, border: '1px solid var(--fm-border)', padding: '0 10px', fontWeight: 400 }}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600 }}>
                      Department
                      <select
                        value={member.dept}
                        disabled={member.isInvite || !member.canManage}
                        onChange={(e) => setMember({ ...member, dept: e.target.value })}
                        style={{ height: 40, borderRadius: 10, border: '1px solid var(--fm-border)', padding: '0 10px', fontWeight: 400 }}
                      >
                        {depts.map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600 }}>
                      Access role
                      <select
                        value={member.role}
                        disabled={member.role === 'Owner' || !member.canManage || busy}
                        title={member.role === 'Owner' ? 'Ownership only moves through transfer' : undefined}
                        onChange={(e) => changeRole(member.id, e.target.value)}
                        style={{ height: 40, borderRadius: 10, border: '1px solid var(--fm-border)', padding: '0 10px', fontWeight: 400 }}
                      >
                        {['Admin', 'Member', 'Viewer'].map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    </label>
                    {!member.isInvite && (
                      <Button variant="dark" onClick={saveMemberDetails} loading={busy}>
                        Save member details
                      </Button>
                    )}
                    {member.isInvite && (
                      <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                        Pending invite — title and department are set for the whole invite.
                      </p>
                    )}
                  </div>
                </Card>

                <Card variant="warn">
                  <h3 className="fm-display" style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>
                    Danger zone
                  </h3>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <Button
                      variant="ghost"
                      disabled={busy || !member.canManage}
                      onClick={() =>
                        member.status === 'Deactivated'
                          ? reactivateMember(member.id)
                          : deactivateMember(member.id)
                      }
                    >
                      {member.status === 'Deactivated' ? 'Reactivate' : 'Deactivate access'}
                    </Button>
                    <Button
                      variant="dark"
                      disabled={busy || !member.canManage}
                      onClick={() => setConfirm(member)}
                    >
                      Remove from team
                    </Button>
                  </div>
                </Card>
              </div>
            )}
          </Drawer>

          {/* Confirmation Modal */}
          <Modal
            open={Boolean(confirm)}
            onOpenChange={(open) => {
              if (!open) setConfirm(null);
            }}
            title={confirm ? `Remove ${confirm.name}?` : 'Remove member?'}
            description="They will lose access immediately. Their tasks will be unassigned. This action cannot be undone."
            footer={
              <>
                <Button variant="ghost" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
                <Button
                  variant="dark"
                  loading={busy}
                  onClick={() => {
                    if (confirm?.bulk) bulkAction('remove');
                    else if (confirm) remove(confirm.id);
                  }}
                >
                  Remove
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--fm-amber-ink)' }}>
              <Icon name="warning" size={20} />
              <span style={{ fontSize: 13 }}>Confirm removal from {orgName || 'your workspace'}.</span>
            </div>
          </Modal>

          {/* Permissions Modal */}
          <Modal
            open={showPermissions}
            onOpenChange={setShowPermissions}
            title="Permissions at a glance"
            description="A summary of workspace access by role."
            footer={
              <Button variant="dark" onClick={() => setShowPermissions(false)}>
                Done
              </Button>
            }
          >
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 12 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)' }}>
                    <th style={{ padding: '8px 0' }}>Area</th>
                    {(permissions?.roles ?? []).map((x) => (
                      <th key={x} style={{ padding: '8px' }}>{roleToDisplay(x)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(permissions?.actions ?? []).map((action) => (
                    <tr key={action.key} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                      <th style={{ padding: '8px 12px 8px 0', fontWeight: 600 }}>{action.label}</th>
                      {(permissions?.roles ?? []).map((r) => (
                        <td key={r} style={{ padding: '8px', color: 'var(--fm-muted)' }}>
                          {action.roles.includes(r) ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--fm-green)' }}>
                              <Icon name="done" size={14} />
                              Yes
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {!permissions && (
                    <tr>
                      <td colSpan={5} style={{ padding: '12px 0', color: 'var(--fm-muted)' }}>
                        Could not load the permission matrix.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Modal>
        </>
      )}
    </AppShell>
  );
}

export default function TeamDirectory() {
  return (
    <ToastProvider>
      <TeamDirectoryInner />
    </ToastProvider>
  );
}
