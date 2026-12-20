/**
 * Приёмы запроса — один источник для справки (/help#search) и панели поиска.
 * Порознь эти списки разъезжались бы: справку правят словами, панель —
 * вёрсткой.
 */
export interface SearchHint {
  query: string;
  meaningKey: string;
}

export const SEARCH_HINTS: SearchHint[] = [
  {
    query: 'прибавочная стоимость',
    meaningKey: 'search.hint.all',
  },
  { query: '"что делать"', meaningKey: 'search.hint.phrase' },
  { query: 'партия -меньшевики', meaningKey: 'search.hint.exclude' },
  { query: 'Плеханов or Аксельрод', meaningKey: 'search.hint.either' },
];
