/**
 * Что читальня умеет показать о себе сама.
 *
 * Поля «экран» здесь нет намеренно: экран — это множество выносок,
 * смонтированных прямо сейчас. Орган переехал на другую страницу — подсказка
 * переехала с ним, и править нечего.
 */
export type HintId =
  | 'page-numbers'
  | 'reading-settings'
  | 'scroll-dock-chapter'
  | 'outline-depth'
  | 'volume-scale'
  | 'front-matter'
  | 'download'
  | 'toc-drawer';

export interface HintDef {
  id: HintId;
  /** Больше — раньше. Сравнивается только среди выносок с видимым якорем. */
  priority: number;
}

export const HINTS: Record<HintId, HintDef> = {
  'page-numbers': {
    id: 'page-numbers',
    priority: 100,
  },
  // Ниже всех намеренно. «Aa» — единственный орган, смонтированный на КАЖДОМ
  // экране (он в шапке сайта), поэтому по высокому приоритету он перебивал бы
  // собственную подсказку любого экрана: на карточке тома вместо «глубины», в
  // главе вместо скачивания, а первой выноской в жизни читателя оказалась бы
  // типографика на витрине каталога. Внизу очереди он объясняется там, где
  // экрану больше нечего сказать, и не мешает разбираться в том, ради чего
  // читатель на экран пришёл. Попыток у него всё равно больше всех — он
  // встречается везде.
  'reading-settings': {
    id: 'reading-settings',
    priority: 30,
  },
  'outline-depth': {
    id: 'outline-depth',
    priority: 80,
  },
  'volume-scale': {
    id: 'volume-scale',
    priority: 70,
  },
  download: {
    id: 'download',
    priority: 60,
  },
  'toc-drawer': {
    id: 'toc-drawer',
    priority: 55,
  },
  'scroll-dock-chapter': {
    id: 'scroll-dock-chapter',
    priority: 50,
  },
  'front-matter': {
    id: 'front-matter',
    priority: 40,
  },
};

export const HINT_IDS = Object.keys(HINTS) as HintId[];

/** Пауза перед появлением: экран должен устояться, иначе пузырёк выскочит у
 *  кнопки, которая ещё едет на своё место. */
export const HINT_APPEAR_MS = 1200;

/** Столько выноска обязана провисеть, чтобы показ засчитался. Без этого
 *  мельканиe при быстром уходе с экрана съедает лимит из трёх показов. */
export const HINT_COUNT_MS = 2000;

/** Столько выноска висит, если её не трогать. */
export const HINT_HIDE_MS = 8000;
