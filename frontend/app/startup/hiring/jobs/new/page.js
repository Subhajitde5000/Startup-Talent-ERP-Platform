import { Suspense } from 'react';
import StartupJobEditorPage from './job-editor-page';
import Loading from './loading';

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <StartupJobEditorPage />
    </Suspense>
  );
}
