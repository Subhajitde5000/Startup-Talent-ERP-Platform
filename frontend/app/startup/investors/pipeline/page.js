import { Suspense } from 'react';
import InvestorPipelinePage from './pipeline-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <InvestorPipelinePage />
    </Suspense>
  );
}
