'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  LockKeyhole,
  KeyRound,
  ArrowRight,
  ArrowLeft,
  Eye,
  EyeOff,
  Copy,
  CheckCircle,
} from 'lucide-react';
import {
  Card,
  Btn,
  EnvironmentStrip,
  environment,
} from '@/components/admin-ui';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { safeAdminNext, useAdminAuth } from '@/lib/auth-context';

/** Where to land after sign-in: ?next= (same console only) or the dashboard. */
function nextPath() {
  if (typeof window === 'undefined') return '/admin/dashboard';
  return safeAdminNext(new URLSearchParams(window.location.search).get('next'));
}

/** Base32 secret in groups of four, easier to type into an authenticator. */
function groupSecret(secret) {
  return (secret || '').replace(/(.{4})/g, '$1 ').trim();
}

export default function AdminLoginPage() {
  const router = useRouter();
  const adminAuth = useAdminAuth();
  const [busy, setBusy] = useState(false);
  // 'credentials' -> 'mfa' | 'enroll' -> ('recovery' after first enrollment)
  const [step, setStep] = useState('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [savedCodes, setSavedCodes] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [successMsg, setSuccessMsg] = useState('');

  // Already signed in (live cookie session): go straight on.
  useEffect(() => {
    if (adminAuth && !adminAuth.loading && adminAuth.admin && step === 'credentials') {
      router.replace(nextPath());
    }
  }, [adminAuth, step, router]);

  const showError = (err) => {
    setFieldErrors(fieldErrorsFrom(err));
    setError(err?.message || 'Something went wrong. Please try again.');
  };

  const handleSignIn = async (e) => {
    e.preventDefault();
    setError('');
    setFieldErrors({});
    if (!email || !password) {
      setError('Please provide both work email and password.');
      return;
    }
    setBusy(true);
    try {
      const res = await adminAuth.login(email.trim(), password);
      setPassword('');
      setChallenge(res);
      setCode('');
      setStep(res.status === 'mfa_enrollment_required' ? 'enroll' : 'mfa');
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    setError('');
    setFieldErrors({});
    if (!code.trim()) {
      setError('Enter the code from your authenticator app.');
      return;
    }
    setBusy(true);
    try {
      const tokens = await adminAuth.verifyMfa(challenge.challenge_token, code.trim());
      setChallenge(null);
      setCode('');
      if (tokens.recovery_codes?.length) {
        setRecoveryCodes(tokens.recovery_codes);
        setStep('recovery');
      } else {
        setSuccessMsg('Authentication successful — redirecting to Admin Console...');
        router.replace(nextPath());
      }
    } catch (err) {
      // An expired/used challenge or too many attempts cannot be retried: start again.
      if (err?.code === 'INVALID_TOKEN' || err?.status === 429) {
        setStep('credentials');
        setChallenge(null);
      }
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const startOver = () => {
    setStep('credentials');
    setChallenge(null);
    setCode('');
    setError('');
    setFieldErrors({});
  };

  const copyText = async (text, msg) => {
    try {
      await navigator.clipboard.writeText(text);
      setSuccessMsg(msg);
      setTimeout(() => setSuccessMsg(''), 2500);
    } catch {
      setError('Copy failed — select the text and copy it manually.');
    }
  };

  const finishRecovery = () => {
    setRecoveryCodes([]);
    setSuccessMsg('Authentication successful — redirecting to Admin Console...');
    router.replace(nextPath());
  };

  const isProd = environment === 'production';

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#0F1B2D] flex flex-col justify-between">
      <div>
        <EnvironmentStrip />

        <main className="flex min-h-[calc(100vh-120px)] items-center justify-center px-4 py-8">
          <div className="w-full max-w-[440px]">
            {/* Brand Header */}
            <div className="flex items-center gap-3 mb-8">
              <span className="grid h-11 w-11 place-items-center rounded-xl border border-[#E5E1D8] bg-white font-serif text-lg font-bold shadow-xs">
                ADM
              </span>
              <div>
                <h1 className="text-xl font-serif font-semibold tracking-tight text-[#0F1B2D]">
                  Admin Console
                </h1>
                <p className="text-xs text-[#4A5568]">
                  Internal operations console · {isProd ? 'Audit logged' : 'Synthetic environment'}
                </p>
              </div>
            </div>

            {/* Login Card */}
            <Card title="Operator Authentication" titleIcon={LockKeyhole} padded className="shadow-sm">
              <div className="space-y-5">
                {successMsg && (
                  <div className="flex items-center gap-2 rounded-lg bg-[#E7F3EC] border border-[#2E7D5B]/30 p-3 text-xs text-[#286749]">
                    <CheckCircle size={15} />
                    <span>{successMsg}</span>
                  </div>
                )}

                {error && (
                  <div role="alert" className="rounded-lg bg-[#FBE9E7] border border-[#B42318]/30 p-3 text-xs text-[#B42318]">
                    {error}
                  </div>
                )}

                {/* Step 1: work email + password */}
                {step === 'credentials' && (
                  <form onSubmit={handleSignIn} className="space-y-4" noValidate>
                    <div className="space-y-3.5">
                      <div>
                        <label htmlFor="admin-email" className="block text-xs font-medium text-[#0F1B2D] mb-1.5">
                          Work Email
                        </label>
                        <input
                          id="admin-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          autoComplete="username"
                          placeholder="operator@company.in"
                          required
                          aria-invalid={Boolean(fieldErrors.email)}
                          className="w-full h-10 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs text-[#0F1B2D] placeholder-[#A0A7B4] focus:outline-none focus:border-[#B8955A] focus:ring-1 focus:ring-[#B8955A] transition"
                        />
                        <FieldError>{fieldErrors.email}</FieldError>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label htmlFor="admin-password" className="text-xs font-medium text-[#0F1B2D]">
                            Password
                          </label>
                          <Link href="/admin/help" className="text-xs text-[#B8955A] hover:underline">
                            Reset password
                          </Link>
                        </div>
                        <div className="relative">
                          <input
                            id="admin-password"
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            autoComplete="current-password"
                            placeholder="Enter operator password"
                            required
                            aria-invalid={Boolean(fieldErrors.password)}
                            className="w-full h-10 pr-10 rounded-lg border border-[#E5E1D8] bg-white pl-3 text-xs text-[#0F1B2D] placeholder-[#A0A7B4] focus:outline-none focus:border-[#B8955A] focus:ring-1 focus:ring-[#B8955A] transition"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-[#4A5568] hover:text-[#0F1B2D]"
                          >
                            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                        <FieldError>{fieldErrors.password}</FieldError>
                      </div>

                      <Btn
                        disabled={busy || !adminAuth}
                        type="submit"
                        icon={ArrowRight}
                        className="w-full justify-center py-2.5 mt-2"
                      >
                        {busy ? 'Authenticating Operator...' : 'Sign In'}
                      </Btn>
                    </div>
                  </form>
                )}

                {/* Step 2: authenticator code (or a recovery code) */}
                {(step === 'mfa' || step === 'enroll') && challenge && (
                  <form onSubmit={handleVerify} className="space-y-4" noValidate>
                    {step === 'enroll' ? (
                      <div className="space-y-3">
                        <p className="text-xs text-[#4A5568] leading-relaxed">
                          Multi-factor authentication is required for every admin account. Add this key to an
                          authenticator app (Google Authenticator, 1Password, Authy…), then enter the 6-digit code it shows.
                        </p>
                        <div className="rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-3">
                          <span className="block text-[11px] text-[#4A5568] mb-1">Setup key (shown once)</span>
                          <div className="flex items-center justify-between gap-2">
                            <code className="font-mono text-sm font-semibold tracking-wider text-[#0F1B2D] break-all">
                              {groupSecret(challenge.secret)}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyText(challenge.secret, 'Setup key copied.')}
                              aria-label="Copy setup key"
                              className="shrink-0 rounded-md border border-[#E5E1D8] bg-white p-1.5 text-[#4A5568] hover:text-[#0F1B2D]"
                            >
                              <Copy size={14} />
                            </button>
                          </div>
                          {challenge.otpauth_uri && (
                            <a
                              href={challenge.otpauth_uri}
                              className="mt-2 inline-block text-xs font-medium text-[#B8955A] hover:underline"
                            >
                              Open in authenticator app on this device
                            </a>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-[#4A5568] leading-relaxed">
                        Enter the 6-digit code from your authenticator app. Lost your device? Use one of your
                        recovery codes instead.
                      </p>
                    )}

                    <div>
                      <label htmlFor="admin-mfa-code" className="block text-xs font-medium text-[#0F1B2D] mb-1.5">
                        {step === 'enroll' ? 'Authenticator code' : 'Authenticator or recovery code'}
                      </label>
                      <input
                        id="admin-mfa-code"
                        type="text"
                        inputMode={step === 'enroll' ? 'numeric' : 'text'}
                        autoComplete="one-time-code"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        placeholder={step === 'enroll' ? '123456' : '123456 or abcde-fghij'}
                        maxLength={16}
                        autoFocus
                        aria-invalid={Boolean(fieldErrors.code)}
                        className="w-full h-10 rounded-lg border border-[#E5E1D8] bg-white px-3 font-mono text-sm tracking-widest text-[#0F1B2D] placeholder-[#A0A7B4] focus:outline-none focus:border-[#B8955A] focus:ring-1 focus:ring-[#B8955A] transition"
                      />
                      <FieldError>{fieldErrors.code}</FieldError>
                      <p className="mt-1 text-[11px] text-[#A0A7B4]">
                        This step expires in {Math.max(1, Math.round((challenge.expires_in || 0) / 60))} minutes.
                      </p>
                    </div>

                    <Btn
                      disabled={busy}
                      type="submit"
                      icon={KeyRound}
                      className="w-full justify-center py-2.5"
                    >
                      {busy ? 'Verifying...' : step === 'enroll' ? 'Confirm & Sign In' : 'Verify & Sign In'}
                    </Btn>
                    <button
                      type="button"
                      onClick={startOver}
                      className="flex items-center gap-1 text-xs text-[#4A5568] hover:text-[#0F1B2D]"
                    >
                      <ArrowLeft size={13} /> Use a different account
                    </button>
                  </form>
                )}

                {/* First enrollment only: recovery codes, shown once */}
                {step === 'recovery' && (
                  <div className="space-y-4">
                    <p className="text-xs text-[#4A5568] leading-relaxed">
                      Save these recovery codes somewhere safe. Each one works once if you lose your authenticator.
                      They will not be shown again.
                    </p>
                    <ul className="grid grid-cols-2 gap-2 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-3 font-mono text-xs text-[#0F1B2D]">
                      {recoveryCodes.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                    <Btn
                      secondary
                      small
                      icon={Copy}
                      onClick={() => copyText(recoveryCodes.join('\n'), 'Recovery codes copied.')}
                    >
                      Copy all codes
                    </Btn>
                    <label className="flex items-center gap-2 text-xs text-[#0F1B2D]">
                      <input
                        type="checkbox"
                        checked={savedCodes}
                        onChange={(e) => setSavedCodes(e.target.checked)}
                      />
                      I have saved my recovery codes
                    </label>
                    <Btn
                      disabled={!savedCodes}
                      icon={ArrowRight}
                      onClick={finishRecovery}
                      className="w-full justify-center py-2.5"
                    >
                      Continue to Admin Console
                    </Btn>
                  </div>
                )}
              </div>
            </Card>

            <div className="mt-6 text-center">
              <p className="text-xs text-[#4A5568]">
                Protected console. Unauthorized access attempts are monitored and recorded.{' '}
                <Link href="/admin/help" className="text-[#B8955A] font-medium hover:underline">
                  Operator Support
                </Link>
              </p>
            </div>
          </div>
        </main>
      </div>

      <footer className="py-4 text-center text-xs text-[#4A5568] border-t border-[#E5E1D8]">
        Startup Talent ERP Platform · Internal Administration Console
      </footer>
    </div>
  );
}
