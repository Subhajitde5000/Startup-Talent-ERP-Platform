import { Suspense } from 'react';
import InvestorDetailPage from './investor-detail-page';
import Loading from './loading';

export default async function Page({ params }) {
  const p = await params;
  return (
    <Suspense fallback={<Loading />}>
      <InvestorDetailPage investorId={p.investorId} />
    </Suspense>
  );
}
