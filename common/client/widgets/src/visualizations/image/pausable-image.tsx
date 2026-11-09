import { useEffect, useMemo, useState } from 'react';
import { ActionIcon } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { isAnimatedImage } from './animated-image.ts';

/**
 * Draws the first frame of the image at `src` as a PNG `data:` URL, and gives it to `drawn`, unless
 * the browser can't draw it. Gives a function that stops it.
 */
function drawStillFrame(
  src: string,
  drawn: (still: string) => void
): () => void {
  let current = true;
  // A new image, not the one shown, so that it's drawn at its first frame
  const image = new window.Image();
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!current || !context) return;
    context.drawImage(image, 0, 0);
    try {
      drawn(canvas.toDataURL('image/png'));
    } catch {
      // A canvas the image tainted can't be read: the paused image stays hidden
    }
  };
  image.src = src;
  return () => {
    current = false;
  };
}

/**
 * A still of the image at `src`, its first frame as a PNG `data:` URL, while `wanted`: undefined
 * until it's drawn, and if the browser can't draw it.
 */
function useStillFrame(
  src: string | undefined,
  wanted: boolean
): string | undefined {
  const [still, setStill] = useState<{ src: string; still: string }>();
  const drawn = still?.src === src ? still?.still : undefined;
  useEffect(() => {
    if (!wanted || src === undefined || drawn !== undefined) return;
    return drawStillFrame(src, (still) => setStill({ src, still }));
  }, [src, wanted, drawn]);
  return drawn;
}

/**
 * The stills of the images at `srcs`, by their source, while `wanted`: an image has none until it's
 * drawn, and none if the browser can't draw it.
 */
export function useStillFrames(
  srcs: readonly string[],
  wanted: boolean
): ReadonlyMap<string, string> {
  const [stills, setStills] = useState<ReadonlyMap<string, string>>(
    () => new Map()
  );
  useEffect(() => {
    if (!wanted) return;
    const stops = srcs.map((src) =>
      drawStillFrame(src, (still) =>
        setStills((drawn) =>
          drawn.get(src) === still
            ? drawn
            : // The stills of images no longer shown go
              new Map(
                [...drawn].filter(([shown]) => srcs.includes(shown))
              ).set(src, still)
        )
      )
    );
    return () => stops.forEach((stop) => stop());
  }, [srcs, wanted]);
  return stills;
}

/** The base64 bytes of a `data:` URL that holds them, which an animation is read from. */
export function dataUrlBytes(
  src: string | null | undefined
): string | undefined {
  const match = src ? /^data:[^,]*;base64,/i.exec(src) : null;
  return match ? src!.slice(match[0].length) : undefined;
}

/** An image that may be an animation, and whether it's paused. */
export interface PausableImage {
  /** Whether the image is an animation, which then has a button to pause it. */
  animated: boolean;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  /** What the image element shows: the still of its first frame while paused. */
  shown: string | undefined;
  /**
   * Whether the image element is hidden: a paused animation whose still isn't drawn yet doesn't
   * move, but keeps its place and its name.
   */
  hidden: boolean;
}

/**
 * The image at `src`, from its base64 `bytes`, which can be paused where it's an animation, as one
 * that plays for as long as the dagboard is open must be. It starts paused while the system asks
 * to reduce motion. An image whose bytes aren't known, such as one at a web address, is shown as
 * it is.
 */
export function usePausableImage(
  src: string | undefined,
  bytes: string | undefined
): PausableImage {
  const animated = useMemo(
    () => (bytes ? isAnimatedImage(bytes) : false),
    [bytes]
  );
  const reducedMotion = useReducedMotion(false, {
    getInitialValueInEffect: false,
  });
  const [paused, setPaused] = useState(reducedMotion);
  const still = useStillFrame(src, animated && paused);
  const stopped = animated && paused;
  return {
    animated,
    paused,
    setPaused,
    shown: stopped && still !== undefined ? still : src,
    hidden: stopped && still === undefined,
  };
}

/**
 * The button that pauses or plays an animated image, in the top right corner of the box that holds
 * it, on screen only, as a PDF leaves buttons out.
 */
export function PauseAnimationButton({
  image: { paused, setPaused },
}: {
  image: Pick<PausableImage, 'paused' | 'setPaused'>;
}) {
  return (
    <ActionIcon
      className="report-screen-only"
      variant="default"
      size="sm"
      pos="absolute"
      top={8}
      right={8}
      aria-label={paused ? t('Play animation') : t('Pause animation')}
      onClick={() => setPaused(!paused)}
    >
      <CustomIcon
        icon={paused ? 'tabler:player-play' : 'tabler:player-pause'}
        size="sm"
      />
    </ActionIcon>
  );
}
