import { describe, it, expect } from 'vitest';
import { i18n, loadNamespace } from '../i18n';
import { apiErrorMessage, apiErrorStatus } from './apiError';

describe('apiErrorMessage', () => {
  it('берёт message из тела ответа', () => {
    const err = { response: { data: { message: 'Страница занята' } } };
    expect(apiErrorMessage(err, 'запасной')).toBe('Страница занята');
  });

  it('отдаёт запасной текст, когда message пустой', () => {
    const err = { response: { data: { message: '' } } };
    expect(apiErrorMessage(err, 'запасной')).toBe('запасной');
  });

  it('отдаёт запасной текст, когда ответа нет вовсе', () => {
    expect(apiErrorMessage(new Error('сеть'), 'запасной')).toBe('запасной');
  });

  // Ошибка приходит из axios и по типам это unknown: перебрать её формы надо
  // без падения, иначе обработчик ошибки сам станет источником ошибки.
  it('не падает на мусоре вместо ошибки', () => {
    expect(apiErrorMessage(null, 'запасной')).toBe('запасной');
    expect(apiErrorMessage(undefined, 'запасной')).toBe('запасной');
    expect(apiErrorMessage('строка', 'запасной')).toBe('запасной');
    expect(apiErrorMessage({ response: null }, 'запасной')).toBe('запасной');
    expect(apiErrorMessage({ response: { data: 42 } }, 'запасной')).toBe('запасной');
  });

  it('игнорирует message нестрокового типа', () => {
    expect(apiErrorMessage({ response: { data: { message: 42 } } }, 'запасной')).toBe('запасной');
  });
});

describe('apiErrorStatus', () => {
  it('отдаёт код ответа', () => {
    expect(apiErrorStatus({ response: { status: 409 } })).toBe(409);
  });

  it('отдаёт undefined, когда кода нет', () => {
    expect(apiErrorStatus(new Error('сеть'))).toBeUndefined();
    expect(apiErrorStatus(null)).toBeUndefined();
    expect(apiErrorStatus({ response: { status: 'нет' } })).toBeUndefined();
  });
});

const response = (data: unknown) => ({ response: { data, status: 400 } });
const legacy = { message: 'Слишком короткий запрос: не меньше двух символов' };
const coded = { ...legacy, code: 'search.too_short', params: { min: 2 } };

describe('перевод ошибок API', () => {
  it('переводит временное ограничение комментариев и постоянный запрет отдельно', async () => {
    const err = {
      response: {
        status: 429,
        data: {
          code: 'comment.rate_limit',
          message: 'Слишком много комментариев. Попробуйте позже',
        },
      },
    };
    expect(apiErrorMessage(err, 'Не удалось отправить')).toBe(err.response.data.message);
    await loadNamespace('en', 'common');
    await i18n.changeLanguage('en');
    expect(apiErrorMessage(err, 'Could not submit')).toBe('Too many comments. Try again later');
    expect(
      apiErrorMessage(
        { response: { status: 403, data: { code: 'comment.banned' } } },
        'Could not submit',
      ),
    ).toBe('The editorial team has blocked you from commenting');
  });

  it('понимает старый и новый ответ в русской версии', () => {
    expect(apiErrorMessage(response(legacy), 'Поиск не удался')).toBe(legacy.message);
    expect(apiErrorMessage(response(coded), 'Поиск не удался')).toBe(legacy.message);
  });

  it('переводит известный код с корректными параметрами', async () => {
    await loadNamespace('en', 'common');
    await i18n.changeLanguage('en');
    expect(apiErrorMessage(response(coded), 'Could not search')).toBe(
      'Enter at least two characters to search',
    );
    expect(apiErrorMessage(response({ ...coded, params: { min: 3 } }), 'Could not search')).toBe(
      'Enter at least 3 characters to search',
    );
  });

  it('различает конфликт редакций и требование сверки перевода', async () => {
    const message = 'Сверьте изменения в оригинале перед утверждением перевода';
    const legacy = { response: { data: { message }, status: 409 } };
    const coded = {
      response: { data: { message, code: 'translation.review_required' }, status: 409 },
    };
    expect(apiErrorMessage(legacy, 'Не удалось сохранить перевод')).toBe(message);
    expect(apiErrorMessage(coded, 'Не удалось сохранить перевод')).toBe(message);
    await loadNamespace('en', 'common');
    await i18n.changeLanguage('en');
    expect(apiErrorStatus(coded)).toBe(409);
    expect(apiErrorMessage(coded, 'Could not save translation')).toBe(
      'Check the changes in the original before approving the translation',
    );
    expect(apiErrorMessage(legacy, 'Could not save translation')).toBe(
      'Could not save translation',
    );
    expect(
      apiErrorMessage(
        { response: { data: { code: 'translation.revision_conflict' }, status: 409 } },
        'Could not save translation',
      ),
    ).toBe('The original or the translation has changed. Reload the page and try again');
  });

  it('использует подпись текущего действия для остальных ответов в английской версии', async () => {
    await loadNamespace('en', 'common');
    await i18n.changeLanguage('en');
    for (const err of [
      response(legacy),
      response('Сбой'),
      response({ ...coded, params: { min: '<script>' } }),
      response({ ...legacy, code: 'future.error' }),
      new Error('network error'),
    ]) {
      expect(apiErrorMessage(err, 'Could not search')).toBe('Could not search');
    }
  });
});
