const languages = new Intl.DisplayNames('ru', { type: 'language' });

export function compositionDate(value: string) {
  if (value.length < 7) return value;
  const [year, month, day] = value.split('-');
  const date = new Date(`${year}-${month}-${day ?? '01'}T00:00:00Z`);
  if (Number.isNaN(date.valueOf())) return value;
  const text = date.toLocaleDateString('ru', {
    timeZone: 'UTC',
    month: 'long',
    ...(day ? { day: 'numeric' } : {}),
  });
  return `${text} ${year} года`;
}

export function languageName(code: string) {
  try {
    return languages.of(code) ?? code;
  } catch {
    return code;
  }
}
