// Add a source's first step: the place, from a dropdown of those the backend can add from, what
// that place is for, and what it asks for to say where the source is in it. Each place's inputs
// remount when another place is picked, so none keeps what was typed for the one before.
import { Select, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { CloudSourceTab } from '../CloudSourceTab.tsx';
import { FolderSourceTab } from '../FolderSourceTab.tsx';
import { GitSourceTab } from '../GitSourceTab.tsx';
import { ServerSourceTab } from '../ServerSourceTab.tsx';
import {
  placeText,
  type SourcePlace,
  type SourcePlaceProps,
} from '../source-places.ts';

export function PlaceStep({
  places,
  place,
  onPick,
  ...props
}: SourcePlaceProps & {
  places: readonly SourcePlace[];
  place: SourcePlace;
  onPick: (value: string) => void;
}) {
  return (
    <>
      <Select
        label={t('Location')}
        data={places.map(({ value, label }) => ({ value, label }))}
        value={place.value}
        onChange={(value) => {
          if (value === null) return;
          onPick(value);
        }}
        allowDeselect={false}
        data-testid="source-place"
      />
      <Stack gap="xs">
        <Text size="xs" c="dimmed" data-testid="source-place-text">
          {placeText(place)}
        </Text>
        <PlaceChooser key={place.value} place={place} {...props} />
      </Stack>
    </>
  );
}

/** What the place picked asks for, to say where the source is in it. */
function PlaceChooser({
  place,
  ...props
}: SourcePlaceProps & { place: SourcePlace }) {
  switch (place.kind) {
    case 'git':
      return <GitSourceTab host={place.host} {...props} />;
    case 'server':
      return <ServerSourceTab server={place.server} {...props} />;
    case 'cloud':
      return <CloudSourceTab drive={place.drive} {...props} />;
    case 'folder':
      return <FolderSourceTab {...props} />;
  }
}
