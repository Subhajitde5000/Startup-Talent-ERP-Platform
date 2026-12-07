'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  DropdownMenu,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  ProgressBar,
  SkeletonRow,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { useCareerResource } from '@/components/career-data';
import { formatDate } from '@/lib/mentorship-labels';
import { EmployerHireDetailSkeletonContent } from './loading';

type HireDetail = Awaited<ReturnType<typeof api.hires.get>>;
type OnboardingItem = Awaited<ReturnType<typeof api.hires.onboardingItems>>['items'][number];
type HireDocument = Awaited<ReturnType<typeof api.hires.documents>>['items'][number];
type MemberItem = Awaited<ReturnType<typeof api.organizations.members>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const HIRE_LABEL: Record<string, string> = {
  pending_onboarding: 'Pending onboarding',
  onboarding: 'Onboarding',
  active: 'Active',
  no_show: 'No show',
  cancelled: 'Cancelled',
};

const ITEM_STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  done: 'Completed',
  blocked: 'Blocked',
  waived: 'Waived',
};

const DOC_STATUS_LABEL: Record<string, string> = {
  requested: 'Requested',
  received: 'Received',
  verified: 'Verified',
  rejected: 'Rejected',
  expired: 'Expired',
};

function hireLabel(status: string): string {
  return HIRE_LABEL[status] || status;
}

function hireBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'active' || status === 'onboarding') return 'soft';
  if (status === 'pending_onboarding' || status === 'no_show') return 'warn';
  return 'neutral';
}

function docBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'verified' || status === 'received') return 'soft';
  if (status === 'rejected' || status === 'expired') return 'warn';
  return 'neutral';
}

