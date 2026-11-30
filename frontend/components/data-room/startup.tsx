'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Folder, FileText, Upload } from 'lucide-react';
import { api, AccessRead, DocumentRead, DocumentVisibility, FileKind, FileRead, FolderRead, OrganizationRead, RoomRead, VersionRead } from '@/lib/api/client';
import FileUploadControl from '@/components/files/FileUploadControl';
import { Card, EmptyBlock, allFolders, buttonClass, date, DialogForm, FormField, inputClass, isNotFound, Pager, Preview, primaryClass, ResourceState, usePrivatePreview, useResource, useRoomOrganization, Values } from './shared';

const visibilityOptions: { value: DocumentVisibility; label: string }[] = [
  { value: 'private', label: 'Private' },
  { value: 'approved_investors', label: 'Approved investors' },
  { value: 'public', label: 'Public (visible on profile)' },
];
const isPublicFolderName = (name?: string | null) => (name ?? '').trim().toLowerCase() === 'public';
const visibilityLabel = (v: string) =>
  v === 'public' ? 'Public (on profile)' : v === 'private' ? 'Private' : 'Approved investors';
const folderOptions = (folders: FolderRead[]) => folders.map(folder => ({ value: folder.id, label: folder.name }));
type FormSpec = { title: string; fields?: FormField[]; hint?: string; save: (values: Values) => Promise<unknown> };

