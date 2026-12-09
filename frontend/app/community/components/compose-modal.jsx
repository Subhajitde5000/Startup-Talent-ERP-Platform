'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  AlertTriangle,
  Plus,
  Trash2,
  HelpCircle,
  MessageSquare,
  Vote,
  Sparkles,
  UserPlus,
  BookOpen,
} from 'lucide-react';
import { api, fileFieldErrors } from '@/lib/api/client';

const POST_TYPES = [
  { id: 'Question', label: 'Question', icon: HelpCircle, color: 'text-amber-600' },
  { id: 'Discussion', label: 'Discussion', icon: MessageSquare, color: 'text-indigo-600' },
  { id: 'Poll', label: 'Poll', icon: Vote, color: 'text-rose-600' },
  { id: 'Milestone', label: 'Milestone', icon: Sparkles, color: 'text-purple-600' },
  { id: 'Looking for', label: 'Looking For', icon: UserPlus, color: 'text-blue-600' },
  { id: 'Resource', label: 'Resource', icon: BookOpen, color: 'text-emerald-600' },
];

export default function ComposeModal({
  activePersona,
  spaces = [],
  initialPostType = 'Question',
  initialDraft = null,
  onClose,
  onSubmit,
}) {
  const isEditingDraft = Boolean(initialDraft?.id);
  const isPublishedEdit = Boolean(initialDraft?.id && initialDraft?.isPublished);
  const [selectedSpaceId, setSelectedSpaceId] = useState(
    initialDraft?.spaceId || spaces[0]?.id || ''
  );
  const [postType, setPostType] = useState(() => {
    if (initialDraft?.type) return initialDraft.type;
    const firstAllowed = spaces[0]?.allowedPostTypes;
    if (firstAllowed?.length && !firstAllowed.includes(initialPostType)) {
      return firstAllowed[0];
    }
    return initialPostType;
  });
  const [title, setTitle] = useState(initialDraft?.title || '');
  const [content, setContent] = useState(initialDraft?.content || '');
  const [tagsInput, setTagsInput] = useState(
    Array.isArray(initialDraft?.tags) ? initialDraft.tags.join(', ') : ''
  );
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [isAnonymous, setIsAnonymous] = useState(Boolean(initialDraft?.isAnonymous));
  const [submitting, setSubmitting] = useState(false);
  const [submittingDraft, setSubmittingDraft] = useState(false);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const selectedSpace = spaces.find((s) => s.id === selectedSpaceId) || spaces[0] || null;
  const effectiveSpaceId = selectedSpace?.id || '';
  const allowedTypes = selectedSpace?.allowedPostTypes || null;

  // Contextual placeholders based on post type
  const placeholders = {
    Question: {
      title: 'What is your core question or roadblock?',
      content: 'Provide context, what you have already tried, and exact details...',
      tagHint: 'e.g. GST, SaaS, Export, Stripe',
    },
    Discussion: {
      title: 'Topic or idea for discussion...',
      content: 'Share your perspective, trade-offs, benchmarks, or thesis...',
      tagHint: 'e.g. NextJS, Architecture, Scaling',
    },
    Poll: {
      title: 'What question do you want to ask the community?',
      content: 'Briefly explain the options and the decision context...',
      tagHint: 'e.g. Fintech, Tools, Benchmarks',
    },
    Milestone: {
      title: 'What milestone or traction did your team achieve?',
      content: 'Share key metrics, timeline, and 2-3 lessons for other founders...',
      tagHint: 'e.g. Milestone, Traction, Growth, Pilots',
    },
    'Looking for': {
      title: 'Who or what are you looking for?',
      content: 'Describe the role, tech stack, equity/compensation, and problem space...',
      tagHint: 'e.g. Hiring, CoFounder, FullStack',
    },
    Resource: {
      title: 'Title of playbook, guide, or framework...',
      content: 'Provide the step-by-step summary, checklist, or guide...',
      tagHint: 'e.g. Playbook, Compliance, DPIIT, Legal',
    },
  };

  const currentPlaceholder = placeholders[postType] || placeholders.Question;

  // Real-time compliance preview via POST /community/compose/scan (10g).
  // Debounced; the server stores nothing for previews. The same rules run
  // again on publish, so this is a courtesy preview, not the gate.
  const [scanIssues, setScanIssues] = useState([]);
  const [scanVerdict, setScanVerdict] = useState('allow');
  const scanAbortRef = useRef(null);

  useEffect(() => {
    if (!content.trim()) {
      setScanIssues([]);
      setScanVerdict('allow');
      return undefined;
    }
    const timer = setTimeout(() => {
      if (scanAbortRef.current) scanAbortRef.current.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;
      api.community
        .composeScan(
          { title: title.trim() ? title : null, content },
          controller.signal
        )
        .then((out) => {
          setScanIssues(out.issues || []);
          setScanVerdict(out.verdict);
        })
        .catch(() => {}); // preview only — publishing still enforces the rules
    }, 600);
    return () => clearTimeout(timer);
  }, [title, content]);

  const complianceIssues = scanIssues;
  const hasCriticalIssue = scanVerdict === 'block';

  const handleAddPollOption = () => {
    if (pollOptions.length < 6) {
      setPollOptions([...pollOptions, '']);
    }
  };

  const handleRemovePollOption = (idx) => {
    if (pollOptions.length > 2) {
      setPollOptions(pollOptions.filter((_, i) => i !== idx));
    }
  };

  const handlePollOptionChange = (idx, value) => {
    const updated = [...pollOptions];
    updated[idx] = value;
    setPollOptions(updated);
  };

  const submitPost = async (isDraft) => {
    if (!effectiveSpaceId || !title.trim() || !content.trim() || submitting) return;
    if (!isDraft && hasCriticalIssue) return;

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean);

    // 10f: poll options travel as plain labels; the server owns ids,
    // ordering and the default close time (+7 days).
    const validPollOptions =
      !isEditingDraft && postType === 'Poll'
        ? pollOptions.map((o) => o.trim()).filter(Boolean)
        : [];
    if (!isEditingDraft && postType === 'Poll' && validPollOptions.length < 2) {
      setServerError('');
      setFieldErrors({ poll: 'A poll needs at least 2 filled-in options.' });
      return;
    }

    setSubmitting(true);
    setSubmittingDraft(isDraft);
    setServerError('');
    setFieldErrors({});
    try {
      await onSubmit({
        spaceId: effectiveSpaceId,
        type: postType,
        title,
        content,
        tags,
        pollOptions: validPollOptions,
        isAnonymous: Boolean(isAnonymous && selectedSpace?.anonymousAllowed),
        isDraft,
      });
    } catch (err) {
      setServerError(err?.message || 'Could not save the post. Please try again.');
      setFieldErrors(fileFieldErrors(err));
    } finally {
      setSubmitting(false);
      setSubmittingDraft(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await submitPost(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F1B2D]/60 p-4 backdrop-blur-xs animate-in fade-in">
      <div className="w-full max-w-xl rounded-2xl border border-[#E5E1D8] bg-white p-5 sm:p-6 shadow-2xl">
        {/* Header: Persona info + Close button */}
        <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0F1B2D] text-xs font-bold text-white">
              {activePersona.avatar}
            </div>
            <div>
              <p className="text-xs font-bold text-[#0F1B2D]">{activePersona.name}</p>
              <p className="text-[10px] text-[#5A6E85]">{activePersona.role}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-[#7B8CA3] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Post Type Selector (Clean Pill Toggles) */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1.5">
              Select Format
            </label>
            <div className="flex flex-wrap gap-1.5">
              {POST_TYPES.map((type) => {
                const Icon = type.icon;
                const isSelected = postType === type.id;
                const isAllowed = !allowedTypes || allowedTypes.includes(type.id);
                return (
                  <button
                    key={type.id}
                    type="button"
                    disabled={isEditingDraft || !isAllowed}
                    title={isAllowed ? undefined : 'Not allowed in the selected space'}
                    onClick={() => setPostType(type.id)}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                      isSelected
                        ? 'bg-[#0F1B2D] text-white shadow-xs'
                        : 'border border-[#E5E1D8] bg-[#FAF8F4] text-[#5A6E85] hover:bg-white hover:text-[#0F1B2D]'
                    } ${isAllowed ? '' : 'opacity-40 cursor-not-allowed'}`}
                  >
                    <Icon size={13} className={isSelected ? 'text-[#B8955A]' : type.color} />
                    <span>{type.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Target Space */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1.5">
              Post In Space
            </label>
            <select
              value={effectiveSpaceId}
              disabled={isEditingDraft || spaces.length === 0}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedSpaceId(nextId);
                const next = spaces.find((s) => s.id === nextId);
                if (next?.allowedPostTypes && !next.allowedPostTypes.includes(postType)) {
                  setPostType(next.allowedPostTypes[0] || 'Question');
                }
                if (!next?.anonymousAllowed) setIsAnonymous(false);
              }}
              className="w-full rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#0F1B2D] focus:border-[#0F1B2D] focus:bg-white focus:outline-none disabled:opacity-60 transition"
            >
              {spaces.length === 0 ? (
                <option value="">
                  {initialDraft?.spaceName
                    ? `#${initialDraft.spaceName}`
                    : 'No spaces available'}
                </option>
              ) : (
                spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    #{s.name} ({s.category})
                  </option>
                ))
              )}
            </select>
            {fieldErrors.space_id && (
              <p className="mt-1 text-[11px] text-red-700">{fieldErrors.space_id}</p>
            )}
          </div>

          {/* Title Input */}
          <div>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={currentPlaceholder.title}
              className="w-full rounded-lg border border-[#E5E1D8] px-3.5 py-2.5 text-xs font-semibold text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none transition"
            />
            {fieldErrors.title && (
              <p className="mt-1 text-[11px] text-red-700">{fieldErrors.title}</p>
            )}
          </div>

          {/* Content Textarea */}
          <div>
            <textarea
              required
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={currentPlaceholder.content}
              className="w-full rounded-lg border border-[#E5E1D8] px-3.5 py-2.5 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none transition leading-relaxed"
            />
            {fieldErrors.content && (
              <p className="mt-1 text-[11px] text-red-700">{fieldErrors.content}</p>
            )}
          </div>

          {/* Interactive Poll Builder (If Poll selected) */}
          {!isEditingDraft && postType === 'Poll' && (
            <div className="space-y-2 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="font-semibold text-[#0F1B2D]">Poll Options (2 to 6)</span>
                {pollOptions.length < 6 && (
                  <button
                    type="button"
                    onClick={handleAddPollOption}
                    className="flex items-center gap-1 text-[11px] font-semibold text-[#B8955A] hover:underline"
                  >
                    <Plus size={12} /> Add option
                  </button>
                )}
              </div>
              {pollOptions.map((opt, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    placeholder={`Option ${i + 1}`}
                    value={opt}
                    onChange={(e) => handlePollOptionChange(i, e.target.value)}
                    className="flex-1 rounded-md border border-[#E5E1D8] bg-white px-2.5 py-1.5 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
                  />
                  {pollOptions.length > 2 && (
                    <button
                      type="button"
                      onClick={() => handleRemovePollOption(i)}
                      className="text-[#7B8CA3] hover:text-red-600 p-1 transition"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
              {fieldErrors.poll && (
                <p className="text-[11px] text-red-700">{fieldErrors.poll}</p>
              )}
            </div>
          )}

          {/* Tags Input */}
          <div>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder={`Tags (comma separated): ${currentPlaceholder.tagHint}`}
              className="w-full rounded-lg border border-[#E5E1D8] bg-white px-3.5 py-2 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none transition"
            />
            {fieldErrors.tags && (
              <p className="mt-1 text-[11px] text-red-700">{fieldErrors.tags}</p>
            )}
          </div>

          {/* Anonymous option (only in spaces that allow it, e.g. confidential lounges) */}
          {selectedSpace?.anonymousAllowed && (
            <label className="flex items-center gap-2 text-xs text-[#0F1B2D]">
              <input
                type="checkbox"
                checked={isAnonymous}
                onChange={(e) => setIsAnonymous(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-[#E5E1D8] accent-[#0F1B2D]"
              />
              <span>
                Post anonymously
                <span className="ml-1 text-[10px] text-[#7B8CA3]">
                  (your name is never shown with this post)
                </span>
              </span>
            </label>
          )}

          {/* Server-side rejection (validation, rate limit, duplicate, …) */}
          {serverError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-800">
              {serverError}
            </div>
          )}

          {/* Subtle Compliance Warning if issue detected */}
          {complianceIssues.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
              {complianceIssues.map((issue, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <AlertTriangle
                    size={14}
                    className={`shrink-0 ${
                      issue.severity === 'critical' ? 'text-red-600' : 'text-amber-600'
                    }`}
                  />
                  <p className="text-[11px] leading-tight">
                    <strong className="font-semibold">{issue.title}:</strong> {issue.guidance}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#F2EFE9] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#E5E1D8] px-3.5 py-2 text-xs font-semibold text-[#5A6E85] hover:bg-[#FAF8F4] transition"
            >
              Cancel
            </button>
            {!isPublishedEdit && (
              <button
                type="button"
                disabled={!effectiveSpaceId || !title.trim() || !content.trim() || submitting}
                onClick={() => submitPost(true)}
                className="rounded-lg border border-[#0F1B2D] px-4 py-2 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] disabled:opacity-40 transition"
              >
                {submitting && submittingDraft ? 'Saving…' : 'Save Draft'}
              </button>
            )}
            <button
              type="submit"
              disabled={!effectiveSpaceId || hasCriticalIssue || !title.trim() || !content.trim() || submitting}
              className="rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] disabled:opacity-40 transition shadow-sm"
            >
              {isPublishedEdit
                ? submitting
                  ? 'Saving…'
                  : 'Save Changes'
                : submitting && !submittingDraft
                  ? 'Publishing…'
                  : 'Publish Post'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
