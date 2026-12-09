/**
 * Step 10j/10k: tiny shared presenter helpers for the event pages
 * (mentor + investor). Pure formatting over real API fields — nothing
 * here invents data.
 */

export function formatEventWhen(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

const FORMAT_LABELS = {
  virtual: 'Online',
  in_person: 'In person',
  hybrid: 'Hybrid',
};

export function formatLabel(format) {
  return FORMAT_LABELS[format] || format || '';
}

const ACCESS_LABELS = {
  open: { tag: 'Open', disabled: '', hint: '' },
  invite: {
    tag: 'Invite only',
    disabled: 'Invite only',
    hint: 'Registration for invite-only events is not open yet.',
  },
  paid: {
    tag: 'Paid',
    disabled: 'Not bookable yet',
    hint: 'Paid events become bookable when billing launches.',
  },
  members: {
    tag: 'Members',
    disabled: 'Members only',
    hint: 'Open to members of the host organization.',
  },
};

export function accessLabel(access) {
  return ACCESS_LABELS[access] || { tag: access || '', disabled: '', hint: '' };
}

/** Badge text when the caller already has an active registration. */
export function registrationBadge(event) {
  if (event.is_host) return 'You host this event';
  if (event.my_registration === 'registered' || event.my_registration === 'attended') {
    return 'Registered ✓';
  }
  if (event.my_registration === 'waitlisted') return 'Waitlisted';
  return null;
}

export function registerButtonLabel(event) {
  if (event.capacity != null && event.capacity - event.attendee_count <= 0) {
    return 'Join waitlist';
  }
  return 'Register';
}
