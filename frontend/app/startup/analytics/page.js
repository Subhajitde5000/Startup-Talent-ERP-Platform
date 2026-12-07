import { Suspense } from 'react';
import AnalyticsPage from './analytics-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <AnalyticsPage />
    </Suspense>
  );
}
