import type { ManualTask } from '../services/manualProofreading';
import { printedFolio } from './folio';

export function pageLabel(number: number, offset: number) {
  const folio = printedFolio(number, { page_offset: offset });
  return folio !== null && folio !== String(number)
    ? `Страница ${number} · стр.\u00a0${folio}`
    : `Страница ${number}`;
}

export function manualTaskStatus(task: ManualTask) {
  switch (task.state) {
    case 'active':
      return 'Продолжить сверку';
    case 'released':
      return 'Полоса освобождена.';
    case 'skipped':
      return 'Страница пропущена.';
    case 'clean':
      return 'Сверено, расхождений нет.';
    case 'suggested':
      switch (task.suggestion_status) {
        case 'принято':
          return 'Редактор принял исправление.';
        case 'отклонено':
          return 'Редактор отклонил исправление.';
        case 'новое':
          return 'Исправление отправлено редактору.';
        default:
          return 'Предложение удалено из\u00a0очереди.';
      }
    case 'question':
      if (task.selected) return 'Редактор выбрал чтение.';
      return task.has_second_reading
        ? 'Два чтения ждут решения редактора.'
        : 'Спорная строка ждёт второго читателя.';
  }
}
