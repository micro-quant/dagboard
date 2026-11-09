// How the form's last change went, said in the form, since ui-kit's notifications load their
// icons from Iconify. A change that went through is said in a status region that's in the form
// from the start, since a screen reader reads a region's changes, not a region that appears with
// its text: the text goes into it as the change ends, each time, since the form clears it as the
// next change starts. One that failed is an alert, which is read as it appears.
import { Box, Text } from '@mantine/core';
import type { KeyChangeOutcome } from './useKeyChange.ts';

// While it says nothing, the status takes back the space the form's Stack puts before it
const NO_SPACE = { marginTop: 'calc(var(--stack-gap, 0px) * -1)' };

export function Outcome({ outcome }: { outcome?: KeyChangeOutcome }) {
  const done = outcome !== undefined && !outcome.failed ? outcome.text : undefined;
  return (
    <>
      <Box role="status" style={done === undefined ? NO_SPACE : undefined} data-testid="ai-outcome">
        {done !== undefined && (
          <Text size="sm" c="dimmed">
            {done}
          </Text>
        )}
      </Box>
      {outcome?.failed && (
        <Text size="sm" c="red" role="alert">
          {outcome.text}
        </Text>
      )}
    </>
  );
}
