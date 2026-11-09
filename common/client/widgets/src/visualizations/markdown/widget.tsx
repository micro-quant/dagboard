import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Typography } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import DOMPurify from 'dompurify';
import { marked } from 'marked';

import { isAnimatedImage } from '../image/animated-image.ts';
import {
  dataUrlBytes,
  PauseAnimationButton,
  useStillFrames,
} from '../image/pausable-image.tsx';
import type { MarkdownVizWidgetProps } from './config.ts';

// The blocks of text whose direction is their own text's, so that a paragraph in Arabic or Hebrew
// reads right to left among English ones, with its end punctuation on its left
const TEXT_BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, dt, dd';

// The elements the Markdown may not hold, though DOMPurify keeps them: a style element applies to
// the whole page, not just the widget, a form, or the controls a user types into, could send what
// the user types to any site, and a marquee scrolls its text for as long as the page is open, with
// no way to stop it. DOMPurify keeps a dropped element's text.
const FORBID_TAGS = [
  'style',
  'form',
  'button',
  'textarea',
  'select',
  'marquee',
];

// The attribute that marks an animated image in the Markdown's HTML
const ANIMATED = 'data-animated';

/** The Markdown's HTML, and the sources of the animated images it shows. */
interface MarkdownHtml {
  html: string;
  /**
   * The `data:` URLs of its animated images, each once, which the HTML's images name by their
   * place here in their ANIMATED attribute. An image at a web address isn't fetched to
   * tell, so it's shown as it is.
   */
  animated: string[];
}

/**
 * The Markdown as sanitized HTML, as `marked` writes it, tables and images included, with its
 * links opening in a new tab, as the rich-text editor's do, and each block of text in its own
 * text's direction. Its only inputs are a task list's checkboxes, which can't be changed. Its videos
 * and sounds show the browser's controls, so a viewer can always pause one that plays by itself, or
 * mute it, and while the system asks to reduce motion, no video plays by itself.
 */
function markdownHtml(markdown: string, reducedMotion: boolean): MarkdownHtml {
  const fragment = DOMPurify.sanitize(
    marked.parse(markdown, { async: false }) as string,
    { RETURN_DOM_FRAGMENT: true, FORBID_TAGS }
  );
  fragment.querySelectorAll('input').forEach((input) => {
    if (input.getAttribute('type')?.toLowerCase() === 'checkbox') {
      input.setAttribute('disabled', '');
    } else {
      input.remove();
    }
  });
  fragment.querySelectorAll('a[href]').forEach((link) => {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer nofollow');
  });
  fragment
    .querySelectorAll('video, audio')
    .forEach((media) => media.setAttribute('controls', ''));
  if (reducedMotion) {
    fragment
      .querySelectorAll('video')
      .forEach((video) => video.removeAttribute('autoplay'));
  }
  fragment
    .querySelectorAll(TEXT_BLOCKS)
    .forEach((block) => block.setAttribute('dir', 'auto'));
  // An image sized by both its width and its height keeps its aspect ratio in a card narrower than
  // its width: the page caps an image's width at the card's, and its height then follows
  fragment
    .querySelectorAll<HTMLImageElement>('img[width][height]')
    .forEach((image) => {
      if (!image.style.height) image.style.height = 'auto';
    });
  // Each animated image is marked with its source's place in `animated`, which pausing it reads
  const animated: string[] = [];
  fragment.querySelectorAll('img').forEach((image) => {
    // The Markdown's own attribute of that name marks nothing
    image.removeAttribute(ANIMATED);
    const src = image.getAttribute('src');
    if (src === null) return;
    const bytes = dataUrlBytes(src);
    if (!bytes || !isAnimatedImage(bytes)) return;
    if (!animated.includes(src)) animated.push(src);
    image.setAttribute(ANIMATED, String(animated.indexOf(src)));
  });
  const html = document.createElement('div');
  html.appendChild(fragment);
  return { html: html.innerHTML, animated };
}

// Read-only, so it shows the HTML itself: the rich-text editor's document keeps only the nodes its
// extensions know, which drops tables and images. An animated image plays for as long as the
// dagboard is open, so while the Markdown holds one, a button pauses them all, and they start
// paused while the system asks to reduce motion.
//
// The Markdown keeps its elements' style attributes, and one can fix an element's position or lift
// it with a z-index. Paint containment on the scrolling box makes that box the containing block of
// such an element and clips it there, so the Markdown never draws outside its card, over the app.
export default function MarkdownWidget({
  inputs: { '': value },
}: MarkdownVizWidgetProps) {
  const reducedMotion = useReducedMotion(false, {
    getInitialValueInEffect: false,
  });
  const [paused, setPaused] = useState(reducedMotion);
  const markdown = useMemo(
    () => markdownHtml(value ?? '', reducedMotion),
    [value, reducedMotion]
  );
  const stopped = paused && markdown.animated.length > 0;
  const stills = useStillFrames(markdown.animated, stopped);
  const shown = useRef<HTMLDivElement>(null);
  // The images change in place, not the HTML, which would load its videos again
  useLayoutEffect(() => {
    shown.current
      ?.querySelectorAll<HTMLImageElement>(`img[${ANIMATED}]`)
      .forEach((image) => {
        const src = markdown.animated[Number(image.getAttribute(ANIMATED))]!;
        const still = stopped ? stills.get(src) : undefined;
        const wanted = still ?? src;
        if (image.getAttribute('src') !== wanted) {
          image.setAttribute('src', wanted);
        }
        // A paused image whose still isn't drawn yet doesn't move, but keeps its place and its
        // alt text
        image.style.opacity = stopped && still === undefined ? '0' : '';
      });
  }, [markdown, stills, stopped]);
  return (
    <Box h="100%" pos="relative">
      <Box h="100%" p="md" style={{ overflow: 'auto', contain: 'paint' }}>
        <Typography>
          <div
            ref={shown}
            data-testid="markdown"
            dangerouslySetInnerHTML={{ __html: markdown.html }}
          />
        </Typography>
      </Box>
      {markdown.animated.length > 0 && (
        <PauseAnimationButton image={{ paused, setPaused }} />
      )}
    </Box>
  );
}
