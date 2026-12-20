const languages = new Intl.DisplayNames('ru', { type: 'language' });

export function compositionDate(value: string, locale = 'ru') {
  if (value.length < 7) return value;
  const [year, month, day] = value.split('-');
  const date = new Date(`${year}-${month}-${day ?? '01'}T00:00:00Z`);
  if (Number.isNaN(date.valueOf())) return value;
  const text = date.toLocaleDateString(locale, {
    timeZone: 'UTC',
    month: 'long',
    ...(day ? { day: 'numeric' } : {}),
    ...(locale === 'ru' ? {} : { year: 'numeric' }),
  });
  return locale === 'ru' ? `${text} ${year} года` : text;
}

export function languageName(code: string) {
  try {
    return languages.of(code) ?? code;
  } catch {
    return code;
  }
}
