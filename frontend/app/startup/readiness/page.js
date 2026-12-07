import { Suspense } from 'react';
import ReadinessPage from './readiness-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <ReadinessPage />
    </Suspense>
  );
}
