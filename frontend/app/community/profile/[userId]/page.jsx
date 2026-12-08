'use client';

// /community/profile/{userId} — any member's community profile.
import { useParams } from 'next/navigation';
import ProfileView from '../profile-view';

export default function CommunityMemberProfilePage() {
  const params = useParams();
  return <ProfileView userId={params?.userId || null} />;
}
