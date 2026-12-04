import { Suspense } from 'react';
import InvestorsHubPage from './investors-hub-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <InvestorsHubPage />
    </Suspense>
  );
}
