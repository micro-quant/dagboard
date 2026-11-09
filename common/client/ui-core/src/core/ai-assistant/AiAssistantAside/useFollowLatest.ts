import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '@mantine/hooks';

const BOTTOM_THRESHOLD = 3;

/**
 * Keeps the panel's conversation scrolled to its latest message as its messages or its conversion
 * change, unless the user scrolled up, and scrolls down when asked. The scrolls it makes itself
 * don't count as the user's until they reach the bottom. They're smooth, or at once where the
 * system asks for reduced motion.
 */
export function useFollowLatest(messages: unknown, conversion: unknown) {
  const scrollAreaViewport = useRef<HTMLDivElement>(null);
  const [hasUserScrolledUp, setHasUserScrolledUp] = useState(false);
  const isProgrammaticScroll = useRef(false);
  // Read as it renders, so that the first scroll follows it too
  const reducedMotion = useReducedMotion(false, {
    getInitialValueInEffect: false,
  });
  const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';

  const scrollToBottom = () => {
    if (scrollAreaViewport.current) {
      isProgrammaticScroll.current = true;

      scrollAreaViewport.current.scrollTo({
        top: scrollAreaViewport.current.scrollHeight,
        behavior,
      });
    }
  };

  const handleScrollPositionChange = () => {
    if (scrollAreaViewport.current) {
      const viewport = scrollAreaViewport.current;
      const { scrollTop, scrollHeight, clientHeight } = viewport;

      const isAtBottom =
        scrollTop + clientHeight >= scrollHeight - BOTTOM_THRESHOLD;

      if (isProgrammaticScroll.current) {
        if (isAtBottom) {
          isProgrammaticScroll.current = false;
        }
        return;
      }

      setHasUserScrolledUp(!isAtBottom);
    }
  };

  useEffect(() => {
    if (scrollAreaViewport.current) {
      const viewport = scrollAreaViewport.current;
      const { scrollTop, scrollHeight, clientHeight } = viewport;

      const isAtBottom =
        scrollTop + clientHeight >= scrollHeight - BOTTOM_THRESHOLD;

      if (isAtBottom) {
        return;
      }

      if (!hasUserScrolledUp) {
        isProgrammaticScroll.current = true;

        viewport.scrollTo({
          top: viewport.scrollHeight,
          behavior,
        });
      }
    }
  }, [messages, conversion, hasUserScrolledUp, behavior]);

  return {
    scrollAreaViewport,
    hasUserScrolledUp,
    scrollToBottom,
    handleScrollPositionChange,
  };
}
