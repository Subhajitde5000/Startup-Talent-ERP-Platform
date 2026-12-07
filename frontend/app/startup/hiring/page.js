import { Suspense } from 'react';
import StartupHiringOverviewPage from './hiring-overview-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupHiringOverviewPage />
    </Suspense>
  );
}
