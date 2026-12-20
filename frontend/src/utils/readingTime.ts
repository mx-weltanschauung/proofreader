/** Видимые слова основного текста; дефис внутри слова не делит его пополам. */
export function countReadingWords(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

/** Оценка при условном темпе 180 слов в минуту. */
export function formatReadingDuration(
  words: number,
  locale = 'ru',
  belowMinute = 'меньше минуты',
): string | null {
  if (words <= 0) return null;
  if (words < 180) return belowMinute;
  const minutes = Math.ceil(words / 180);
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
    remainingWords,
  }: {
    ready: boolean;
    totalWords: number;
    remainingWords: number;
  },
  copy?: {
    locale: string;
    belowMinute: string;
    done: string;
    remaining: (duration: string) => string;
  },
) {
  const format = (words: number) => formatReadingDuration(words, copy?.locale, copy?.belowMinute);
  const totalReadingTime = ready ? format(totalWords) : null;
  const remainingReadingTime =
    totalReadingTime === null
      ? undefined
      : remainingWords === 0
        ? (copy?.done ?? 'Текст прочитан')
        : (copy?.remaining(`${format(remainingWords)}`) ?? `Ещё ${format(remainingWords)}`);
  return { totalReadingTime, remainingReadingTime };
}
