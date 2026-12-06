'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  AlertTriangle,
  HelpCircle,
  MessageSquare,
  Sparkles,
  UserPlus,
  BookOpen,
  Vote,
  Plus,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api/client';
import { FieldError } from '@/components/async-state';
import { errorMessage, scanGuidance } from '../community-config';

// API post types (D4: Milestone is `showcase`); a space lists the ones it
// accepts. Announcements are for space staff and AMAs come in Step 10i, so
// neither is offered here.
const POST_TYPES = [
  { id: 'question', label: 'Question', icon: HelpCircle, color: 'text-amber-600' },
  { id: 'discussion', label: 'Discussion', icon: MessageSquare, color: 'text-indigo-600' },
  { id: 'poll', label: 'Poll', icon: Vote, color: 'text-rose-600' },
  { id: 'showcase', label: 'Milestone', icon: Sparkles, color: 'text-purple-600' },
  { id: 'looking_for', label: 'Looking For', icon: UserPlus, color: 'text-blue-600' },
  { id: 'resource', label: 'Resource', icon: BookOpen, color: 'text-emerald-600' },
];
const FIELDS = ['space_id', 'post_type', 'title', 'content', 'tags', 'is_anonymous', 'author_role', 'poll'];
const POLL_MIN = 2;
const POLL_MAX = 6;
const SCAN_DELAY_MS = 700;

/** 422 details -> {field: message}; tag / option errors point at an index, so match by name. */
function postFieldErrors(err) {
  const out = {};
  if (err && Array.isArray(err.details)) {
    for (const d of err.details) {
      const field = (Array.isArray(d.loc) ? d.loc : []).find((part) => FIELDS.includes(part));
      if (field && !out[field]) out[field] = d.msg || 'Invalid value.';
    }
  }
  return out;
}

/**
 * The server's content scan on the draft (10g), debounced. It stores
 * nothing; the same check runs again when the post is published.
 */
