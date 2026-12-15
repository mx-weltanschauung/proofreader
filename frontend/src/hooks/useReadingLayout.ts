import { useState } from 'react';
import {
  appendReadingWindow,
  EMPTY_READING_LAYOUT,
  type LoadedWindow,
} from '../utils/readingLayout';
import type { ReadingPage } from '../types';
import type { SeamMarker } from '../utils/stitchPages';

export function useReadingLayout(
  windows: LoadedWindow[],
  marker: SeamMarker | null,
  prefix: ReadingPage[],
) {
  const [assembled, setAssembled] = useState({
    source: windows,
    prefix,
    marker: null as SeamMarker | null,
    layout: EMPTY_READING_LAYOUT,
  });

  const samePrefix = assembled.prefix === prefix;
  if (assembled.source === windows && assembled.marker === marker && samePrefix) {
    return assembled.layout.windows;
  }

  // При догрузке вперёд переиспользуем уже собранные окна.
  const append = samePrefix && marker === assembled.marker && windows[0] === assembled.source[0];
  const layout = marker
    ? windows
        .slice(append ? assembled.source.length : 0)
        .reduce(
          (result, window) =>
            appendReadingWindow(
              result,
              window === windows[0] && prefix.length > 0
                ? { ...window, pages: [...prefix, ...window.pages], leadingParagraphOnly: true }
                : window,
              marker,
            ),
          append ? assembled.layout : EMPTY_READING_LAYOUT,
        )
    : EMPTY_READING_LAYOUT;
  setAssembled({ source: windows, prefix, marker, layout });
  return layout.windows;
}
