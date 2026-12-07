import { Suspense } from 'react';
import StartupEmployerPage from './employer-page-view';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupEmployerPage />
    </Suspense>
  );
}
