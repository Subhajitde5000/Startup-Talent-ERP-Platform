/**
 * Status / priority pill for tickets. Same look as StatChip, but StatChip
 * prints its colour key as the label, so this one takes the colour key and
 * the real label separately.
 */
const TONE = {
  critical: 'border-rose-200 bg-rose-50 text-rose-800',
  warn: 'border-amber-200 bg-amber-50 text-amber-800',
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  info: 'border-sky-200 bg-sky-50 text-sky-800',
  muted: 'border-[#E5E1D8] bg-[#FAF8F4] text-[#4A5568]',
};

export default function Pill({ tone = 'muted', children }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium capitalize ${TONE[tone] || TONE.muted}`}>
      {children}
    </span>
  );
}
