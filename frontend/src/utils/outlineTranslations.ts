import type { TFunction } from 'i18next';
import { i18n } from '../i18n';
import { compositionPath } from '../services/compositions';
import type {
  OutlineItem,
  OutlinePage,
  OutlinePair,
  OutlineSpan,
  TranslationOutline,
} from '../services/translations';
import type { Chapter, Work } from '../types';
import { printedFolio, type FolioSource } from './folio';
import { pagePath } from './paths';
import {
  alignedPath,
  translatedPagePath,
  translationLanguage,
  translationPath,
} from './translationPaths';

export type ReadLink = {
  key: string;
  label: string;
  to: string;
  draft?: boolean;
  unchecked?: boolean;
  origin?: string;
};

export type RowLinks = {
  links: ReadLink[];
  cardPath?: string;
  direction: 'forward' | 'reverse' | 'both';
  localTitle: string;
  hostedOnly: boolean;
};

export type OutlineTranslations = {
  byChapter: Map<number, RowLinks>;
  ordered: Chapter[];
  pages: ReadLink[];
  manage: (ReadLink & { title: string })[];
};

type Candidate = ReadLink & {
  item: OutlineItem;
  language: string;
  destinationChapter?: number;
  card?: number;
  localFrom?: number;
};

type ChapterEntry = { chapter: Chapter; parent?: ChapterEntry };

const adjectives: Record<string, string> = {
  ru: 'Русский',
  de: 'Немецкий',
  fr: 'Французский',
  en: 'Английский',
};

function languageLabel(
  language: string,
  original: boolean,
  card: OutlinePair['card'],
  t: TFunction,
  locale: string,
) {
  const tag = language.toLowerCase();
  const adjective = locale === 'ru' ? adjectives[tag.split('-')[0]] : undefined;
  if (tag === '' || tag === 'und') return t(original ? 'outline.source' : 'outline.translation');
  if (!adjective)
    return t(original ? 'outline.sourceLanguage' : 'outline.translationLanguage', {
      language: translationLanguage(language, locale),
    });
  if (!original) return `${adjective} перевод`;
  return `${adjective} ${card?.kind === 'original_language' ? 'оригинал' : 'текст'}`;
}

function folios({ from, to }: OutlineSpan, work: FolioSource, t: TFunction, continuation = false) {
  const first = printedFolio(from, work);
  const last = printedFolio(to, work);
  if (!first || !last) {
    return from === to ? t('volume.scan', { page: from }) : t('outline.scanRange', { from, to });
  }
  const pages = from === to ? first : `${first}–${last}`;
  return continuation ? pages : t('outline.folios', { pages });
}

function validSpan({ from, to }: OutlineSpan) {
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && to >= from;
}

function alignedCandidate(
  work: Work,
  item: Extract<OutlineItem, { kind: 'aligned' }>,
  { here, there, card }: OutlinePair,
  t: TFunction,
  locale: string,
): Candidate {
  const destination = { id: item.destination_work_id };
  const language = card?.language || item.language;
  const descriptor = languageLabel(language, item.original, card, t, locale);
  const extent =
    card?.extent === 'abridged' ? t('outline.abridged', { title: descriptor }) : descriptor;
  const longRange = there.chapter_id === undefined && there.to - there.from >= 200;
  const page = printedFolio(there.from, item);
  const start = page
    ? t('outline.readFromPage', { page })
    : t('outline.readFromScan', { page: there.from });
  const target =
    there.chapter_id !== undefined
      ? there.title
      : `${longRange ? `${start} · ` : ''}${folios(there, item, t)}`;
  const label = `${extent} · ${target}`;
  const to = longRange ? pagePath(destination, there.from) : alignedPath(destination, there);
  const key = there.chapter_id !== undefined ? to : `${destination.id}/${there.from}-${there.to}`;
  const local = folios(here, work, t);
  return {
    key: here.chapter_id === undefined ? `${here.from}-${here.to}:${key}` : key,
    to,
    label,
    origin:
      here.chapter_id === undefined ? `${local[0].toUpperCase()}${local.slice(1)}` : undefined,
    item,
    language,
    destinationChapter: there.chapter_id,
    card: card?.id,
    localFrom: here.chapter_id === undefined ? here.from : undefined,
    draft: item.draft,
  };
}

