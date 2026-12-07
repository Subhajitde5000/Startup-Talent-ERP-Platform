import { Suspense } from 'react';
import StartupMeetingsPage from './meetings-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupMeetingsPage />
    </Suspense>
  );
}
