import { Suspense } from 'react';
import StartupInterviewsPage from './interviews-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupInterviewsPage />
    </Suspense>
  );
}
