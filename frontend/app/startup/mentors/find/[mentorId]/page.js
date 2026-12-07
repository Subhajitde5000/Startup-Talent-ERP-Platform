import MentorDetailPage from './mentor-detail-page';

export default async function Page({ params }) {
  const p = await params;
  return <MentorDetailPage mentorId={p.mentorId} />;
}
