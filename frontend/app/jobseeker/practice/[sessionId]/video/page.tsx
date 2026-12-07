'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { fieldErrorsFrom } from '@/components/async-state';
import { useAuth } from '@/lib/auth-context';
import { VideoInterviewAnalyzer } from '@/lib/video-interview-analyzer';
import { VideoStudioSkeletonContent } from './loading';

const ANSWER_LIMIT_SEC = 120;

interface TurnItem {
  id: string | number;
  speaker: 'interviewer' | 'candidate' | string;
  content: string;
}

interface VideoSessionData {
  id: string;
  title?: string | null;
  target_role?: string | null;
  status: string;
  question_count: number;
  score?: number | null;
  turns?: TurnItem[];
}

function formatClock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
}

function VideoPracticeStudioContent() {
  const params = useParams();
  const router = useRouter();
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const sessionId = typeof params?.sessionId === 'string' ? params.sessionId : '';

  const sessionRes = useCareerResource(
    sessionId ? `practice:session:${sessionId}` : '',
    (signal) => api.practice.getSession(sessionId, signal)
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyzerRef = useRef<VideoInterviewAnalyzer | null>(null);
  const recognitionRef = useRef<{
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
    onerror: (() => void) | null;
    start: () => void;
    stop: () => void;
  } | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const lastSpokenTurnIdRef = useRef<string | number | null>(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [visionStatus, setVisionStatus] = useState<'idle' | 'loading' | 'ready' | 'fallback'>('idle');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [voiceMode, setVoiceMode] = useState<'gemini' | 'browser'>('gemini');
  const [speechSupported, setSpeechSupported] = useState(true);

  const [recording, setRecording] = useState(false);
  const [answerCountdown, setAnswerCountdown] = useState(ANSWER_LIMIT_SEC);
  const [totalSeconds, setTotalSeconds] = useState(0);
  const [speakingSeconds, setSpeakingSeconds] = useState(0);

  const [answer, setAnswer] = useState('');
  const [interimText, setInterimText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [starting, setStarting] = useState(false);
  const [aiNotice, setAiNotice] = useState('');
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [metrics, setMetrics] = useState({
    eye_contact_pct: 78,
    posture_pct: 80,
    confidence_score: 77,
    body_language_score: 79,
    voice_energy_pct: 74,
  });
  const [liveMicLevel, setLiveMicLevel] = useState(0);
  const [sessionData, setSessionData] = useState<VideoSessionData | null>(null);

  useEffect(() => {
    if (sessionRes.data) {
      setSessionData(sessionRes.data as VideoSessionData);
    }
  }, [sessionRes.data]);

  const session = sessionData;
  const isInProgress = session?.status === 'in_progress';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    setSpeechSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, []);

  useEffect(() => {
    if (!isInProgress) return undefined;
    const id = setInterval(() => setTotalSeconds((prev) => prev + 1), 1000);
    return () => clearInterval(id);
  }, [isInProgress]);

  useEffect(() => {
    if (!recording) return undefined;
    const id = setInterval(() => {
      setSpeakingSeconds((prev) => prev + 1);
      setAnswerCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [recording]);

  const stopRecording = useCallback(() => {
    setRecording(false);
    setInterimText('');
    try {
      if (recognitionRef.current) {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.stop();
      }
    } catch {}
    recognitionRef.current = null;
  }, []);

  useEffect(() => {
    if (recording && answerCountdown === 0) {
      stopRecording();
    }
  }, [recording, answerCountdown, stopRecording]);

  useEffect(() => {
    if (cameraReady && videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [cameraReady, session?.status]);

  useEffect(() => {
    if (!cameraReady) return undefined;
    const id = setInterval(() => {
      if (analyzerRef.current && videoRef.current) {
        const next = analyzerRef.current.analyzeVideoFrame(videoRef.current, performance.now());
        setMetrics(next);
        const energy = analyzerRef.current.sampleAudioEnergy();
        if (energy != null) setLiveMicLevel(energy);
      }
    }, 350);
    return () => clearInterval(id);
  }, [cameraReady]);

  const turns = session?.turns || [];
  const latestInterviewerTurn = [...turns].reverse().find((t) => t.speaker === 'interviewer');

  const stopAudioPlayback = useCallback(() => {
    try {
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
        audioPlayerRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    } catch {}
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speakWithBrowserFallback = useCallback((text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices?.() || [];
      const preferred =
        voices.find((v) => /natural|neural|google us english|samantha|aria/i.test(v.name)) ||
        voices.find((v) => v.lang?.startsWith('en'));
      if (preferred) utter.voice = preferred;
      utter.rate = 0.96;
      utter.pitch = 1.0;
      window.speechSynthesis.speak(utter);
    } catch {}
  }, []);

  const speakText = useCallback(
    async (text: string) => {
      if (!text) return;
      stopAudioPlayback();
      try {
        const blob = await api.practice.tts({ text, voice: 'Kore' });
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioPlayerRef.current = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          if (audioUrlRef.current === url) audioUrlRef.current = null;
        };
        setVoiceMode('gemini');
        await audio.play();
      } catch {
        setVoiceMode('browser');
        speakWithBrowserFallback(text);
      }
    },
    [stopAudioPlayback, speakWithBrowserFallback]
  );

  useEffect(() => {
    if (!ttsEnabled || !latestInterviewerTurn) return;
    if (lastSpokenTurnIdRef.current === latestInterviewerTurn.id) return;
    lastSpokenTurnIdRef.current = latestInterviewerTurn.id;
    speakText(latestInterviewerTurn.content);
  }, [latestInterviewerTurn, ttsEnabled, speakText]);

  const stopMedia = useCallback(() => {
    stopRecording();
    stopAudioPlayback();
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    try {
      analyzerRef.current?.destroy();
    } catch {}
    analyzerRef.current = null;
    setCameraReady(false);
    setVisionStatus('idle');
    setLiveMicLevel(0);
  }, [stopRecording, stopAudioPlayback]);

  useEffect(() => {
    if (session?.status === 'completed' || session?.status === 'abandoned') {
      stopMedia();
    }
  }, [session?.status, stopMedia]);

  useEffect(() => {
    return () => {
      stopMedia();
    };
  }, [stopMedia]);

  const enableCamera = async () => {
    setCameraError('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Your browser does not support webcam access.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: true,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraReady(true);

      const analyzer = new VideoInterviewAnalyzer();
      analyzer.initAudio(stream);
      analyzerRef.current = analyzer;
      setVisionStatus('loading');
      const ok = await analyzer.initVision();
      setVisionStatus(ok ? 'ready' : 'fallback');
    } catch (err) {
      const name = (err as { name?: string })?.name;
      setCameraError(
        name === 'NotAllowedError'
          ? 'Camera/microphone permission was denied. Allow access in your browser or switch to Text Mode.'
          : 'Could not access camera or microphone. Check your device settings.'
      );
    }
  };

  const startRecording = () => {
    setError('');
    setAnswerCountdown(ANSWER_LIMIT_SEC);
    setRecording(true);

    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      SpeechRecognition?: new () => NonNullable<typeof recognitionRef.current>;
      webkitSpeechRecognition?: new () => NonNullable<typeof recognitionRef.current>;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) return;

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const text = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalChunk += `${text} `;
          } else {
            interimChunk += text;
          }
        }
        if (finalChunk) {
          setAnswer((prev) => `${prev ? `${prev.trim()} ` : ''}${finalChunk.trim()}`.trim());
        }
        setInterimText(interimChunk);
      };
      rec.onerror = () => {};
      rec.start();
      recognitionRef.current = rec;
    } catch {}
  };

  const handleStartSession = async () => {
    if (!sessionId) return;
    setStarting(true);
    setError('');
    try {
      const updated = await api.practice.startSession(sessionId);
      setSessionData(updated as VideoSessionData);
    } catch (err) {
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setStarting(false);
    }
  };

  const handleSubmitTurn = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (recording) stopRecording();
    const combined = `${answer} ${interimText}`.trim();
    if (!sessionId || !combined) return;
    setSubmitting(true);
    setError('');
    setFieldErrors({});
    try {
      const resp = await api.practice.submitTurn(sessionId, { content: combined });
      setAnswer('');
      setInterimText('');
      setAnswerCountdown(ANSWER_LIMIT_SEC);
      if (resp.ai_notice) setAiNotice(resp.ai_notice);
      setSessionData((prev) => {
        if (!prev) return prev;
        const added = [resp.candidate_turn, resp.interviewer_turn].filter(Boolean) as TurnItem[];
        return {
          ...prev,
          status: prev.status === 'scheduled' ? 'in_progress' : prev.status,
          turns: [...(prev.turns || []), ...added],
        };
      });
    } catch (err) {
      setFieldErrors(fieldErrorsFrom(err) as Record<string, string>);
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleScore = async () => {
    if (recording) stopRecording();
    if (!sessionId) return;
    setScoring(true);
    setError('');
    try {
      const candidateTexts = turns
        .filter((t) => t.speaker === 'candidate')
        .map((t) => t.content);
      const summary = analyzerRef.current
        ? analyzerRef.current.getSummaryScores(candidateTexts, Math.max(15, speakingSeconds))
        : {
            confidence_score: metrics.confidence_score,
            body_language_score: metrics.body_language_score,
            communication_score: 75,
          };

      await api.practice.scoreSession(sessionId, {
        duration_sec: Math.max(1, totalSeconds),
        confidence_score: summary.confidence_score,
        body_language_score: summary.body_language_score,
        communication_score: summary.communication_score,
      });
      stopMedia();
      router.push(`/jobseeker/practice/${sessionId}/report`);
    } catch (err) {
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
      setScoring(false);
    }
  };

  const candidateTurnsCount = turns.filter((t) => t.speaker === 'candidate').length;
  const currentQuestionNum = Math.min(candidateTurnsCount + 1, session?.question_count || 1);

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {sessionRes.loading ? (
        <VideoStudioSkeletonContent />
      ) : sessionRes.error ? (
        <div className="space-y-6" style={{ paddingBottom: 40 }}>
          <PageHeader
            title="Video Practice Studio"
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: 'Video Studio' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={sessionRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load session:</strong> {errorLabel(sessionRes.error)}
          </Banner>
        </div>
      ) : !session ? (
        <div className="space-y-6" style={{ paddingBottom: 40 }}>
          <PageHeader
            title="Practice session not found"
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: 'Not found' },
            ]}
          />
          <Card>
            <EmptyState
              icon="practice"
              title="Practice session not found"
              description="This session may have been deleted or belongs to another account."
              actionLabel="Back to Practice Hub"
              actionHref="/jobseeker/practice"
            />
          </Card>
        </div>
      ) : (
        <div className="space-y-6" style={{ paddingBottom: 40 }}>
          <PageHeader
            title={session.title || session.target_role || 'Video Practice Session'}
            subtitle={`Question ${currentQuestionNum} of ${session.question_count} · ${session.status.replace('_', ' ')}`}
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: 'Session', href: `/jobseeker/practice/${session.id}` },
              { label: 'Video Studio' },
            ]}
            actions={
              <Link href={`/jobseeker/practice/${session.id}`} className="fm-btn fm-btn--ghost fm-btn--sm">
                Text Mode
              </Link>
            }
          />

          {/* Hero Bar */}
          <Card variant="hero">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', opacity: 0.85 }}>
                  Video AI Practice Studio
                </div>
                <div className="fm-display" style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                  Question {currentQuestionNum} of {session.question_count}
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <Button
                  variant="light"
                  className="fm-btn--sm"
                  style={{ backgroundColor: 'var(--fm-cream)', color: 'var(--fm-green-deep)' }}
                  onClick={() => {
                    const next = !ttsEnabled;
                    setTtsEnabled(next);
                    if (!next) stopAudioPlayback();
                  }}
                >
                  <Icon name="practice" size={14} />
                  {ttsEnabled
                    ? voiceMode === 'gemini'
                      ? 'Gemini Voice On'
                      : 'Browser Voice On'
                    : 'Muted'}
                </Button>
                <Badge variant="neutral">
                  <Icon name="calendar" size={13} />
                  {formatClock(totalSeconds)}
                </Badge>
              </div>
            </div>
          </Card>

          {error && (
            <Banner>
              <strong>Error:</strong> {error}
            </Banner>
          )}

          {aiNotice && (
            <Banner>
              <span>{aiNotice}</span>
            </Banner>
          )}

          {session.status === 'completed' && (
            <Banner
              action={
                <Link
                  href={`/jobseeker/practice/${session.id}/report`}
                  className="fm-btn fm-btn--primary fm-btn--sm"
                  style={{ color: '#fff' }}
                >
                  View 7-Dimension Report
                </Link>
              }
            >
              <span>
                <strong>Video session completed</strong> (Score: {session.score ?? '—'}%).
              </span>
            </Banner>
          )}

          {/* Split Studio Grid */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            {/* Left: Webcam + Body Language HUD */}
            <div style={{ flex: '1 1 340px', minWidth: 0 }} className="space-y-4">
              <div
                style={{
                  borderRadius: 'var(--fm-r-md)',
                  border: '1px solid var(--fm-border)',
                  background: '#1D1B16',
                  overflow: 'hidden',
                  position: 'relative',
                  aspectRatio: '4 / 3',
                }}
              >
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover -scale-x-100 ${cameraReady ? 'block' : 'hidden'}`}
                />
                {!cameraReady && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 24,
                      textAlign: 'center',
                      color: '#F6F1E7',
                      gap: 12,
                    }}
                  >
                    <Icon name="events" size={28} />
                    <p style={{ margin: 0, fontSize: 13, maxWidth: 280, lineHeight: 1.5, opacity: 0.85 }}>
                      Enable your camera &amp; microphone for live body language, eye contact, and voice analysis.
                    </p>
                    <Button variant="primary" className="fm-btn--sm" onClick={enableCamera}>
                      Enable Camera &amp; Mic
                    </Button>
                    {cameraError && (
                      <p role="alert" style={{ margin: 0, fontSize: 12, color: '#FBEBD0', maxWidth: 280 }}>
                        {cameraError}
                      </p>
                    )}
                  </div>
                )}

                {cameraReady && (
                  <>
                    <div
                      style={{
                        position: 'absolute',
                        top: 12,
                        left: 12,
                        right: 12,
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Badge variant={recording ? 'warn' : 'soft'}>
                        {recording ? `Recording · ${formatClock(answerCountdown)}` : 'Camera Ready'}
                      </Badge>
                      <Badge variant="neutral">
                        {visionStatus === 'ready'
                          ? 'MediaPipe Active'
                          : visionStatus === 'loading'
                            ? 'Loading Vision...'
                            : 'Audio + Browser Mode'}
                      </Badge>
                    </div>
                    <div style={{ position: 'absolute', bottom: 12, right: 12 }}>
                      <Button variant="dark" className="fm-btn--sm" onClick={stopMedia}>
                        Stop Camera &amp; Mic
                      </Button>
                    </div>
                  </>
                )}
              </div>

              {/* Body Language HUD Cards */}
              <div className="fm-row" style={{ gap: 10 }}>
                {[
                  { label: 'Eye Contact', value: `${metrics.eye_contact_pct}%` },
                  { label: 'Posture', value: `${metrics.posture_pct}%` },
                  { label: 'Confidence', value: `${metrics.confidence_score}%` },
                ].map((m) => (
                  <Card key={m.label} style={{ flex: '1 1 100px', padding: 12 }}>
                    <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>{m.label}</div>
                    <div className="fm-display" style={{ fontSize: 18, fontWeight: 700, color: 'var(--fm-ink)', marginTop: 4 }}>
                      {m.value}
                    </div>
                  </Card>
                ))}
              </div>

              <Banner>
                <span>
                  Video is processed locally in your browser via WASM. No video or audio is uploaded or stored.
                </span>
              </Banner>
            </div>

            {/* Right: Question + Live Transcript + Answer Controls */}
            <div style={{ flex: '2 1 460px', minWidth: 0 }}>
              <Card>
                <div className="space-y-4">
                  {session.status === 'scheduled' && (
                    <div
                      style={{
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                        padding: 16,
                      }}
                      className="space-y-4"
                    >
                      <div>
                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                          Pre-Interview Ready Check
                        </div>
                        <h2 className="fm-display" style={{ margin: '4px 0 0', fontSize: 16, fontWeight: 700 }}>
                          Check your camera, microphone, and audio before starting
                        </h2>
                      </div>

                      <div className="fm-row" style={{ gap: 10 }}>
                        <div style={{ flex: '1 1 200px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-surface)', padding: 12 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <strong style={{ fontSize: 12 }}>1. Camera (Mirror View)</strong>
                            <Badge variant={cameraReady ? 'soft' : 'warn'}>{cameraReady ? 'Ready' : 'Not enabled'}</Badge>
                          </div>
                          <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                            {cameraReady ? 'Mirrored webcam feed is active.' : 'Click "Enable Camera & Mic" on the left preview.'}
                          </p>
                        </div>

                        <div style={{ flex: '1 1 200px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-surface)', padding: 12 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                            <strong style={{ fontSize: 12 }}>2. Microphone Level</strong>
                            <span style={{ fontSize: 11, color: 'var(--fm-muted)' }}>
                              {cameraReady ? `${liveMicLevel}%` : 'Waiting'}
                            </span>
                          </div>
                          <ProgressBar value={cameraReady ? liveMicLevel : 0} />
                        </div>

                        <div style={{ flex: '1 1 200px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-surface)', padding: 12 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <strong style={{ fontSize: 12 }}>3. AI Interviewer Voice</strong>
                            <Button
                              variant="ghost"
                              className="fm-btn--sm"
                              onClick={() => speakText('Hello! Your audio and speaker check is working.')}
                            >
                              Test Audio
                            </Button>
                          </div>
                          <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                            Questions are read aloud automatically ({ttsEnabled ? 'On' : 'Muted'}).
                          </p>
                        </div>

                        <div style={{ flex: '1 1 200px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-surface)', padding: 12 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                            <strong style={{ fontSize: 12 }}>4. Speech-to-Text</strong>
                            <Badge variant="soft">{speechSupported ? 'Supported' : 'Manual Fallback'}</Badge>
                          </div>
                          <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                            {speechSupported
                              ? 'Live voice transcription is ready.'
                              : 'Browser speech API unavailable; you can type/edit answers.'}
                          </p>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                        {!cameraReady ? (
                          <Button variant="ghost" className="fm-btn--sm" type="button" onClick={enableCamera}>
                            Enable Camera &amp; Mic First
                          </Button>
                        ) : (
                          <span style={{ fontSize: 12, color: 'var(--fm-green)', fontWeight: 600 }}>
                            System check passed — you are ready!
                          </span>
                        )}

                        <Button
                          variant="primary"
                          className="fm-btn--sm"
                          onClick={handleStartSession}
                          disabled={starting || !cameraReady}
                        >
                          {starting ? 'Starting...' : "I'm Ready — Start Interview"}
                        </Button>
                      </div>
                    </div>
                  )}

                  {latestInterviewerTurn && (
                    <div
                      style={{
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                        padding: 14,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fm-muted)' }}>
                          AI Interviewer Question
                        </span>
                        <Button
                          variant="ghost"
                          className="fm-btn--sm"
                          onClick={() => speakText(latestInterviewerTurn.content)}
                        >
                          Replay Question
                        </Button>
                      </div>
                      <p style={{ margin: 0, fontSize: 14, fontWeight: 500, color: 'var(--fm-ink)', lineHeight: 1.55, overflowWrap: 'anywhere' }}>
                        {latestInterviewerTurn.content}
                      </p>
                    </div>
                  )}

                  {session.status === 'in_progress' && (
                    <form onSubmit={handleSubmitTurn} className="space-y-3">
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <label htmlFor="videoTranscript" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                          Live Answer Transcript {!speechSupported && '(Manual typing fallback)'}
                        </label>
                        {!recording ? (
                          <Button variant="ghost" className="fm-btn--sm" type="button" onClick={startRecording}>
                            Start Speaking Answer
                          </Button>
                        ) : (
                          <Button variant="dark" className="fm-btn--sm" type="button" onClick={stopRecording}>
                            Stop ({formatClock(answerCountdown)})
                          </Button>
                        )}
                      </div>

                      <textarea
                        id="videoTranscript"
                        rows={5}
                        value={interimText ? `${answer} ${interimText}`.trim() : answer}
                        onChange={(e) => {
                          setInterimText('');
                          setAnswer(e.target.value);
                        }}
                        placeholder="Click 'Start Speaking Answer' to transcribe your voice live, or type/edit your response..."
                        className="fm-textarea"
                      />
                      {fieldErrors.content && (
                        <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                          {fieldErrors.content}
                        </p>
                      )}

                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                        <Button
                          variant="ghost"
                          className="fm-btn--sm"
                          type="button"
                          onClick={handleScore}
                          disabled={scoring || candidateTurnsCount === 0}
                        >
                          <Icon name="readiness" size={14} />
                          {scoring ? 'Generating 7-Dimension Score...' : 'Finish & Score Session'}
                        </Button>

                        <Button
                          variant="primary"
                          className="fm-btn--sm"
                          type="submit"
                          disabled={submitting || (!answer.trim() && !interimText.trim())}
                        >
                          {submitting ? 'Submitting...' : 'Submit Answer'}
                          <Icon name="next" size={14} />
                        </Button>
                      </div>
                    </form>
                  )}

                  {turns.length > 0 && (
                    <div style={{ paddingTop: 12, borderTop: '1px solid var(--fm-border)', maxHeight: 220, overflowY: 'auto' }} className="space-y-2">
                      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fm-muted)' }}>
                        Session History ({turns.length} turns)
                      </div>
                      {turns.map((turn) => {
                        const isInterviewer = turn.speaker === 'interviewer';
                        return (
                          <div
                            key={turn.id}
                            style={{
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: isInterviewer ? 'var(--fm-bg)' : 'var(--fm-green-soft)',
                              marginLeft: isInterviewer ? 0 : 16,
                              padding: 10,
                              fontSize: 12,
                              overflowWrap: 'anywhere',
                            }}
                          >
                            <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: 'var(--fm-muted)', marginBottom: 2 }}>
                              {isInterviewer ? 'AI Interviewer' : 'You'}
                            </div>
                            <p style={{ margin: 0, whiteSpace: 'pre-line', color: 'var(--fm-ink)' }}>{turn.content}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}

export default function VideoPracticeStudioPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><VideoStudioSkeletonContent /></AppShell>}>
        <VideoPracticeStudioContent />
      </Suspense>
    </ToastProvider>
  );
}