function EmployerHireDetailInner({ org }: { org: OrganizationRead }) {
  const params = useParams();
  const hireId = String(params?.hireId || '');
  const canWrite = ['owner', 'admin'].includes(org?.my_role ?? '');
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState('Overview');

  // Modals
  const [showDocModal, setShowDocModal] = useState(false);
  const [docName, setDocName] = useState('');
  const [docPurpose, setDocPurpose] = useState('');
  const [docDueOn, setDocDueOn] = useState('');
  const [docBusy, setDocBusy] = useState(false);
  const [docError, setDocError] = useState('');

  const [activeItemNoteModal, setActiveItemNoteModal] = useState<OnboardingItem | null>(null);
  const [itemNoteText, setItemNoteText] = useState('');
  const [itemNoteBusy, setItemNoteBusy] = useState(false);

  const hireRes = useCareerResource(`hire:${hireId}`, (signal: AbortSignal) =>
    api.hires.get(hireId, signal),
  );
  const hire: HireDetail | undefined = hireRes.data;

  const itemsRes = useCareerResource(`hire-items:${hireId}`, (signal: AbortSignal) =>
    api.hires.onboardingItems(hireId, { limit: 100 }, signal),
  );
  const docsRes = useCareerResource(`hire-docs:${hireId}`, (signal: AbortSignal) =>
    api.hires.documents(hireId, { limit: 100 }, signal),
  );
  const membersRes = useCareerResource(`hire-members:${org.id}`, (signal: AbortSignal) =>
    api.organizations.members(org.id, { limit: 100, status: 'active' }, signal).catch(() => null),
  );

  const memberName = (userId?: string | null): string => {
    if (!userId) return '—';
    const match = ((membersRes.data?.items || []) as MemberItem[]).find((m) => m.user_id === userId);
    return match ? match.display_name : '—';
  };

  const checklistItems: OnboardingItem[] = useMemo(() => itemsRes.data?.items || [], [itemsRes.data]);
  const documents: HireDocument[] = useMemo(() => docsRes.data?.items || [], [docsRes.data]);

  const sections = useMemo(() => {
    const map = new Map<string, OnboardingItem[]>();
    for (const item of checklistItems) {
      const sec = item.section || 'General';
      if (!map.has(sec)) map.set(sec, []);
      map.get(sec)!.push(item);
    }
    return Array.from(map.entries());
  }, [checklistItems]);

  const completedCount = checklistItems.filter((i) => i.status === 'done' || i.status === 'waived').length;
  const progressPct =
    checklistItems.length > 0 ? Math.round((completedCount / checklistItems.length) * 100) : 0;

  const handleUpdateHireStatus = async (newStatus: string) => {
    if (!window.confirm(`Are you sure you want to mark this hire as ${hireLabel(newStatus)}?`)) return;
    try {
      await api.hires.patch(hireId, {
        status: newStatus as Parameters<typeof api.hires.patch>[1]['status'],
      });
      hireRes.reload();
      toast({ title: `Hire status updated to ${hireLabel(newStatus)}.` });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not update hire status.',
        variant: 'warn',
      });
    }
  };

  const handleUpdateItemStatus = async (itemId: string, newStatus: string) => {
    try {
      await api.hires.patchOnboardingItem(hireId, itemId, {
        status: newStatus as Parameters<typeof api.hires.patchOnboardingItem>[2]['status'],
      });
      itemsRes.reload();
      hireRes.reload();
      toast({ title: `Item status updated to ${ITEM_STATUS_LABEL[newStatus] || newStatus}.` });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not update item.',
        variant: 'warn',
      });
    }
  };

  const handleSaveItemNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeItemNoteModal) return;
    setItemNoteBusy(true);
    try {
      await api.hires.patchOnboardingItem(hireId, String(activeItemNoteModal.id), {
        note: itemNoteText.trim() || null,
      });
      itemsRes.reload();
      setActiveItemNoteModal(null);
      toast({ title: 'Note updated.' });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save note.',
        variant: 'warn',
      });
    } finally {
      setItemNoteBusy(false);
    }
  };

  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docName.trim()) {
      setDocError('Document name is required.');
      return;
    }
    setDocBusy(true);
    setDocError('');
    try {
      await api.hires.createDocument(hireId, {
        name: docName.trim(),
        purpose: docPurpose.trim() || null,
        due_on: docDueOn || null,
      });
      docsRes.reload();
      setShowDocModal(false);
      setDocName('');
      setDocPurpose('');
      setDocDueOn('');
      toast({ title: 'Document request created.' });
    } catch (err) {
      setDocError(err instanceof ApiError ? err.message : 'Could not request document.');
    } finally {
      setDocBusy(false);
    }
  };

  const handleVerifyDocument = async (docId: string, newStatus: string) => {
    try {
      await api.hires.patchDocument(docId, {
        status: newStatus as Parameters<typeof api.hires.patchDocument>[1]['status'],
      });
      docsRes.reload();
      toast({ title: `Document marked as ${newStatus}.` });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not update document.',
        variant: 'warn',
      });
    }
  };

  const handleDownloadDocument = async (docId: string) => {
    try {
      const res = await api.hires.downloadDocument(docId);
      if (res?.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
      } else {
        toast({ title: 'Download URL is not available.', variant: 'warn' });
      }
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not download document.',
        variant: 'warn',
      });
    }
  };

  if (hireRes.loading) {
    return <EmployerHireDetailSkeletonContent />;
  }

  if (hireRes.error || !hire) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Employer', href: '/employer/dashboard' },
            { label: 'Hires', href: '/employer/hires' },
            { label: 'Hire Details' },
          ]}
          title="Hire Details"
          subtitle="Onboarding checklist and compliance documents."
          actions={
            <Link href="/employer/hires" className="fm-btn fm-btn--ghost">
              Back to Hires
            </Link>
          }
        />
        <Banner
          action={
            <Button variant="sm" onClick={hireRes.reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load this hire.</strong>{' '}
          {hireRes.error instanceof ApiError ? hireRes.error.message : 'Could not load this hire.'}
        </Banner>
      </div>
    );
  }

  const isLiveHire = hire.status === 'pending_onboarding' || hire.status === 'onboarding';
  const deptLabel = hire.department
    ? hire.department.charAt(0).toUpperCase() + hire.department.slice(1)
    : 'Team';

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Hires', href: '/employer/hires' },
          { label: hire.name || 'Candidate' },
        ]}
        title={hire.name || 'Candidate'}
        subtitle={`${hire.job_title || 'Role'} · ${deptLabel} · Manager: ${memberName(hire.manager_id)} · Starting ${formatDate(hire.start_date)}`}
        actions={
          canWrite ? (
            <>
              {hire.status === 'pending_onboarding' && (
                <Button variant="primary" onClick={() => handleUpdateHireStatus('onboarding')}>
                  <Icon name="runway" size={16} />
                  Start Onboarding
                </Button>
              )}
              {isLiveHire && (
                <Button variant="ghost" onClick={() => handleUpdateHireStatus('active')}>
                  <Icon name="candidates" size={16} />
                  Mark Active (Joined)
                </Button>
              )}
              {hire.status === 'active' && (
                <Badge variant="soft">
                  <Icon name="done" size={14} />
                  Active Employee
                </Badge>
              )}
              {isLiveHire && (
                <DropdownMenu
                  trigger={
                    <Button variant="ghost">
                      More
                      <Icon name="expand" size={14} />
                    </Button>
                  }
                  items={[
                    {
                      id: 'no_show',
                      label: 'Mark No-show',
                      icon: 'warning',
                      onSelect: () => handleUpdateHireStatus('no_show'),
                    },
                    {
                      id: 'cancelled',
                      label: 'Cancel Hire',
                      icon: 'close',
                      separatorBefore: true,
                      onSelect: () => handleUpdateHireStatus('cancelled'),
                    },
                  ]}
                />
              )}
            </>
          ) : undefined
        }
      />

      {/* Main Content 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 420px', minWidth: 0 }}>
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            items={[
              {
                value: 'Overview',
                label: 'Overview',
                content: (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
                    <Card>
                      <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                        Hire Information
                      </h2>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                        {[
                          ['Role', hire.job_title || '—'],
                          ['Department', hire.department ? deptLabel : '—'],
                          ['Hiring Manager', memberName(hire.manager_id)],
                          ['Start Date', formatDate(hire.start_date)],
                          ['Work Email', hire.email || '—'],
                          ['Managing Recruiter (Owner)', memberName(hire.owner_id)],
                        ].map(([label, val]) => (
                          <div
                            key={label}
                            style={{
                              flex: '1 1 200px',
                              minWidth: 0,
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              padding: 12,
                            }}
                          >
                            <span style={{ display: 'block', fontSize: 12, color: 'var(--fm-muted)' }}>
                              {label}
                            </span>
                            <strong style={{ display: 'block', marginTop: 4, fontSize: 14, color: 'var(--fm-ink)' }}>
                              {val}
                            </strong>
                          </div>
                        ))}
                      </div>
                    </Card>

                    <Card>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                        <div>
                          <h3 className="fm-card-title" style={{ margin: 0 }}>
                            Onboarding Completion
                          </h3>
                          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                            {checklistItems.length > 0
                              ? `${completedCount} of ${checklistItems.length} checklist items completed`
                              : 'No checklist items attached yet'}
                          </p>
                        </div>
                        {checklistItems.length > 0 && (
                          <strong style={{ fontSize: 16, color: 'var(--fm-green)' }}>{progressPct}%</strong>
                        )}
                      </div>
                      {checklistItems.length > 0 && (
                        <ProgressBar value={progressPct} label="Onboarding completion" />
                      )}
                    </Card>
                  </div>
                ),
              },
              {
                value: 'Checklist',
                label: `Checklist (${checklistItems.length})`,
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, borderBottom: '1px solid var(--fm-border)', paddingBottom: 12 }}>
                        <div>
                          <h2 className="fm-card-title" style={{ margin: 0 }}>
                            Onboarding Tasks
                          </h2>
                          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                            Track Day-1 IT setups, orientations, and role preparation.
                          </p>
                        </div>
                        {checklistItems.length > 0 && (
                          <Badge variant="soft">
                            {completedCount} / {checklistItems.length} Complete ({progressPct}%)
                          </Badge>
                        )}
                      </div>

                      {itemsRes.loading ? (
                        <SkeletonRow />
                      ) : itemsRes.error ? (
                        <Banner
                          action={
                            <Button variant="sm" onClick={itemsRes.reload}>
                              Retry
                            </Button>
                          }
                        >
                          Could not load onboarding checklist items.
                        </Banner>
                      ) : checklistItems.length === 0 ? (
                        <EmptyState
                          icon="tasks"
                          title="No checklist items"
                          description="This hire was created without an onboarding template."
                          actionLabel="Manage Templates"
                          actionHref="/employer/templates"
                        />
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                          {sections.map(([sectionName, items]) => (
                            <div key={sectionName} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              <span className="fm-eyebrow" style={{ color: 'var(--fm-muted)' }}>
                                {sectionName}
                              </span>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {items.map((item) => {
                                  const isDone = item.status === 'done';
                                  return (
                                    <div
                                      key={item.id}
                                      style={{
                                        display: 'flex',
                                        flexWrap: 'wrap',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 12,
                                        padding: 12,
                                        borderRadius: 'var(--fm-r-sm)',
                                        border: '1px solid var(--fm-border)',
                                        background: isDone ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                                      }}
                                    >
                                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0, flex: '1 1 240px' }}>
                                        <button
                                          type="button"
                                          disabled={!canWrite}
                                          onClick={() =>
                                            handleUpdateItemStatus(item.id, isDone ? 'pending' : 'done')
                                          }
                                          aria-label={isDone ? 'Mark pending' : 'Mark done'}
                                          style={{
                                            width: 22,
                                            height: 22,
                                            borderRadius: 6,
                                            border: '1px solid var(--fm-border)',
                                            background: isDone ? 'var(--fm-green)' : 'var(--fm-surface)',
                                            color: '#fff',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            cursor: canWrite ? 'pointer' : 'default',
                                            flexShrink: 0,
                                            marginTop: 2,
                                          }}
                                        >
                                          {isDone && <Icon name="done" size={14} />}
                                        </button>

                                        <div style={{ minWidth: 0 }}>
                                          <p
                                            style={{
                                              margin: 0,
                                              fontSize: 13,
                                              fontWeight: 600,
                                              color: isDone ? 'var(--fm-muted)' : 'var(--fm-ink)',
                                              textDecoration: isDone ? 'line-through' : 'none',
                                            }}
                                          >
                                            {item.title}
                                          </p>
                                          <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12, color: 'var(--fm-muted)' }}>
                                            {item.due_on && <span>Due: {formatDate(item.due_on)}</span>}
                                            {item.owner_id && <span>Assignee: {memberName(item.owner_id)}</span>}
                                            {item.note && (
                                              <span style={{ fontStyle: 'italic' }}>“{item.note}”</span>
                                            )}
                                          </div>
                                        </div>
                                      </div>

                                      {canWrite && (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                          <select
                                            aria-label={`Status for ${item.title}`}
                                            value={item.status}
                                            onChange={(e) => handleUpdateItemStatus(item.id, e.target.value)}
                                            className="fm-input"
                                            style={{ width: 'auto', minHeight: 34, fontSize: 12 }}
                                          >
                                            <option value="pending">Pending</option>
                                            <option value="in_progress">In Progress</option>
                                            <option value="done">Done</option>
                                            <option value="blocked">Blocked</option>
                                            <option value="waived">Waived</option>
                                          </select>
                                          <Button
                                            variant="sm"
                                            onClick={() => {
                                              setActiveItemNoteModal(item);
                                              setItemNoteText(item.note || '');
                                            }}
                                          >
                                            {item.note ? 'Edit Note' : 'Add Note'}
                                          </Button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </Card>
                ),
              },
              {
                value: 'Documents',
                label: `Documents (${documents.length})`,
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--fm-border)', paddingBottom: 12 }}>
                        <div>
                          <h2 className="fm-card-title" style={{ margin: 0 }}>
                            Compliance & Hire Documents
                          </h2>
                          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                            Manage identity proofs, contracts, certifications, and tax forms.
                          </p>
                        </div>
                        {canWrite && (
                          <Button variant="primary" onClick={() => setShowDocModal(true)}>
                            <Icon name="add" size={16} />
                            Request Document
                          </Button>
                        )}
                      </div>

                      {docsRes.loading ? (
                        <SkeletonRow />
                      ) : docsRes.error ? (
                        <Banner
                          action={
                            <Button variant="sm" onClick={docsRes.reload}>
                              Retry
                            </Button>
                          }
                        >
                          Could not load hire documents.
                        </Banner>
                      ) : documents.length === 0 ? (
                        <EmptyState
                          icon="documents"
                          title="No documents requested yet"
                          description="Request identity verification, background checks, or signed agreements for this hire."
                          actionLabel={canWrite ? 'Request Document' : 'Back to Overview'}
                          onAction={canWrite ? () => setShowDocModal(true) : () => setActiveTab('Overview')}
                        />
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                          {documents.map((doc, idx) => (
                            <div
                              key={doc.id}
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 12,
                                padding: '12px 0',
                                borderTop: idx === 0 ? '1px solid var(--fm-border)' : 'none',
                                borderBottom: '1px solid var(--fm-border)',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                                <Icon name="documents" size={18} style={{ marginTop: 2 }} />
                                <div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <strong style={{ fontSize: 14, color: 'var(--fm-ink)' }}>{doc.name}</strong>
                                    <Badge variant={docBadgeVariant(doc.status)}>
                                      {DOC_STATUS_LABEL[doc.status] || doc.status}
                                    </Badge>
                                  </div>
                                  <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                                    {doc.purpose ? `${doc.purpose} · ` : ''}
                                    Due: {doc.due_on ? formatDate(doc.due_on) : 'No due date'}
                                  </p>
                                </div>
                              </div>

                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                {doc.file_id && (
                                  <Button variant="sm" onClick={() => handleDownloadDocument(doc.id)}>
                                    <Icon name="download" size={14} />
                                    Download
                                  </Button>
                                )}
                                {canWrite && doc.status === 'received' && (
                                  <>
                                    <Button
                                      variant="primary"
                                      onClick={() => handleVerifyDocument(doc.id, 'verified')}
                                    >
                                      <Icon name="done" size={14} />
                                      Verify
                                    </Button>
                                    <Button
                                      variant="sm"
                                      onClick={() => handleVerifyDocument(doc.id, 'rejected')}
                                    >
                                      Reject
                                    </Button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </Card>
                ),
              },
            ]}
          />
        </div>

        {/* Right Summary Sidebar */}
        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <Avatar name={hire.name || 'H'} size={44} />
              <div>
                <h2 className="fm-card-title" style={{ margin: 0 }}>
                  Summary
                </h2>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{hire.job_title || 'Role'}</span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Status</span>
                <Badge variant={hireBadgeVariant(hire.status)}>{hireLabel(hire.status)}</Badge>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Start Date</span>
                <strong style={{ color: 'var(--fm-green)' }}>{formatDate(hire.start_date)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Department</span>
                <strong style={{ color: 'var(--fm-ink)' }}>{hire.department ? deptLabel : '—'}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Recruiter / Owner</span>
                <strong style={{ color: 'var(--fm-ink)' }}>{memberName(hire.owner_id)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Checklist Progress</span>
                <strong style={{ color: 'var(--fm-ink)' }}>
                  {checklistItems.length > 0
                    ? `${completedCount} of ${checklistItems.length} (${progressPct}%)`
                    : '—'}
                </strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Associated Offer</span>
                <Link href="/employer/offers" className="fm-link" style={{ fontSize: 13 }}>
                  View Offers
                </Link>
              </div>
            </div>
          </Card>

          <Card variant="soft">
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: 'var(--fm-muted)' }}>
              <Icon name="trust" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <p style={{ margin: 0, lineHeight: 1.5 }}>
                  Onboarding records and compliance documents follow Forma fair-hiring and DPDP retention policies.
                </p>
                <Link href="/employer/trust" className="fm-link" style={{ display: 'inline-block', marginTop: 6, fontSize: 13 }}>
                  Trust & Safety Guidelines
                </Link>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* Request Document Modal */}
      <Modal
        open={showDocModal}
        onOpenChange={setShowDocModal}
        title="Request Compliance Document"
      >
        <form onSubmit={handleCreateDocument} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {docError && <Banner>{docError}</Banner>}
          <div>
            <label htmlFor="doc-name" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Document Title *
            </label>
            <input
              id="doc-name"
              type="text"
              required
              placeholder="e.g. Government Photo ID, Signed NDA, Tax Form 16"
              value={docName}
              onChange={(e) => setDocName(e.target.value)}
              className="fm-input"
            />
          </div>

          <div>
            <label htmlFor="doc-purpose" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Purpose / Category
            </label>
            <input
              id="doc-purpose"
              type="text"
              placeholder="e.g. Identity verification, Payroll setup"
              value={docPurpose}
              onChange={(e) => setDocPurpose(e.target.value)}
              className="fm-input"
            />
          </div>

          <div>
            <label htmlFor="doc-due" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Due Date
            </label>
            <input
              id="doc-due"
              type="date"
              value={docDueOn}
              onChange={(e) => setDocDueOn(e.target.value)}
              className="fm-input"
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowDocModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={docBusy}>
              {docBusy ? 'Requesting…' : 'Request Document'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Item Note Modal */}
      <Modal
        open={Boolean(activeItemNoteModal)}
        onOpenChange={(open) => {
          if (!open) setActiveItemNoteModal(null);
        }}
        title="Checklist Item Notes"
        description={activeItemNoteModal?.title}
      >
        <form onSubmit={handleSaveItemNote} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <textarea
            rows={4}
            placeholder="Add notes, access links, or blocker explanations for this task..."
            value={itemNoteText}
            onChange={(e) => setItemNoteText(e.target.value)}
            className="fm-input"
            style={{ minHeight: 100, paddingTop: 10, paddingBottom: 10 }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setActiveItemNoteModal(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={itemNoteBusy}>
              {itemNoteBusy ? 'Saving…' : 'Save Note'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function EmployerHireDetailContent() {
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const selectedOrgId = params.get('org_id');

  const allowed =
    hasRole('employer') ||
    Boolean(
      user?.organizations?.some((o) =>
        ['employer'].includes(String(o.type || o.membership_type || '')),
      ),
    );

  const [orgState, setOrgState] = useState<{
    loading: boolean;
    orgs: OrganizationRead[];
    error: string;
  }>({ loading: true, orgs: [], error: '' });
  const [orgRetry, setOrgRetry] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !allowed) {
      setOrgState({ loading: false, orgs: [], error: '' });
      return;
    }
    const controller = new AbortController();
    setOrgState({ loading: true, orgs: [], error: '' });
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (!controller.signal.aborted) {
          setOrgState({
            loading: false,
            orgs: orgs.filter((o) => o.type === 'employer' && o.status === 'active'),
            error: '',
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setOrgState({ loading: false, orgs: [], error: jobError(err) });
        }
      });
    return () => controller.abort();
  }, [authLoading, user, allowed, orgRetry]);

  const org = useMemo(() => {
    if (selectedOrgId) {
      return orgState.orgs.find((o) => o.id === selectedOrgId) ?? null;
    }
    return orgState.orgs.length === 1 ? orgState.orgs[0] : null;
  }, [orgState.orgs, selectedOrgId]);

  if (authLoading || orgState.loading) {
    return <EmployerHireDetailSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
            Retry
          </Button>
        }
      >
        <strong>Could not load your organizations.</strong> {orgState.error}
      </Banner>
    );
  }

  if (!org) {
    return (
      <Card variant="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
          <label htmlFor="hire-detail-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="hire-detail-org-select"
            value=""
            onChange={(e) => router.push(`${pathname}?org_id=${encodeURIComponent(e.target.value)}`)}
            className="fm-input"
          >
            <option value="" disabled>
              Select an organization
            </option>
            {orgState.orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
      </Card>
    );
  }

  return <EmployerHireDetailInner key={org.id} org={org} />;
}

export default function EmployerHireDetailPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerHireDetailSkeletonContent />}>
          <EmployerHireDetailContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
