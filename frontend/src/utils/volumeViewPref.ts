export type VolumeView = 'contents' | 'spines' | 'list';

const KEY = 'volume-view';

/**
 * Вид списка томов. Ключ один на все собрания: выбор — про привычку читателя.
 *
 * Обращение к хранилищу — внутри try, как и в useReadingProgress: в приватном
 * окне и во вложенном контексте с запретом на хранилище getItem бросает.
 * Чтение идёт из инициализатора состояния страницы собрания, то есть во время
 * рендера, — исключение отсюда оставило бы карточку собрания пустой.
 */
export function readVolumeView(): VolumeView {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'spines' || saved === 'list' ? saved : 'contents';
  } catch {
    return 'contents';
  }
}

export function writeVolumeView(view: VolumeView): void {
  try {
    localStorage.setItem(KEY, view);
  } catch {
    // Хранилище недоступно или переполнено. Запомненный вид — удобство,
    // ради которого не стоит ронять переключение.
  }
}
