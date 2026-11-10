import { Container } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * The frame of a page that shows in place of one that can't: not found, failed, or refused. Its
 * content starts a tenth of the way down and is centred across.
 *
 * The app's page never scrolls, since the app scrolls inside its own panes, so the frame scrolls
 * itself when its content is taller than the space it has, as on a phone held sideways or at 400%
 * zoom, where the buttons at its end would otherwise fall below the window, out of reach. It takes
 * the height of the pane it shows in, and at most the window's, where nothing above gives it one.
 */
export default function UtilityPage({
  children,
  'data-testid': testId,
}: {
  children: ReactNode;
  'data-testid'?: string;
}) {
  return (
    <Container
      style={{
        display: 'flex',
        justifyContent: 'center',
        paddingTop: '10%',
        height: '100%',
        maxHeight: '100vh',
        overflowY: 'auto',
      }}
      data-testid={testId}
    >
      {children}
    </Container>
  );
}
