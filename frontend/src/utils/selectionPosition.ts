/** Координаты выделения в документе до перехода фокуса в поле записи. */
export function selectionPosition(selection: Selection | null) {
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
  // У Range в jsdom нет геометрии.
  const rect = range?.getBoundingClientRect?.();
  return {
    top: (rect?.bottom ?? 0) + window.scrollY + 8,
    left: (rect?.left ?? 0) + window.scrollX,
    above: (rect?.top ?? 0) + window.scrollY - 8,
  };
}

export type SelectionPosition = ReturnType<typeof selectionPosition>;