function candidateOrder(a: Candidate, b: Candidate) {
  return (
    Number(Boolean(a.draft)) - Number(Boolean(b.draft)) ||
    a.language.localeCompare(b.language, 'ru') ||
    a.item.title.localeCompare(b.item.title, 'ru') ||
    a.item.id - b.item.id ||
    a.to.localeCompare(b.to, 'ru', { numeric: true }) ||
    a.key.localeCompare(b.key, 'ru', { numeric: true })
  );
}

function readingLinks(candidates: Candidate[], t: TFunction): ReadLink[] {
  const distinct = new Map<string, Candidate>();
  for (const candidate of candidates.sort(candidateOrder)) {
    if (!distinct.has(candidate.key)) distinct.set(candidate.key, { ...candidate });
  }
  const links = [...distinct.values()];
  const suffixes: ((link: Candidate) => string)[] = [
    ({ item }) =>
      item.kind === 'hosted'
        ? item.title
        : item.translator
          ? t('outline.translator', { name: item.translator })
          : '',
    ({ item }) => (item.kind === 'aligned' ? item.destination_title : ''),
    ({ destinationChapter }) =>
      destinationChapter === undefined
        ? ''
        : t('outline.chapterNumber', { number: destinationChapter }),
    ({ item }) => t('outline.translationNumber', { number: item.id }),
  ];
  for (const suffix of suffixes) {
    const signature = (link: Candidate) => `${link.origin ?? ''}\n${link.label}`;
    const counts = new Map<string, number>();
    for (const link of links) {
      const key = signature(link);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const link of links) {
      if (counts.get(signature(link)) === 1) continue;
      const text = suffix(link);
      if (text) link.label += ` · ${text}`;
    }
  }
  return links
    .sort((a, b) => (a.localFrom ?? 0) - (b.localFrom ?? 0))
    .map(({ key, label, to, draft, unchecked, origin }) => ({
      key,
      label,
      to,
      draft,
      unchecked,
      origin,
    }));
}

function runs(numbers: number[]): OutlineSpan[] {
  const spans: OutlineSpan[] = [];
  for (const number of numbers) {
    const last = spans[spans.length - 1];
    if (last && last.to + 1 === number) last.to = number;
    else spans.push({ from: number, to: number });
  }
  return spans;
}

function hostedCandidate(
  work: Work,
  item: Extract<OutlineItem, { kind: 'hosted' }>,
  pages: OutlinePage[],
  t: TFunction,
  locale: string,
  chapter?: number,
): Candidate {
  const first = pages[0];
  const spans = runs(pages.map(({ number }) => number));
  const label = spans
    .map((span, index) => {
      const previous = spans[index - 1];
      const followsPrinted = Boolean(
        previous && printedFolio(previous.from, work) && printedFolio(previous.to, work),
      );
      return folios(span, work, t, followsPrinted);
    })
    .join(', ');
  const to = translatedPagePath(work, item.id, first.number, chapter);
  return {
    key: to,
    to,
    label: t('outline.hosted', {
      kind: languageLabel(item.language, false, undefined, t, locale),
      pages: label,
    }),
    item,
    language: item.language,
    draft: item.draft,
    unchecked: first.unchecked,
    localFrom: chapter === undefined ? first.number : undefined,
  };
}

function addRow(rows: Map<number, Candidate[]>, id: number, candidate: Candidate) {
  const row = rows.get(id);
  if (row) row.push(candidate);
  else rows.set(id, [candidate]);
}

