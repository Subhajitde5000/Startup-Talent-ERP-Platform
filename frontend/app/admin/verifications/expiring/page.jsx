'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Clock,
  ArrowLeft,
  Mail,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  ResponsiveTable,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { fmtCount, fmtDate, label } from '../../users/format';
import { caseId, expiresIn, roleTypeLabel, typeLabel } from '../format';

const WINDOW_DAYS = 30;
const PAGE_SIZE = 50;
// Reminder e-mails before expiry are not built yet (the expiry job e-mails
// the applicant when a verification actually expires).
const NO_REMINDERS = 'Reminder notices are not available yet. The applicant is e-mailed automatically when the verification expires.';

export default function AdminExpiringVerificationsPage() {
  return (
    <RoleGuard adminLevel="support">
      <ExpiringView />
    </RoleGuard>
  );
}

function ExpiringView() {
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.verifications
      .list({ expiring_within_days: WINDOW_DAYS, sort: 'expires_asc', limit: PAGE_SIZE, offset }, controller.signal)
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load expiring verifications.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [offset, reloadKey]);

  const items = page?.items || [];
  const total = page?.total ?? 0;

  return (
    <AdminShell active="Verifications" onRefresh={() => setReloadKey((k) => k + 1)}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/admin/verifications"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition"
            title="Back to Verification Queue"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-[#B8955A]">Lifecycle Governance</span>
              <span className="px-2 py-0.2 rounded text-[10px] bg-[#FDF3E0] text-[#9A6210] font-semibold">
                {page ? `${fmtCount(total)} Accounts Due` : '…'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              Re-Verification & Expiry Management
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Btn icon={Mail} disabled title={NO_REMINDERS}>
            Dispatch All Reminders
          </Btn>
        </div>
      </div>

      {loading && !page ? (
        <LoadingBlock label="Loading expiring verifications" />
      ) : error ? (
        <ErrorBlock title="Could not load expiring verifications" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : items.length === 0 ? (
        <EmptyBlock
          title={`No verifications expire in the next ${WINDOW_DAYS} days`}
          hint="Current verifications appear here during their last 30 days, when the applicant can submit a renewal."
        />
      ) : (
        <Card title={`Verifications Expiring in the Next ${WINDOW_DAYS} Days`} titleIcon={Clock}>
          <ResponsiveTable>
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF8F4] text-[#4A5568] border-b border-[#E5E1D8]">
                <tr>
                  <th className="py-3 px-4 font-medium">Entity / User</th>
                  <th className="py-3 px-4 font-medium">Platform Role</th>
                  <th className="py-3 px-4 font-medium">Verified On</th>
                  <th className="py-3 px-4 font-medium">Expires In</th>
                  <th className="py-3 px-4 font-medium">Trigger Reason</th>
                  <th className="py-3 px-4 font-medium">Workflow Status</th>
                  <th className="py-3 px-4 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E1D8]">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-[#FAF8F4]/50">
                    <td className="py-3 px-4 font-medium text-[#0F1B2D]">
                      <Link href={`/admin/verifications/${item.verification_type}/${item.id}`} className="hover:underline" title={caseId(item.id)}>
                        {item.applicant_name || caseId(item.id)}
                      </Link>
                      <span className="block text-[11px] text-[#A0A7B4]">
                        {item.subject_email || (item.subject_kind === 'organization' ? 'Organization account' : '—')}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded bg-[#FAF8F4] border border-[#E5E1D8] text-[#0F1B2D] font-medium">
                        {roleTypeLabel(item)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[#4A5568] font-mono">{fmtDate(item.reviewed_at)}</td>
                    <td className="py-3 px-4 font-bold text-[#B42318]" title={fmtDate(item.expires_at)}>{expiresIn(item.expires_at)}</td>
                    <td className="py-3 px-4 text-[#4A5568] max-w-xs">
                      {typeLabel(item.verification_type)} verification reaches its expiry date ({fmtDate(item.expires_at)})
                    </td>
                    <td className="py-3 px-4 text-[#A0A7B4] font-medium" title={NO_REMINDERS}>
                      <span className="capitalize">{label(item.status)}</span> · no reminders yet
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        disabled
                        title={NO_REMINDERS}
                        className="text-[#B8955A] font-medium inline-flex items-center gap-1 opacity-50 cursor-not-allowed"
                      >
                        <Mail size={12} />
                        <span>Send Notice</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between gap-3 border-t border-[#E5E1D8] px-3 py-2.5 text-[11px] text-[#4A5568]">
              <span>
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + items.length)} of {fmtCount(total)}
              </span>
              <div className="flex gap-2">
                <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                  Previous
                </Btn>
                <Btn small secondary disabled={loading || offset + items.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                  Next
                </Btn>
              </div>
            </div>
          )}
        </Card>
      )}
    </AdminShell>
  );
}
