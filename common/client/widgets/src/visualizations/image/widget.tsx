import type { CSSProperties } from 'react';
import { useState } from 'react';
import { Box, Center, Image, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import type { ImageVizWidgetProps } from './config.ts';
import { PauseAnimationButton, usePausableImage } from './pausable-image.tsx';

export default function ImageWidget({
  label,
  inputs: { '': anybytes },
  settings: {
    'Image Fit': objectFit,
    'Image Height': height,
    'Image Width': width,
  },
}: ImageVizWidgetProps) {
  const src = anybytes
    ? `data:${anybytes.typeRef};base64,${anybytes.value}`
    : undefined;
  // The source that didn't load, so a new value tries again
  const [failedSrc, setFailedSrc] = useState<string>();
  // An animation can be paused, as one that plays for as long as the dagboard is open must be
  const image = usePausableImage(src, anybytes?.value);

  return (
    <Box pos="relative" w="100%" h="100%">
      <Center w="100%" h="100%">
        {src !== undefined && failedSrc === src ? (
          <Text c="dimmed" size="sm" ta="center">
            {t("Couldn't load the image")}
          </Text>
        ) : (
          <Image
            src={image.shown}
            h={height!}
            w={width!}
            fit={objectFit! as CSSProperties['objectFit']}
            // What a screen reader says for the picture: its label, or a neutral word
            alt={label?.trim() || t('Image')}
            onError={() => setFailedSrc(src)}
            radius="md"
            style={image.hidden ? { opacity: 0 } : undefined}
          />
        )}
      </Center>
      {image.animated && failedSrc !== src && (
        <PauseAnimationButton image={image} />
      )}
    </Box>
  );
}
