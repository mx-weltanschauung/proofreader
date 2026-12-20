import type { TFunction } from 'i18next';
import { worksApi } from './api';
import type { ShelfEdition, VolumeSummary, Work } from '../types';
import { apiErrorStatus } from '../utils/apiError';
import {
  printedReferencePage,
  sameVolumePart,
  type PrintedPageAddress,
} from '../utils/printedReference';
import { shownVolumeNumber } from '../utils/shownVolume';

export type PrintedPageMatch = { volume: VolumeSummary; work: Work; pageNumber: number };

async function visibleResponse<T>(request: Promise<{ data: T }>): Promise<T | null> {
  try {
    return (await request).data;
  } catch (error) {
    // Между загрузкой полки и поиском том или служебную работу могли закрыть.
    if (apiErrorStatus(error) === 404) return null;
    throw error;
  }
}

async function findVolumeMatches(volume: VolumeSummary, page: string): Promise<PrintedPageMatch[]> {
  let works: Work[] = [volume];
  // У тома и его предваряющих материалов отдельные шкалы. Римская ссылка
  // может вести на вводные листы, которые полка сама не перечисляет.
  if (/^[IVXLCDM]+$/.test(page)) {
    const detail = await visibleResponse(worksApi.get(volume.id));
    if (!detail) return [];
    works = [detail, ...(detail.children ?? [])];
  }

  const matches = await Promise.all(
    works.map(async (work): Promise<PrintedPageMatch | null> => {
      const pageNumber = printedReferencePage(page, work);
      if (pageNumber === null) return null;
      const map = await visibleResponse(worksApi.pageMap(work.id));
      return map?.some((entry) => entry.page_number === pageNumber)
        ? { volume, work, pageNumber }
        : null;
    }),
  );
  return matches.filter((match) => match !== null);
}

export function printedPageMatchLabel(
  { volume, work }: PrintedPageMatch,
  page: string,
  t?: TFunction,
): string {
  if (t) {
    return t(volume.volume_part ? 'lookup.matchWithPart' : 'lookup.match', {
      part: volume.volume_part,
      title: work.title,
      page,
    });
  }
  const part = volume.volume_part ? 'Часть ' + volume.volume_part + ' · ' : '';
  return part + work.title + ', с. ' + page;
}

export async function resolvePrintedPage(shelf: ShelfEdition, reference: PrintedPageAddress) {
  const volumes = shelf.volumes.filter(
    (volume) =>
      shownVolumeNumber(volume) === reference.volume &&
      (!reference.part || sameVolumePart(reference.part, volume.volume_part)),
  );
  return (
    await Promise.all(volumes.map((volume) => findVolumeMatches(volume, reference.page)))
  ).flat();
}
