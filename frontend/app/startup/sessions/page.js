import { Suspense } from 'react';
import StartupSessionsPage from './sessions-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupSessionsPage />
    </Suspense>
  );
}
