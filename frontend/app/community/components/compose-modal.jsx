'use client';

import React, { useEffect, useState } from 'react';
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
import { usePathname, useRouter } from 'next/navigation';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { setPendingEmail } from '@/lib/signup-draft';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { errorMessage, parseTags, roleLabel, tagsError } from '../community-format';

// The compose labels and their API `post_type`. Poll shows only in spaces
// that allow polls (10f).
const POST_TYPES = [
  { id: 'Question', type: 'question', icon: HelpCircle, color: 'text-amber-600' },
  { id: 'Discussion', type: 'discussion', icon: MessageSquare, color: 'text-indigo-600' },
  { id: 'Poll', type: 'poll', icon: Vote, color: 'text-rose-600' },
  { id: 'Milestone', type: 'showcase', icon: Sparkles, color: 'text-purple-600' },
  { id: 'Looking for', type: 'looking_for', icon: UserPlus, color: 'text-blue-600' },
  { id: 'Resource', type: 'resource', icon: BookOpen, color: 'text-emerald-600' },
];

const PLACEHOLDERS = {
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

const POLL_MIN = 2;
const POLL_MAX = 6;
const SCAN_DELAY_MS = 700;
// The server's TITLE_MIN (schemas/community.py).
const TITLE_MIN = 3;

/**
 * The checks the server makes anyway, run before the request so the error
 * shows on the field at once. The texts match the server's 422 messages.
 */
function validateDraft({ title, tagsInput, isPoll, pollOptions }) {
  const fields = {};
  const polls = { list: '', byIndex: {} };
  if (title.trim().length < TITLE_MIN) fields.title = `Title must be at least ${TITLE_MIN} characters.`;
  const tagProblem = tagsError(tagsInput);
  if (tagProblem) fields.tags = tagProblem;
  if (isPoll) {
    // Duplicates compare like the server does: trimmed, case-insensitive.
    const seen = new Map();
    pollOptions.forEach((raw, i) => {
      const label = raw.trim().toLowerCase();
      if (!label) return;
      if (seen.has(label)) polls.byIndex[i] = 'options must be different from each other';
      else seen.set(label, i);
    });
  }
  const ok = Object.keys(fields).length === 0 && Object.keys(polls.byIndex).length === 0;
  return { ok, fields, polls };
}

/** The poll_options errors: one for the list, or per option (loc [..., 'poll_options', i]). */
function pollErrorsFrom(err) {
  const out = { list: '', byIndex: {} };
  if (!err || !Array.isArray(err.details)) return out;
  for (const d of err.details) {
    const loc = Array.isArray(d.loc) ? d.loc : [];
    const at = loc.indexOf('poll_options');
    if (at === -1) continue;
    const index = loc[at + 1];
    const msg = String(d.msg || 'Check the poll options.').replace(/^Value error, /, '');
    if (typeof index === 'number') out.byIndex[index] = out.byIndex[index] || msg;
    else if (!out.list) out.list = msg;
  }
  return out;
}

/**
 * The server-side rule check for the text being written (10g), debounced.
 * Returns the last result or null; a failed check shows nothing (the server
 * checks again on publish).
 */
function useScan({ title, content, pollOptions }) {
  const [result, setResult] = useState(null);
  const optionsKey = (pollOptions || []).join('\u0000');

  useEffect(() => {
    if (!content.trim()) {
      setResult(null);
      return undefined;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const body = { kind: 'post', title: title.trim() || null, content };
      const options = (pollOptions || []).map((o) => o.trim()).filter(Boolean);
      if (options.length) body.poll_options = options;
      api.community
        .scan(body, ctrl.signal)
        .then(setResult)
        .catch(() => {
          if (!ctrl.signal.aborted) setResult(null);
        });
    }, SCAN_DELAY_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
    // optionsKey stands in for pollOptions (a new array on every render)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, optionsKey]);

  return result;
}

/**
 * Create a post (10b) or edit one (`editPost`: only title, content and tags
 * can change). `onSubmit` rejects with the ApiError so a 422 lands on its
 * field and any other error shows above the buttons. A poll (10f) adds 2-6
 * options; the scan panel (10g) shows what the community rules will say.
 */
export default function ComposeModal({
  viewer,
  spaces,
  initialPostType = 'Question',
  initialSpaceSlug = 'all',
  editPost = null,
  onClose,
  onSubmit,
}) {
  const isEdit = Boolean(editPost);
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const startSpace =
    spaces.find((s) => s.slug === initialSpaceSlug) || spaces[0] || null;
  const startLabel =
    POST_TYPES.find((t) => t.id === initialPostType) ? initialPostType : 'Question';

  const [spaceId, setSpaceId] = useState(startSpace?.id || '');
  const [postType, setPostType] = useState(startLabel);
  const [title, setTitle] = useState(editPost?.title || '');
  const [content, setContent] = useState(editPost?.content || '');
  const [tagsInput, setTagsInput] = useState((editPost?.tags || []).join(', '));
  const [anonymous, setAnonymous] = useState(false);
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [pollErrors, setPollErrors] = useState({ list: '', byIndex: {} });
  const [formError, setFormError] = useState('');

  const space = spaces.find((s) => s.id === spaceId) || null;
  const allowedTypes = space?.allowed_post_types || null;
  // Polls only where the space allows them; the rest keep the old fallback.
  const visibleTypes = POST_TYPES.filter((t) =>
    allowedTypes ? allowedTypes.includes(t.type) : t.type !== 'poll'
  );
  // The chosen format, or the space's first one when the space does not allow
  // it (e.g. Question in #wins-milestones). The choice itself is kept, so
  // going back to a space that allows it selects it again.
  const selectedType = visibleTypes.find((t) => t.id === postType) || visibleTypes[0] || null;
  const formatLabel = selectedType?.id || postType;
  const isPoll = !isEdit && selectedType?.type === 'poll';
  const currentPlaceholder =
    PLACEHOLDERS[isEdit && editPost?.post_type === 'poll' ? 'Poll' : formatLabel] || PLACEHOLDERS.Question;
  // The server refuses a new question once a poll has votes (409 POLL_HAS_VOTES).
  const titleLocked = isEdit && editPost?.post_type === 'poll' && (editPost?.poll?.total_votes || 0) > 0;

  const scan = useScan({ title, content, pollOptions: isPoll ? pollOptions : null });
  const scanMatches = scan?.matches || [];
  const blocked = scan?.verdict === 'block';
  const filledOptions = pollOptions.map((o) => o.trim()).filter(Boolean);

  const handleAddPollOption = () => {
    if (pollOptions.length < POLL_MAX) setPollOptions([...pollOptions, '']);
  };

  const handleRemovePollOption = (idx) => {
    if (pollOptions.length > POLL_MIN) setPollOptions(pollOptions.filter((_, i) => i !== idx));
  };

  const handlePollOptionChange = (idx, value) => {
    const updated = [...pollOptions];
    updated[idx] = value;
    setPollOptions(updated);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim() || !content.trim() || submitting || blocked) return;
    setFormError('');
    const check = validateDraft({ title, tagsInput, isPoll, pollOptions });
    setFieldErrors(check.fields);
    setPollErrors(check.polls);
    if (!check.ok) return;
    setSubmitting(true);

    const tags = parseTags(tagsInput);
    let payload;
    if (isEdit) {
      payload = titleLocked ? { content, tags } : { title, content, tags };
    } else {
      const typeId = selectedType?.type || 'question';
      payload = {
        space_id: spaceId,
        post_type: typeId,
        title,
        content,
        tags,
        is_anonymous: Boolean(space?.anonymous_allowed && anonymous),
      };
      if (typeId === 'poll') payload.poll_options = filledOptions;
      // In a role lounge the server picks the role the lounge accepts.
      if (space?.kind === 'open' && viewer.activeRole) payload.author_role = viewer.activeRole;
    }

    try {
      await onSubmit(payload);
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      const polls = pollErrorsFrom(err);
      setFieldErrors(fields);
      setPollErrors(polls);
      const shown =
        ['title', 'content', 'tags', 'space_id', 'post_type'].some((k) => fields[k]) ||
        Boolean(polls.list) ||
        Object.keys(polls.byIndex).length > 0;
      if (!shown) setFormError(errorMessage(err, 'Could not save the post.'));
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F1B2D]/60 p-4 backdrop-blur-xs animate-in fade-in">
      <div className="w-full max-w-xl rounded-2xl border border-[#E5E1D8] bg-white p-5 sm:p-6 shadow-2xl">
        {/* Header: author info + Close button */}
        <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0F1B2D] text-xs font-bold text-white">
              {anonymous && space?.anonymous_allowed ? '?' : viewer.avatar}
            </div>
            <div>
              <p className="text-xs font-bold text-[#0F1B2D]">
                {anonymous && space?.anonymous_allowed ? 'Anonymous member' : viewer.name}
              </p>
              <p className="text-[10px] text-[#5A6E85]">
                {isEdit ? 'Editing your post' : roleLabel(viewer.activeRole)}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-[#7B8CA3] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
          {!isEdit && (
            <>
              {/* Post Type Selector (Clean Pill Toggles) */}
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1.5">
                  Select Format
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {visibleTypes.map((type) => {
                    const Icon = type.icon;
                    const isSelected = formatLabel === type.id;
                    return (
                      <button
                        key={type.id}
                        type="button"
                        onClick={() => setPostType(type.id)}
                        className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                          isSelected
                            ? 'bg-[#0F1B2D] text-white shadow-xs'
                            : 'border border-[#E5E1D8] bg-[#FAF8F4] text-[#5A6E85] hover:bg-white hover:text-[#0F1B2D]'
                        }`}
                      >
                        <Icon size={13} className={isSelected ? 'text-[#B8955A]' : type.color} />
                        <span>{type.id}</span>
                      </button>
                    );
                  })}
                </div>
                <FieldError>{fieldErrors.post_type}</FieldError>
              </div>

              {/* Target Space */}
              <div>
                <label
                  htmlFor="compose-space"
                  className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1.5"
                >
                  Post In Space
                </label>
                {spaces.length === 0 ? (
                  <p className="text-xs text-[#5A6E85]">
                    {viewer.emailVerified ? (
                      'There is no space you can post in right now.'
                    ) : (
                      <>
                        Verify your email address to start posting.{' '}
                        {user?.email && (
                          <button
                            type="button"
                            onClick={() => {
                              setPendingEmail(user.email);
                              router.push(`/verify-email?next=${encodeURIComponent(pathname || '/')}`);
                            }}
                            className="font-semibold text-[#B8955A] hover:underline"
                          >
                            Verify now
                          </button>
                        )}
                      </>
                    )}
                  </p>
                ) : (
                  <select
                    id="compose-space"
                    value={spaceId}
                    onChange={(e) => {
                      setSpaceId(e.target.value);
                      setAnonymous(false);
                    }}
                    className="w-full rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2 text-xs font-medium text-[#0F1B2D] focus:border-[#0F1B2D] focus:bg-white focus:outline-none transition"
                  >
                    {spaces.map((s) => (
                      <option key={s.id} value={s.id}>
                        #{s.name} ({s.kind === 'lounge' ? 'Role lounge' : 'Open space'})
                      </option>
                    ))}
                  </select>
                )}
                <FieldError>{fieldErrors.space_id}</FieldError>
              </div>
            </>
          )}

          {/* Title Input */}
          <div>
            <input
              type="text"
              required
              minLength={TITLE_MIN}
              maxLength={300}
              readOnly={titleLocked}
              aria-label="Title"
              aria-invalid={Boolean(fieldErrors.title)}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={currentPlaceholder.title}
              className={`w-full rounded-lg border border-[#E5E1D8] px-3.5 py-2.5 text-xs font-semibold text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none transition ${
                titleLocked ? 'bg-[#FAF8F4] text-[#5A6E85] cursor-not-allowed' : ''
              }`}
            />
            {titleLocked && (
              <p className="mt-1 text-[10px] text-[#7B8CA3]">
                The question cannot change once the poll has votes.
              </p>
            )}
            <FieldError>{fieldErrors.title}</FieldError>
          </div>

          {/* Content Textarea */}
          <div>
            <textarea
              required
              rows={4}
              maxLength={10000}
              aria-label="Details"
              aria-invalid={Boolean(fieldErrors.content)}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={currentPlaceholder.content}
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
                <div key={i}>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      required
                      maxLength={120}
                      aria-label={`Option ${i + 1}`}
                      aria-invalid={Boolean(pollErrors.byIndex[i])}
                      placeholder={`Option ${i + 1}`}
                      value={opt}
                      onChange={(e) => handlePollOptionChange(i, e.target.value)}
                      className="flex-1 rounded-md border border-[#E5E1D8] bg-white px-2.5 py-1.5 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
                    />
                    {pollOptions.length > POLL_MIN && (
                      <button
                        type="button"
                        onClick={() => handleRemovePollOption(i)}
                        aria-label={`Remove option ${i + 1}`}
                        className="text-[#7B8CA3] hover:text-red-600 p-1 transition"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                  <FieldError>{pollErrors.byIndex[i]}</FieldError>
                </div>
              ))}
              <FieldError>{pollErrors.list}</FieldError>
            </div>
          )}

          {/* Tags Input */}
          <div>
            <input
              type="text"
              aria-label="Tags"
              aria-invalid={Boolean(fieldErrors.tags)}
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder={`Tags (comma separated, up to 5): ${currentPlaceholder.tagHint}`}
              className="w-full rounded-lg border border-[#E5E1D8] bg-white px-3.5 py-2 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none transition"
            />
            <FieldError>{fieldErrors.tags}</FieldError>
          </div>

          {/* Anonymous option, only where the space allows it */}
          {!isEdit && space?.anonymous_allowed && (
            <label className="flex items-center gap-2 text-xs text-[#5A6E85]">
              <input
                type="checkbox"
                checked={anonymous}
                onChange={(e) => setAnonymous(e.target.checked)}
                className="rounded border-[#E5E1D8]"
              />
              Post anonymously (your name is hidden from other members)
            </label>
          )}

          {/* Community rules check (server-side scan) */}
          {scanMatches.length > 0 && (
            <div
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1"
            >
              {scanMatches.map((issue, idx) => (
                <div key={`${issue.name}-${idx}`} className="flex items-center gap-2">
                  <AlertTriangle
                    size={14}
                    className={`shrink-0 ${issue.verdict === 'block' ? 'text-red-600' : 'text-amber-600'}`}
                  />
                  <p className="text-[11px] leading-tight">
                    <strong className="font-semibold">{issue.name}:</strong>{' '}
                    {issue.guidance ||
                      (issue.verdict === 'block'
                        ? 'This cannot be published. Please edit it.'
                        : 'This will be published and held for moderator review.')}
                  </p>
                </div>
              ))}
            </div>
          )}

          {formError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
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
              disabled={
                submitting ||
                blocked ||
                !title.trim() ||
                !content.trim() ||
                (!isEdit && !space) ||
                (isPoll && filledOptions.length < POLL_MIN)
              }
              className="rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] disabled:opacity-40 transition shadow-sm"
            >
              {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Publish Post'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
