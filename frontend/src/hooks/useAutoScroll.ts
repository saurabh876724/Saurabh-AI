import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

/** Keep the view pinned to the bottom while streaming, unless the user scrolls up. */
export function useAutoScroll(
  ref: RefObject<HTMLElement | null>,
  dependency: unknown,
): { pinned: boolean; scrollToBottom: () => void } {
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);

  const scrollToBottom = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    pinnedRef.current = true;
    setPinned(true);
    node.scrollTop = node.scrollHeight;
  }, [ref]);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const onScroll = () => {
      const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
      const atBottom = distance < 120;
      pinnedRef.current = atBottom;
      setPinned(atBottom);
    };
    node.addEventListener('scroll', onScroll, { passive: true });
    return () => node.removeEventListener('scroll', onScroll);
  }, [ref]);

  useEffect(() => {
    const node = ref.current;
    if (!node || !pinnedRef.current) return;
    node.scrollTop = node.scrollHeight;
  }, [ref, dependency]);

  return { pinned, scrollToBottom };
}