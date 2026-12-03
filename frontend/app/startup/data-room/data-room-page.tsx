'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  api,
  DocumentRead,
  DocumentVisibility,
  FileKind,
  FileRead,
  FolderRead,
  OrganizationRead,
  RoomRead,
  VersionRead,
} from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import FileUploadControl from '@/components/files/FileUploadControl';
import {
  allFolders,
  date,
  isNotFound,
  message,
  Pager,
  Preview,
  usePrivatePreview,
  useResource,
  useRoomOrganization,
} from '@/components/data-room/shared';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  SkeletonCard,
  SkeletonTable,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { DataRoomSkeleton } from './loading';

const visibilityOptions: { value: DocumentVisibility; label: string }[] = [
  { value: 'private', label: 'Private' },
  { value: 'approved_investors', label: 'Approved investors' },
  { value: 'public', label: 'Public (visible on profile)' },
];

const isPublicFolderName = (name?: string | null) => (name ?? '').trim().toLowerCase() === 'public';
const visibilityLabel = (v: string) =>
  v === 'public' ? 'Public (on profile)' : v === 'private' ? 'Private' : 'Approved investors';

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

const labelStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  fontSize: 13,
  fontWeight: 600,
};

function DataRoomInner() {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const organization = useRoomOrganization('startup');

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      {organization.loading ? (
        <DataRoomSkeleton />
      ) : organization.error ? (
        <>
          <PageHeader
            breadcrumbs={[{ label: 'Startup workspace · Data room' }]}
            title="Data room"
            subtitle="Share diligence documents with control and a clear audit trail."
          />
          <Card variant="warn" role="alert">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <span>{organization.error}</span>
              <Button variant="dark" onClick={organization.reload}>Retry</Button>
            </div>
          </Card>
        </>
      ) : !organization.data ? (
        <EmptyState
          icon="startupProfile"
          title="No startup workspace"
          description="Create or join a startup to manage its data room."
          actionLabel="Go to profile"
          actionHref="/startup/profile"
        />
      ) : (
        <RoomWorkspace key={organization.data.id} org={organization.data} />
      )}
    </AppShell>
  );
}

