/** Дата сборки — календарный день. Форматируем в UTC, чтобы он не смещался на сутки. */
export function archiveDate(iso: string, locale = 'ru'): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(date);
}

/** Округлённый размер в мебибайтах. */
export function archiveSize(bytes: number): number {
  return Math.round(bytes / 1024 ** 2);
}
