/** Видимые слова основного текста; дефис внутри слова не делит его пополам. */
export function countReadingWords(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

/** Сохраняем границы слов внутри строчной разметки, не копируя DOM целиком. */
export function countBlockWords(element: Element, excluded: string): number {
  if (!element.querySelector(excluded)) return countReadingWords(element.textContent ?? '');
  const walker = document.createTreeWalker(
    element,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT;
        return node.matches(excluded) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      },
    },
  );
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) text += node.nodeValue;
  return countReadingWords(text);
}

export type ReadingMinutes = number | 'belowMinute';

/** Оценка при условном темпе 180 слов в минуту. */
export function readingMinutes(words: number): ReadingMinutes {
  if (words <= 0) return 0;
  return words < 180 ? 'belowMinute' : Math.ceil(words / 180);
}

export function formatReadingDuration(words: number, locale?: string, belowMinute?: string) {
  return formatMinutes(readingMinutes(words), locale, belowMinute);
}

function formatMinutes(
  minutes: ReadingMinutes,
  locale = 'ru',
  belowMinute = 'меньше минуты',
): string | null {
  if (!minutes) return null;
  if (minutes === 'belowMinute') return belowMinute;
  if (locale !== 'ru') {
    const unit = (value: number, name: string) =>
      new Intl.NumberFormat(locale, { style: 'unit', unit: name }).format(value);
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    const duration = hours
      ? [unit(hours, 'hour'), rest && unit(rest, 'minute')]
      : [unit(rest, 'minute')];
    return `≈ ${duration.filter(Boolean).join(' ')}`;
  }
  if (minutes < 60) return `≈ ${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `≈ ${hours} ч${rest ? ` ${rest} мин` : ''}`;
}

export function readingTimeLabels(
  {
    ready,
    totalWords,
    remainingMinutes,
  }: {
    ready: boolean;
    totalWords: number;
    remainingMinutes: ReadingMinutes;
  },
  copy?: {
    locale: string;
    belowMinute: string;
    done: string;
    remaining: (duration: string) => string;
  },
) {
  const totalReadingTime = ready
    ? formatReadingDuration(totalWords, copy?.locale, copy?.belowMinute)
    : null;
  const duration = formatMinutes(remainingMinutes, copy?.locale, copy?.belowMinute);
  const remainingReadingTime =
    totalReadingTime === null
      ? undefined
      : duration === null
        ? (copy?.done ?? 'Текст прочитан')
        : (copy?.remaining(duration) ?? `Ещё ${duration}`);
  return { totalReadingTime, remainingReadingTime };
}
