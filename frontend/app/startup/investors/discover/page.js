import { Suspense } from 'react';
import DiscoverInvestorsPage from './discover-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <DiscoverInvestorsPage />
    </Suspense>
  );
}
