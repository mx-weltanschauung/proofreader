import type { TFunction } from 'i18next';
import type { VolumeSummary } from '../types';
import { i18n } from '../i18n';
import { editionStats, type EditionStats } from './editionStats';

/** Книги вне нумерации считаются книгами. Части нумерованного тома считаются одним томом. */
export function volumeCountLabel(volumes: VolumeSummary[], t: TFunction = i18n.t): string {
  return countLabel(editionStats(volumes), t);
}

function countLabel(stats: EditionStats, t: TFunction): string {
  if (stats.books === 0) return t('edition.empty');
  return stats.volumes > 0
    ? t('edition.volumeCount', { count: stats.volumes })
    : t('edition.bookCount', { count: stats.books });
}

export function editionCaption(
  volumes: VolumeSummary[],
  planned?: number,
  t: TFunction = i18n.t,
): string {
  return t('edition.captionFull', { caption: caption(editionStats(volumes), t, planned) });
}

/** В карточке не повторяем план у полного собрания. */
export function cardCaption(
  volumes: VolumeSummary[],
  planned?: number,
  t: TFunction = i18n.t,
): string {
  const stats = editionStats(volumes);
  return caption(stats, t, stats.volumes === planned ? undefined : planned);
}

function caption(stats: EditionStats, t: TFunction, planned?: number): string {
  if (stats.books === 0) {
    return planned ? t('edition.emptyPlanned', { planned }) : t('edition.emptyFull');
  }
  const volumes =
    stats.volumes && planned
      ? t('edition.plannedCount', { volumes: stats.volumes, count: planned })
      : countLabel(stats, t);
  return t('edition.caption', {
    volumes,
    pages: t('edition.pageCount', { count: stats.pagesTotal }),
  });
}