function RoomWorkspace({ org }: { org: OrganizationRead }) {
  const { toast } = useToast();
  const manage = ['owner', 'admin'].includes(org.my_role ?? '');

  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        let room: RoomRead;
        try {
          room = await api.dataRooms.get(org.id, signal);
        } catch (error) {
          if (isNotFound(error)) return null;
          throw error;
        }
        let folders = await allFolders(org.id, signal);
        if (manage && !folders.some((f) => isPublicFolderName(f.name))) {
          try {
            await api.dataRooms.createFolder(org.id, { name: 'Public', parent_id: null, display_order: 0 });
            folders = await allFolders(org.id, signal);
          } catch {
            // Ignore concurrent creation or rate limit
          }
        }
        let ndaFile: FileRead | null = null;
        if (room.nda_file_id) {
          try {
            ndaFile = await api.files.get(room.nda_file_id, signal);
          } catch {
            /* ignore */
          }
        }
        return { room, folders, ndaFile };
      },
      [org.id, manage]
    )
  );

  const [folderId, setFolderId] = useState('');
  const [showNdaPreview, setShowNdaPreview] = useState(false);

  // Overlays
  const [roomModal, setRoomModal] = useState<'create' | 'settings' | null>(null);
  const [roomName, setRoomName] = useState('Data room');
  const [roomActive, setRoomActive] = useState(true);
  const [roomNdaRequired, setRoomNdaRequired] = useState(true);

  const [folderModal, setFolderModal] = useState<{ mode: 'create' | 'edit'; folder?: FolderRead } | null>(null);
  const [folderName, setFolderName] = useState('');
  const [folderParent, setFolderParent] = useState('');
  const [folderOrder, setFolderOrder] = useState('0');

  const [deleteFolderTarget, setDeleteFolderTarget] = useState<FolderRead | null>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  const room = resource.data?.room;
  const folders = resource.data?.folders ?? [];
  const ndaFile = resource.data?.ndaFile ?? null;

  const loadNdaPreview = useCallback(
    (signal: AbortSignal) => api.dataRooms.ndaContent(org.id, signal),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [org.id, ndaFile?.id]
  );
  const ndaPreview = usePrivatePreview(showNdaPreview && ndaFile ? loadNdaPreview : null);

  useEffect(() => {
    if (resource.data && !resource.data.folders.some((f) => f.id === folderId)) {
      setFolderId(resource.data.folders[0]?.id ?? '');
    }
  }, [resource.data, folderId]);

  const openCreateRoom = () => {
    setRoomName('Data room');
    setRoomActive(true);
    setRoomNdaRequired(true);
    setModalError('');
    setRoomModal('create');
  };

  const openRoomSettings = () => {
    if (!room) return;
    setRoomName(room.name);
    setRoomActive(room.is_active);
    setRoomNdaRequired(room.nda_required);
    setModalError('');
    setRoomModal('settings');
  };

  const submitRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setModalError('');
    try {
      await api.dataRooms.save(org.id, {
        name: roomName.trim(),
        ...(roomModal === 'settings' ? { is_active: roomActive } : {}),
        nda_required: roomNdaRequired,
      });
      setRoomModal(null);
      toast({ title: roomModal === 'create' ? 'Data room created.' : 'Data room settings saved.' });
      resource.reload();
    } catch (err) {
      setModalError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const openFolderModal = (folder?: FolderRead) => {
    setFolderName(folder?.name ?? '');
    setFolderParent(folder?.parent_id ?? '');
    setFolderOrder(String(folder?.display_order ?? 0));
    setModalError('');
    setFolderModal(folder ? { mode: 'edit', folder } : { mode: 'create' });
  };

  const submitFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !folderModal) return;
    setBusy(true);
    setModalError('');
    try {
      const body = {
        name: folderName.trim(),
        parent_id: folderParent || null,
        display_order: Number(folderOrder) || 0,
      };
      if (folderModal.mode === 'edit' && folderModal.folder) {
        await api.dataRooms.updateFolder(org.id, folderModal.folder.id, body);
        toast({ title: 'Folder updated.' });
      } else {
        await api.dataRooms.createFolder(org.id, body);
        toast({ title: 'Folder created.' });
      }
      setFolderModal(null);
      resource.reload();
    } catch (err) {
      setModalError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteFolder = async () => {
    if (busy || !deleteFolderTarget) return;
    setBusy(true);
    setModalError('');
    try {
      await api.dataRooms.deleteFolder(org.id, deleteFolderTarget.id);
      setDeleteFolderTarget(null);
      toast({ title: 'Folder deleted.' });
      resource.reload();
    } catch (err) {
      setModalError(message(err));
    } finally {
      setBusy(false);
    }
  };

  if (resource.loading) return <DataRoomSkeleton />;

  if (resource.error) {
    return (
      <>
        <PageHeader
          breadcrumbs={[{ label: `${org.name} · Data room` }]}
          title="Data room"
          subtitle="Share diligence documents with control and a clear audit trail."
        />
        <Card variant="warn" role="alert">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <span>{resource.error}</span>
            <Button variant="dark" onClick={resource.reload}>Retry</Button>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: `${org.name} · Investors` }]}
        title="Data room"
        subtitle="Share diligence documents with control and a clear audit trail."
        actions={
          room ? (
            <>
              {manage && (
                <Button variant="ghost" onClick={openRoomSettings}>
                  <Icon name="settings" size={16} />
                  Settings
                </Button>
              )}
              <Link href="/startup/data-room/requests" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                <Icon name="requests" size={16} />
                Access requests
              </Link>
            </>
          ) : undefined
        }
      />

      {!room ? (
        <EmptyState
          icon="documents"
          title="Your data room is not configured"
          description={
            manage
              ? 'Create a room, then add folders and ready private files.'
              : 'Ask your startup owner or administrator to configure the room.'
          }
          actionLabel={manage ? 'Create data room' : undefined}
          onAction={manage ? openCreateRoom : undefined}
        />
      ) : (
        <>
          {/* Hero Row (2:1) */}
          <div className="fm-row">
            <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#BFD8CB' }}>
                    Data room status
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 30, lineHeight: 1.15 }}>
                      {room.name}
                    </h2>
                    <Badge variant={room.is_active ? 'soft' : 'warn'}>
                      {room.is_active ? 'Active' : 'Inactive'}
                    </Badge>
                  </div>
                  <p style={{ margin: '8px 0 0', fontSize: 13, color: '#DCEBE3' }}>
                    {room.nda_required
                      ? room.nda_file_id
                        ? 'NDA required for new approvals.'
                        : 'Configure a ready legal PDF before approving access.'
                      : 'NDA not required for new approvals.'}
                  </p>
                </div>

                {ndaFile && (
                  <Button variant="light" onClick={() => setShowNdaPreview((v) => !v)}>
                    {showNdaPreview ? 'Close NDA preview' : 'Preview NDA'}
                  </Button>
                )}
              </div>

              {ndaFile && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderTop: '1px solid rgba(246, 241, 231, 0.16)', paddingTop: 12, fontSize: 12, color: '#BFD8CB' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Icon name="documents" size={14} />
                    {ndaFile.file_name} · {(ndaFile.byte_size / 1024).toFixed(1)} KB · Uploaded {date(ndaFile.created_at)}
                  </span>
                </div>
              )}

              {manage && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                  <FileUploadControl
                    orgId={org.id}
                    kind="legal"
                    label={room.nda_file_id ? 'Replace NDA policy PDF' : 'Upload NDA policy PDF'}
                    onReady={async (file) => {
                      await api.dataRooms.save(org.id, { nda_file_id: file.id });
                      toast({ title: 'NDA policy updated.' });
                      resource.reload();
                    }}
                  />
                  <span style={{ fontSize: 12, color: '#BFD8CB' }}>
                    Only ready, clean legal PDFs are accepted. Existing approved agreements remain pinned.
                  </span>
                </div>
              )}
            </Card>

            <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
              <div>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Room overview
                </h2>
                <div style={{ display: 'flex', gap: 20, marginTop: 14 }}>
                  <div>
                    <div className="fm-display" style={{ fontSize: 28 }}>{folders.length}</div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Folders</div>
                  </div>
                  <div>
                    <div className="fm-display" style={{ fontSize: 28 }}>{ndaFile ? 'Ready' : '—'}</div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>NDA policy</div>
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {manage && (
                  <Button variant="primary" onClick={() => openFolderModal()}>
                    <Icon name="add" size={16} />
                    New folder
                  </Button>
                )}
                <Link href="/startup/data-room/requests" className="fm-btn fm-btn--ghost">
                  Requests
                </Link>
              </div>
            </Card>
          </div>

          {showNdaPreview && ndaFile && (
            <Card>
              <Preview preview={ndaPreview} title={ndaFile.file_name} />
            </Card>
          )}

          {/* Content Row: Folders + Documents & Audit */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            <Card style={{ flex: '1 1 240px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Folders
                </h2>
                {manage && (
                  <Button variant="sm" onClick={() => openFolderModal()}>
                    <Icon name="add" size={14} />
                    Add
                  </Button>
                )}
              </div>

              {folders.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>No folders yet.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {folders.map((folder) => {
                    const active = folder.id === folderId;
                    return (
                      <div key={folder.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <button
                          type="button"
                          onClick={() => setFolderId(folder.id)}
                          className="fm-chip"
                          aria-pressed={active}
                          style={{ width: '100%', justifyContent: 'space-between' }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <Icon name="documents" size={15} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {folder.name}
                            </span>
                          </span>
                          {folder.parent_id && <Badge variant="neutral">Nested</Badge>}
                        </button>
                        {manage && active && (
                          <div style={{ display: 'flex', gap: 12, paddingLeft: 10, fontSize: 12 }}>
                            <button
                              type="button"
                              onClick={() => openFolderModal(folder)}
                              className="fm-link"
                              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12 }}
                            >
                              Edit / move
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setModalError('');
                                setDeleteFolderTarget(folder);
                              }}
                              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, color: 'var(--fm-amber-ink)' }}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <div style={{ flex: '2.5 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {folderId ? (
                <Documents key={folderId} org={org} folderId={folderId} folders={folders} />
              ) : (
                <EmptyState
                  icon="documents"
                  title="No documents yet"
                  description="An owner or administrator needs to create a folder first."
                  actionLabel={manage ? 'New folder' : undefined}
                  onAction={manage ? () => openFolderModal() : undefined}
                />
              )}

              {manage ? (
                <Audit key={resource.data?.room.updated_at} orgId={org.id} />
              ) : (
                <EmptyState
                  icon="trust"
                  title="Access log restricted"
                  description="Only startup owners and administrators can inspect retrieval audit records."
                />
              )}
            </div>
          </div>
        </>
      )}

      {/* Room Create / Settings Modal */}
      <Modal
        open={Boolean(roomModal)}
        onOpenChange={(open) => {
          if (!open) setRoomModal(null);
        }}
        title={roomModal === 'create' ? 'Create data room' : 'Data room settings'}
        description={
          roomModal === 'settings'
            ? 'Policy changes do not alter existing grants. Upload a legal PDF above to replace the policy agreement.'
            : undefined
        }
      >
        <form onSubmit={submitRoom} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label style={labelStyle}>
            <span>Room name</span>
            <input
              required
              maxLength={200}
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              style={inputStyle}
            />
          </label>
          {roomModal === 'settings' && (
            <Switch checked={roomActive} onCheckedChange={setRoomActive} label="Room is active" />
          )}
          <Switch
            checked={roomNdaRequired}
            onCheckedChange={setRoomNdaRequired}
            label="Require NDA acknowledgment for new approvals"
          />
          {modalError && <Banner>{modalError}</Banner>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setRoomModal(null)}>Cancel</Button>
            <Button type="submit" variant="dark" loading={busy}>Save</Button>
          </div>
        </form>
      </Modal>

      {/* Folder Create / Edit Modal */}
      <Modal
        open={Boolean(folderModal)}
        onOpenChange={(open) => {
          if (!open) setFolderModal(null);
        }}
        title={folderModal?.mode === 'edit' ? 'Edit folder' : 'New folder'}
      >
        <form onSubmit={submitFolder} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label style={labelStyle}>
            <span>Folder name</span>
            <input
              required
              maxLength={200}
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              style={inputStyle}
            />
          </label>
          <label style={labelStyle}>
            <span>Parent folder</span>
            <select value={folderParent} onChange={(e) => setFolderParent(e.target.value)} style={inputStyle}>
              <option value="">Root</option>
              {folders
                .filter((f) => f.id !== folderModal?.folder?.id)
                .map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
            </select>
          </label>
          <label style={labelStyle}>
            <span>Display order (0–32767)</span>
            <input value={folderOrder} onChange={(e) => setFolderOrder(e.target.value)} style={inputStyle} />
          </label>
          {modalError && <Banner>{modalError}</Banner>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setFolderModal(null)}>Cancel</Button>
            <Button type="submit" variant="dark" loading={busy}>Save</Button>
          </div>
        </form>
      </Modal>

      {/* Delete Folder Modal */}
      <Modal
        open={Boolean(deleteFolderTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteFolderTarget(null);
        }}
        title="Delete empty folder?"
        description="Folders containing documents or child folders cannot be deleted."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteFolderTarget(null)}>Cancel</Button>
            <Button variant="dark" loading={busy} onClick={confirmDeleteFolder}>Delete</Button>
          </>
        }
      >
        {modalError && <Banner>{modalError}</Banner>}
      </Modal>
    </>
  );
}

function Documents({
  org,
  folderId,
  folders,
}: {
  org: OrganizationRead;
  folderId: string;
  folders: FolderRead[];
}) {
  const { toast } = useToast();
  const manage = ['owner', 'admin'].includes(org.my_role ?? '');
  const write = ['owner', 'admin', 'member'].includes(org.my_role ?? '');

  const [offset, setOffset] = useState(0);
  const [upload, setUpload] = useState<DocumentRead | true | null>(null);
  const [editDoc, setEditDoc] = useState<DocumentRead | null>(null);
  const [editName, setEditName] = useState('');
  const [editFolderId, setEditFolderId] = useState('');
  const [editVisibility, setEditVisibility] = useState<DocumentVisibility>('approved_investors');
  const [deleteDoc, setDeleteDoc] = useState<DocumentRead | null>(null);
  const [history, setHistory] = useState<DocumentRead | null>(null);
  const [selected, setSelected] = useState<DocumentRead | null>(null);
  const [previewKey, setPreviewKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [docError, setDocError] = useState('');

  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        const page = await api.dataRooms.documents(org.id, { folder_id: folderId, offset, limit: 20 }, signal);
        const files = await Promise.all(page.items.map((doc) => api.files.get(doc.file_id, signal)));
        return {
          page,
          files: Object.fromEntries(files.map((file) => [file.id, file])) as Record<string, FileRead>,
        };
      },
      [org.id, folderId, offset]
    )
  );

  const loadPreview = useCallback(
    (signal: AbortSignal) => api.dataRooms.content(selected!.id, undefined, signal),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, previewKey]
  );
  const preview = usePrivatePreview(selected ? loadPreview : null);

  const refresh = () => {
    setSelected(null);
    resource.reload();
  };

  const openEditDoc = (doc: DocumentRead) => {
    setEditName(doc.name);
    setEditFolderId(doc.folder_id);
    setEditVisibility(doc.visibility as DocumentVisibility);
    setDocError('');
    setEditDoc(doc);
  };

  const submitEditDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDoc || busy) return;
    setBusy(true);
    setDocError('');
    try {
      await api.dataRooms.updateDocument(org.id, editDoc.id, {
        name: editName.trim(),
        ...(manage ? { folder_id: editFolderId, visibility: editVisibility } : {}),
      });
      setEditDoc(null);
      toast({ title: 'Document updated.' });
      refresh();
    } catch (err) {
      setDocError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteDoc = async () => {
    if (!deleteDoc || busy) return;
    setBusy(true);
    setDocError('');
    try {
      await api.dataRooms.deleteDocument(org.id, deleteDoc.id);
      setDeleteDoc(null);
      toast({ title: 'Document deleted.' });
      refresh();
    } catch (err) {
      setDocError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const currentFolderName = folders.find((f) => f.id === folderId)?.name ?? 'Folder';

  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
        <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
          {currentFolderName} documents
        </h2>
        {write ? (
          <Button variant="primary" onClick={() => setUpload(true)}>
            <Icon name="upload" size={16} />
            Upload
          </Button>
        ) : (
          <Badge variant="neutral">Read only</Badge>
        )}
      </div>

      <div style={{ marginBottom: 14 }}>
        <Banner>
          Private by default. Investor access requires an effective personal folder grant and any pinned NDA acknowledgment.
        </Banner>
      </div>

      {resource.loading ? (
        <SkeletonTable rows={4} />
      ) : resource.error ? (
        <Card variant="warn" role="alert">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span>{resource.error}</span>
            <Button variant="dark" onClick={resource.reload}>Retry</Button>
          </div>
        </Card>
      ) : resource.data && resource.data.page.items.length === 0 ? (
        <EmptyState
          icon="documents"
          title="No documents in this folder"
          description={write ? 'Upload the first document to this folder.' : 'A team member can upload documents here.'}
          actionLabel={write ? 'Upload document' : undefined}
          onAction={write ? () => setUpload(true) : undefined}
        />
      ) : (
        resource.data && (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 640, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                    {['Name', 'Size', 'Updated', 'Access', 'Views', 'Actions'].map((label) => (
                      <th key={label} style={{ padding: '10px 8px' }}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {resource.data.page.items.map((doc) => (
                    <tr key={doc.id} style={{ borderTop: '1px solid var(--fm-track)' }}>
                      <td style={{ padding: '12px 8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          <Icon name="documents" size={15} />
                          <span>{doc.name}</span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginTop: 2 }}>{doc.version}</div>
                      </td>
                      <td style={{ padding: '12px 8px' }}>
                        {(resource.data!.files[doc.file_id].byte_size / 1024).toFixed(1)} KB
                      </td>
                      <td style={{ padding: '12px 8px', color: 'var(--fm-muted)' }}>{date(doc.updated_at)}</td>
                      <td style={{ padding: '12px 8px' }}>
                        <Badge variant={doc.visibility === 'public' ? 'soft' : 'neutral'}>
                          {visibilityLabel(doc.visibility)}
                        </Badge>
                      </td>
                      <td style={{ padding: '12px 8px' }}>{doc.view_count}</td>
                      <td style={{ padding: '12px 8px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          <Button
                            variant="sm"
                            onClick={() => {
                              setSelected(doc);
                              setPreviewKey((k) => k + 1);
                            }}
                          >
                            Preview
                          </Button>
                          <Button variant="sm" onClick={() => setHistory(doc)}>
                            Versions
                          </Button>
                          {write && (
                            <>
                              <Button variant="sm" onClick={() => setUpload(doc)}>
                                New version
                              </Button>
                              <Button variant="sm" onClick={() => openEditDoc(doc)}>
                                Edit
                              </Button>
                            </>
                          )}
                          {manage && (
                            <>
                              <Button
                                variant="sm"
                                onClick={async () => {
                                  await api.dataRooms.updateDocument(org.id, doc.id, {
                                    name: doc.name,
                                    visibility: doc.visibility === 'public' ? 'private' : 'public',
                                  });
                                  refresh();
                                }}
                              >
                                {doc.visibility === 'public' ? 'Hide' : 'Make public'}
                              </Button>
                              <Button
                                variant="sm"
                                onClick={() => {
                                  setDocError('');
                                  setDeleteDoc(doc);
                                }}
                              >
                                Delete
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={resource.data.page} offset={offset} onChange={setOffset} />
          </>
        )
      )}

      {selected && (
        <div style={{ marginTop: 18, borderTop: '1px solid var(--fm-track)', paddingTop: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <strong>{selected.name}</strong>
            <Button variant="sm" onClick={() => setSelected(null)}>Close preview</Button>
          </div>
          <Preview preview={preview} title={selected.name} />
        </div>
      )}

      <UploadDocumentModal
        open={Boolean(upload)}
        onOpenChange={(open) => {
          if (!open) setUpload(null);
        }}
        orgId={org.id}
        folderId={folderId}
        folderName={currentFolderName}
        document={upload && upload !== true ? upload : undefined}
        onSaved={refresh}
      />

      <Modal
        open={Boolean(editDoc)}
        onOpenChange={(open) => {
          if (!open) setEditDoc(null);
        }}
        title="Edit document"
      >
        <form onSubmit={submitEditDoc} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label style={labelStyle}>
            <span>Name</span>
            <input
              required
              maxLength={200}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              style={inputStyle}
            />
          </label>
          {manage && (
            <>
              <label style={labelStyle}>
                <span>Folder</span>
                <select value={editFolderId} onChange={(e) => setEditFolderId(e.target.value)} style={inputStyle}>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </select>
              </label>
              <label style={labelStyle}>
                <span>Visibility</span>
                <select
                  value={editVisibility}
                  onChange={(e) => setEditVisibility(e.target.value as DocumentVisibility)}
                  style={inputStyle}
                >
                  {visibilityOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          {docError && <Banner>{docError}</Banner>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setEditDoc(null)}>Cancel</Button>
            <Button type="submit" variant="dark" loading={busy}>Save</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deleteDoc)}
        onOpenChange={(open) => {
          if (!open) setDeleteDoc(null);
        }}
        title="Delete document?"
        description="The document will be hidden; versions and retrieval evidence are retained."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteDoc(null)}>Cancel</Button>
            <Button variant="dark" loading={busy} onClick={confirmDeleteDoc}>Delete</Button>
          </>
        }
      >
        {docError && <Banner>{docError}</Banner>}
      </Modal>

      <VersionsModal
        open={Boolean(history)}
        onOpenChange={(open) => {
          if (!open) setHistory(null);
        }}
        orgId={org.id}
        doc={history}
      />
    </Card>
  );
}

function UploadDocumentModal({
  open,
  onOpenChange,
  orgId,
  folderId,
  folderName,
  document,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  folderId: string;
  folderName?: string;
  document?: DocumentRead;
  onSaved: () => void;
}) {
  const [kind, setKind] = useState<FileKind>('pitch_deck');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [visibility, setVisibility] = useState<DocumentVisibility>(
    isPublicFolderName(folderName) ? 'public' : 'approved_investors'
  );

  useEffect(() => {
    if (open) {
      setName('');
      setVisibility(isPublicFolderName(folderName) ? 'public' : 'approved_investors');
    }
  }, [open, folderName]);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={document ? `New version · ${document.name}` : 'Upload document'}
      description="The document is attached only after validation and scanning succeed."
      footer={
        <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
          Close
        </Button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <label style={labelStyle}>
          <span>File category</span>
          <select
            disabled={busy}
            value={kind}
            onChange={(e) => setKind(e.target.value as FileKind)}
            style={inputStyle}
          >
            {['pitch_deck', 'financial_model', 'legal', 'document', 'other'].map((k) => (
              <option key={k} value={k}>{k.replaceAll('_', ' ')}</option>
            ))}
          </select>
        </label>
        {!document && (
          <>
            <label style={labelStyle}>
              <span>Document name (optional; otherwise use file name)</span>
              <input
                maxLength={200}
                disabled={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
                style={inputStyle}
              />
            </label>
            <label style={labelStyle}>
              <span>Visibility</span>
              <select
                disabled={busy}
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as DocumentVisibility)}
                style={inputStyle}
              >
                {visibilityOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </label>
          </>
        )}
        <FileUploadControl
          orgId={orgId}
          kind={kind}
          onBusyChange={setBusy}
          onReady={async (file) => {
            if (document) await api.dataRooms.addVersion(orgId, document.id, file.id);
            else
              await api.dataRooms.createDocument(orgId, {
                folder_id: folderId,
                file_id: file.id,
                name: name.trim() || file.file_name,
                visibility,
              });
            onSaved();
            onOpenChange(false);
          }}
        />
      </div>
    </Modal>
  );
}

function VersionsModal({
  open,
  onOpenChange,
  orgId,
  doc,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  doc: DocumentRead | null;
}) {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<VersionRead | null>(null);

  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        if (!doc) return null;
        return api.dataRooms.versions(orgId, doc.id, { offset, limit: 20 }, signal);
      },
      [orgId, doc, offset]
    )
  );

  const loader = useCallback(
    (signal: AbortSignal) => api.dataRooms.content(doc!.id, selected!.id, signal),
    [doc, selected]
  );
  const preview = usePrivatePreview(doc && selected ? loader : null);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={doc ? `Versions · ${doc.name}` : 'Versions'}
      footer={<Button variant="ghost" onClick={() => onOpenChange(false)}>Close</Button>}
    >
      {resource.loading ? (
        <SkeletonCard lines={3} />
      ) : resource.error ? (
        <Card variant="warn" role="alert">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span>{resource.error}</span>
            <Button variant="dark" onClick={resource.reload}>Retry</Button>
          </div>
        </Card>
      ) : resource.data ? (
        <div>
          {resource.data.items.map((version) => (
            <div key={version.id} className="fm-check" style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13 }}>
                v{version.version_number} · {date(version.created_at)}
              </span>
              <Button variant="sm" onClick={() => setSelected(version)}>
                Preview version
              </Button>
            </div>
          ))}
          <Pager page={resource.data} offset={offset} onChange={setOffset} />
        </div>
      ) : null}
      {doc && selected && (
        <div style={{ marginTop: 14 }}>
          <Preview preview={preview} title={`${doc.name} v${selected.version_number}`} />
        </div>
      )}
    </Modal>
  );
}

function Audit({ orgId }: { orgId: string }) {
  const [offset, setOffset] = useState(0);
  const resource = useResource(
    useCallback((signal: AbortSignal) => api.dataRooms.views(orgId, { limit: 20, offset }, signal), [orgId, offset])
  );

  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
        <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
          Access log
        </h2>
        <Button variant="sm" onClick={resource.reload}>Refresh log</Button>
      </div>

      {resource.loading ? (
        <SkeletonTable rows={3} />
      ) : resource.error ? (
        <Card variant="warn" role="alert">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span>{resource.error}</span>
            <Button variant="dark" onClick={resource.reload}>Retry</Button>
          </div>
        </Card>
      ) : resource.data && resource.data.total === 0 ? (
        <EmptyState
          icon="activity"
          title="No document retrievals logged"
          description="Investor views and downloads will be recorded here."
        />
      ) : (
        resource.data && (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 520, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                    {['Viewer', 'Document', 'Action', 'Time'].map((label) => (
                      <th key={label} style={{ padding: '10px 8px' }}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {resource.data.items.map((view) => (
                    <tr key={view.id} style={{ borderTop: '1px solid var(--fm-track)' }}>
                      <td style={{ padding: '10px 8px' }}>{view.viewer_name ?? 'Deleted user'}</td>
                      <td style={{ padding: '10px 8px' }}>{view.document_name ?? view.document_id}</td>
                      <td style={{ padding: '10px 8px' }}><Badge variant="neutral">Retrieved</Badge></td>
                      <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{date(view.viewed_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={resource.data} offset={offset} onChange={setOffset} />
          </>
        )
      )}
    </Card>
  );
}

export default function StartupDataRoomPage() {
  return (
    <ToastProvider>
      <DataRoomInner />
    </ToastProvider>
  );
}
