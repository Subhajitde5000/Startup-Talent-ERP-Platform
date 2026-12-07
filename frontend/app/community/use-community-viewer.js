'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { errorMessage, initials } from './community-format';

/**
 * The signed-in member as the community sees them (`GET /community/me`),
 * plus the role they are posting as. The role defaults to `preferredRole`
 * (the role page they are on) when they hold it, else their primary role.
 */
export function useCommunityViewer(preferredRole = null) {
  const [card, setCard] = useState(null);
  const [viewerError, setViewerError] = useState('');
  const [chosenRole, setChosenRole] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setViewerError('');
    api.community
      .me(ctrl.signal)
      .then(setCard)
      .catch((err) => {
        if (!ctrl.signal.aborted) setViewerError(errorMessage(err, 'Could not load your profile.'));
      });
    return () => ctrl.abort();
  }, [reloadKey]);

  /** Refresh the counts quietly (after an accepted answer or a delete). */
  const bumpViewer = useCallback(() => {
    api.community.me().then(setCard).catch(() => {});
  }, []);

  const reloadViewer = useCallback(() => {
    setCard(null);
    setReloadKey((k) => k + 1);
  }, []);

  const setActiveRole = useCallback(
    (role) => {
      if (card && card.roles.includes(role)) setChosenRole(role);
    },
    [card]
  );

  let viewer = null;
  if (card) {
    const roles = card.roles;
    const activeRole =
      (chosenRole && roles.includes(chosenRole) && chosenRole) ||
      (preferredRole && roles.includes(preferredRole) && preferredRole) ||
      roles[0] ||
      null;
    viewer = {
      id: card.user.id,
      name: card.user.display_name,
      avatar: initials(card.user),
      headline: card.user.headline,
      verified: card.user.verified,
      roles,
      activeRole,
      emailVerified: card.email_verified,
      helpfulVotes: card.helpful_votes_received,
      acceptedAnswers: card.accepted_answers,
    };
  }

  return { viewer, viewerError, reloadViewer, setActiveRole, bumpViewer };
}
