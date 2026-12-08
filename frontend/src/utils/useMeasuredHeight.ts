import { useEffect, useRef } from 'react';

/** Высота элемента для CSS родителя и замеров вёрстки. */
export function useMeasuredHeight<T extends HTMLElement>(
  attribute: string,
  parentProperty: `--${string}`,
) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const parent = node.parentElement;
    const measure = () => {
      const height = Math.round(node.getBoundingClientRect().height);
      node.setAttribute(attribute, String(height));
      parent?.style.setProperty(parentProperty, `${height}px`);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      parent?.style.removeProperty(parentProperty);
    };
  }, [attribute, parentProperty]);

  return ref;
}
