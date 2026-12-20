import type { TFunction } from 'i18next';
import type { Work } from '../types';
import { shownVolumeNumber } from './shownVolume';

/**
 * Координаты работы внутри собрания: «т. 4», «т. 25, I».
 *
 * Не путать с `volumeLabel` из соседнего модуля — там подпись корешка по
 * главной работе тома, то есть чем том содержательно является. Здесь —
 * его адрес в собрании, то, чем на него ссылается указатель.
 *
 * Работа без volume_number — справочный том собрания (так в нём лежит сам
 * указатель), и это не пустое место, а осмысленная роль. `spineNumber`
 * сокращает этот случай до «ук» ради узкого корешка; в списке томов есть
 * место назвать его словами.
 *
 * У собрания с условной нумерацией (`volume_order_only`) координаты нет —
 * пустая строка, и вызывающий её не печатает.
 */
export function volumeCoordinates(work: Work, t?: TFunction): string {
  // Условная нумерация собрания: номер есть, но читателю он не печатается, а
  // «справочным» такой том не назовёшь — координаты нет вовсе.
  if (work.volume_order_only) return '';
  const number = shownVolumeNumber(work);
  if (number === undefined) {
    return t ? t('edition.referenceVolume') : 'справочный том';
  }
  if (t) {
    return t(work.volume_part ? 'edition.coordinateWithPart' : 'edition.coordinate', {
      number,
      part: work.volume_part,
    });
  }
  return work.volume_part ? `т. ${number}, ${work.volume_part}` : `т. ${number}`;
}
