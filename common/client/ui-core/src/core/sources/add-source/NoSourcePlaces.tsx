// What Add a source shows in place of its steps where the backend can add a source from no place.
import { Text } from '@mantine/core';
import type { AddSourceRequest } from '@microquant/contracts/sources';

import { noPlacesText } from './add-source.ts';

export function NoSourcePlaces(props: {
  reading: boolean;
  kinds: readonly AddSourceRequest['kind'][];
  canPickFolder: boolean;
}) {
  return (
    <Text size="sm" data-testid="no-source-kinds">
      {noPlacesText(props)}
    </Text>
  );
}
