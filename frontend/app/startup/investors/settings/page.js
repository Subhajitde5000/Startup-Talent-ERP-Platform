import { Suspense } from 'react';
import InvestorVisibilitySettingsPage from './visibility-settings-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <InvestorVisibilitySettingsPage />
    </Suspense>
  );
}
