import { type RefObject, useLayoutEffect, useState } from 'react';

/** Width of an element, followed as it changes; `fallback` until measured, and where nothing is laid out. */
export function useWidth(element: RefObject<HTMLElement | null>, fallback: number): number {
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const current = element.current;
    if (current === null) {
      return;
    }
    const measure = () => {
      if (current.clientWidth > 0) {
        setWidth(current.clientWidth);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(current);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return width;
}
