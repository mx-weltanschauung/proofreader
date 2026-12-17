import { useLayoutEffect, useRef } from 'react';
import type { SelectionPosition } from '../utils/selectionPosition';

/** У края экрана сдвигаем панель влево. Кнопки можно показать и над выделением. */
export function useSelectionPopover(position?: SelectionPosition, allowAbove = false) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pop = ref.current;
    if (!position || !pop) return;
    const place = () => {
      const min = window.scrollX + 8;
      const max = window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8;
      pop.style.left = `${Math.max(min, Math.min(position.left, max))}px`;
      const height = pop.offsetHeight;
      const above =
        allowAbove &&
        position.top + height > window.scrollY + window.innerHeight &&
        position.above - height > window.scrollY;
      pop.style.top = `${above ? position.above - height : position.top}px`;
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [position, allowAbove]);
  return ref;
}
