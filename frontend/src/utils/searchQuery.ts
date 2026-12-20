/**
 * Пол длины поискового запроса. Повторяет `MinSearchQueryRunes` на сервере
 * (`internal/models/search.go`): клиент отказывает заранее, чтобы читатель
 * увидел причину, а не пустую выдачу, но решающая проверка остаётся на
 * сервере — по прямому адресу `/search?q=и` форма не участвует вовсе.
 */
export const MIN_QUERY_LENGTH = 2;

/** Обрезка краёв и схлопывание пробелов — то же, что делает сервер перед
 *  разбором. Клиент считает длину по этой же форме, иначе «  и  » прошло бы
 *  порог на клиенте и получило отказ сервером. */
export function normalizeQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/**
 * Запрос короче пола. Длина считается в кодовых точках (`Array.from`), а не
 * в `.length`: у строки длина в единицах UTF-16, и суррогатная пара — один
 * знак — сошла бы за два.
 */
export function isTooShortQuery(raw: string): boolean {
  return Array.from(normalizeQuery(raw)).length < MIN_QUERY_LENGTH;
}
