'use client';

import { Suspense, useCallback, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { FieldError } from '@/components/async-state';
import {
  date,
  fieldErrorsFrom,
  message,
  Preview,
  usePrivatePreview,
  useResource,
  useRoomOrganization,
} from '@/components/data-room/shared';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../../../investor-data';
import InvestorNdaLoading, { NdaSkeleton } from './loading';

const NDA_STEPS = [
  '1. Review agreement',
  '2. Confirm legal name',
  '3. Acknowledge terms',
  '4. Access granted',
];

async function grantForStartup(startupId, signal) {
  const result = await api.dataRoomAccess.list({ startup_org_id: startupId, limit: 20 }, signal);
  return result.items.find((request) => request.status === 'approved') ?? result.items[0] ?? null;
}

function NdaForm({ grant, org, onSaved }) {
  const { toast } = useToast();
  const [legalName, setLegalName] = useState(grant.nda_legal_name ?? '');
  const [agreed, setAgreed] = useState(false);
  const [purposeAgreed, setPurposeAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fields, setFields] = useState({});

  const loader = useCallback((signal) => api.dataRoomAccess.nda(grant.id, signal), [grant.id]);
  const preview = usePrivatePreview(loader);
  const write = ['owner', 'admin', 'member'].includes(org.my_role ?? '');

  const completedSteps = grant.nda_signed_at
    ? 4
    : agreed && purposeAgreed && legalName.trim()
      ? 3
      : legalName.trim()
        ? 2
        : 1;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy || grant.nda_signed_at) return;
    setBusy(true);
    setError('');
    setFields({});
    try {
      await api.dataRoomAccess.acceptNda(grant.id, {
        nda_file_id: grant.nda_file_id,
        nda_checksum: grant.nda_checksum,
        legal_name: legalName,
        agreed,
        purpose_agreed: purposeAgreed,
      });
      toast({ title: 'NDA acknowledgment recorded.', variant: 'success' });
      onSaved();
    } catch (err) {
      setError(message(err));
      setFields(fieldErrorsFrom(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      {/* Stepper Card */}
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {NDA_STEPS.map((step, index) => {
            const done = index < completedSteps;
            return (
              <Badge key={step} variant={done ? 'green' : 'neutral'}>
                {step}
              </Badge>
            );
          })}
        </div>
        <ProgressBar value={(completedSteps / 4) * 100} label="NDA acknowledgment progress" />
      </Card>

      <Card>
        <h2 className="fm-display" style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 700 }}>
          Key terms &amp; obligations
        </h2>
        <p className="fm-muted" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6 }}>
          The startup’s pinned PDF below is the agreement to review. No generated summary overrides
          its terms. Your acknowledgment, legal name and server timestamp are recorded; this is not
          a certified electronic signature.
        </p>
      </Card>

      <Card>
        <h2 className="fm-display" style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 700 }}>
          Full agreement · pinned to your grant
        </h2>
        <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 12.5, wordBreak: 'break-all' }}>
          SHA-256: {grant.nda_checksum}
        </p>
        <Preview preview={preview} title="Pinned NDA.pdf" />
      </Card>

      <Card>
        <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
          Signatory acknowledgment
        </h2>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {grant.nda_signed_at ? (
            <Card variant="soft">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                <Icon name="done" size={16} />
                <span>
                  Acknowledged by <strong>{grant.nda_legal_name}</strong> on{' '}
                  {date(grant.nda_signed_at)}. Evidence is immutable.
                </span>
              </div>
            </Card>
          ) : (
            <fieldset
              disabled={busy || !write}
              style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(event) => setAgreed(event.target.checked)}
                />
                <span>I have read and agree to the pinned NDA.</span>
              </label>
              <FieldError>{fields.agreed}</FieldError>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={purposeAgreed}
                  onChange={(event) => setPurposeAgreed(event.target.checked)}
                />
                <span>
                  I will use the materials solely to evaluate an investment in {grant.startup_name}.
                </span>
              </label>
              <FieldError>{fields.purpose_agreed}</FieldError>

              <label
                htmlFor="nda-legal-name"
                style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
              >
                Full legal name
                <input
                  id="nda-legal-name"
                  className="fm-input"
                  required
                  maxLength={160}
                  value={legalName}
                  onChange={(event) => setLegalName(event.target.value)}
                />
              </label>
              <FieldError>{fields.legal_name}</FieldError>
            </fieldset>
          )}

          <FieldError>{fields.nda_file_id || fields.nda_checksum}</FieldError>

          {!write && !grant.nda_signed_at && (
            <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
              Your firm membership is read-only. A writable membership is required to submit your
              personal acknowledgment.
            </p>
          )}

          {error && (
            <Card variant="warn">
              <span style={{ fontSize: 13 }}>{error}</span>
            </Card>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 12,
              borderTop: '1px solid var(--fm-border)',
            }}
          >
            <Link href="/investor/data-rooms" className="fm-btn fm-btn--ghost">
              Return without accepting
            </Link>

            {grant.nda_signed_at ? (
              <Link
                href={`/investor/data-rooms/${grant.startup_org_id}`}
                className="fm-btn fm-btn--primary"
                style={{ color: '#fff' }}
              >
                Enter data room
                <Icon name="next" size={16} />
              </Link>
            ) : (
              <Button
                type="submit"
                variant="primary"
                loading={busy}
                disabled={!write || !agreed || !purposeAgreed || !legalName.trim() || !preview.url}
              >
                {busy ? 'Recording…' : 'Acknowledge & continue'}
              </Button>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}

function NdaContent() {
  const params = useParams();
  const startupId = String(params?.startupId || '');
  const { toast } = useToast();

  const organization = useRoomOrganization('investor_firm');
  const resource = useResource(
    useCallback((signal) => grantForStartup(startupId, signal), [startupId])
  );

  const isLoading = organization.loading || resource.loading;
  const loadError = organization.error || resource.error;

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Data rooms', href: '/investor/data-rooms' },
            { label: 'NDA' },
          ]}
          title={`NDA · ${resource.data?.startup_name ?? 'Startup'}`}
          subtitle="Review the exact agreement pinned to your approval, then record your acknowledgment."
          actions={
            <Link href="/investor/data-rooms" className="fm-btn fm-btn--ghost">
              Back to data rooms
            </Link>
          }
        />

        {isLoading && <NdaSkeleton />}

        {!isLoading && loadError && (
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
                    Could not load NDA details
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {loadError}
                  </p>
                </div>
              </div>
              <Button
                variant="primary"
                onClick={() => {
                  organization.reload();
                  resource.reload();
                }}
              >
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!isLoading && !loadError && (!resource.data || !organization.data) && (
          <Card>
            <EmptyState
              icon="trust"
              title="No approved personal access request"
              description="Return to your data-room list to request access."
              actionLabel="Back to data rooms"
              actionHref="/investor/data-rooms"
            />
          </Card>
        )}

        {!isLoading && !loadError && resource.data && organization.data && (
          <>
            {resource.data.status !== 'approved' ? (
              <Card>
                <EmptyState
                  icon="trust"
                  title={`Access ${resource.data.status}`}
                  description="Only a current approved personal grant can acknowledge an NDA."
                  actionLabel="Back to data rooms"
                  actionHref="/investor/data-rooms"
                />
              </Card>
            ) : !resource.data.nda_required ? (
              <Card>
                <EmptyState
                  icon="done"
                  title="No NDA required by this grant"
                  description="You can enter the data room directly under your approved grant."
                  actionLabel="Enter data room"
                  actionHref={`/investor/data-rooms/${startupId}`}
                />
              </Card>
            ) : (
              <NdaForm
                key={resource.data.id}
                grant={resource.data}
                org={organization.data}
                onSaved={resource.reload}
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

export default function InvestorNDAPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorNdaLoading />}>
        <NdaContent />
      </Suspense>
    </ToastProvider>
  );
}
