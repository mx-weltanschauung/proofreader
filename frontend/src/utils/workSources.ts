import type { TFunction } from 'i18next';
import type { WorkSources } from '../types';

export function workImageCaption(kind: WorkSources['image_kind'], t?: TFunction): string {
  switch (kind) {
    case 'facsimile':
      return t ? t('volume.imageFacsimile') : 'Факсимиле печатного издания';
    case 'electronic_pdf':
      return t ? t('volume.imageDigital') : 'Страница электронного PDF';
    default:
      return t ? t('volume.imageUnknown') : 'Происхождение изображения неизвестно';
  }
}
