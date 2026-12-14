import { useState } from 'react';
import {
  appendReadingWindow,
  EMPTY_READING_LAYOUT,
  type LoadedWindow,
} from '../utils/readingLayout';
import type { SeamMarker } from '../utils/stitchPages';

export function useReadingLayout(windows: LoadedWindow[], marker: SeamMarker | null) {
  const [assembled, setAssembled] = useState({
    source: windows,
    marker: null as SeamMarker | null,
    layout: EMPTY_READING_LAYOUT,
  });

  if (assembled.source === windows && assembled.marker === marker) return assembled.layout.windows;

  // useReadingStream только дописывает окна или заменяет поток целиком.
  const append = marker === assembled.marker && windows[0] === assembled.source[0];
  const layout = marker
    ? windows
        .slice(append ? assembled.source.length : 0)
        .reduce(
          (result, window) => appendReadingWindow(result, window, marker),
          append ? assembled.layout : EMPTY_READING_LAYOUT,
        )
    : EMPTY_READING_LAYOUT;
  setAssembled({ source: windows, marker, layout });
  return layout.windows;
}
