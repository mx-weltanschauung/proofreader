import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiErrorMessage } from '../utils/apiError';

const pageSize = 50;
const filterKeys = {
  works: [
    'q',
    'from',
    'to',
    'language',
    'membership',
    'edition_id',
    'readable',
    'original',
    'translation',
  ],
  events: ['q', 'from', 'to', 'kind_id'],
  publications: ['q', 'authorship', 'edition_id', 'work_id'],
};
type FilterTab = keyof typeof filterKeys;

export function useAuthorListing<T extends { more: boolean }>(
  slug: string,
  tab: FilterTab,
  load: (slug: string, query: string, signal: AbortSignal) => Promise<{ data: T }>,
) {
  const { t } = useTranslation('catalog');
  const [params, setParams] = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    query: string;
    data?: T;
    failure?: { cause: unknown };
    attempt: number;
  }>();
  const keys = filterKeys[tab];
  const prefix = { works: '', events: 'event_', publications: 'pub_' }[tab];
  const filters = new URLSearchParams();
  for (const key of keys) {
    const value = params.get(prefix + key);
    if (value) filters.set(key, value);
  }
  const query = new URLSearchParams(filters);
  const offsetParam = params.get(prefix + 'offset');
  const offset = Number(offsetParam) || 0;
  if (offsetParam) query.set('offset', offsetParam);
  const serialized = query.toString();

  useEffect(() => {
    const controller = new AbortController();
    void load(slug, serialized, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setResponse({ query: serialized, data, attempt });
      },
      (err: unknown) => {
        if (!controller.signal.aborted) {
          setResponse((prev) => ({
            query: serialized,
            failure: { cause: err },
            data: prev?.data,
            attempt,
          }));
        }
      },
    );
    return () => controller.abort();
  }, [slug, serialized, load, attempt]);

  const apply = (values: FormData) => {
    const next = new URLSearchParams(params);
    for (const key of keys) {
      const value = String(values.get(key) ?? '').trim();
      if (value) next.set(prefix + key, value);
      else next.delete(prefix + key);
    }
    next.delete(prefix + 'offset');
    if (next.toString() !== params.toString()) setParams(next);
  };
  const applyForm = (form: HTMLFormElement | null) => {
    if (form?.reportValidity()) apply(new FormData(form));
  };
  const pageLink = (nextOffset: number) => {
    const next = new URLSearchParams(params);
    if (nextOffset > 0) next.set(prefix + 'offset', String(nextOffset));
    else next.delete(prefix + 'offset');
    return `?${next}`;
  };

  const current = response?.query === serialized && response.attempt === attempt;
  const data = current && !response.failure ? response.data : undefined;
  const error =
    current && response.failure
      ? apiErrorMessage(response.failure.cause, t('author.listFailed'))
      : undefined;
  return {
    filters,
    options: response?.data,
    data,
    error,
    apply,
    applyForm,
    retry: () => setAttempt((n) => n + 1),
    previous: offset > 0 ? pageLink(Math.max(0, offset - pageSize)) : undefined,
    next: data?.more ? pageLink(offset + pageSize) : undefined,
  };
}