function useDraftScan(title, content) {
  const [scan, setScan] = useState({ status: 'idle', result: null });
  useEffect(() => {
    const text = content.trim();
    if (!text) {
      setScan({ status: 'idle', result: null });
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.community
        .scan({ title: title.trim() || null, content: text }, controller.signal)
        .then((result) => setScan({ status: 'ready', result }))
        .catch(() => {
          // Rate limited or offline: the server still checks on publish.
          if (!controller.signal.aborted) setScan({ status: 'error', result: null });
        });
    }, SCAN_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [title, content]);
  return scan;
}

export default function ComposeModal({
  viewer,
  postAs,
  spaces,
  defaultSpaceSlug = 'all',
  initialPostType = 'question',
  onClose,
  onSubmit,
}) {
  // Only spaces the API says this member can post in (D2: no join needed).
  const postable = useMemo(() => spaces.filter((s) => s.can_post && !s.is_archived), [spaces]);
  const [selectedSpaceId, setSelectedSpaceId] = useState(
    () => (postable.find((s) => s.slug === defaultSpaceSlug) || postable[0])?.id || '',
  );
  const space = postable.find((s) => s.id === selectedSpaceId) || null;
  const allowedTypes = POST_TYPES.filter((t) => !space || space.allowed_post_types.includes(t.id));
  const [chosenType, setChosenType] = useState(initialPostType);
  const postType = allowedTypes.some((t) => t.id === chosenType) ? chosenType : allowedTypes[0]?.id || chosenType;
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');

  // Contextual placeholders based on post type
  const placeholders = {
    question: {
      title: 'What is your core question or roadblock?',
      content: 'Provide context, what you have already tried, and exact details...',
      tagHint: 'e.g. GST, SaaS, Export, Stripe',
    },
    discussion: {
      title: 'Topic or idea for discussion...',
      content: 'Share your perspective, trade-offs, benchmarks, or thesis...',
      tagHint: 'e.g. NextJS, Architecture, Scaling',
    },
    showcase: {
      title: 'What milestone or traction did your team achieve?',
      content: 'Share key metrics, timeline, and 2-3 lessons for other founders...',
      tagHint: 'e.g. Milestone, Traction, Growth, Pilots',
    },
    looking_for: {
      title: 'Who or what are you looking for?',
      content: 'Describe the role, tech stack, equity/compensation, and problem space...',
      tagHint: 'e.g. Hiring, CoFounder, FullStack',
    },
    resource: {
      title: 'Title of playbook, guide, or framework...',
      content: 'Provide the step-by-step summary, checklist, or guide...',
      tagHint: 'e.g. Playbook, Compliance, DPIIT, Legal',
    },
    poll: {
      title: 'What do you want the community to weigh in on?',
      content: 'Add context so people can pick the option that fits...',
      tagHint: 'e.g. Payments, Hiring, Tooling',
    },
  };

  const currentPlaceholder = placeholders[postType] || placeholders.question;

  // The server's content scan on the draft (10g): block disables Publish.
  const scan = useDraftScan(title, content);
  const scanIssues = scan.status === 'ready' ? scan.result.issues : [];
  const hasCriticalIssue = scan.status === 'ready' && scan.result.verdict === 'block';
  const willBeFlagged = scan.status === 'ready' && scan.result.verdict === 'flag';

  const isPoll = postType === 'poll';
  const filledOptions = pollOptions.map((o) => o.trim()).filter(Boolean);
  const pollReady = !isPoll || filledOptions.length >= POLL_MIN;

  const handleAddPollOption = () => setPollOptions((prev) => (prev.length < POLL_MAX ? [...prev, ''] : prev));
  const handleRemovePollOption = (index) =>
    setPollOptions((prev) => (prev.length > POLL_MIN ? prev.filter((_, i) => i !== index) : prev));
  const handlePollOptionChange = (index, value) =>
    setPollOptions((prev) => prev.map((o, i) => (i === index ? value : o)));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim() || !content.trim() || !space || !pollReady) return;
    if (hasCriticalIssue || submitting) return;

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    setSubmitting(true);
    setFieldErrors({});
    setFormError('');
    try {
      await onSubmit({
        space_id: space.id,
        post_type: postType,
        title: title.trim(),
        content: content.trim(),
        tags,
        is_anonymous: space.anonymous_allowed && isAnonymous,
        ...(postAs ? { author_role: postAs } : {}),
        // Closes 7 days after posting (the server's default).
        ...(isPoll ? { poll: { options: filledOptions } } : {}),
      });
    } catch (err) {
      const fields = postFieldErrors(err);
      setFieldErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(errorMessage(err, 'Could not publish the post.'));
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F1B2D]/60 p-4 backdrop-blur-xs animate-in fade-in">
      <div className="w-full max-w-xl rounded-2xl border border-[#E5E1D8] bg-white p-5 sm:p-6 shadow-2xl">
        {/* Header: Persona info + Close button */}
        <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0F1B2D] text-xs font-bold text-white">
              {viewer.avatar}
            </div>
            <div>
              <p className="text-xs font-bold text-[#0F1B2D]">{viewer.name}</p>
              <p className="text-[10px] text-[#5A6E85]">Posting as {viewer.roleLabel}</p>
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
              {allowedTypes.map((type) => {
                const Icon = type.icon;
                const isSelected = postType === type.id;
                return (
                  <button
                    key={type.id}
                    type="button"
                    onClick={() => setChosenType(type.id)}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                      isSelected
                        ? 'bg-[#0F1B2D] text-white shadow-xs'
                        : 'border border-[#E5E1D8] bg-[#FAF8F4] text-[#5A6E85] hover:bg-white hover:text-[#0F1B2D]'
                    }`}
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
              value={selectedSpaceId}
              onChange={(e) => setSelectedSpaceId(e.target.value)}
              className="w-full rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#0F1B2D] focus:border-[#0F1B2D] focus:bg-white focus:outline-none transition"
            >
              {postable.length === 0 && <option value="">No spaces available</option>}
              {postable.map((s) => (
                <option key={s.id} value={s.id}>
                  #{s.name} ({s.kind === 'lounge' ? 'Role Lounge' : 'Open'})
                </option>
              ))}
            </select>
            <FieldError>{fieldErrors.space_id || fieldErrors.post_type || fieldErrors.author_role}</FieldError>
            {postable.length === 0 && (
              <p className="mt-1 text-[11px] text-[#5A6E85]" role="status">
                {viewer.emailVerified
                  ? 'No space accepts posts from you right now.'
                  : 'Verify your email address to post. Check your inbox for the verification link.'}
              </p>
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
              maxLength={300}
              aria-invalid={Boolean(fieldErrors.title)}
              className="w-full rounded-lg border border-[#E5E1D8] px-3.5 py-2.5 text-xs font-semibold text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none transition"
            />
            <FieldError>{fieldErrors.title}</FieldError>
          </div>

          {/* Content Textarea */}
          <div>
            <textarea
              required
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={currentPlaceholder.content}
              maxLength={10000}
              aria-invalid={Boolean(fieldErrors.content)}
              className="w-full rounded-lg border border-[#E5E1D8] px-3.5 py-2.5 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none transition leading-relaxed"
            />
            <FieldError>{fieldErrors.content}</FieldError>
          </div>

          {/* Interactive Poll Builder (If Poll selected) */}
          {isPoll && (
            <div className="space-y-2 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="font-semibold text-[#0F1B2D]">Poll Options (2 to 6)</span>
                {pollOptions.length < POLL_MAX && (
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
                    maxLength={120}
                    placeholder={`Option ${i + 1}`}
                    value={opt}
                    onChange={(e) => handlePollOptionChange(i, e.target.value)}
                    className="flex-1 rounded-md border border-[#E5E1D8] bg-white px-2.5 py-1.5 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
                  />
                  {pollOptions.length > POLL_MIN && (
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
              <p className="text-[10px] text-[#7B8CA3]">
                Votes are final and results show after voting. The poll closes 7 days after posting.
              </p>
              <FieldError>{fieldErrors.poll}</FieldError>
            </div>
          )}

          {/* Tags Input */}
          <div>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder={`Tags (comma separated, up to 5): ${currentPlaceholder.tagHint}`}
              aria-invalid={Boolean(fieldErrors.tags)}
              className="w-full rounded-lg border border-[#E5E1D8] bg-white px-3.5 py-2 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none transition"
            />
            <FieldError>{fieldErrors.tags}</FieldError>
          </div>

          {/* Anonymous posting, only where the space allows it (D3) */}
          {space?.anonymous_allowed && (
            <label className="flex items-start gap-2 text-xs text-[#0F1B2D]">
              <input
                type="checkbox"
                checked={isAnonymous}
                onChange={(e) => setIsAnonymous(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <span className="font-semibold">Post anonymously</span>
                <span className="block text-[11px] text-[#5A6E85]">
                  Your name and role are hidden from other members. You still see the post under My Posts.
                </span>
              </span>
            </label>
          )}

          {/* Subtle Compliance Warning if the server scan found something (10g) */}
          {scanIssues.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1">
              {scanIssues.map((issue, idx) => (
                <div key={`${issue.code}-${idx}`} className="flex items-center gap-2">
                  <AlertTriangle
                    size={14}
                    className={`shrink-0 ${issue.verdict === 'block' ? 'text-red-600' : 'text-amber-600'}`}
                  />
                  <p className="text-[11px] leading-tight">
                    <strong className="font-semibold">{issue.name}:</strong> {scanGuidance(issue.code)}
                  </p>
                </div>
              ))}
              <p className="text-[10px] text-amber-800">
                {hasCriticalIssue
                  ? 'This cannot be published until it is fixed.'
                  : willBeFlagged
                  ? 'You can still publish: it will be marked for Trust & Safety review.'
                  : null}
              </p>
            </div>
          )}

          {formError && (
            <div role="alert" className="rounded-lg border border-[#F1C6C1] bg-[#FEF3F2] p-2.5 text-[11px] text-[#B42318]">
              {formError}
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2 border-t border-[#F2EFE9] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#E5E1D8] px-3.5 py-2 text-xs font-semibold text-[#5A6E85] hover:bg-[#FAF8F4] transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={hasCriticalIssue || !title.trim() || !content.trim() || !space || !pollReady || submitting}
              className="rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] disabled:opacity-40 transition shadow-sm"
            >
              {submitting ? 'Publishing…' : 'Publish Post'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
