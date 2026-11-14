import { Box, Image } from '@mantine/core';

import {
  PauseAnimationButton,
  type PausableImage,
} from '../../image/pausable-image.tsx';

/**
 * The record's picture, with a button that pauses it where it's an animation, as in the Image
 * widget. The card keeps `image` itself, so that a pause outlasts a row with no picture.
 */
export function CardImage({
  image,
  alt,
}: {
  image: PausableImage;
  alt: string;
}) {
  return (
    <Box pos="relative">
      <Image
        src={image.shown}
        alt={alt}
        mah={160}
        fit="contain"
        style={image.hidden ? { opacity: 0 } : undefined}
      />
      {image.animated && <PauseAnimationButton image={image} />}
    </Box>
  );
}
