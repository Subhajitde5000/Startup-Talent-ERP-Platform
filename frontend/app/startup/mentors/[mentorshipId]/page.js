import MentorshipWorkspacePage from './mentorship-workspace-page';

export default async function Page({ params }) {
  const p = await params;
  return <MentorshipWorkspacePage mentorshipId={p.mentorshipId} />;
}
