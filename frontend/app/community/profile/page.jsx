// /community/profile — the signed-in member's own profile (manage
// posts, followers and following). ProfileView falls back to the
// authenticated user's id when no userId is passed.
import ProfileView from './profile-view';

export const metadata = { title: 'My community profile' };

export default function MyCommunityProfilePage() {
  return <ProfileView userId={null} />;
}
