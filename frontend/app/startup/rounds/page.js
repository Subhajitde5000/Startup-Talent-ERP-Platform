import { Suspense } from 'react';
import StartupRoundsPage from './rounds-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupRoundsPage />
    </Suspense>
  );
}
