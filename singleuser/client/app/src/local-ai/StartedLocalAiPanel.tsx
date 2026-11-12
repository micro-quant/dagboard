// Where the tab's panel of local AI apps (LocalAiPanel.tsx) goes on the app's page: nothing until they
// start on the page, as it loads or once the user turns them on in Settings → AI (started.ts), then
// the panel, whose code, with the call panel's, loads only then. Nothing shows while it loads, or if
// it can't.
import { lazy, Suspense, type ReactNode } from 'react';
import type { LocalAi } from './local-ai.ts';
import { useLocalAi } from './started.ts';

const Panel = lazy(async (): Promise<{ default: (props: { localAi: LocalAi }) => ReactNode }> => {
  try {
    const { LocalAiPanel } = await import('./LocalAiPanel.tsx');
    return { default: LocalAiPanel };
  } catch {
    return { default: () => null };
  }
});

export function StartedLocalAiPanel() {
  const started = useLocalAi();
  if (started === undefined) {
    return null;
  }
  return (
    <Suspense fallback={null}>
      <Panel localAi={started} />
    </Suspense>
  );
}