export default function StartupDataRoom({ requests = false }: { requests?: boolean }) {
  const organization = useRoomOrganization('startup');
  return <ResourceState resource={organization}>{!organization.data ? <EmptyBlock title="No startup workspace" hint="Create or join a startup to manage its data room." /> : <RoomWorkspace key={organization.data.id} org={organization.data} requests={requests} />}</ResourceState>;
}
function RoomWorkspace({ org, requests }: { org: OrganizationRead; requests: boolean }) {
  const manage = ['owner', 'admin'].includes(org.my_role ?? '');
  const resource = useResource(useCallback(async (signal: AbortSignal) => {
    let room: RoomRead;
    try { room = await api.dataRooms.get(org.id, signal); } catch (error) { if (isNotFound(error)) return null; throw error; }
    let folders = await allFolders(org.id, signal);
    if (manage && !folders.some(f => isPublicFolderName(f.name))) {
      try {
        await api.dataRooms.createFolder(org.id, { name: 'Public', parent_id: null, display_order: 0 });
        folders = await allFolders(org.id, signal);
      } catch {
        // Ignore if concurrent creation or rate limit; user can still create manually.
      }
    }
    let ndaFile: FileRead | null = null;
    if (room.nda_file_id) {
      try { ndaFile = await api.files.get(room.nda_file_id, signal); } catch { /* ignore */ }
    }
    return { room, folders, ndaFile };
  }, [org.id, manage]));
  const [form, setForm] = useState<FormSpec | null>(null);
  const [folderId, setFolderId] = useState('');
  const [showNdaPreview, setShowNdaPreview] = useState(false);
  const room = resource.data?.room, folders = resource.data?.folders ?? [], ndaFile = resource.data?.ndaFile ?? null;
  const loadNdaPreview = useCallback(
    (signal: AbortSignal) => api.dataRooms.ndaContent(org.id, signal),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [org.id, ndaFile?.id]
  );
  const ndaPreview = usePrivatePreview(showNdaPreview && ndaFile ? loadNdaPreview : null);
  useEffect(() => {
    if (resource.data && !resource.data.folders.some(f => f.id === folderId)) setFolderId(resource.data.folders[0]?.id ?? '');
  }, [resource.data, folderId]);
  function editFolder(folder?: FolderRead) {
    setForm({ title: folder ? 'Edit folder' : 'New folder', fields: [
      { name: 'name', label: 'Folder name', required: true, maxLength: 200, value: folder?.name },
      { name: 'parent_id', label: 'Parent folder', type: 'select', value: folder?.parent_id ?? '', options: [{ value: '', label: 'Root' }, ...folderOptions(folders.filter(f => f.id !== folder?.id))] },
      { name: 'display_order', label: 'Display order (0–32767)', value: String(folder?.display_order ?? 0) },
    ], save: values => {
      const body = { name: String(values.name), parent_id: String(values.parent_id) || null, display_order: Number(values.display_order) };
      return folder ? api.dataRooms.updateFolder(org.id, folder.id, body) : api.dataRooms.createFolder(org.id, body);
    } });
  }
  return <ResourceState resource={resource}>
    {!room ? <EmptyBlock title="Your data room is not configured" hint={manage ? 'Create a room, then add folders and ready private files.' : 'Ask your startup owner or administrator to configure the room.'}>{manage && <button className={primaryClass} onClick={() => setForm({ title: 'Create data room', fields: [{ name: 'name', label: 'Room name', value: 'Data room', required: true, maxLength: 200 }, { name: 'nda_required', label: 'Require NDA acknowledgment', type: 'checkbox', value: true }], save: values => api.dataRooms.save(org.id, { name: String(values.name), nda_required: !!values.nda_required }) })}>Create data room</button>}</EmptyBlock> : requests ? (
      manage ? <AccessRequests org={org} room={room} folders={folders} /> : <EmptyBlock title="Owner or administrator access required" hint="Members and viewers cannot manage investor grants or read the audit log." />
    ) : <>
      <div className="mb-5 rounded-xl border border-[#E5E1D8] bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><b className="text-sm">{room.name} · {room.is_active ? 'Active' : 'Inactive'}</b><p className="mt-1 text-xs text-[#4A5568]">{room.nda_required ? (room.nda_file_id ? 'NDA required for new approvals' : 'Configure a ready legal PDF before approving access') : 'NDA not required for new approvals'} · Completeness checklist unavailable</p></div><div className="flex gap-2">{manage && <button className={buttonClass} onClick={() => setForm({ title: 'Data room settings', fields: [{ name: 'name', label: 'Room name', value: room.name, required: true, maxLength: 200 }, { name: 'is_active', label: 'Room is active', type: 'checkbox', value: room.is_active }, { name: 'nda_required', label: 'Require NDA for new approvals', type: 'checkbox', value: room.nda_required }], hint: 'Policy changes do not alter existing grants. Upload a legal PDF below to replace the policy agreement.', save: values => api.dataRooms.save(org.id, { name: String(values.name), is_active: !!values.is_active, nda_required: !!values.nda_required }) })}>Settings</button>}<Link className={buttonClass} href="/startup/data-room/requests">Access requests</Link></div></div>
        {(ndaFile || manage) && (
          <div className="mt-3 space-y-3 border-t pt-3">
            {ndaFile && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2 text-xs">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 font-semibold text-[#0F1B2D]">
                    <FileText size={14} className="shrink-0 text-[#806236]" />
                    <span className="truncate">{ndaFile.file_name}</span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#4A5568]">
                    Current NDA policy · {(ndaFile.byte_size / 1024).toFixed(1)} KB · Uploaded {date(ndaFile.created_at)}
                  </p>
                </div>
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => setShowNdaPreview((v) => !v)}
                >
                  {showNdaPreview ? 'Close preview' : 'Preview NDA'}
                </button>
              </div>
            )}
            {showNdaPreview && ndaFile && (
              <div className="rounded-xl border border-[#E5E1D8] bg-white p-4">
                <Preview preview={ndaPreview} title={ndaFile.file_name} />
              </div>
            )}
            {manage && (
              <>
                <FileUploadControl orgId={org.id} kind="legal" label={room.nda_file_id ? 'Replace NDA policy PDF' : 'Upload NDA policy PDF'} onReady={async file => { await api.dataRooms.save(org.id, { nda_file_id: file.id }); resource.reload(); }} />
                <p className="text-[11px] text-[#4A5568]">Only ready, clean legal PDFs are accepted as NDA policies. Existing approved agreements remain pinned.</p>
              </>
            )}
          </div>
        )}
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-4"><aside className="rounded-xl border border-[#E5E1D8] bg-white p-4"><h2 className="mb-3 text-sm font-semibold">Folders</h2>
        {folders.length === 0 && <p className="text-xs text-[#4A5568]">No folders yet.</p>}{folders.map(folder => <div key={folder.id} className="mb-2"><button className={`flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs ${folder.id === folderId ? 'bg-[#F3EBDD] font-semibold text-[#806236]' : 'hover:bg-[#FAF8F4]'}`} onClick={() => setFolderId(folder.id)}><Folder size={15} />{folder.name}{folder.parent_id && <small className="ml-auto">Nested</small>}</button>{manage && folder.id === folderId && <div className="flex gap-3 pl-3 text-[11px]"><button onClick={() => editFolder(folder)}>Edit / move</button><button onClick={() => setForm({ title: 'Delete empty folder?', hint: 'Folders containing documents or child folders cannot be deleted.', save: () => api.dataRooms.deleteFolder(org.id, folder.id) })}>Delete</button></div>}</div>)}{manage && <button className={buttonClass} onClick={() => editFolder()}>+ New folder</button>}
      </aside><div className="space-y-5 xl:col-span-3">{folderId ? <Documents key={folderId} org={org} folderId={folderId} folders={folders} /> : <EmptyBlock title="No documents yet" hint="An owner or administrator needs to create a folder first." />}{manage ? <Audit key={resource.data?.room.updated_at} orgId={org.id} /> : <EmptyBlock title="Access log restricted" hint="Only startup owners and administrators can inspect retrieval audit records." />}</div></div>
    </>}
    {form && <DialogForm key={form.title} title={form.title} fields={form.fields} onClose={() => setForm(null)} onSubmit={async values => { await form.save(values); resource.reload(); }}><p className="text-xs text-[#4A5568]">{form.hint}</p></DialogForm>}
  </ResourceState>;
}
function UploadDocument({ orgId, folderId, folderName, document, onClose, onSaved }: { orgId: string; folderId: string; folderName?: string; document?: DocumentRead; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<FileKind>('pitch_deck'), [name, setName] = useState(''), [busy, setBusy] = useState(false);
  const [visibility, setVisibility] = useState<DocumentVisibility>(isPublicFolderName(folderName) ? 'public' : 'approved_investors');
  return <div className="fixed inset-0 z-50 grid place-items-center bg-ink/50 p-4"><section role="dialog" aria-modal="true" aria-label={document ? 'Upload new version' : 'Upload document'} className="w-full max-w-lg rounded-2xl bg-white p-6"><h2 className="serif text-xl font-bold">{document ? `New version · ${document.name}` : 'Upload document'}</h2>
    <label className="mt-4 block text-xs">File category<select className={inputClass} disabled={busy} value={kind} onChange={event => setKind(event.target.value as FileKind)}>{['pitch_deck', 'financial_model', 'legal', 'document', 'other'].map(kind => <option key={kind} value={kind}>{kind.replaceAll('_', ' ')}</option>)}</select></label>
    {!document && <label className="mt-3 block text-xs">Document name (optional; otherwise use file name)<input className={inputClass} maxLength={200} disabled={busy} value={name} onChange={event => setName(event.target.value)} /></label>}
    {!document && <label className="mt-3 block text-xs">Visibility<select className={inputClass} disabled={busy} value={visibility} onChange={event => setVisibility(event.target.value as DocumentVisibility)}>{visibilityOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}</select></label>}
    <div className="mt-4"><FileUploadControl orgId={orgId} kind={kind} onBusyChange={setBusy} onReady={async file => { if (document) await api.dataRooms.addVersion(orgId, document.id, file.id); else await api.dataRooms.createDocument(orgId, { folder_id: folderId, file_id: file.id, name: name.trim() || file.file_name, visibility }); onSaved(); onClose(); }} /></div>
    <p className="mt-3 text-xs text-[#4A5568]">The document is attached only after validation and scanning succeed.</p><button className={buttonClass + ' mt-4'} disabled={busy} onClick={onClose}>Close</button>
  </section></div>;
}
function Documents({ org, folderId, folders }: { org: OrganizationRead; folderId: string; folders: FolderRead[] }) {
  const manage = ['owner', 'admin'].includes(org.my_role ?? ''), write = ['owner', 'admin', 'member'].includes(org.my_role ?? '');
  const [offset, setOffset] = useState(0), [upload, setUpload] = useState<DocumentRead | true | null>(null), [form, setForm] = useState<FormSpec | null>(null), [history, setHistory] = useState<DocumentRead | null>(null);
  const [selected, setSelected] = useState<DocumentRead | null>(null), [previewKey, setPreviewKey] = useState(0);
  const resource = useResource(useCallback(async (signal: AbortSignal) => {
    const page = await api.dataRooms.documents(org.id, { folder_id: folderId, offset, limit: 20 }, signal);
    const files = await Promise.all(page.items.map(doc => api.files.get(doc.file_id, signal)));
    return { page, files: Object.fromEntries(files.map(file => [file.id, file])) as Record<string, FileRead> };
  }, [org.id, folderId, offset]));
  const loadPreview = useCallback((signal: AbortSignal) => api.dataRooms.content(selected!.id, undefined, signal), [selected, previewKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = usePrivatePreview(selected ? loadPreview : null);
  const refresh = () => { setSelected(null); resource.reload(); };
  return <Card title={`${folders.find(f => f.id === folderId)?.name ?? 'Folder'} documents`} action={write ? <button className={primaryClass} onClick={() => setUpload(true)}><Upload size={14} className="mr-1" />Upload</button> : <span className="text-xs">Read only</span>}>
    <p className="mb-3 rounded-lg bg-[#FAF8F4] p-3 text-xs text-[#4A5568]">Private by default. Investor access requires an effective personal folder grant and any pinned NDA acknowledgment. No watermark/DRM guarantee.</p>
    <ResourceState resource={resource}>{resource.data && <>{resource.data.page.items.length === 0 ? <EmptyBlock title="No documents in this folder" hint={write ? 'Upload the first document.' : 'A team member can upload documents.'} /> : <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead className="border-b text-[#4A5568]"><tr>{['Name', 'Size', 'Updated', 'Access', 'Views', 'Actions'].map(label => <th className="py-3" key={label}>{label}</th>)}</tr></thead><tbody>{resource.data.page.items.map(doc => <tr className="border-b border-[#E5E1D8]" key={doc.id}><td className="py-3"><FileText size={14} className="mr-1 inline" />{doc.name}<small className="block">{doc.version}</small></td><td>{(resource.data!.files[doc.file_id].byte_size / 1024).toFixed(1)} KB</td><td>{date(doc.updated_at)}</td><td>{visibilityLabel(doc.visibility)}</td><td>{doc.view_count}</td><td><div className="flex max-w-xs flex-wrap gap-2"><button className={buttonClass} onClick={() => { setSelected(doc); setPreviewKey(k => k + 1); }}>Preview</button><button className={buttonClass} onClick={() => setHistory(doc)}>Versions</button>{write && <><button className={buttonClass} onClick={() => setUpload(doc)}>New version</button><button className={buttonClass} onClick={() => setForm({ title: 'Edit document', fields: [{ name: 'name', label: 'Name', required: true, maxLength: 200, value: doc.name }, ...(manage ? [{ name: 'folder_id', label: 'Folder', type: 'select' as const, value: doc.folder_id, options: folderOptions(folders) }, { name: 'visibility', label: 'Visibility', type: 'select' as const, value: doc.visibility, options: visibilityOptions }] : [])], save: values => api.dataRooms.updateDocument(org.id, doc.id, { name: String(values.name), ...(manage ? { folder_id: String(values.folder_id), visibility: String(values.visibility) as DocumentVisibility } : {}) }) })}>Edit</button></>}{manage && <button className={buttonClass} onClick={async () => { await api.dataRooms.updateDocument(org.id, doc.id, { name: doc.name, visibility: doc.visibility === 'public' ? 'private' : 'public' }); refresh(); }}>{doc.visibility === 'public' ? 'Hide' : 'Make public'}</button>}{manage && <button className={buttonClass} onClick={() => setForm({ title: 'Delete document?', hint: 'The document will be hidden; versions and retrieval evidence are retained.', save: () => api.dataRooms.deleteDocument(org.id, doc.id) })}>Delete</button>}</div></td></tr>)}</tbody></table></div>}<Pager page={resource.data.page} offset={offset} onChange={setOffset} /></>}</ResourceState>
    {selected && <div className="mt-5 border-t pt-4"><div className="mb-3 flex items-center justify-between"><b className="text-sm">{selected.name}</b><button className={buttonClass} onClick={() => setSelected(null)}>Close preview</button></div><Preview preview={preview} title={selected.name} /></div>}
    {upload && <UploadDocument orgId={org.id} folderId={folderId} folderName={folders.find(f => f.id === folderId)?.name} document={upload === true ? undefined : upload} onClose={() => setUpload(null)} onSaved={refresh} />}
    {form && <DialogForm title={form.title} fields={form.fields} onClose={() => setForm(null)} onSubmit={async values => { await form.save(values); refresh(); }}><p className="text-xs">{form.hint}</p></DialogForm>}
    {history && <Versions orgId={org.id} doc={history} onClose={() => setHistory(null)} />}
  </Card>;
}
function Versions({ orgId, doc, onClose }: { orgId: string; doc: DocumentRead; onClose: () => void }) {
  const [offset, setOffset] = useState(0), [selected, setSelected] = useState<VersionRead | null>(null);
  const resource = useResource(useCallback((signal: AbortSignal) => api.dataRooms.versions(orgId, doc.id, { offset, limit: 20 }, signal), [orgId, doc.id, offset]));
  const loader = useCallback((signal: AbortSignal) => api.dataRooms.content(doc.id, selected!.id, signal), [doc.id, selected]);
  const preview = usePrivatePreview(selected ? loader : null);
  return <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-ink/50 p-4"><section role="dialog" aria-modal="true" aria-label="Version history" className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-2xl bg-white p-6"><div className="flex justify-between"><h2 className="serif text-xl">Versions · {doc.name}</h2><button className={buttonClass} onClick={onClose}>Close</button></div><ResourceState resource={resource}>{resource.data && <><ul>{resource.data.items.map(version => <li key={version.id} className="flex items-center justify-between border-b py-3 text-xs">v{version.version_number} · {date(version.created_at)}<button className={buttonClass} onClick={() => setSelected(version)}>Preview version</button></li>)}</ul><Pager page={resource.data} offset={offset} onChange={setOffset} /></>}</ResourceState>{selected && <Preview preview={preview} title={`${doc.name} v${selected.version_number}`} />}</section></div>;
}
function Audit({ orgId }: { orgId: string }) {
  const [offset, setOffset] = useState(0);
  const resource = useResource(useCallback((signal: AbortSignal) => api.dataRooms.views(orgId, { limit: 20, offset }, signal), [orgId, offset]));
  return <Card title="Access log" action={<button className={buttonClass} onClick={resource.reload}>Refresh log</button>}><ResourceState resource={resource}>{resource.data && <>{resource.data.total === 0 ? <EmptyBlock title="No document retrievals logged" /> : <div className="overflow-x-auto"><table className="w-full min-w-[550px] text-left text-xs"><thead><tr>{['Viewer', 'Document', 'Action', 'Time', 'Duration'].map(label => <th className="py-2" key={label}>{label}</th>)}</tr></thead><tbody>{resource.data.items.map(view => <tr className="border-b" key={view.id}><td className="py-3">{view.viewer_name ?? 'Deleted user'}</td><td>{view.document_name ?? view.document_id}</td><td>Retrieved</td><td>{date(view.viewed_at)}</td><td>Not tracked</td></tr>)}</tbody></table></div>}<Pager page={resource.data} offset={offset} onChange={setOffset} /></>}</ResourceState></Card>;
}
function AccessRequests({ org, room, folders }: { org: OrganizationRead; room: RoomRead; folders: FolderRead[] }) {
  const [status, setStatus] = useState<'pending' | 'approved' | 'denied' | 'revoked' | 'expired'>('pending'), [offset, setOffset] = useState(0), [form, setForm] = useState<FormSpec | null>(null);
  const resource = useResource(useCallback((signal: AbortSignal) => api.dataRoomAccess.forStartup(org.id, { status, offset, limit: 20 }, signal), [org.id, status, offset]));
  function decide(request: AccessRead, action: 'approve' | 'deny' | 'revoke') {
    setForm({ title: action === 'approve' ? 'Approve with scope' : action === 'deny' ? 'Decline request?' : 'Revoke access?', fields: action === 'approve' ? [{ name: 'scope', label: 'Exact approved folders (no child inheritance)', type: 'multi', options: folderOptions(folders) }, { name: 'expires_at', label: 'Access expires (optional; default 30 days)', type: 'datetime-local' }] : [], hint: action === 'approve' ? `NDA policy: ${room.nda_required ? 'required; the current PDF will be pinned to this grant' : 'not required'}. Maximum expiry is 365 days.` : 'This transition is final. A subsequent application creates a new request.', save: values => api.dataRoomAccess.decide(org.id, request.id, { action, ...(action === 'approve' ? { scope: (values.scope as string[]) ?? [], ...(values.expires_at ? { expires_at: new Date(String(values.expires_at)).toISOString() } : {}) } : {}) }) });
  }
  return <><div className="mb-4 flex flex-wrap gap-2">{(['pending', 'approved', 'denied', 'revoked', 'expired'] as const).map(value => <button key={value} className={status === value ? primaryClass : buttonClass} onClick={() => { setStatus(value); setOffset(0); }}>{value === 'denied' ? 'Declined' : value[0].toUpperCase() + value.slice(1)}</button>)}</div><Card title={`${status === 'denied' ? 'Declined' : status} data room requests`}><ResourceState resource={resource}>{resource.data && <>{resource.data.items.length === 0 ? <EmptyBlock title={`No ${status} requests`} /> : <div className="space-y-3">{resource.data.items.map(request => <article key={request.id} className="rounded-xl border border-[#E5E1D8] p-4"><div className="flex flex-wrap justify-between gap-3"><div><b className="text-sm">{request.requester_name ?? 'Investor'}</b><p className="mt-1 text-xs text-[#4A5568]">{request.requester_org_name ?? 'Firm unavailable'} · {date(request.created_at)}</p><p className="mt-2 text-xs">{request.message || 'No request message provided.'}</p><p className="mt-2 text-xs text-[#4A5568]">{request.status === 'pending' ? 'Scope will be selected at approval.' : `Approved scope: ${request.scope.map(id => folders.find(folder => folder.id === id)?.name ?? 'Deleted folder').join(', ') || 'None'}`} · {request.nda_signed_at ? `NDA acknowledged ${date(request.nda_signed_at)}` : request.status === 'pending' ? 'NDA policy pinned on approval' : request.nda_required ? 'NDA not acknowledged' : 'No NDA required'}</p><p className="mt-1 text-xs">Expires: {date(request.expires_at)}</p></div><span className="text-xs">{request.status}</span></div><div className="mt-4 flex justify-end gap-2 border-t pt-3">{request.status === 'pending' && <><button className={buttonClass} onClick={() => decide(request, 'deny')}>Decline</button><button className={primaryClass} disabled={!folders.length || !room.is_active || (room.nda_required && !room.nda_file_id)} onClick={() => decide(request, 'approve')}>Approve with scope</button></>}{request.status === 'approved' && <button className={buttonClass} onClick={() => decide(request, 'revoke')}>Revoke access</button>}</div></article>)}</div>}<Pager page={resource.data} offset={offset} onChange={setOffset} /></>}</ResourceState></Card>{room.nda_required && !room.nda_file_id && <p className="mt-3 text-xs">Upload a ready legal PDF in <Link href="/startup/data-room" className="underline">room settings</Link> before approving NDA-protected access.</p>}{form && <DialogForm title={form.title} fields={form.fields} onClose={() => setForm(null)} onSubmit={async values => { await form.save(values); resource.reload(); }}><p className="text-xs">{form.hint}</p></DialogForm>}</>;
}
