import { AppShell } from '@/components/ui/index';
import { CommunityHubSkeleton } from '@/components/ui/CommunityHub';

export default function Loading() {
  return (
    <AppShell role="jobseeker">
      <CommunityHubSkeleton />
    </AppShell>
  );
}
