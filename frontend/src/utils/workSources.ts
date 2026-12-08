import type { WorkSources } from '../types';

export function workImageCaption(kind: WorkSources['image_kind']): string {
  switch (kind) {
    case 'facsimile':
      return 'Факсимиле печатного издания';
    case 'electronic_pdf':
      return 'Страница электронного PDF';
    default:
      return 'Происхождение изображения неизвестно';
  }
}
