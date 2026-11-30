export function initialsFromName(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return 'M';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatHourlyFee(fee, currency = 'INR') {
  if (fee == null || fee === '') return 'Not set';
  const num = Number(fee);
  if (!Number.isFinite(num)) return 'Not set';
  if (num === 0) return 'Pro-Bono';
  if (currency === 'INR') return `₹${num.toLocaleString('en-IN')}`;
  return `${currency} ${num.toLocaleString('en-US')}`;
}

export function formatMemberSince(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

export function mapMentorProfile(user, mentor) {
  const currency = mentor?.currency || 'INR';
  return {
    name: user?.display_name || 'Mentor',
    handle: user?.handle || '',
    title: mentor?.headline || user?.headline || '',
    organization: user?.prior_role || '',
    location: user?.region || '',
    email: user?.primary_email || user?.email || '',
    avatarUrl: user?.avatar_url || '',
    avatarInitials: user?.avatar_initials || initialsFromName(user?.display_name),
    verified: Boolean(mentor?.is_verified || user?.verification === 'verified'),
    memberSince: formatMemberSince(user?.created_at),
    bio: mentor?.bio || user?.bio || '',
    education: user?.education || '',
    yearsExperience: mentor?.years_experience ?? null,
    expertise: Array.isArray(mentor?.expertise) ? mentor.expertise : [],
    sectors: Array.isArray(mentor?.sectors) ? mentor.sectors : [],
    languages: Array.isArray(mentor?.languages) ? mentor.languages : [],
    isAvailable: mentor ? Boolean(mentor.accepting_requests) : true,
    availabilityStatus: mentor?.cadence || '',
    maxStartups: mentor?.max_startups ?? 3,
    hourlyFeeRaw: mentor?.hourly_fee ?? null,
    currency,
    hourlyRate: formatHourlyFee(mentor?.hourly_fee, currency),
    rating: mentor?.rating ?? null,
    sessionsCompleted: mentor?.sessions_completed ?? 0,
    social: {
      linkedin: user?.linkedin_url || '',
      github: user?.github_url || '',
      twitter: user?.twitter_url || '',
      website: user?.website_url || '',
    },
  };
}
