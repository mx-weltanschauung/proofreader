import type { Chapter } from '../types';

// Принадлежность страницы главе — производная от диапазона start_page/end_page,
// а не хранимая связь: pages.chapter_id не заполняется ничем в проекте.
// Главы иерархичны, поэтому страница попадает сразу в несколько; на стыковых
// страницах совпадают ещё и сестринские главы (там одна секция кончается и
// начинается следующая). Отсюда массив уровней, а не плоский список.
export function chapterLevelsForPage(tree: Chapter[], pageNumber: number): Chapter[][] {
  const byDepth = new Map<number, Chapter[]>();

  const walk = (nodes: Chapter[], depth: number) => {
    for (const chapter of nodes) {
      if (chapter.start_page <= pageNumber && pageNumber <= chapter.end_page) {
        const level = byDepth.get(depth);
        if (level) {
          level.push(chapter);
        } else {
          byDepth.set(depth, [chapter]);
        }
      }

      // Спускаемся всегда, даже если родитель не совпал. В корректных данных
      // диапазон потомка вложен в родительский и это ничего не меняет, а при
      // битой разметке глава иначе исчезла бы молча.
      if (chapter.children && chapter.children.length > 0) {
        walk(chapter.children, depth + 1);
      }
    }
  };

  walk(tree, 0);

  // Глубины без совпадений схлопываем: наружу уходит плотный массив уровней,
  // где levels[0] — самый внешний из найденных.
  return [...byDepth.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, level]) => [...level].sort((a, b) => a.order_number - b.order_number));
}
