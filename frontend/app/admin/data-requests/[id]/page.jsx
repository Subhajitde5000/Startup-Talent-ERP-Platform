'use client';

/**
 * Step 15i: one data-rights or authority request. Support staff and above
 * work it (status, take / release); managers close it as fulfilled,
 * rejected or expired. Closing records the decision only — nothing is
 * exported or erased by the platform, so this page offers no export or
 * receipt download. The records inventory is live from the API.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Scale,
  ShieldCheck,
  FileText,
  User,
  History,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { Card, Btn, toast } from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast } from '../../users/reason-dialog';
import { fmtCount, fmtDate, fmtDateTime } from '../../users/format';
import {
  WORK_STATUSES,
  clockText,
  isClosed,
  requestRef,
  requesterText,
  statusLabel,
  subjectText,
  typeLabel,
} from '../format';

export default function DataRequestDetailPage({ params }) {
  return (
    <RoleGuard adminLevel="support">
      <DataRequestDetail requestId={params?.id} />
    </RoleGuard>
  );
}

function DataRequestDetail({ requestId }) {
  const { admin, hasLevel } = useAdminAuth();
  const canDecide = hasLevel('manager');
  const [reqItem, setReqItem] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [dialog, setDialog] = useState(null); // 'close' | 'status' | 'take' | 'release'

  useEffect(() => {
    if (!requestId) return undefined;
    const controller = new AbortController();
    setError('');
    api.admin.dataRequests
      .get(requestId, controller.signal)
      .then(setReqItem)
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.status === 404 ? 'This request does not exist.' : err?.message || 'Could not load this request.');
        }
      });
    return () => controller.abort();
  }, [requestId, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const submitDialog = async ({ reason, choice, applicant_message }) => {
    let next;
    if (dialog === 'close') {
      next = await api.admin.dataRequests.close(reqItem.id, { reason, outcome: choice, note: applicant_message || null });
      toast(`${requestRef(next.id)} closed as ${statusLabel(next.status).toLowerCase()}`);
    } else {
      const body = { reason };
      if (dialog === 'status') body.status = choice;
      if (dialog === 'take') body.assignee_id = admin?.id;
      if (dialog === 'release') body.assignee_id = null;
      next = await api.admin.dataRequests.update(reqItem.id, body);
      toast(`${requestRef(next.id)} updated`);
    }
    setReqItem(next);
    setDialog(null);
  };

  const ref = requestRef(requestId);

  if (error || !reqItem) {
    return (
      <AdminShell active="Compliance">
        <Breadcrumb current={ref} />
        {error ? (
          <ErrorBlock title="Could not load this request" message={error} onRetry={reload} />
        ) : (
          <LoadingBlock label="Loading request" />
        )}
      </AdminShell>
    );
  }

  const closed = isClosed(reqItem.status);
  const mine = reqItem.assigned_to?.id && reqItem.assigned_to.id === admin?.id;
  const areas = reqItem.inventory?.areas || [];

  const dialogProps = {
    close: {
      title: `Close ${ref}`,
      description:
        'Closing records the decision and is final. The platform does not export or erase anything by itself — do that work first, then record the outcome here.',
      confirmLabel: 'Close request',
      choices: [
        { value: 'fulfilled', label: 'Fulfilled' },
        { value: 'rejected', label: 'Rejected' },
        { value: 'expired', label: 'Expired' },
      ],
      choiceLabel: 'Outcome',
      choiceField: 'outcome',
      messageLabel: 'Note kept on the request (required when rejected or expired)',
      messageField: 'note',
      messageMaxLength: 2000,
    },
    status: {
      title: `Change status of ${ref}`,
      confirmLabel: 'Change status',
      choices: WORK_STATUSES.filter((s) => s !== reqItem.status).map((s) => ({ value: s, label: statusLabel(s) })),
      choiceLabel: 'New status',
      choiceField: 'status',
      description: 'Moving to In progress snapshots how many records were found.',
    },
    take: {
      title: `Take ${ref}`,
      description: reqItem.assigned_to
        ? `It is assigned to ${reqItem.assigned_to.display_name}. Taking over someone else’s request needs the manager level.`
        : 'The request is assigned to you.',
      confirmLabel: 'Assign to me',
    },
    release: {
      title: `Release ${ref}`,
      description: 'The request goes back to the unassigned list.',
      confirmLabel: 'Release request',
    },
  };

  return (
    <AdminShell active="Compliance">
      <ActionToast />
      <Breadcrumb current={ref} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-start gap-3">
          <Link
            href="/admin/data-requests"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition shrink-0 mt-1"
            title="Back to Data Requests"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-xs font-bold text-[#B8955A]" title={reqItem.id}>{ref}</span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                reqItem.status === 'fulfilled' ? 'bg-[#E7F3EC] text-[#286749]' : closed ? 'bg-slate-100 text-slate-700' : 'bg-[#FDF3E0] text-[#9A6210]'
              }`}>
                {statusLabel(reqItem.status)}
              </span>
              <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-700">
                {typeLabel(reqItem.request_type)}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {requesterText(reqItem)}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!closed && (
            <Btn secondary onClick={() => setDialog('status')}>
              Change Status
            </Btn>
          )}
          {!closed && canDecide && (
            <Btn icon={ShieldCheck} onClick={() => setDialog('close')}>
              Close Request
            </Btn>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main Details (2 cols) */}
        <div className="lg:col-span-2 space-y-6">
          <Card title="Records Held About the Data Principal" titleIcon={Scale}>
            {!reqItem.inventory ? (
              <EmptyBlock
                title="No account linked"
                hint="The inventory lists what the platform holds about a linked account. Link the data subject to see it."
              />
            ) : areas.length === 0 ? (
              <EmptyBlock title="No records found for this account" />
            ) : (
              <div className="space-y-3">
                {areas.map((c) => (
                  <div
                    key={c.area}
                    className="flex items-center justify-between p-3 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4]/70 text-xs"
                  >
                    <span className="font-semibold text-[#0F1B2D]">{c.label}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-white border border-[#E5E1D8] text-[#0F1B2D] font-mono">
                      {fmtCount(c.count)} {c.count === 1 ? 'record' : 'records'}
                    </span>
                  </div>
                ))}
                <p className="text-[11px] text-[#718096]">
                  {fmtCount(reqItem.inventory.total)} records in total, counted live. Nothing here is exported or erased automatically.
                </p>
              </div>
            )}
          </Card>

          <Card title="Statutory Scope Statement" titleIcon={FileText}>
            <p className="text-xs text-[#4A5568] leading-relaxed whitespace-pre-wrap">
              {reqItem.scope || 'No scope recorded.'}
            </p>
            {reqItem.rejection_reason && (
              <p className="mt-3 text-xs text-[#4A5568]">
                <span className="font-semibold text-[#0F1B2D]">Closing note: </span>
                {reqItem.rejection_reason}
              </p>
            )}
          </Card>
        </div>

        {/* Sidebar Context */}
        <div className="space-y-4 text-xs">
          <Card title="Request Details" titleIcon={User}>
            <div className="space-y-2.5">
              <Row label="Data Principal"><span className="font-semibold text-[#0F1B2D]">{subjectText(reqItem)}</span></Row>
              {reqItem.kind === 'authority' && (
                <Row label="Authority"><span className="font-medium text-[#0F1B2D]">{reqItem.authority || '—'}</span></Row>
              )}
              <Row label="Statutory Basis"><span className="font-medium text-[#0F1B2D]">{typeLabel(reqItem.request_type)}</span></Row>
              <Row label="Priority"><span className="font-medium text-[#0F1B2D] capitalize">{reqItem.priority}</span></Row>
              <Row label="Received Date"><span className="font-mono text-[#0F1B2D]">{fmtDate(reqItem.received_at)}</span></Row>
              <Row label="Statutory Deadline">
                <span className={`font-mono font-bold ${reqItem.overdue ? 'text-rose-700' : 'text-amber-800'}`}>{fmtDate(reqItem.due_at)}</span>
              </Row>
              <Row label="Compliance Clock"><span className="font-medium text-[#0F1B2D]">{clockText(reqItem)}</span></Row>
              <Row label="Assigned To">
                <span className="font-medium text-[#0F1B2D]">{reqItem.assigned_to?.display_name || 'Unassigned'}</span>
                {!closed && !mine && <ChangeLink label="Take" onClick={() => setDialog('take')} />}
                {!closed && mine && <ChangeLink label="Release" onClick={() => setDialog('release')} />}
              </Row>
              <Row label="Identified Records" last>
                <span className="font-bold text-[#0F1B2D]">{fmtCount(reqItem.records_identified)} records</span>
              </Row>
            </div>
          </Card>

          <Card title="Audit History" titleIcon={History}>
            {reqItem.history.length === 0 ? (
              <p className="text-[#718096]">No staff actions yet.</p>
            ) : (
              <ul className="space-y-2.5">
                {reqItem.history.map((h) => (
                  <li key={h.id} className="border-b border-[#E5E1D8]/60 pb-2 last:border-0">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-[#0F1B2D] capitalize">
                        {String(h.action || '').split('.').pop().replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-[#A0A7B4] shrink-0">{fmtDateTime(h.created_at)}</span>
                    </div>
                    <span className="text-[11px] text-[#718096]">
                      {h.actor?.display_name || 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {dialog && <ReasonDialog {...dialogProps[dialog]} onSubmit={submitDialog} onClose={() => setDialog(null)} />}
    </AdminShell>
  );
}

function Breadcrumb({ current }) {
  return (
    <div className="flex items-center gap-2 text-xs text-[#718096] mb-4">
      <Link href="/admin/data-requests" className="hover:text-[#0F1B2D] transition flex items-center gap-1">
        <ArrowLeft size={13} />
        <span>Back to Data Requests Registry</span>
      </Link>
      <span>/</span>
      <span className="font-mono text-[#0F1B2D] font-medium">{current}</span>
    </div>
  );
}

function Row({ label, last, children }) {
  return (
    <div className={`flex items-center justify-between gap-2 py-1.5 ${last ? '' : 'border-b border-[#E5E1D8]'}`}>
      <span className="text-[#4A5568] shrink-0">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

function ChangeLink({ label, onClick }) {
  return (
    <button type="button" onClick={onClick} className="ml-2 text-[11px] font-medium text-[#B8955A] hover:underline">
      {label}
    </button>
  );
}
