import { Suspense } from 'react';
import StartupOffersPage from './offers-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupOffersPage />
    </Suspense>
  );
}
