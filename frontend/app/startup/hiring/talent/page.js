import { Suspense } from 'react';
import StartupTalentSearchPage from './talent-search-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupTalentSearchPage />
    </Suspense>
  );
}
