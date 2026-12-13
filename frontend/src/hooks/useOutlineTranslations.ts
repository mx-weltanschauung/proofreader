import { useEffect, useState } from 'react';
import { translationsApi, type TranslationOutline } from '../services/translations';

type Result = {
  workId: number;
  revision: number;
  attempt: number;
} & ({ data: TranslationOutline; failed: false } | { data?: undefined; failed: true });

export function useOutlineTranslations(workId: number | null, revision: number) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();

  useEffect(() => {
    if (workId === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    translationsApi.outline(workId, signal).then(
      ({ data }) => {
        if (!signal.aborted) setResult({ workId, revision, attempt, data, failed: false });
      },
      () => {
        if (!signal.aborted) setResult({ workId, revision, attempt, failed: true });
      },
    );
    return () => controller.abort();
  }, [workId, revision, attempt]);

  const current =
    result && result.workId === workId && result.revision === revision && result.attempt === attempt
      ? result
      : undefined;
  return {
    data: current?.data,
    failed: current?.failed ?? false,
    retry: () => setAttempt((n) => n + 1),
  };
}
