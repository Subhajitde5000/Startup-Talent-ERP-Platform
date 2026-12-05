'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AppShell,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  SkeletonRow,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import {
  date,
  Preview,
  usePrivatePreview,
  useResource,
} from '@/components/data-room/shared';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../../investor-data';
import InvestorDataRoomViewerLoading, { DataRoomViewerSkeleton } from './loading';

async function grantForStartup(startupId, signal) {
  const result = await api.dataRoomAccess.list({ startup_org_id: startupId, limit: 20 }, signal);
  return result.items.find((request) => request.status === 'approved') ?? result.items[0] ?? null;
}

function RoomViewer({ startupId, grant, onInvalid }) {
  const [folderId, setFolderId] = useState('');
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState(null);

  const resource = useResource(
    useCallback(async (signal) => {
      const [room, folders] = await Promise.all([
        api.dataRoomAccess.room(startupId, signal),
        api.dataRoomAccess.folders(startupId, { limit: 100 }, signal),
      ]);
      return { room, folders };
    }, [startupId])
  );

  const documents = useResource(
    useCallback(
      async (signal) =>
        folderId
          ? api.dataRoomAccess.documents(startupId, { folder_id: folderId, limit: 20, offset }, signal)
          : null,
      [startupId, folderId, offset]
    )
  );

  const previewLoad = useCallback(
    (signal) => api.dataRooms.content(selected.id, undefined, signal),
    [selected]
  );
  const preview = usePrivatePreview(selected ? previewLoad : null);

  useEffect(() => {
    if (resource.data) setFolderId(resource.data.folders.items[0]?.id ?? '');
  }, [resource.data]);

  useEffect(() => {
    const expiry = grant.expires_at ? Date.parse(grant.expires_at) - Date.now() : 0;
    const timer = setTimeout(onInvalid, Math.min(Math.max(expiry, 0), 2147483647));
    const controller = new AbortController();
    const poll = setInterval(() => {
      api.dataRoomAccess.room(startupId, controller.signal).catch(() => {
        if (!controller.signal.aborted) onInvalid();
      });
    }, 30000);
    return () => {
      clearTimeout(timer);
      clearInterval(poll);
      controller.abort();
    };
  }, [grant.expires_at, onInvalid, startupId]);

  const folders = resource.data?.folders.items ?? [];
  const activeFolder = folders.find((f) => f.id === folderId);
  const docPage = documents.data;

  return (
    <>
      <Banner>
        <strong>
          Confidential ·{' '}
          {grant.nda_required
            ? `NDA acknowledged ${date(grant.nda_signed_at)}`
            : 'No NDA required by this grant'}{' '}
          · Expires {date(grant.expires_at)}.
        </strong>{' '}
        Retrievals are logged. No watermark or download-prevention guarantee.
      </Banner>

      {resource.loading && <DataRoomViewerSkeleton showBanner={false} />}

      {!resource.loading && resource.error && (
        <Card variant="warn">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Icon name="warning" size={20} />
              <div>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Could not load data room folders
                </h2>
                <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                  {resource.error}
                </p>
              </div>
            </div>
            <Button variant="primary" onClick={resource.reload}>
              Retry
            </Button>
          </div>
        </Card>
      )}

      {!resource.loading && !resource.error && (
        <div className="fm-row" style={{ alignItems: 'stretch' }}>
          {/* Column 1: Approved Folders */}
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            <Card style={{ height: '100%' }}>
              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                Folders
              </h2>
              {folders.length === 0 ? (
                <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                  No approved folders remain.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {folders.map((folder) => {
                    const active = folder.id === folderId;
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => {
                          setSelected(null);
                          setFolderId(folder.id);
                          setOffset(0);
                        }}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: `1px solid ${active ? 'var(--fm-green)' : 'transparent'}`,
                          background: active ? 'var(--fm-green-soft)' : 'transparent',
                          color: active ? 'var(--fm-green-deep)' : 'var(--fm-ink)',
                          fontWeight: active ? 600 : 500,
                          fontSize: 13,
                          cursor: 'pointer',
                        }}
                      >
                        {folder.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          {/* Column 2: Documents */}
          <div style={{ flex: '1.2 1 240px', minWidth: 0 }}>
            <Card style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                {activeFolder?.name ?? 'Documents'}
              </h2>

              {documents.loading && (
                <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <SkeletonRow />
                  <SkeletonRow />
                  <SkeletonRow />
                </div>
              )}

              {!documents.loading && documents.error && (
                <Card variant="warn">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <span style={{ fontSize: 13 }}>{documents.error}</span>
                    <Button variant="primary" size="sm" onClick={documents.reload}>
                      Retry
                    </Button>
                  </div>
                </Card>
              )}

              {!documents.loading && !documents.error && docPage && (
                <>
                  {docPage.items.length === 0 ? (
                    <EmptyState
                      icon="documents"
                      title="No shared documents"
                      description="Private documents are not included in this view."
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {docPage.items.map((doc) => {
                        const isSelected = selected?.id === doc.id;
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            onClick={() => setSelected(doc)}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '10px 12px',
                              borderRadius: 'var(--fm-r-sm)',
                              border: `1px solid ${isSelected ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                              background: isSelected ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                              cursor: 'pointer',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 4,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
                              <Icon name="documents" size={16} />
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {doc.name}
                              </span>
                            </div>
                            <span className="fm-muted" style={{ fontSize: 11.5 }}>
                              {doc.version} · {date(doc.updated_at)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {docPage.total > docPage.limit && (
                    <nav
                      aria-label="Document pagination"
                      style={{
                        marginTop: 'auto',
                        paddingTop: 10,
                        borderTop: '1px solid var(--fm-border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <span className="fm-muted">
                        {offset + 1}–{Math.min(offset + docPage.limit, docPage.total)} of {docPage.total}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={offset === 0}
                          onClick={() => {
                            setSelected(null);
                            setOffset(Math.max(0, offset - docPage.limit));
                          }}
                        >
                          Previous
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={offset + docPage.limit >= docPage.total}
                          onClick={() => {
                            setSelected(null);
                            setOffset(offset + docPage.limit);
                          }}
                        >
                          Next
                        </Button>
                      </div>
                    </nav>
                  )}
                </>
              )}
            </Card>
          </div>

          {/* Column 3: Document Preview */}
          <div style={{ flex: '2 1 380px', minWidth: 0 }}>
            <Card
              style={{
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 16,
              }}
            >
              <div>
                <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                  {selected?.name ?? 'Document preview'}
                </h2>
                <Preview preview={preview} title={selected?.name ?? 'Protected document'} />
              </div>
              <div
                className="fm-muted"
                style={{
                  borderTop: '1px solid var(--fm-border)',
                  paddingTop: 12,
                  fontSize: 12.5,
                }}
              >
                Private document notes, page-review tracking and founder questions are not available in this view.
              </div>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function ViewerContent() {
  const params = useParams();
  const startupId = String(params?.startupId || '');
  const { toast } = useToast();

  const resource = useResource(
    useCallback((signal) => grantForStartup(startupId, signal), [startupId])
  );
  const { reload: recheckAccess } = resource;

  // Returning to a backgrounded confidential tab always rechecks authorization and drops its blob URL.
  useEffect(() => {
    const recheck = () => {
      if (document.visibilityState === 'visible') recheckAccess();
    };
    document.addEventListener('visibilitychange', recheck);
    return () => document.removeEventListener('visibilitychange', recheck);
  }, [recheckAccess]);

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Data rooms', href: '/investor/data-rooms' },
            { label: resource.data?.startup_name ?? 'Startup' },
          ]}
          title={`${resource.data?.startup_name ?? 'Startup'} · Data room`}
          subtitle="View documents shared under your personal grant."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/investor/data-rooms" className="fm-btn fm-btn--ghost">
                Back to data rooms
              </Link>
              <Button variant="primary" onClick={resource.reload}>
                Recheck access
              </Button>
            </div>
          }
        />

        {resource.loading && <DataRoomViewerSkeleton showBanner={false} />}

        {!resource.loading && resource.error && (
          <Card variant="warn">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Icon name="warning" size={20} />
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Could not verify data room access
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {resource.error}
                  </p>
                </div>
              </div>
              <Button variant="primary" onClick={resource.reload}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!resource.loading && !resource.error && !resource.data && (
          <Card>
            <EmptyState
              icon="documents"
              title="No personal access request"
              description="Request access from your data-room list; no sample room is substituted for this URL."
              actionLabel="Back to data rooms"
              actionHref="/investor/data-rooms"
            />
          </Card>
        )}

        {!resource.loading && !resource.error && resource.data && (
          <>
            {resource.data.status !== 'approved' ? (
              <Card>
                <EmptyState
                  icon="trust"
                  title={`Access ${resource.data.status}`}
                  description="An effective personal approval is required to open this room."
                  actionLabel="Back to data rooms"
                  actionHref="/investor/data-rooms"
                />
              </Card>
            ) : resource.data.nda_required && !resource.data.nda_signed_at ? (
              <Card>
                <EmptyState
                  icon="trust"
                  title="NDA acknowledgment required"
                  description="Review the exact agreement pinned to your approval before opening documents."
                  actionLabel="Review pinned NDA"
                  actionHref={`/investor/data-rooms/${startupId}/nda`}
                />
              </Card>
            ) : (
              <RoomViewer
                key={resource.data.id}
                startupId={startupId}
                grant={resource.data}
                onInvalid={resource.reload}
              />
            )}
          </>
        )}

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />
      </div>
    </AppShell>
  );
}

export default function InvestorDataRoomViewerPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorDataRoomViewerLoading />}>
        <ViewerContent />
      </Suspense>
    </ToastProvider>
  );
}