export function buildOutlineTranslations(
  work: Work,
  chapters: Chapter[],
  data: TranslationOutline,
  locale = 'ru',
  t: TFunction = i18n.getFixedT(locale, 'reader'),
): OutlineTranslations {
  const entries = new Map<number, ChapterEntry>();
  const titleCounts = new Map<string, number>();
  function visit(tree: Chapter[], parent?: ChapterEntry) {
    for (const chapter of tree) {
      const entry = { chapter, parent };
      entries.set(chapter.id, entry);
      titleCounts.set(chapter.title, (titleCounts.get(chapter.title) ?? 0) + 1);
      visit(chapter.children ?? [], entry);
    }
  }
  visit(chapters);

  const rows = new Map<number, Candidate[]>();
  const pages: Candidate[] = [];
  const manage = data.items.map((item) => ({
    key: String(item.id),
    title: item.title,
    label: item.kind === 'aligned' ? t('common:reading.alignments') : t('outline.openTranslation'),
    to: translationPath({ id: item.source_work_id }, item.id),
    draft: item.draft,
  }));
  for (const item of data.items) {
    if (item.kind === 'aligned') {
      for (const pair of item.pairs) {
        const { here, there } = pair;
        if (!validSpan(here) || !validSpan(there)) continue;
        if (there.chapter_id === undefined && there.from <= 0) continue;
        if (here.chapter_id === undefined) {
          pages.push(alignedCandidate(work, item, pair, t, locale));
          continue;
        }
        const chapter = entries.get(here.chapter_id)?.chapter;
        if (chapter?.start_page !== here.from || chapter.end_page !== here.to) continue;
        addRow(rows, chapter.id, alignedCandidate(work, item, pair, t, locale));
      }
      continue;
    }
    const selected = new Map<number, { checked: OutlinePage[]; unchecked: OutlinePage[] }>();
    let series: OutlinePage[] = [];
    for (const page of [...item.pages].sort((a, b) => a.number - b.number)) {
      const previous = series[series.length - 1];
      if (
        previous &&
        (previous.unchecked !== page.unchecked || previous.number + 1 !== page.number)
      ) {
        pages.push(hostedCandidate(work, item, series, t, locale));
        series = [];
      }
      series.push(page);
      const chapter =
        page.chapter_id === undefined ? undefined : entries.get(page.chapter_id)?.chapter;
      if (
        !chapter ||
        chapter.children?.length ||
        page.number < chapter.start_page ||
        page.number > chapter.end_page
      )
        continue;
      const row = selected.get(chapter.id) ?? { checked: [], unchecked: [] };
      row[page.unchecked ? 'unchecked' : 'checked'].push(page);
      selected.set(chapter.id, row);
    }
    if (series.length) pages.push(hostedCandidate(work, item, series, t, locale));
    for (const [id, { checked, unchecked }] of selected) {
      for (const group of [checked, unchecked]) {
        if (group.length) addRow(rows, id, hostedCandidate(work, item, group, t, locale, id));
      }
    }
  }

  const byChapter = new Map<number, RowLinks>();
  const ordered: Chapter[] = [];
  const localTitles = new Map<string, number>();
  for (const entry of entries.values()) {
    const { chapter } = entry;
    const candidates = rows.get(chapter.id);
    if (!candidates?.length) continue;
    const forward = candidates.some(({ item }) => item.kind === 'hosted' || !item.original);
    const reverse = candidates.some(({ item }) => item.kind === 'aligned' && item.original);
    const links = readingLinks(candidates, t);
    const card = candidates.find((candidate) => candidate.card !== undefined)?.card;
    const parents: string[] = [];
    for (let parent = entry.parent; parent; parent = parent.parent)
      parents.unshift(parent.chapter.title);
    const place = folios({ from: chapter.start_page, to: chapter.end_page }, work, t);
    const localTitle =
      titleCounts.get(chapter.title) === 1
        ? chapter.title
        : [chapter.title, parents.join(' / '), place].filter(Boolean).join(' · ');
    localTitles.set(localTitle, (localTitles.get(localTitle) ?? 0) + 1);
    byChapter.set(chapter.id, {
      links,
      cardPath: card === undefined ? undefined : compositionPath(card),
      direction: forward && reverse ? 'both' : reverse ? 'reverse' : 'forward',
      localTitle,
      hostedOnly: candidates.every(({ item }) => item.kind === 'hosted'),
    });
    ordered.push(chapter);
  }
  for (const [id, row] of byChapter) {
    if ((localTitles.get(row.localTitle) ?? 0) > 1)
      row.localTitle += ` · ${t('outline.chapterNumber', { number: id })}`;
  }
  return { byChapter, ordered, pages: readingLinks(pages, t), manage };
}
